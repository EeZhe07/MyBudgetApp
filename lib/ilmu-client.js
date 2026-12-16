import { localDay } from './budget-store.js';
import { ILMU_MODELS_URL, runAiRequest } from './ai-core.js';

export const DEFAULT_HELPER_URL = 'http://127.0.0.1:4319';
export const DAILY_AI_LIMIT = 200;

// 'direct': the app calls ILMU with the key kept in the phone's secure storage.
// 'helper': requests go to the helper server (USB-forwarded laptop or another https address).
let mode = 'helper';
let helperUrl = DEFAULT_HELPER_URL;
let getKey = async () => null;
let usage = (() => { let saved = null; return { read: async () => saved, write: async value => { saved = value; } }; })();

export function configureAi(options) {
  if (options.mode === 'direct' || options.mode === 'helper') mode = options.mode;
  if (options.getKey) getKey = options.getKey;
  if (options.usage) usage = options.usage;
}
export const getAiMode = () => mode;

// Release builds only allow plain http to the phone itself (the USB-forwarded helper);
// any other helper must use https.
export function normalizeHelperUrl(input) {
  const text = String(input ?? '').trim().replace(/\/+$/, '');
  if (!text) return DEFAULT_HELPER_URL;
  const match = /^(https?):\/\/([^/\s:?#]+)(:\d{1,5})?(\/[^\s?#]*)?$/i.exec(text);
  if (!match) return null;
  const [, scheme, host] = match;
  if (scheme.toLowerCase() === 'http' && !['127.0.0.1', 'localhost'].includes(host.toLowerCase())) return null;
  return text;
}

export function setHelperUrl(url) { helperUrl = normalizeHelperUrl(url) ?? DEFAULT_HELPER_URL; }
export function getHelperUrl() { return helperUrl; }

export function offlineMessage(url = helperUrl) {
  return url === DEFAULT_HELPER_URL
    ? 'AI helper offline. On your computer run "npm run helper", connect the phone by USB, then run "adb reverse tcp:4319 tcp:4319".'
    : 'AI helper offline. Could not reach ' + url + '.';
}
const DIRECT_OFFLINE = 'Could not reach ILMU. Check your internet connection and try again.';
const NO_KEY = 'Add your ILMU key in Settings → AI helper to use the AI.';

// The daily cap guards ILMU credit against a runaway loop; it counts attempts per local day.
// On Android the count lives with the background reader (usage.consume), so both share one limit.
async function usedToday() {
  const saved = await usage.read().catch(() => null);
  return saved?.day === localDay(new Date()) ? saved.count : 0;
}
export async function remainingToday() { return Math.max(0, DAILY_AI_LIMIT - await usedToday()); }
async function consumeQuota() {
  if (usage.consume) {
    if (!await usage.consume(DAILY_AI_LIMIT)) {
      throw new Error(`Daily AI limit reached (${DAILY_AI_LIMIT} requests). It resets at midnight.`);
    }
    return;
  }
  const count = await usedToday();
  if (count >= DAILY_AI_LIMIT) {
    throw new Error(`Daily AI limit reached (${DAILY_AI_LIMIT} requests). It resets at midnight.`);
  }
  await usage.write({ day: localDay(new Date()), count: count + 1 });
}

// Sends one AI request and returns { status, body } like an HTTP response.
async function request(kind, body, { timeoutMs = 65000, timeoutMessage = 'The AI took too long to answer. Try again.' } = {}) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), timeoutMs);
  try {
    if (mode === 'direct') {
      const apiKey = await getKey();
      if (!apiKey) throw new Error(NO_KEY);
      await consumeQuota();
      try {
        return await runAiRequest(kind, body, { apiKey, signal: abort.signal });
      } catch (error) {
        throw new Error(error?.name === 'AbortError' ? timeoutMessage : DIRECT_OFFLINE);
      }
    }
    let response;
    try {
      response = await fetch(helperUrl + '/' + kind, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal, body: JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(error?.name === 'AbortError' ? timeoutMessage : offlineMessage());
    }
    return { status: response.status, body: await response.json().catch(() => ({})) };
  } finally { clearTimeout(timeout); }
}

export async function checkAi() {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 8000);
  try {
    if (mode === 'direct') {
      const apiKey = await getKey();
      if (!apiKey) return { ok: false, message: NO_KEY };
      // Listing models confirms the key without spending credit.
      let response;
      try {
        response = await fetch(ILMU_MODELS_URL, { headers: { Authorization: 'Bearer ' + apiKey }, signal: abort.signal });
      } catch { return { ok: false, message: DIRECT_OFFLINE }; }
      if ([401, 403].includes(response.status)) return { ok: false, message: 'ILMU rejected this key. Check it and paste it again.' };
      if (!response.ok) return { ok: false, message: 'ILMU answered with an error (HTTP ' + response.status + '). Try again later.' };
      return { ok: true, message: `Connected to ILMU directly. ${await remainingToday()} of ${DAILY_AI_LIMIT} AI requests left today.` };
    }
    try {
      const response = await fetch(helperUrl + '/health', { signal: abort.signal });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) return { ok: false, message: 'The helper answered but is not ready (HTTP ' + response.status + ').' };
      return { ok: true, message: 'Connected to the AI helper.' };
    } catch { return { ok: false, message: offlineMessage() }; }
  } finally { clearTimeout(timeout); }
}

// Throws with the reason. error.unusable means ILMU answered but nothing usable came back for this
// alert, so retrying it will not help; any other error (offline, no key, no credit, daily limit) will.
export async function classifyNotice(evidence) {
  const result = await request('classify-notice', { evidence });
  if (result.status !== 200) {
    const error = new Error(result.body?.error || 'ILMU could not read this alert.');
    error.unusable = result.status === 400 || Boolean(result.body?.unusable);
    throw error;
  }
  return result.body;
}

export async function extractTransactions({ imageBase64, mimeType, userMessage }) {
  if (typeof imageBase64 !== 'string' || imageBase64.length > 6_000_000) {
    throw new Error('This image is too large. Choose a smaller image.');
  }
  const result = await request('extract', { imageBase64, mimeType, userMessage }, { timeoutMessage: 'Image review timed out. Try again.' });
  if (result.status !== 200) throw new Error(result.body.error || 'Could not read the transactions in this image.');
  return result.body;
}

export async function interpretMessage(message, history, assets, categories) {
  const list = rows => rows.map(({ id, name }) => ({ id, name }));
  const result = await request('interpret', {
    message, history: (history ?? []).slice(-4), today: localDay(new Date()),
    accounts: list(assets.filter(a => !a.archived)),
    categories: { expense: list(categories.expense), income: list(categories.income) },
  });
  if (result.status !== 200) throw new Error(result.body.error || 'The helper could not understand this message.');
  return result.body;
}
