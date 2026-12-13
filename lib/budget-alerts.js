import { localDay } from './budget-store.js';
import { periodTotals } from './budget-insights.js';

// Category budget alerts: a heads-up at 80% of a category's monthly limit and another when it
// goes over. Each fires at most once per category per month.

export const NEAR_LIMIT = 0.8;

// 0 = under 80%, 1 = 80% or more, 2 = over the limit.
export function budgetLevel(spent, limit) {
  if (!(limit > 0)) return 0;
  if (spent > limit) return 2;
  return spent >= limit * NEAR_LIMIT ? 1 : 0;
}

// `saved` is what the last check stored: { month, categories: { [id]: { limit, level } } }.
// The very first check, and a limit you just set or changed, are recorded without an alert, so
// installing this update or editing a budget never fires one for spending already made.
// In a new month every category starts again from zero.
export function checkBudgetAlerts({ transactions, limits = {}, categories = [], reimbursements, saved, now = new Date() }) {
  const month = localDay(now).slice(0, 7);
  const totals = periodTotals(transactions, 'monthly', now, reimbursements);
  const rollover = Boolean(saved) && saved.month !== month;
  const previous = saved?.month === month ? saved.categories ?? {} : {};
  const state = { month, categories: {} };
  const alerts = [];
  for (const category of categories) {
    const limit = limits[category.id];
    if (!(limit > 0)) continue;
    const spent = totals.expenseCategories.get(category.id) ?? 0;
    const level = budgetLevel(spent, limit);
    const before = previous?.[category.id];
    const known = rollover ? { limit, level: 0 } : before?.limit === limit ? before : null;
    state.categories[category.id] = { limit, level: known ? Math.max(known.level, level) : level };
    if (known && level > known.level) alerts.push({ category, level, spent, limit });
  }
  return { alerts, state };
}

const ringgit = value => 'RM' + value.toFixed(2);

export function budgetAlertMessage({ category, level, spent, limit }, name = category.name) {
  if (level === 2) {
    return { title: `${name} budget is over`, body: `${ringgit(spent)} of ${ringgit(limit)} spent this month, ${ringgit(spent - limit)} over.` };
  }
  return { title: `${name} budget ${Math.floor(spent / limit * 100)}% used`,
    body: `${ringgit(spent)} of ${ringgit(limit)} spent this month. ${ringgit(limit - spent)} left.` };
}
