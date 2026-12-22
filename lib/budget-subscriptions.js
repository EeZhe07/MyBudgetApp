import { localDay, transactionDay } from './budget-store.js';
import { categoryPresets } from './budget-icons.js';
import { merchantKey, merchantMatch } from './capture-memory.js';
import { daysApart, nextRecurringDay, ruleNames, sameName } from './budget-recurring.js';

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

function findPattern(entries, today) {
  for (const pattern of patterns) {
    const recent = entries.slice(-pattern.least);
    if (recent.length < pattern.least) continue;
    const gaps = recent.slice(1).map((entry, index) => daysApart(entry.day, recent[index].day));
    if (!gaps.every(gap => gap >= pattern.gap[0] && gap <= pattern.gap[1])) continue;
    const amounts = recent.map(entry => sen(entry));
    if (Math.max(...amounts) > Math.min(...amounts) * pattern.spread) continue;
    const last = recent.at(-1);
    let nextDay = nextRecurringDay(last.day, pattern.frequency, last.day);
    if (nextDay < today && daysApart(today, nextDay) > pattern.late) continue;
    while (nextDay < today) nextDay = nextRecurringDay(nextDay, pattern.frequency, last.day);
    return { frequency: pattern.frequency, count: recent.length, last, nextDay,
      // The last two agreeing means a price change has settled, not that the bill varies.
      varies: amounts.at(-1) !== amounts.at(-2) };
  }
  return null;
}

export function findSubscriptions({ transactions = [], recurringRules = [], assets = [], categories = {}, ignored = [] }, now = new Date()) {
  const today = localDay(now);
  const active = new Set(assets.filter(asset => !asset.archived).map(asset => asset.id));
  // A record saved without a note is titled with its category, which says nothing about the shop.
  const generic = new Set([...Object.values(categoryPresets), ...(categories.expense ?? [])].map(item => merchantKey(item.name)));
  const groups = new Map();
  for (const entry of transactions) {
    if (entry.type !== 'expense' || entry.subType || entry.recurringRuleId != null || !active.has(entry.assetId) || !sen(entry)) continue;
    const day = transactionDay(entry.date);
    if (day > today) continue;
    const name = merchantKey(entry.merchant) || merchantKey(entry.title);
    if (!name || (!entry.merchant && generic.has(name))) continue;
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
      const { last, ...rest } = pattern;
      found.push({ ...rest, key: id, type: 'expense', title: last.merchant || last.title, merchant: last.merchant || last.title,
        amount: sen(last) / 100, assetId: last.assetId, categoryId: last.categoryId, startDay: last.day, lastDay: last.day,
        // Payments that arrive as alerts are recorded from the inbox, so the schedule should wait for them.
        autoRecord: !(pattern.varies || last.paymentDraftId), reminderDays: pattern.varies ? 3 : null });
    };
    const whole = findPattern(entries, today);
    if (whole) {
      if (!covering.length) add(whole, key);
      continue;
    }
    // A shop used for other purchases too, or with two plans: look at each repeated amount by itself.
    const byAmount = new Map();
    for (const entry of entries) byAmount.set(sen(entry), [...(byAmount.get(sen(entry)) ?? []), entry]);
    for (const [amount, same] of byAmount) {
      if (covering.some(rule => rule.autoRecord === false || sen(rule) === amount)) continue;
      add(findPattern(same, today), JSON.stringify([...JSON.parse(key), amount]));
    }
  }
  return found.sort((a, b) => a.nextDay.localeCompare(b.nextDay));
}
