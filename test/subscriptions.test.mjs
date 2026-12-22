import assert from 'node:assert/strict';
import test from 'node:test';
import { awaitingPayment, nextRecurringDay, postDueRules, upcomingReminders } from '../lib/budget-recurring.js';
import { findLedgerDuplicate, uncertainDuplicate } from '../lib/capture-memory.js';
import { readBackup } from '../lib/budget-store.js';
import { createIgnoredList, findSubscriptions } from '../lib/budget-subscriptions.js';

const categories = { expense: [{ id: 'fun', name: 'Fun' }, { id: 'housing', name: 'Housing' }], income: [] };
const assets = [{ id: 1, name: 'Bank', balance: 100 }, { id: 2, name: 'TNG', balance: 0 }];
const spotify = { id: 'r', type: 'expense', title: 'Spotify', amount: 15.9, assetId: 1, categoryId: 'fun',
  frequency: 'monthly', startDay: '2026-12-05', nextDay: '2026-12-05', time: '09:00', reminderDays: null };
let nextId = 100;
const paid = (day, fields = {}) => ({ id: nextId++, type: 'expense', title: 'Spotify', amount: -15.9, date: day, assetId: 1,
  assetName: 'Bank', categoryId: 'fun', ...fields });
const post = (rule, transactions, now = new Date(2026, 11, 5, 12)) =>
  postDueRules({ recurringRules: [rule], assets, transactions, categories }, now);

test('a schedule links a payment already in the ledger instead of recording it again', () => {
  for (const day of ['2026-12-02', '2026-12-05', '2026-12-08']) {
    const entry = paid(day, { merchant: 'SPOTIFY AB', title: 'Music', paymentDraftId: 'a', source: 'tng' });
    const result = post(spotify, [entry], new Date(2026, 11, 9));
    assert.deepEqual(result.transactions, [{ ...entry, recurringRuleId: 'r' }], day);
    assert.equal(result.assets, assets, 'balances do not change');
    assert.equal(result.recurringRules[0].nextDay, '2027-01-05');
    assert.equal(postDueRules({ ...result, categories }, new Date(2026, 11, 9)), null);
  }
});

test('a schedule still records when nothing in the ledger is clearly the same payment', () => {
  const others = [
    paid('2026-12-01'), paid('2026-12-05', { amount: -17.9 }), paid('2026-12-05', { assetId: 2 }),
    paid('2026-12-05', { title: 'Lunch' }), paid('2026-12-05', { type: 'income', amount: 15.9 }),
    paid('2026-12-05', { recurringRuleId: 'other' }),
  ];
  for (const entry of others) assert.equal(post(spotify, [entry]).transactions.length, 2);
  // A record without a note is titled with its category, so its name proves nothing.
  const rent = { ...spotify, title: 'Housing', categoryId: 'housing' };
  assert.equal(post(rent, [paid('2026-12-05', { title: 'Housing', categoryId: 'housing' })]).transactions.length, 2);
});

test('one payment covers one due date, and linked merchants are remembered', () => {
  const twice = postDueRules({ recurringRules: [spotify, { ...spotify, id: 's' }], assets, categories,
    transactions: [paid('2026-12-05')] }, new Date(2026, 11, 5, 12));
  assert.equal(twice.transactions.length, 2);
  const bill = { ...spotify, title: 'Phone bill' };
  const history = [paid('2026-12-05', { title: 'DIGI BILLING', merchant: 'DIGI BILLING' }),
    paid('2026-11-05', { title: 'DIGI BILLING', merchant: 'DIGI BILLING', recurringRuleId: 'r' })];
  assert.equal(post(bill, history).transactions.length, 2);
  assert.equal(post({ ...bill, merchant: 'DIGI BILLING' }, history.slice(0, 1)).transactions.length, 1);
});

test('a scheduled top-up links only the same move next to its due date', () => {
  const topup = { ...spotify, type: 'transfer', title: 'Reload', amount: 50, toAssetId: 2, categoryId: 'transfer' };
  const move = (day, toAssetId = 2) => paid(day, { type: 'transfer', subType: 'internal', amount: 50, toAssetId, title: 'Transfer' });
  assert.equal(post(topup, [move('2026-12-04')]).transactions.length, 1);
  assert.equal(post(topup, [move('2026-12-03')]).transactions.length, 2);
  assert.equal(post(topup, [move('2026-12-05', 3)]).transactions.length, 2);
});

test('an alert that arrives after the schedule recorded it is flagged for a few days', () => {
  const { transactions } = post(spotify, []);
  const alert = (day, amountSen = 1590) => ({ type: 'expense', amountSen, postedAt: new Date(2026, 11, day, 20).getTime() });
  assert.equal(findLedgerDuplicate(alert(2), transactions, 1), transactions[0]);
  assert.equal(findLedgerDuplicate(alert(8), transactions, 1), transactions[0]);
  assert.equal(findLedgerDuplicate(alert(9), transactions, 1), null);
  assert.equal(findLedgerDuplicate(alert(6, 1690), transactions, 1), null);
  const typed = paid('2026-12-06');
  assert.equal(findLedgerDuplicate(alert(6), [...transactions, typed], 1), typed, 'the same day comes first');
});

test('a waiting schedule records nothing, then moves on when the bill is in the ledger', () => {
  const bill = { ...spotify, title: 'Electricity', autoRecord: false };
  assert.equal(post(bill, []), null);
  assert.equal(awaitingPayment(bill, new Date(2026, 11, 5, 8)), false);
  assert.equal(awaitingPayment(bill, new Date(2026, 11, 20)), true);
  const late = paid('2026-12-20', { title: 'Electricity', amount: -88.4 });
  const result = post(bill, [late], new Date(2026, 11, 20, 12));
  assert.deepEqual(result.transactions, [{ ...late, recurringRuleId: 'r' }]);
  assert.equal(result.recurringRules[0].nextDay, '2027-01-05');
  // Never recorded: it gives way shortly before the next due date, still without recording anything.
  assert.equal(post(bill, [], new Date(2027, 0, 1, 12)), null);
  const skipped = post(bill, [], new Date(2027, 0, 2, 12));
  assert.deepEqual([skipped.transactions, skipped.recurringRules[0].nextDay], [[], '2027-01-05']);
  const rent = { ...bill, title: 'Housing', categoryId: 'housing' };
  assert.equal(post(rent, [paid('2026-12-05', { title: 'Housing', categoryId: 'housing' })]).recurringRules[0].nextDay, '2027-01-05');
});

test('yearly schedules keep 29 February and version 5 backups accept them', () => {
  assert.equal(nextRecurringDay('2026-12-05', 'yearly', '2026-12-05'), '2027-12-05');
  assert.equal(nextRecurringDay('2024-02-29', 'yearly', '2024-02-29'), '2025-02-28');
  assert.equal(nextRecurringDay('2027-02-28', 'yearly', '2024-02-29'), '2028-02-29');
  const yearly = { ...spotify, id: 5, frequency: 'yearly', autoRecord: false, merchant: 'SPOTIFY AB', reminderDays: 7 };
  assert.equal(upcomingReminders([yearly], assets, new Date(2026, 10, 1)).length, 2);
  const backup = rule => JSON.stringify({ format: 'MyBudgetApp', version: 5, data: { transactions: [], goals: [], categories,
    assets: [{ id: 1, name: 'Bank', balance: 0 }], monthlyBudgets: {}, categoryBudgets: {}, lastAsset: null, recurringRules: [rule] } });
  assert.deepEqual(readBackup(backup(yearly)).recurringRules, [yearly]);
  assert.throws(() => readBackup(backup({ ...yearly, frequency: 'daily' })), /Invalid budget data/);
  assert.throws(() => readBackup(backup({ ...yearly, autoRecord: 'no' })), /Invalid budget data/);
});

const now = new Date(2026, 11, 22, 12);
const find = (transactions, extra = {}) => findSubscriptions({ transactions, assets, categories, recurringRules: [], ...extra }, now);
const monthly = ['2026-10-06', '2026-11-05', '2026-12-05'];

test('three regular payments suggest a monthly schedule', () => {
  const [item, ...rest] = find(monthly.map(day => paid(day)));
  assert.equal(rest.length, 0);
  assert.deepEqual([item.title, item.amount, item.frequency, item.nextDay, item.startDay, item.varies, item.autoRecord, item.assetId],
    ['Spotify', 15.9, 'monthly', '2027-01-05', '2026-12-05', false, true, 1]);
  assert.equal(find(monthly.slice(1).map(day => paid(day))).length, 0, 'two are not enough');
  const alerts = find(monthly.map(day => paid(day, { paymentDraftId: 'x' + day, merchant: 'SPOTIFY AB' })));
  assert.equal(alerts[0].autoRecord, false, 'payments that arrive as alerts wait for the alert');
});

test('changing bills, yearly and weekly payments are recognised', () => {
  const [bill] = find(monthly.map((day, index) => paid(day, { title: 'TNB', amount: -[80, 95.5, 120][index] })));
  assert.deepEqual([bill.varies, bill.autoRecord, bill.amount, bill.reminderDays], [true, false, 120, 3]);
  const [year] = find([paid('2025-12-20'), paid('2026-12-20')]);
  assert.deepEqual([year.frequency, year.nextDay], ['yearly', '2027-12-20']);
  const weeks = ['2026-11-28', '2026-12-05', '2026-12-12', '2026-12-19'];
  assert.equal(find(weeks.map(day => paid(day)))[0].frequency, 'weekly');
  assert.equal(find(weeks.map((day, index) => paid(day, { amount: -10 - index }))).length, 0, 'weekly shopping is not a subscription');
});

test('ordinary spending, stopped payments and covered ones are not suggested', () => {
  const entries = monthly.map(day => paid(day));
  assert.equal(find(['2026-12-01', '2026-12-04', '2026-12-15', '2026-12-16'].map(day => paid(day))).length, 0);
  assert.equal(find(['2026-08-05', '2026-09-05', '2026-10-05'].map(day => paid(day))).length, 0, 'stopped');
  assert.equal(find(monthly.map(day => paid(day, { title: 'Fun' }))).length, 0, 'only a category name');
  assert.equal(find(monthly.map(day => paid(day, { type: 'income', amount: 15.9 }))).length, 0);
  assert.equal(find(entries, { assets: [{ ...assets[0], archived: true }] }).length, 0);
  assert.equal(find(entries, { recurringRules: [spotify] }).length, 0, 'already scheduled');
  assert.equal(find(entries, { ignored: [find(entries)[0].key] }).length, 0, 'marked not a subscription');
});

test('two plans at one shop are found among other purchases there', () => {
  const plans = monthly.flatMap(day => [paid(day, { title: 'Apple' }), paid(day, { title: 'Apple', amount: -4.9 })]);
  const entries = [...plans, paid('2026-12-10', { title: 'Apple', amount: -300 })];
  assert.deepEqual(find(entries).map(item => item.amount).sort((a, b) => a - b), [4.9, 15.9]);
  assert.deepEqual(find(entries, { recurringRules: [{ ...spotify, title: 'Apple' }] }).map(item => item.amount), [4.9]);
});

test('a second plan is suggested once the first one is scheduled', () => {
  const linked = monthly.map(day => paid(day, { title: 'Apple', recurringRuleId: 'r' }));
  const second = monthly.map(day => paid(day, { title: 'Apple', amount: -4.9 }));
  const apple = { ...spotify, title: 'Apple' };
  assert.deepEqual(find([...linked, ...second], { recurringRules: [apple] }).map(item => item.amount), [4.9]);
  assert.equal(find([...linked, ...second], { recurringRules: [{ ...apple, autoRecord: false }] }).length, 0, 'a waiting schedule takes any amount');
});

test('payments linked to a deleted schedule count again, but not what it recorded itself', () => {
  const linked = monthly.map(day => paid(day, { recurringRuleId: 'gone' }));
  assert.equal(find(linked).length, 1);
  assert.equal(find(linked, { recurringRules: [{ ...spotify, id: 'gone', title: 'Music' }] }).length, 0);
  assert.equal(find(linked.map(entry => ({ ...entry, id: 'recurring:gone:' + entry.date }))).length, 0);
  assert.equal(find(linked.map(entry => ({ ...entry, id: 'recurring:gone:' + entry.date, paymentDraftId: 'a' }))).length, 1);
});

test('month-end and leap-day payments keep their original day', () => {
  const on = (days, today) => findSubscriptions({ transactions: days.map(day => paid(day)), assets, categories }, today)[0];
  const february = on(['2026-12-31', '2027-01-31', '2027-02-28'], new Date(2027, 2, 5));
  assert.deepEqual([february.startDay, february.nextDay], ['2027-01-31', '2027-03-31']);
  const always28 = on(['2026-12-28', '2027-01-28', '2027-02-28'], new Date(2027, 2, 5));
  assert.deepEqual([always28.startDay, always28.nextDay], ['2027-02-28', '2027-03-28']);
  const leap = on(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28'], new Date(2027, 2, 5));
  assert.deepEqual([leap.startDay, leap.nextDay], ['2024-02-29', '2028-02-29']);
});

test('a suggestion uses the latest category for the merchant in any account', () => {
  const entries = [...monthly.map(day => paid(day)), paid('2026-12-20', { assetId: 2, categoryId: 'housing' })];
  const [item] = find(entries);
  assert.deepEqual([item.assetId, item.categoryId], [1, 'housing']);
});

test('a payment entered for a later date holds the schedule until then', () => {
  const later = paid('2026-12-07');
  assert.equal(post(spotify, [later]), null);
  const arrived = post(spotify, [later], new Date(2026, 11, 7, 12));
  assert.deepEqual(arrived.transactions, [{ ...later, recurringRuleId: 'r' }]);
  assert.equal(post(spotify, []).transactions.length, 1, 'removing it lets the schedule record the payment');
  const today = paid('2026-12-03');
  assert.equal(post(spotify, [later, today]).transactions.find(entry => entry.recurringRuleId === 'r').id, today.id);
});

test('an alert with another name than the scheduled record is a question, not a match', () => {
  const { transactions } = post(spotify, []);
  const alert = merchant => ({ type: 'expense', amountSen: 1590, merchant, postedAt: new Date(2026, 11, 6).getTime() });
  assert.equal(uncertainDuplicate(alert('SPOTIFY AB'), transactions[0]), false);
  assert.equal(uncertainDuplicate(alert('Demo Cafe'), transactions[0]), true);
  assert.equal(uncertainDuplicate(alert(null), transactions[0]), true);
  assert.equal(uncertainDuplicate(alert('Demo Cafe'), paid('2026-12-06')), false, 'records you typed in are unchanged');
  const other = { ...transactions[0], id: 'recurring:x:2026-12-06', title: 'Demo Cafe', date: '2026-12-08' };
  assert.equal(findLedgerDuplicate(alert('Demo Cafe'), [...transactions, other], 1), other, 'a matching name comes first');
});

test('dismissed suggestions survive quick taps, slow loading and storage errors', async () => {
  let stored = ['old'];
  let failing = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const list = createIgnoredList({ read: async () => { await gate; return stored; },
    write: async keys => { if (failing) throw new Error('full'); stored = keys; } });
  const loaded = list.load();
  const saves = [list.add('a'), list.add('b')];
  assert.deepEqual(list.keys(), ['a', 'b'], 'hidden straight away');
  release();
  await Promise.all(saves);
  assert.deepEqual([...stored].sort(), ['a', 'b', 'old']);
  assert.equal((await loaded).includes('a'), true);
  failing = true;
  await assert.rejects(list.add('c'), /full/);
  failing = false;
  await list.add('d');
  assert.deepEqual([...stored].sort(), ['a', 'b', 'c', 'd', 'old'], 'the next save includes the one that failed');

  let reads = 0;
  let written = null;
  const broken = createIgnoredList({ read: async () => { if (!reads++) throw new Error('busy'); return ['old']; }, write: async keys => { written = keys; } });
  await assert.rejects(broken.add('a'), /busy/);
  assert.equal(written, null, 'an unread list is not overwritten');
  assert.deepEqual((await broken.load()).sort(), ['a', 'old']);
});

test('a suggestion can be saved as a schedule and does not record the last payment twice', () => {
  const entries = monthly.map(day => paid(day));
  const [item] = find(entries);
  const rule = { ...spotify, title: item.title, merchant: item.merchant, amount: item.amount, startDay: item.startDay, nextDay: item.nextDay };
  assert.equal(post(rule, entries, now), null);
  assert.equal(post(rule, entries, new Date(2027, 0, 5, 12)).transactions.length, 4);
});

test('looking through a large ledger stays quick', () => {
  const many = Array.from({ length: 20000 }, (_, index) => paid(new Date(Date.UTC(2024, 0, 1 + index % 1080)).toISOString().slice(0, 10),
    { title: 'Shop ' + String.fromCharCode(97 + index % 26) + 'x' + String.fromCharCode(97 + index % 17) + 'y', amount: -(1 + index % 90) }));
  const started = performance.now();
  find(many, { recurringRules: Array.from({ length: 30 }, (_, id) => ({ ...spotify, id })) });
  assert.ok(performance.now() - started < 3000);
});
