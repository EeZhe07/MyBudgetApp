import { localDay } from './budget-store.js';

export const DEFAULT_HELPER_URL = 'http://127.0.0.1:4319';
let helperUrl = DEFAULT_HELPER_URL;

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

export async function checkHelper(url = helperUrl) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 5000);
  try {
    const response = await fetch(url + '/health', { signal: abort.signal });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) return { ok: false, message: 'The helper answered but is not ready (HTTP ' + response.status + ').' };
    return { ok: true, message: 'Connected to the AI helper.' };
  } catch {
    return { ok: false, message: offlineMessage(url) };
  } finally { clearTimeout(timeout); }
}

export async function classifyNotice(evidence) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 65000);
  try {
    const response = await fetch(helperUrl + '/classify-notice', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ evidence }),
    });
    if (!response.ok) throw new Error('Bank alert classification unavailable');
    return await response.json();
  } finally { clearTimeout(timer); }
}

export async function extractTransactions({ imageBase64, mimeType, userMessage }) {
  let response;
  if (typeof imageBase64 !== 'string' || imageBase64.length > 6_000_000) {
    throw new Error('This image is too large. Choose a smaller image.');
  }
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 65000);
  try {
    response = await fetch(helperUrl + '/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
      body: JSON.stringify({ imageBase64, mimeType, userMessage }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read the transactions in this image.');
    return result;
  } catch (error) {
    if (!response && error?.name === 'AbortError') throw new Error('Image review timed out. Try again.');
    if (!response) throw new Error(offlineMessage());
    throw error;
  } finally { clearTimeout(timeout); }
}

export async function interpretMessage(message, history, assets, categories) {
  const list = rows => rows.map(({ id, name }) => ({ id, name }));
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 65000);
  let response;
  try {
    response = await fetch(helperUrl + '/interpret', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
      body: JSON.stringify({ message, history: (history ?? []).slice(-4), today: localDay(new Date()),
        accounts: list(assets.filter(a => !a.archived)),
        categories: { expense: list(categories.expense), income: list(categories.income) } }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The helper could not understand this message.');
    return result;
  } catch (error) {
    if (!response) throw new Error(offlineMessage());
    throw error;
  } finally { clearTimeout(timeout); }
}
