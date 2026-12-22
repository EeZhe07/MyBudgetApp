import { applyLedgerChange, localDay, transactionDay } from './budget-store.js';
import { categoryAppearance, categoryPresets } from './budget-icons.js';
import { SCHEDULE_WINDOW_DAYS, merchantKey, sameName } from './capture-memory.js';

export function nextRecurringDay(day, frequency, startDay) {
  const date = new Date(day + 'T12:00:00');
  if (frequency === 'weekly') {
    date.setDate(date.getDate() + 7);
  } else {
    date.setDate(1);
    date.setMonth(date.getMonth() + (frequency === 'yearly' ? 12 : 1));
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(Number(startDay.slice(-2)), lastDay));
  }
  return localDay(date);
}

export function recurringAccounts(rule, assets) {
  const from = assets.find(asset => asset.id === rule.assetId && !asset.archived);
  const to = rule.type === 'transfer' ? assets.find(asset => asset.id === rule.toAssetId && !asset.archived) : null;
  return from && (rule.type !== 'transfer' || to) ? { from, to } : null;
}

export function daysApart(a, b) {
  return Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86400000));
}

const addDays = (day, count) => {
  const date = new Date(day + 'T12:00:00');
  date.setDate(date.getDate() + count);
  return localDay(date);
};

// The names a schedule's payment goes by: its title, the merchant it was suggested from, and the
// merchants of earlier payments linked to it ("Phone bill" is also "digi billing").
export function ruleNames(rule, transactions) {
  return [...new Set([rule.title, rule.merchant, ...transactions.filter(entry => entry.recurringRuleId === rule.id)
    .map(entry => entry.merchant)].map(merchantKey).filter(Boolean))];
}

// A schedule waits for its payment when its amount changes or it is recorded from an alert.
export const waitsForPayment = rule => rule.autoRecord === false && rule.type !== 'transfer';

// The record that already covers a due date, if there is one. A schedule that records by itself
// needs the exact amount; one that waits accepts any amount, because its bill can change.
function recordedPayment(rule, day, nextDay, transactions, categories, today) {
  const waits = waitsForPayment(rule);
  // Top-ups between your own accounts repeat often, so only one next to the due date counts.
  const reach = rule.type === 'transfer' ? 1 : SCHEDULE_WINDOW_DAYS;
  const from = addDays(day, -reach);
  const to = waits ? addDays(nextDay, -reach - 1) : addDays(day, reach);
  let names;
  let best = null;
  // A payment that has happened comes before one entered for a later date.
  const rank = entryDay => (entryDay > today ? 1000 : 0) + daysApart(entryDay, day);
  for (const entry of transactions) {
    if (entry.type !== rule.type || entry.assetId !== rule.assetId || entry.recurringRuleId != null) continue;
    const entryDay = transactionDay(entry.date);
    if (entryDay < from || entryDay > to) continue;
    if (!waits && Math.round(Math.abs(entry.amount) * 100) !== Math.round(rule.amount * 100)) continue;
    if (rule.type === 'transfer') {
      if (entry.subType !== 'internal' || entry.toAssetId !== rule.toAssetId) continue;
    } else {
      if (entry.subType) continue;
      // Without a note the title is just the category, which could be any purchase.
      const category = categories[entry.type]?.find(item => item.id === entry.categoryId);
      const generic = [categoryPresets[entry.categoryId]?.name, category?.name].includes(entry.title);
      const entryNames = [merchantKey(entry.merchant), generic ? '' : merchantKey(entry.title)];
      names ??= ruleNames(rule, transactions);
      // A waiting schedule named only by its category ("Housing") goes by that title instead.
      if (!(waits && entry.title === rule.title) && !entryNames.some(name => names.some(item => sameName(item, name)))) continue;
    }
    if (!best || rank(entryDay) < rank(transactionDay(best.date))) best = entry;
  }
  return best;
}

// A waiting schedule stays on its due date until the payment is recorded, you skip it, or the next one is near.
export function awaitingPayment(rule, now = new Date()) {
  return waitsForPayment(rule) && new Date(rule.nextDay + 'T' + rule.time + ':00') <= now;
}

export function postDueRules({ recurringRules, assets, transactions, categories }, now = new Date()) {
  const existing = new Set(transactions.map(entry => entry.id));
  const today = localDay(now);
  const posted = [];
  const rules = recurringRules.map(rule => {
    const accounts = recurringAccounts(rule, assets);
    if (!accounts) return rule;
    const { from, to } = accounts;
    let day = rule.nextDay;
    let date = new Date(day + 'T' + rule.time + ':00');
    while (date <= now) {
      const id = 'recurring:' + rule.id + ':' + day;
      const following = nextRecurringDay(day, rule.frequency, rule.startDay);
      const paid = existing.has(id) ? null : recordedPayment(rule, day, following, transactions, categories, today);
      // Entered for a later date: hold this due date until then, so it is neither skipped nor doubled.
      if (paid && transactionDay(paid.date) > today) break;
      if (paid) {
        // Already in the ledger, from an alert or typed in: link it instead of recording it again.
        transactions = transactions.map(entry => entry === paid ? { ...entry, recurringRuleId: rule.id } : entry);
      } else if (waitsForPayment(rule)) {
        if (today < addDays(following, -SCHEDULE_WINDOW_DAYS)) break;
      } else if (!existing.has(id)) {
        const category = categories[rule.type]?.find(item => item.id === rule.categoryId);
        const entry = {
          id, type: rule.type, title: rule.title, date: date.toISOString(),
          amount: rule.type === 'expense' ? -rule.amount : rule.amount,
          assetId: from.id, assetName: from.name, toAssetId: to?.id, toAssetName: to?.name,
          categoryId: to ? 'transfer' : rule.categoryId, ...categoryAppearance(category, { type: rule.type }),
          subType: to ? 'internal' : undefined, recurringRuleId: rule.id,
        };
        posted.push(entry);
        assets = applyLedgerChange(assets, [], null, entry).assets;
      }
      day = following;
      date = new Date(day + 'T' + rule.time + ':00');
    }
    return day === rule.nextDay ? rule : { ...rule, nextDay: day };
  });
  if (rules.every((rule, index) => rule === recurringRules[index])) return null;
  return { recurringRules: rules, assets, transactions: [...posted, ...transactions] };
}

export function upcomingReminders(rules, assets, now = new Date()) {
  const reminders = [];
  for (const rule of rules) {
    if (rule.reminderDays == null || !recurringAccounts(rule, assets)) continue;
    let day = rule.nextDay;
    for (let index = 0; index < (rule.frequency === 'yearly' ? 2 : 9); index++) {
      const date = new Date(day + 'T09:00:00');
      date.setDate(date.getDate() - rule.reminderDays);
      if (date > now) reminders.push({
        identifier: 'budget-recurring:' + rule.id + ':' + day + ':' + rule.reminderDays,
        date, body: rule.title + ' is due ' + new Date(day + 'T12:00:00').toLocaleDateString('en-MY', { dateStyle: 'medium' }) + '.',
      });
      day = nextRecurringDay(day, rule.frequency, rule.startDay);
    }
  }
  return reminders.sort((a, b) => a.date - b.date).slice(0, 48);
}
