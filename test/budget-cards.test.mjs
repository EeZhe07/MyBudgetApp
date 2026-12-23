import assert from 'node:assert/strict';
import test from 'node:test';
import { cardPayment, cardReminders, cardsDue, dueText, lastPaidFrom, lastStatementDay, paymentDay } from '../lib/budget-cards.js';
import { readBackup } from '../lib/budget-store.js';

const settings = { statementDay: 10, dueDay: 30, reminderDays: 3 };
let nextId = 1;
const spend = (day, amount) => ({ id: nextId++, type: 'expense', title: 'Shop', amount: -amount, date: day, assetId: 2, categoryId: 'food' });
const pay = (day, amount, from = 1) => ({ id: nextId++, type: 'transfer', subType: 'internal', title: 'Card', amount, date: day, assetId: from, toAssetId: 2 });
// The balance always matches the records, as it does in the app.
const cardWith = (entries, fields = {}) => ({ id: 2, name: 'Visa', accountType: 'liability', card: settings,
  balance: entries.reduce((sum, entry) => sum + (entry.toAssetId === 2 ? entry.amount : entry.assetId === 2 ? -Math.abs(entry.amount) : 0), 0), ...fields });
const at = (entries, today, fields) => cardPayment(cardWith(entries, fields), entries, today);

test('statement and due days follow the calendar', () => {
  assert.equal(lastStatementDay(10, '2026-12-11'), '2026-12-10');
  assert.equal(lastStatementDay(10, '2026-12-10'), '2026-11-10', 'the statement day has not ended yet');
  assert.equal(lastStatementDay(20, '2027-01-05'), '2026-12-20');
  assert.equal(lastStatementDay(31, '2027-03-01'), '2027-02-28');
  assert.equal(lastStatementDay(31, '2028-03-05'), '2028-02-29');
  assert.equal(paymentDay({ statementDay: 10, dueDay: 30 }, '2026-12-10'), '2026-12-30');
  assert.equal(paymentDay({ statementDay: 10, dueDay: 30 }, '2027-02-10'), '2027-02-28');
  assert.equal(paymentDay({ statementDay: 25, dueDay: 14 }, '2026-12-25'), '2027-01-14');
  assert.equal(paymentDay({ statementDay: 31, dueDay: 20 }, '2027-02-28'), '2027-03-20');
});

test('a payment is always due after its statement', () => {
  const card = { statementDay: 30, dueDay: 31 };
  assert.equal(paymentDay(card, '2027-01-30'), '2027-01-31');
  assert.equal(paymentDay(card, '2027-02-28'), '2027-03-31', 'both days fall on 28 February');
  assert.equal(paymentDay(card, '2028-02-29'), '2028-03-31');
  assert.equal(paymentDay(card, '2027-04-30'), '2027-05-31');
  assert.equal(paymentDay({ statementDay: 29, dueDay: 30 }, '2027-02-28'), '2027-03-30');
  for (let statementDay = 1; statementDay <= 31; statementDay++) {
    for (let dueDay = 1; dueDay <= 31; dueDay++) {
      for (let month = 1; month <= 12; month++) {
        const statement = lastStatementDay(statementDay, new Date(Date.UTC(2027, month, 1)).toISOString().slice(0, 10));
        const due = paymentDay({ statementDay, dueDay }, statement);
        assert.ok(due > statement, `statement ${statementDay}, due ${dueDay}: ${due} is not after ${statement}`);
      }
    }
  }
});

test('the same day number for both means due the following month', () => {
  const card = { statementDay: 10, dueDay: 10, reminderDays: 3 };
  assert.equal(paymentDay(card, '2026-12-10'), '2027-01-10');
  assert.equal(paymentDay({ statementDay: 31, dueDay: 31 }, '2027-01-31'), '2027-02-28');
  assert.equal(paymentDay({ statementDay: 31, dueDay: 31 }, '2027-02-28'), '2027-03-31');
  const entries = [spend('2026-12-01', 100)];
  const last = at(entries, '2027-01-10', { card });
  assert.deepEqual([last.statement, last.due, last.daysLeft, last.remaining], ['2026-12-10', '2027-01-10', 0, 100]);
  assert.equal(at(entries, '2027-01-11', { card }).due, '2027-02-10');
});

test('the amount is what was owed when the statement closed, less what was paid since', () => {
  const entries = [spend('2026-12-01', 300), spend('2026-12-10', 200.5), spend('2026-12-12', 80)];
  const before = at(entries, '2026-12-15');
  assert.deepEqual([before.statement, before.due, before.amount, before.paid, before.remaining, before.daysLeft, before.nextStatement],
    ['2026-12-10', '2026-12-30', 500.5, 0, 500.5, 15, '2027-01-10']);
  const part = [...entries, pay('2026-12-14', 200.2)];
  assert.deepEqual([at(part, '2026-12-15').amount, at(part, '2026-12-15').remaining], [500.5, 300.3]);
  const full = [...part, pay('2026-12-15', 300.3)];
  assert.equal(at(full, '2026-12-15').remaining, 0, 'new purchases belong to the next statement');
  assert.equal(at(full, '2027-01-11').remaining, 80);
  const over = [...entries, pay('2026-12-15', 900)];
  assert.equal(at(over, '2026-12-15').remaining, 0);
});

test('only money moved to the card by today counts as paid', () => {
  const entries = [spend('2026-12-01', 100)];
  const refund = { id: 'r', type: 'income', title: 'Refund', amount: 40, date: '2026-12-12', assetId: 2, categoryId: 'other' };
  const advance = { ...pay('2026-12-12', 40), assetId: 2, toAssetId: 1 };
  const adjustment = { id: 'a', type: 'transfer', subType: 'adjustment', amount: 40, date: '2026-12-12', assetId: 2 };
  for (const entry of [refund, advance, adjustment, pay('2026-12-20', 100), pay('2026-12-09', 0)]) {
    const all = [...entries, entry];
    const balance = -100 + (entry === refund || entry === adjustment ? 40 : entry === advance ? -40 : entry.amount);
    assert.equal(cardPayment(cardWith([], { balance }), all, '2026-12-15').remaining, 100, entry.id);
  }
});

test('a statement amount you enter replaces the records for that statement only', () => {
  const entries = [spend('2026-12-01', 100), pay('2026-12-12', 50)];
  const card = { ...settings, statement: { day: '2026-12-10', amount: 120 } };
  const now = at(entries, '2026-12-15', { card });
  assert.deepEqual([now.calculated, now.amount, now.corrected, now.remaining], [100, 120, true, 70]);
  const later = at(entries, '2027-01-15', { card });
  assert.deepEqual([later.corrected, later.amount], [false, 50]);
});

test('an account added after the statement asks for the amount instead of guessing', () => {
  const opened = { openingDate: '2026-12-14', balance: -500 };
  const opening = { id: 'o', type: 'transfer', subType: 'opening', amount: -500, date: '2026-12-14', assetId: 2 };
  const unknown = cardPayment(cardWith([], opened), [opening], '2026-12-25');
  assert.deepEqual([unknown.amount, unknown.remaining], [null, null]);
  const entered = cardPayment(cardWith([], { ...opened, card: { ...settings, statement: { day: '2026-12-10', amount: 400 } } }), [opening], '2026-12-25');
  assert.equal(entered.remaining, 400);
  assert.equal(cardPayment(cardWith([], opened), [opening], '2027-01-11').amount, 500);
});

test('Home shows cards that are due soon or late', () => {
  const entries = [spend('2026-12-01', 100)];
  const shown = (today, all = entries, fields) => cardsDue([cardWith(all, fields)], all, today).map(item => item.remaining);
  assert.deepEqual(shown('2026-12-22'), []);
  assert.deepEqual(shown('2026-12-23'), [100]);
  assert.deepEqual(shown('2027-01-05'), [100], 'late');
  assert.deepEqual(shown('2026-12-28', [...entries, pay('2026-12-27', 100)]), []);
  assert.deepEqual(shown('2026-12-28', entries, { archived: true }), []);
  assert.deepEqual(shown('2026-12-28', entries, { card: undefined }), []);
  assert.deepEqual(shown('2026-12-28', entries, { openingDate: '2026-12-20' }), [null]);
  assert.deepEqual(shown('2027-01-02', entries, { openingDate: '2026-12-20' }), [null], 'late, even without an amount');
  for (const day of ['2026-12-28', '2027-01-02']) {
    assert.deepEqual(shown(day, [...entries, pay('2026-12-27', 5)], { openingDate: '2026-12-20' }), [], 'something was paid');
  }
  const text = today => dueText(at(entries, today));
  assert.deepEqual(['2026-12-20', '2026-12-29', '2026-12-30', '2026-12-31'].map(text), ['due 30 Dec', 'due tomorrow', 'due today', 'was due 30 Dec']);
});

test('reminders stop for a paid statement and carry on for the next ones', () => {
  const entries = [spend('2026-12-01', 1234.5)];
  const now = new Date(2026, 11, 15, 12);
  const remind = (all, when = now, fields) => cardReminders([cardWith(all, fields)], all, when);
  const open = remind(entries);
  assert.deepEqual(open.map(item => item.date), [new Date(2026, 11, 27, 9), new Date(2027, 0, 27, 9), new Date(2027, 1, 25, 9)]);
  assert.deepEqual([open[0].title, open[0].route], ['Visa', 'account:2']);
  assert.match(open[0].body, /^RM 1,234\.50 is due 30 Dec 2026\.$/);
  assert.match(open[1].body, /^Your payment is due 30 Jan 2027\.$/);
  assert.equal(remind([...entries, pay('2026-12-14', 1234.5)]).length, 2);
  assert.equal(remind(entries, new Date(2026, 11, 28)).length, 2, 'a time that has passed is not scheduled');
  assert.equal(remind(entries, now, { card: { ...settings, reminderDays: null } }).length, 0);
  assert.equal(remind(entries, now, { archived: true }).length, 0);
});

test('every card gets its reminders, however many there are', () => {
  const now = new Date(2026, 11, 15, 12);
  const cards = Array.from({ length: 8 }, (_, index) => ({ id: index + 10, name: 'Card ' + index, accountType: 'liability', balance: -100, card: settings }));
  const reminders = cardReminders(cards, [], now);
  assert.equal(reminders.length, 24);
  for (const card of cards) assert.equal(reminders.filter(item => item.route === 'account:' + card.id).length, 3, card.name);
  assert.equal(new Set(reminders.map(item => item.identifier)).size, 24);
});

test('two statements due on the same day share one reminder', () => {
  const card = { statementDay: 30, dueDay: 31, reminderDays: 3 };
  const entries = [spend('2027-02-10', 80)];
  const when = new Date(2027, 2, 5, 12);
  const remind = all => cardReminders([cardWith(all, { card })], all, when);
  const open = remind(entries);
  assert.deepEqual(open.map(item => item.date), [new Date(2027, 2, 28, 9), new Date(2027, 4, 28, 9)]);
  assert.match(open[0].body, /^RM 80\.00 is due 31 Mar 2027\.$/);
  const paid = remind([...entries, pay('2027-03-04', 80)]);
  assert.match(paid[0].body, /^Your payment is due 31 Mar 2027\.$/, 'the 30 March statement is still to come');
});

test('Record payment starts with the account that last paid the card', () => {
  const accounts = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4, archived: true }];
  assert.equal(lastPaidFrom(2, [], accounts), null);
  assert.equal(lastPaidFrom(2, [pay('2026-10-01', 5, 1), pay('2026-12-01', 5, 4), pay('2026-11-01', 5, 3)], accounts), 3);
});

test('backups keep card dates and refuse impossible ones', () => {
  const read = card => readBackup(JSON.stringify({ format: 'MyBudgetApp', version: 5, data: {
    transactions: [], assets: [{ id: 2, name: 'Visa', balance: 0, ...(card && { card }) }], goals: [],
    categories: { expense: [], income: [] }, monthlyBudgets: {}, categoryBudgets: {}, recurringRules: [], lastAsset: null } })).assets[0].card;
  assert.equal(read(undefined), undefined);
  const full = { ...settings, statement: { day: '2026-12-10', amount: 0 } };
  assert.deepEqual(read(full), full);
  assert.equal(read({ ...settings, dueDay: settings.statementDay }).dueDay, settings.statementDay);
  for (const bad of [{ statementDay: 0 }, { dueDay: 32 }, { reminderDays: 2 }, { statementDay: 1.5 },
    { statement: { day: '10 Dec', amount: 1 } }, { statement: { day: '2026-12-10', amount: -1 } }, { statement: { day: '2026-12-10', amount: null } }]) {
    assert.throws(() => read({ ...settings, ...bad }), /assets/, JSON.stringify(bad));
  }
});
