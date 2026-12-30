import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftEntry, helperDay, helperRange, prepareHelperEntries, shorthandIntent, spendingReview } from '../lib/finance-helper.js';

const now = new Date(2026, 10, 18, 12);
const assets = [{ id: 1, name: 'Cash', balance: 100 }, { id: 2, name: 'Touch ’n Go', balance: 50 }];
const categories = { expense: [
  { id: 'food', name: 'Food & drinks' }, { id: 'breakfast', name: 'Breakfast' },
  { id: 'coffee', name: 'Coffee' }, { id: 'groceries', name: 'Groceries' },
  { id: 'travel', name: 'Transport' },
], income: [{ id: 'salary', name: 'Salary' }] };
const context = { assets, categories, defaultAccountId: 1, now };
const expense = (id, amount, day, categoryId = 'food', extra = {}) => ({
  id, type: 'expense', amount: -amount, date: day, categoryId, ...extra,
});

test('offline shorthand maps English, Malay and Chinese meals to the same categories and named wallet', () => {
  for (const [text, language, categoryId, amount] of [
    ['Breakfast 5, TNG', 'en', 'breakfast', 5],
    ['Sarapan RM 5.50, TNG', 'ms', 'breakfast', 5.5],
    ['早餐5元，TNG', 'zh', 'breakfast', 5],
    ['Kopi 3 guna TNG', 'ms', 'coffee', 3],
    ['咖啡 3块，TNG', 'zh', 'coffee', 3],
    ['Lunch 12, Cash', 'en', 'food', 12],
  ]) {
    const intent = shorthandIntent(text, context);
    assert.equal(intent.language, language, text);
    const { rows } = prepareHelperEntries(intent, context);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].categoryId, categoryId);
    assert.equal(rows[0].amount, -amount);
    assert.equal(rows[0].assetId, text.includes('Cash') ? 1 : 2);
  }
  assert.equal(shorthandIntent('Breakfast 5 and coffee 3', context), null);
  assert.equal(shorthandIntent('Transfer 20 to TNG', context), null);
});

test('a draft shows exactly what a short message will record, and its gap when the wallet is unknown', () => {
  for (const text of ['Breakfast 5', 'Breakfast 5,', 'Breakfast 5, TNG', '早餐5，']) {
    const { row } = draftEntry(text, context);
    assert.deepEqual(row, prepareHelperEntries(shorthandIntent(text, context), context).rows[0], text);
  }
  assert.equal(draftEntry('Breakfast 5, TNG', context).row.assetName, 'Touch ’n Go');
  assert.equal(draftEntry('Sarapan 5', context).language, 'ms');
  const { row } = draftEntry('Lunch 12, Missing wallet', context);
  assert.deepEqual([row.title, row.amount, row.categoryId, row.assetName], ['Lunch', -12, 'food', undefined]);
});

test('no draft is shown for a message the AI has to read, or when there is no account to use', () => {
  for (const text of ['', 'Breakfast', 'Teh tarik 3.50', 'Lunch 12 and', 'Lunch 12 and parking 3', '午餐12和停车', 'Why am I spending more?']) {
    assert.equal(draftEntry(text, context), null, text);
  }
  assert.equal(shorthandIntent('Lunch 12, Andrew', context).entries[0].accountId, 'Andrew');
  assert.equal(draftEntry('Breakfast 5', { ...context, assets: [] }), null);
});

test('missing accounts use the configured default and explicit unknown accounts ask instead', () => {
  const intent = shorthandIntent('Breakfast 5', context);
  assert.equal(prepareHelperEntries(intent, context).rows[0].assetId, 1);
  assert.equal(prepareHelperEntries(intent, { ...context, defaultAccountId: 2 }).rows[0].assetId, 2);
  for (const changed of [
    { ...context, defaultAccountId: null },
    { ...context, assets: assets.map(asset => ({ ...asset, archived: asset.id === 1 })) },
  ]) assert.equal(prepareHelperEntries(intent, changed).field, 'accountId');
  const unknown = shorthandIntent('Breakfast 5, Missing wallet', context);
  assert.equal(prepareHelperEntries(unknown, context).field, 'accountId');
});

test('learned categories share multilingual concepts and chosen categories override suggestions', () => {
  const intent = shorthandIntent('早餐5', context);
  assert.equal(prepareHelperEntries(intent, { ...context, categoryRules: { 'expense:breakfast': 'food' } }).rows[0].categoryId, 'food');
  intent.entries[0].chosenCategoryId = 'coffee';
  assert.equal(prepareHelperEntries(intent, { ...context, categoryRules: { 'expense:breakfast': 'food' } }).rows[0].categoryId, 'coffee');
});

test('stale categories ask for a current choice and empty active accounts cannot prepare a record', () => {
  const intent = { entries: [{ type: 'expense', title: 'Lunch', amount: 8, categoryId: 'removed-category' }] };
  const question = prepareHelperEntries(intent, { ...context, categoryRules: { 'expense:lunch': 'removed-rule' } });
  assert.equal(question.field, 'chosenCategoryId');
  assert.deepEqual(question.choices, categories.expense);
  assert.throws(() => prepareHelperEntries(intent, { ...context, assets: [] }), /eligible account/);
  assert.throws(() => prepareHelperEntries(intent, { ...context, assets: assets.map(asset => ({ ...asset, archived: true })) }), /eligible account/);
  assert.throws(() => prepareHelperEntries(intent, { ...context, categories: { expense: [], income: [] } }), /category first/);
  const zeroBalance = { ...context, assets: assets.map(asset => ({ ...asset, balance: 0 })) };
  assert.equal(prepareHelperEntries(shorthandIntent('Lunch 8', zeroBalance), zeroBalance).rows[0].amount, -8);
});

test('a transfer asks for an explicit source and then a distinct destination before preparing the batch', () => {
  const intent = { kind: 'record', language: 'en', entries: [
    { type: 'expense', title: 'Lunch', amount: 8, categoryId: 'food' },
    { type: 'transfer', title: 'Wallet top-up', amount: 20 },
  ] };
  const question = prepareHelperEntries(intent, context);
  assert.equal(question.index, 1);
  assert.equal(question.field, 'accountId');
  assert.deepEqual(question.choices.map(item => item.id), [1, 2]);
  assert.equal(question.rows, undefined);
  assert.equal(question.question, 'From which account?');
  assert.deepEqual([question.draft.title, question.draft.amount, question.draft.assetName, question.draft.toAssetName],
    ['Wallet top-up', 20, undefined, undefined]);
  intent.entries[1].accountId = 1;
  const destination = prepareHelperEntries(intent, context);
  assert.equal(destination.field, 'toAccountId');
  assert.deepEqual(destination.choices.map(item => item.id), [2]);
  assert.deepEqual([destination.draft.assetName, destination.draft.toAssetName], ['Cash', undefined]);
  intent.entries[1].toAccountId = 2;
  const ready = prepareHelperEntries(intent, context);
  assert.equal(ready.rows.length, 2);
  assert.deepEqual([ready.rows[1].assetId, ready.rows[1].toAssetId, ready.rows[1].subType], [1, 2, 'internal']);
  intent.entries[1].toAccountId = 1;
  const sameAccount = prepareHelperEntries(intent, context);
  assert.equal(sameAccount.field, 'accountId');
  assert.deepEqual(sameAccount.choices.map(item => item.id), [2]);
});

test('a later reimbursement through today reduces an earlier period, while future records are ignored', () => {
  const original = expense(1, 30, '2026-10-20', 'food', { reimbursable: true });
  const report = spendingReview({ categories, now, period: 'last_month', transactions: [
    original,
    { id: 2, type: 'income', amount: 12, date: '2026-11-05', reimbursementFor: 1 },
    { id: 3, type: 'income', amount: 200, date: '2026-11-19', reimbursementFor: 1 },
    expense(4, 500, '2026-11-19'),
  ] });
  assert.deepEqual(report.records.map(item => item.id), [1]);
  assert.match(report.summary, /RM 18\.00/);
  assert.doesNotMatch(report.summary, /RM 500\.00/);
});

test('invalid amounts and dates are rejected before any entries can be saved', () => {
  const entry = { type: 'expense', title: 'Lunch', amount: 5, categoryId: 'food' };
  for (const change of [{ amount: 0 }, { amount: -1 }, { amount: 1.001 }, { amount: NaN }, { date: '2026-11-31' }]) {
    assert.throws(() => prepareHelperEntries({ entries: [entry, { ...entry, ...change }] }, context));
  }
});

test('monthly spending compares equal elapsed periods, names the driver and gives a budget allowance', () => {
  const current = expense(1, 180, '2026-11-18');
  const report = spendingReview({ categories, now, period: 'month', monthlyBudgets: { '2026-11': 300 }, transactions: [
    current, expense(2, 90, '2026-10-18'), expense(3, 900, '2026-10-19'), expense(4, 900, '2026-11-19'),
    { id: 5, type: 'transfer', amount: 500, date: '2026-11-18' },
  ] });
  assert.equal(report.range, '2026-11-01 – 2026-11-18');
  assert.deepEqual(report.records, [current]);
  assert.match(report.summary, /RM 180\.00.*RM 90\.00/);
  assert.match(report.summary, /largest increase was Food & drinks, up RM 90\.00/);
  assert.match(report.summary, /RM 120\.00.*remains/);
  assert.match(report.suggestion, /RM 10\.00 per day/);
  assert.equal(report.headline, 'You spent RM 90.00 more than the same days last month.');
  assert.deepEqual(report.compared, [{ label: 'This month so far', amount: 180 }, { label: 'Same days last month', amount: 90 }]);
  assert.deepEqual(report.rises, [{ name: 'Food & drinks', amount: 90 }]);
  assert.match(report.notes.join(' '), /RM 120\.00.*remains/);
});

test('an answer says so when spending fell, stayed level or has nothing before it', () => {
  const answer = (current, before) => spendingReview({ categories, now, period: 'month', transactions: [
    ...(current ? [expense(1, current, '2026-11-18')] : []), ...(before ? [expense(2, before, '2026-10-18')] : [])] });
  const less = answer(60, 90);
  assert.equal(less.headline, 'You spent RM 30.00 less than the same days last month.');
  assert.deepEqual(less.rises, []);
  assert.equal(answer(90, 90).headline, 'You spent the same as the same days last month.');
  const first = answer(60, 0);
  assert.equal(first.headline, 'You spent RM 60.00 in 1 payment. There is nothing earlier to compare it with.');
  assert.deepEqual([first.compared, first.rises], [[], []]);
  assert.equal(first.suggestion, 'Food & drinks was one payment of RM 60.00. Decide whether you need it again next time.');
  const none = answer(0, 0);
  assert.deepEqual([none.headline, none.compared, none.notes], [none.summary, [], []]);
});

test('days and ranges are written the way a person writes them', () => {
  assert.equal(helperDay('2026-11-18', 'en', now), 'Today');
  assert.equal(helperDay('2026-11-17', 'ms', now), 'Semalam');
  assert.match(helperDay('2026-11-09', 'en', now), /^Mon,? 9 Nov$/);
  assert.equal(helperRange('2026-11-01 – 2026-11-18', 'en'), '1 – 18 Nov');
  assert.equal(helperRange('2026-11-30 – 2026-12-06', 'en'), '30 Nov – 6 Dec');
  assert.equal(helperRange('2026-11-01 – 2026-11-01', 'en'), '1 Nov');
  assert.equal(helperRange('2026-11-01 – 2026-11-18', 'zh'), '11月1日 – 11月18日');
});

test('weekly dining includes meals and coffee, excludes groceries, and compares the same weekdays', () => {
  const meal = expense(1, 20, '2026-11-16');
  const coffee = expense(2, 5, '2026-11-18', 'coffee');
  const report = spendingReview({ categories, now, period: 'week', topic: 'dining', transactions: [
    meal, coffee, expense(3, 100, '2026-11-18', 'groceries'), expense(4, 10, '2026-11-18', 'travel'),
    expense(5, 10, '2026-11-09'), expense(6, 1000, '2026-11-12'), expense(7, 1000, '2026-11-19'),
  ] });
  assert.equal(report.title, 'Eating out');
  assert.equal(report.range, '2026-11-16 – 2026-11-18');
  assert.deepEqual(report.records, [meal, coffee]);
  assert.match(report.summary, /RM 25\.00.*RM 10\.00/);
  assert.match(report.summary, /rose RM 15\.00/);
});

test('completed weekly and monthly reports use the whole preceding period and net repayments', () => {
  const transactions = [expense(1, 30, '2026-11-15', 'food', { reimbursable: true }),
    { id: 2, type: 'income', amount: 10, date: '2026-11-15', reimbursementFor: 1 },
    expense(3, 50, '2026-10-31'), expense(4, 999, '2026-11-16')];
  const weekly = spendingReview({ categories, now, transactions, period: 'last_week' });
  assert.equal(weekly.range, '2026-11-09 – 2026-11-15');
  assert.match(weekly.summary, /RM 20\.00/);
  assert.deepEqual(weekly.records.map(item => item.id), [1]);
  const monthly = spendingReview({ categories, now, transactions, period: 'last_month', language: 'zh' });
  assert.equal(monthly.range, '2026-10-01 – 2026-10-31');
  assert.equal(monthly.title, '每月支出');
  assert.match(monthly.summary, /RM 50\.00/);
  assert.deepEqual(monthly.records.map(item => item.id), [3]);
});
