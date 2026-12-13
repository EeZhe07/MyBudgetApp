import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateRestoredLedger } from '../lib/budget-store.js';

const base = () => ({
  transactions: [],
  assets: [{ id: 1, name: 'Wallet', balance: 20 }],
  goals: [{ id: 5, title: 'Trip', targetAmount: 100, savedAmount: 0 }],
  categories: { expense: [{ id: 'shared', name: 'Shared' }], income: [{ id: 'shared', name: 'Shared' }] },
});

test('ledger validation rejects duplicate IDs within each collection while category namespaces stay separate', () => {
  const data = base();
  assert.doesNotThrow(() => validateRestoredLedger(data));
  assert.throws(() => validateRestoredLedger({ ...data, assets: [...data.assets, { ...data.assets[0] }] }), /Duplicate account ID/);
  assert.throws(() => validateRestoredLedger({ ...data, goals: [...data.goals, { ...data.goals[0] }] }), /Duplicate goal ID/);
  assert.throws(() => validateRestoredLedger({ ...data, categories: {
    ...data.categories, expense: [...data.categories.expense, { ...data.categories.expense[0] }],
  } }), /Duplicate expense category ID/);
});

test('ledger validation rejects missing account, goal, and transfer references', () => {
  const data = base();
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [
    { id: 1, type: 'expense', amount: -2, date: '2026-12-01', assetId: 404 },
  ] }), /missing account/);
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [
    { id: 1, type: 'transfer', subType: 'goal_deposit', amount: 2, date: '2026-12-01', assetId: 1, goalId: 404 },
  ] }), /missing goal/);
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [
    { id: 1, type: 'transfer', subType: 'internal', amount: 2, date: '2026-12-01', assetId: 1, toAssetId: 1 },
  ] }), /two different existing accounts/);
});

test('ledger validation enforces repayment target, chronology, and cumulative amount', () => {
  const data = base();
  const meal = { id: 'meal', type: 'expense', amount: -10, date: '2026-12-01', assetId: 1, reimbursable: true };
  const repayment = { id: 'repay', type: 'income', amount: 6, date: '2026-12-02', assetId: 1, reimbursementFor: 'meal' };
  assert.doesNotThrow(() => validateRestoredLedger({ ...data, transactions: [meal, repayment] }));
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [meal, { ...repayment, date: '2026-11-30' }] }), /before its expense/);
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [meal, repayment, { ...repayment, id: 'repay-2', amount: 5 }] }), /exceed its amount/);
  assert.throws(() => validateRestoredLedger({ ...data, transactions: [{ ...repayment, reimbursementFor: 'missing' }] }), /marked reimbursable/);
});

test('legacy records without optional account or goal references remain valid', () => {
  const data = base();
  data.transactions = [{ id: 'legacy', type: 'expense', amount: -3, date: '2020-01-01' }];
  assert.doesNotThrow(() => validateRestoredLedger(data));
});

test('restore rejects transfer-only movements disguised as income or expenses', () => {
  const data = base();
  data.assets.push({ id: 2, name: 'Bank', balance: 10 });
  for (const type of ['expense', 'income']) {
    for (const subType of ['internal', 'opening', 'adjustment', 'goal_deposit']) {
      const item = { id: 1, type, subType, amount: 10, date: '2026-12-01', assetId: 1, toAssetId: 2, goalId: 5 };
      assert.throws(() => validateRestoredLedger({ ...data, transactions: [item] }), /transfer subtype/);
    }
  }
});

test('reconcile complete opening records including imported rows with a null destination', () => {
  const data = base();
  data.assets[0].openingAmount = 30;
  data.transactions = [
    { id: 'opening', assetId: 1, type: 'transfer', subType: 'opening', amount: 30, date: '2026-11-01' },
    { id: 'import', assetId: 1, type: 'expense', amount: -10, date: '2026-11-02', toAssetId: null },
  ];
  assert.doesNotThrow(() => validateRestoredLedger(data));
  data.assets[0].balance = 19.99;
  assert.throws(() => validateRestoredLedger(data), /does not match/);
  data.transactions.shift();
  assert.doesNotThrow(() => validateRestoredLedger(data));
});

test('invalid scheduled accounts and allocations above the monthly total cannot be restored', () => {
  const data = base();
  assert.throws(() => validateRestoredLedger({ ...data,
    recurringRules: [{ type: 'transfer', assetId: 1, toAssetId: 2, title: 'Reload' }],
  }), /missing account/);
  assert.throws(() => validateRestoredLedger({ ...data, monthlyBudgets: { '2026-12': 20 },
    categoryBudgets: { '2026-12': { food: 19, travel: 1.01 } },
  }), /exceed/);
});
