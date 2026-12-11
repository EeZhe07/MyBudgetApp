import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetAlertMessage, budgetLevel, checkBudgetAlerts } from '../lib/budget-alerts.js';
import { spendingReview } from '../lib/finance-helper.js';

const categories = [{ id: 'food', name: 'Food' }, { id: 'transport', name: 'Transport' }, { id: 'fun', name: 'Fun' }];
const now = new Date(2026, 11, 20, 12);
const spend = (id, amount, categoryId = 'food', date = new Date(2026, 11, 10, 12)) =>
  ({ id, type: 'expense', amount: -amount, categoryId, assetId: 1, date: date.toISOString() });

test('budget levels: under 80%, from 80%, and over the limit', () => {
  assert.equal(budgetLevel(79.99, 100), 0);
  assert.equal(budgetLevel(80, 100), 1);
  assert.equal(budgetLevel(100, 100), 1);
  assert.equal(budgetLevel(100.01, 100), 2);
  assert.equal(budgetLevel(500, 0), 0);
});

test('the first check records current spending without alerting', () => {
  const { alerts, state } = checkBudgetAlerts({ transactions: [spend(1, 95)], limits: { food: 100 }, categories, saved: null, now });
  assert.deepEqual(alerts, []);
  assert.deepEqual(state, { month: '2026-12', categories: { food: { limit: 100, level: 1 } } });
});

test('each threshold alerts once as spending grows', () => {
  const limits = { food: 100, transport: 50 };
  let saved = checkBudgetAlerts({ transactions: [spend(1, 50)], limits, categories, saved: null, now }).state;
  let result = checkBudgetAlerts({ transactions: [spend(1, 50), spend(2, 35)], limits, categories, saved, now });
  assert.deepEqual(result.alerts.map(alert => [alert.category.id, alert.level, alert.spent]), [['food', 1, 85]]);
  saved = result.state;
  result = checkBudgetAlerts({ transactions: [spend(1, 50), spend(2, 35), spend(3, 1)], limits, categories, saved, now });
  assert.deepEqual(result.alerts, [], 'no repeat at the same level');
  saved = result.state;
  result = checkBudgetAlerts({ transactions: [spend(1, 50), spend(2, 35), spend(3, 1), spend(4, 20)], limits, categories, saved, now });
  assert.deepEqual(result.alerts.map(alert => [alert.category.id, alert.level]), [['food', 2]]);
  saved = result.state;
  result = checkBudgetAlerts({ transactions: [spend(1, 50)], limits, categories, saved, now });
  assert.deepEqual(result.alerts, [], 'deleting a record does not re-arm the alerts');
  result = checkBudgetAlerts({ transactions: [spend(1, 50), spend(2, 35), spend(3, 1), spend(4, 20)], limits, categories, saved: result.state, now });
  assert.deepEqual(result.alerts, []);
});

test('jumping straight past the limit sends only the over-budget alert', () => {
  const limits = { transport: 50 };
  const saved = checkBudgetAlerts({ transactions: [], limits, categories, saved: null, now }).state;
  const { alerts } = checkBudgetAlerts({ transactions: [spend(1, 60, 'transport')], limits, categories, saved, now });
  assert.deepEqual(alerts.map(alert => alert.level), [2]);
});

test('setting or changing a limit never alerts for spending already made', () => {
  const transactions = [spend(1, 90)];
  let saved = checkBudgetAlerts({ transactions, limits: {}, categories, saved: null, now }).state;
  let result = checkBudgetAlerts({ transactions, limits: { food: 100 }, categories, saved, now });
  assert.deepEqual(result.alerts, []);
  result = checkBudgetAlerts({ transactions, limits: { food: 80 }, categories, saved: result.state, now });
  assert.deepEqual(result.alerts, []);
  assert.deepEqual(result.state.categories.food, { limit: 80, level: 2 }, 'the lowered limit replaces the old one');
  result = checkBudgetAlerts({ transactions: [...transactions, spend(2, 1)], limits: { food: 80 }, categories, saved: result.state, now });
  assert.deepEqual(result.alerts, [], 'already over when the limit was lowered');
});

test('a new month starts every category from zero', () => {
  const saved = { month: '2026-11', categories: { food: { limit: 100, level: 2 } } };
  const transactions = [spend(1, 30, 'food', new Date(2026, 10, 30, 12)), spend(2, 85, 'food', new Date(2026, 11, 2, 12))];
  const { alerts, state } = checkBudgetAlerts({ transactions, limits: { food: 100 }, categories, saved, now });
  assert.deepEqual(alerts.map(alert => [alert.level, alert.spent]), [[1, 85]]);
  assert.equal(state.month, '2026-12');
});

test('alert messages say how much is spent, left or over', () => {
  const food = categories[0];
  assert.deepEqual(budgetAlertMessage({ category: food, level: 1, spent: 85, limit: 100 }),
    { title: 'Food budget 85% used', body: 'RM85.00 of RM100.00 spent this month. RM15.00 left.' });
  assert.deepEqual(budgetAlertMessage({ category: food, level: 2, spent: 120.5, limit: 100 }, 'Makan'),
    { title: 'Makan budget is over', body: 'RM120.50 of RM100.00 spent this month, RM20.50 over.' });
});

test('the monthly review compares each category with its budget', () => {
  const transactions = [spend(1, 120, 'food', new Date(2026, 10, 5, 12)), spend(2, 20, 'transport', new Date(2026, 10, 6, 12))];
  const report = spendingReview({
    transactions, categories: { expense: categories, income: [] }, period: 'last_month', now,
    categoryBudgets: { '2026-11': { food: 100, transport: 50 } },
  });
  assert.deepEqual(report.budgets.map(({ id, spent, limit, left }) => [id, spent, limit, left]),
    [['food', 120, 100, -20], ['transport', 20, 50, 30]]);
  assert.match(report.summary, /1 of 2 category budgets went over, most of all Food \(RM ?20\.00 over\)\./);
  const weekly = spendingReview({ transactions, categories: { expense: categories, income: [] }, period: 'last_week', now,
    categoryBudgets: { '2026-11': { food: 100 } } });
  assert.deepEqual(weekly.budgets ?? [], []);
});

test('the review shows budgets in a month with no spending, and keeps same-named categories apart', () => {
  const empty = spendingReview({ transactions: [], categories: { expense: categories, income: [] }, period: 'last_month', now,
    categoryBudgets: { '2026-11': { food: 100 } } });
  assert.deepEqual(empty.budgets.map(({ id, spent, left }) => [id, spent, left]), [['food', 0, 100]]);
  const twins = [{ id: 'a', name: 'Snacks' }, { id: 'b', name: 'Snacks' }];
  const report = spendingReview({
    transactions: [spend(1, 30, 'a', new Date(2026, 10, 5, 12)), spend(2, 5, 'b', new Date(2026, 10, 6, 12))],
    categories: { expense: twins, income: [] }, period: 'last_month', now,
    categoryBudgets: { '2026-11': { a: 20, b: 20 } },
  });
  assert.deepEqual(report.budgets.map(({ id, spent }) => [id, spent]), [['a', 30], ['b', 5]]);
});
