import { localDay, transactionDay } from './budget-store.js';

// Captured payments are remembered from the ledger itself: every accepted alert keeps its
// merchant, payment app, category and account, so nothing extra is stored or backed up.

const filler = new Set(['sdn', 'bhd', 'plt', 'enterprise', 'ent', 'trading', 'the', 'and', 'co', 'my', 'malaysia']);

// "DEMO CAFE SS15", "Demo Café (SS15)" and "demo cafe" all become "demo cafe".
export function merchantKey(name) {
  if (typeof name !== 'string') return '';
  return name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(token => token.length > 1 && !/\d/.test(token) && !filler.has(token))
    .slice(0, 4).join(' ');
}

// How strongly two merchant keys agree: 0 = different places.
// Branches of one chain match on a distinctive first word ("mcdonalds pj" / "mcdonalds bangsar"),
// but a short generic first word alone ("grab food" / "grab car") does not.
export function merchantMatch(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const left = a.split(' ');
  const right = b.split(' ');
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared++;
  if (shared >= 2 || (shared === 1 && left[0].length >= 6)) return shared;
  return 0;
}

// "spotify" and "spotify family" agree. Only used together with the account or amount, and the date.
export function sameName(a, b) {
  return Boolean(a && b) && (a === b || a.startsWith(b + ' ') || b.startsWith(a + ' '));
}

const learnable = entry => entry && ['expense', 'income'].includes(entry.type) &&
  !['opening', 'adjustment', 'goal_deposit', 'internal'].includes(entry.subType) && entry.categoryId && entry.categoryId !== 'transfer';

export function buildCaptureMemory(transactions = []) {
  const newestFirst = [...transactions].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const merchants = [];
  const seen = new Set();
  const sources = {};
  for (const entry of newestFirst) {
    if (!learnable(entry)) continue;
    const key = merchantKey(entry.merchant);
    if (key && !seen.has(entry.type + ':' + key)) {
      seen.add(entry.type + ':' + key);
      merchants.push({ key, type: entry.type, categoryId: entry.categoryId });
    }
    if (entry.paymentDraftId && entry.source && !(entry.source in sources)) sources[entry.source] = entry.assetId;
  }
  return { merchants, sources };
}

// Category and account to pre-fill for a captured payment, from what was chosen before.
export function suggestForDraft(draft, memory, { assets = [], categories = {} } = {}) {
  const type = ['expense', 'income'].includes(draft?.type) ? draft.type : null;
  let category = null;
  if (type && draft.merchant) {
    const key = merchantKey(draft.merchant);
    let best = null;
    let bestScore = 0;
    for (const item of memory.merchants) {
      if (item.type !== type) continue;
      const score = merchantMatch(key, item.key);
      if (score > bestScore) { best = item; bestScore = score; }
    }
    category = best ? (categories[type] ?? []).find(item => item.id === best.categoryId) ?? null : null;
  }
  const accountId = memory.sources[draft?.source];
  const account = accountId == null ? null : assets.find(asset => asset.id === accountId && !asset.archived) ?? null;
  return { category, account, rememberedCategory: Boolean(category), rememberedAccount: Boolean(account) };
}

// A person's name as payment apps print it: "TAY EE ZHE", "Tay Ee-Zhe" and "Ee Zhe Tay" agree.
function personKey(name) {
  if (typeof name !== 'string') return '';
  return name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');
}

// Your own names, comma-separated, as typed in Settings.
export function ownNameKeys(text) {
  return [...new Set(String(text ?? '').split(/[,;\n]/).map(personKey).filter(Boolean))];
}

// Where the money from an outgoing transfer alert went: 'transfer' to your own account,
// 'expense' paid to someone else, or null while that is unknown. A choice made in the inbox
// wins; otherwise a transfer to one of your names is your own, and any other named recipient
// is a payment.
export function sentMoneyUseFor(draft, ownKeys = [], chosen = null) {
  if (draft?.type !== 'transfer') return null;
  if (chosen === 'expense' || chosen === 'transfer') return chosen;
  const recipient = personKey(draft.merchant);
  if (!recipient || !ownKeys.length) return null;
  return ownKeys.includes(recipient) ? 'transfer' : 'expense';
}

// A scheduled payment is recorded on its due date, but the money can move a few days either side.
export const SCHEDULE_WINDOW_DAYS = 3;
const dayGap = (draft, entry) =>
  Math.abs(Math.round((Date.parse(transactionDay(entry.date)) - Date.parse(localDay(new Date(draft.postedAt)))) / 86400000));

// A record you entered yourself (not from an alert) with the same amount, direction and day, or one
// a schedule recorded within a few days of the alert.
// Also used to check a link just before it is saved, so both always agree.
export function sameLedgerPayment(draft, entry, accountId = null) {
  return Boolean(entry) && ['expense', 'income'].includes(draft?.type) && Number.isSafeInteger(draft.amountSen) &&
    entry.type === draft.type && !entry.paymentDraftId && !entry.paymentMatch &&
    !['opening', 'adjustment', 'internal', 'goal_deposit'].includes(entry.subType) &&
    Math.round(Math.abs(entry.amount) * 100) === draft.amountSen &&
    dayGap(draft, entry) <= (String(entry.id).startsWith('recurring:') ? SCHEDULE_WINDOW_DAYS : 0) &&
    (accountId == null || entry.assetId === accountId);
}

// A schedule's record can go by another name than its alert ("Phone bill" and "DIGI BILLING"), so a
// different name still counts as a possible match, but the inbox asks instead of assuming.
export function uncertainDuplicate(draft, entry) {
  if (!String(entry.id).startsWith('recurring:')) return false;
  const name = merchantKey(draft.merchant);
  return ![entry.merchant, entry.title].some(item => sameName(merchantKey(item), name));
}

export function findLedgerDuplicate(draft, transactions = [], accountId = null) {
  return transactions.filter(entry => sameLedgerPayment(draft, entry, accountId))
    .sort((a, b) => uncertainDuplicate(draft, a) - uncertainDuplicate(draft, b) || dayGap(draft, a) - dayGap(draft, b))[0] ?? null;
}
