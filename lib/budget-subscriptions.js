import { localDay, transactionDay } from './budget-store.js';
import { categoryPresets } from './budget-icons.js';
import { merchantKey, merchantMatch, sameName } from './capture-memory.js';
import { daysApart, nextRecurringDay, ruleNames, waitsForPayment } from './budget-recurring.js';

// Finds payments that repeat at a regular interval and suggests a schedule for each. It only reads
// the ledger on the phone; nothing is recorded until the suggestion is reviewed and saved.

// gap: days between payments, allowing for short months and weekends. least: payments needed.
// late: days past the expected date before the payment counts as stopped.
// spread: how much the largest amount may exceed the smallest.
const patterns = [
  { frequency: 'weekly', gap: [6, 8], least: 4, late: 3, spread: 1 },
  { frequency: 'monthly', gap: [25, 34], least: 3, late: 7, spread: 2 },
  { frequency: 'yearly', gap: [355, 375], least: 2, late: 30, spread: 1.5 },
];
const sen = entry => Math.round(Math.abs(entry.amount) * 100);

const monthEnd = day => new Date(Date.parse(day) + 86400000).getUTCDate() === 1;

// A plan paid on the 31st is paid on 28 February too. When the last payment fell on the last day of a
// short month, the longest day reached earlier in the same run is the real one.
function anchorDay(entries, { frequency, gap }) {
  let anchor = entries.at(-1).day;
  if (frequency === 'weekly' || !monthEnd(anchor)) return anchor;
  for (let index = entries.length - 1; index > 0; index--) {
    const days = daysApart(entries[index].day, entries[index - 1].day);
    if (days < gap[0] || days > gap[1]) break;
    const earlier = entries[index - 1].day;
    if (monthEnd(earlier) && earlier.slice(8) > anchor.slice(8)) anchor = earlier;
  }
  return anchor;
}

function findPattern(entries, today) {
  for (const pattern of patterns) {
    const recent = entries.slice(-pattern.least);
    if (recent.length < pattern.least) continue;
    const gaps = recent.slice(1).map((entry, index) => daysApart(entry.day, recent[index].day));
    if (!gaps.every(gap => gap >= pattern.gap[0] && gap <= pattern.gap[1])) continue;
    const amounts = recent.map(entry => sen(entry));
    if (Math.max(...amounts) > Math.min(...amounts) * pattern.spread) continue;
    const last = recent.at(-1);
    const startDay = anchorDay(entries, pattern);
    let nextDay = nextRecurringDay(last.day, pattern.frequency, startDay);
    if (nextDay < today && daysApart(today, nextDay) > pattern.late) continue;
    while (nextDay < today) nextDay = nextRecurringDay(nextDay, pattern.frequency, startDay);
    return { frequency: pattern.frequency, count: recent.length, last, startDay, nextDay, amounts,
      // The last two agreeing means a price change has settled, not that the bill varies.
      varies: amounts.at(-1) !== amounts.at(-2) };
  }
  return null;
}

// The suggestions marked "Not a subscription". `storage` is { read(), write(keys) }.
// Dismissals made before the saved list has loaded are kept, and saves happen one after another.
export function createIgnoredList(storage) {
  const keys = new Set();
  let loading = null;
  let saving = Promise.resolve();
  const load = () => {
    loading ??= storage.read().then(saved => { for (const key of Array.isArray(saved) ? saved : []) keys.add(key); })
      .catch(error => { loading = null; throw error; });
    return loading;
  };
  return {
    keys: () => [...keys],
    load: async () => { await load(); return [...keys]; },
    add(key) {
      keys.add(key);
      // Read first, so a list that could not be loaded is never replaced by a shorter one.
      const saved = saving.then(load).then(() => storage.write([...keys]));
      saving = saved.catch(() => {});
      return saved;
    },
  };
}

export function findSubscriptions({ transactions = [], recurringRules = [], assets = [], categories = {}, ignored = [] }, now = new Date()) {
  const today = localDay(now);
  const active = new Set(assets.filter(asset => !asset.archived).map(asset => asset.id));
  // A record saved without a note is titled with its category, which says nothing about the shop.
  const generic = new Set([...Object.values(categoryPresets), ...(categories.expense ?? [])].map(item => merchantKey(item.name)));
  const ruleIds = new Set(recurringRules.map(rule => rule.id));
  // Payments linked to a schedule that still exists are covered. After it is deleted they count again,
  // but not what the schedule recorded by itself, which does not show that anything was paid.
  const covered = entry => entry.recurringRuleId != null &&
    (ruleIds.has(entry.recurringRuleId) || (String(entry.id).startsWith('recurring:') && !entry.paymentDraftId));
  const groups = new Map();
  // As in the payment inbox, a merchant's category holds across accounts and payment apps.
  const latest = new Map();
  for (const entry of transactions) {
    if (entry.type !== 'expense' || entry.subType || covered(entry) || !active.has(entry.assetId) || !sen(entry)) continue;
    const day = transactionDay(entry.date);
    if (day > today) continue;
    const name = merchantKey(entry.merchant) || merchantKey(entry.title);
    if (!name || (!entry.merchant && generic.has(name))) continue;
    if (entry.categoryId && !(latest.get(name)?.day >= day)) latest.set(name, { day, categoryId: entry.categoryId });
    const key = JSON.stringify([entry.assetId, name]);
    if (!groups.has(key)) groups.set(key, { name, entries: [] });
    groups.get(key).entries.push({ ...entry, day });
  }

  const skip = new Set(ignored);
  const schedules = recurringRules.filter(rule => rule.type === 'expense').map(rule => ({ rule, names: ruleNames(rule, transactions) }));
  const found = [];
  for (const [key, { name, entries }] of groups) {
    entries.sort((a, b) => a.day.localeCompare(b.day));
    const covering = schedules.filter(({ rule, names }) => rule.assetId === entries[0].assetId &&
      names.some(item => sameName(item, name) || merchantMatch(item, name) > 0)).map(({ rule }) => rule);
    const add = (pattern, id) => {
      if (!pattern || skip.has(id)) return;
      const { last, amounts, ...rest } = pattern;
      found.push({ ...rest, key: id, type: 'expense', title: last.merchant || last.title, merchant: last.merchant || last.title,
        amount: sen(last) / 100, assetId: last.assetId, categoryId: latest.get(name)?.categoryId ?? last.categoryId, lastDay: last.day,
        // Payments that arrive as alerts are recorded from the inbox, so the schedule should wait for them.
        autoRecord: !(pattern.varies || last.paymentDraftId), reminderDays: pattern.varies ? 3 : null });
    };
    // A schedule that waits takes any amount from this shop; one that records covers only its own amount.
    const covers = amounts => covering.some(rule => waitsForPayment(rule) || amounts.includes(sen(rule)));
    const whole = findPattern(entries, today);
    if (whole && !covers(whole.amounts)) {
      add(whole, key);
      continue;
    }
    // A shop used for other purchases too, or with two plans: look at each repeated amount by itself.
    const byAmount = new Map();
    for (const entry of entries) byAmount.set(sen(entry), [...(byAmount.get(sen(entry)) ?? []), entry]);
    for (const [amount, same] of byAmount) {
      if (covers([amount])) continue;
      add(findPattern(same, today), JSON.stringify([...JSON.parse(key), amount]));
    }
  }
  return found.sort((a, b) => a.nextDay.localeCompare(b.nextDay));
}
