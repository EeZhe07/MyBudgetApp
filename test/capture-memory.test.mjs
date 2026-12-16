import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBudgetStore } from '../lib/budget-store.js';
import { buildCaptureMemory, findLedgerDuplicate, merchantKey, merchantMatch, ownNameKeys, sentMoneyUseFor, suggestForDraft } from '../lib/capture-memory.js';

const categories = {
  expense: [{ id: 'food', name: 'Food' }, { id: 'transport', name: 'Transport' }, { id: 'other', name: 'Other' }],
  income: [{ id: 'salary', name: 'Salary' }],
};
const assets = [{ id: 1, name: 'HLB' }, { id: 2, name: 'TNG' }, { id: 3, name: 'Old card', archived: true }];
const day = new Date(2026, 11, 9, 12, 30);

test('merchant names are compared without case, accents, branch numbers or company suffixes', () => {
  assert.equal(merchantKey('DEMO CAFÉ SS15'), 'demo cafe');
  assert.equal(merchantKey('Demo Cafe Sdn. Bhd.'), 'demo cafe');
  assert.equal(merchantKey("McDonald's (Bangsar)"), 'mcdonalds bangsar');
  assert.equal(merchantKey(null), '');
  assert.equal(merchantMatch('demo cafe', 'demo cafe'), 100);
  assert.ok(merchantMatch('mcdonalds bangsar', 'mcdonalds pj') > 0);
  assert.equal(merchantMatch('grab food', 'grab car'), 0);
  assert.equal(merchantMatch('demo cafe', 'other cafe'), 0);
});

test('a captured payment is pre-filled from the last choice for that merchant and app', () => {
  const transactions = [
    { id: 1, type: 'expense', merchant: 'DEMO CAFE SS15', categoryId: 'other', assetId: 2, date: '2026-11-01T04:00:00Z',
      source: 'tng', paymentDraftId: 'a' },
    { id: 2, type: 'expense', merchant: 'Demo Cafe', categoryId: 'food', assetId: 2, date: '2026-12-01T04:00:00Z',
      source: 'tng', paymentDraftId: 'b' },
    { id: 3, type: 'expense', merchant: 'Shell Bangsar', categoryId: 'transport', assetId: 1, date: '2026-12-02T04:00:00Z' },
    { id: 4, type: 'transfer', merchant: 'Demo Cafe', categoryId: 'transfer', assetId: 1, date: '2026-12-03T04:00:00Z' },
  ];
  const memory = buildCaptureMemory(transactions);
  const draft = { id: 'c', source: 'tng', type: 'expense', merchant: 'DEMO CAFE SS2', amountSen: 800, postedAt: day.getTime() };
  const suggestion = suggestForDraft(draft, memory, { assets, categories });
  assert.equal(suggestion.category.id, 'food');
  assert.equal(suggestion.account.id, 2);
  assert.ok(suggestion.rememberedCategory && suggestion.rememberedAccount);

  const unknown = suggestForDraft({ ...draft, merchant: 'New Place', source: 'bsn' }, memory, { assets, categories });
  assert.deepEqual(unknown, { category: null, account: null, rememberedCategory: false, rememberedAccount: false });
  const income = suggestForDraft({ ...draft, type: 'income' }, memory, { assets, categories });
  assert.equal(income.category, null);
});

test('an archived account or a deleted category is never suggested', () => {
  const memory = buildCaptureMemory([{ id: 1, type: 'expense', merchant: 'Demo Cafe', categoryId: 'gone', assetId: 3,
    date: '2026-12-01T04:00:00Z', source: 'hlb', paymentDraftId: 'a' }]);
  const suggestion = suggestForDraft({ source: 'hlb', type: 'expense', merchant: 'Demo Cafe' }, memory, { assets, categories });
  assert.equal(suggestion.category, null);
  assert.equal(suggestion.account, null);
});

test('a payment you already typed in on the same day is flagged as a likely duplicate', () => {
  const typed = { id: 7, type: 'expense', amount: -8, assetId: 2, date: new Date(2026, 11, 9, 9).toISOString(), title: 'Lunch' };
  const captured = { id: 8, type: 'expense', amount: -8, assetId: 2, date: day.toISOString(), paymentDraftId: 'x' };
  const draft = { id: 'd', source: 'tng', type: 'expense', amountSen: 800, postedAt: day.getTime() };
  assert.equal(findLedgerDuplicate(draft, [captured, typed], 2), typed);
  assert.equal(findLedgerDuplicate(draft, [captured, typed], 1), null);
  assert.equal(findLedgerDuplicate(draft, [typed]), typed);
  assert.equal(findLedgerDuplicate({ ...draft, amountSen: 801 }, [typed]), null);
  assert.equal(findLedgerDuplicate({ ...draft, postedAt: day.getTime() + 86400000 }, [typed]), null);
  assert.equal(findLedgerDuplicate({ ...draft, type: 'transfer' }, [typed]), null);
  const deposit = { ...typed, id: 9, subType: 'goal_deposit' };
  assert.equal(findLedgerDuplicate(draft, [deposit]), null, 'a goal deposit is not the purchase');
});

function fixture() {
  const sql = new DatabaseSync(':memory:');
  const db = {
    execAsync: statement => sql.exec(statement),
    runAsync: (statement, ...params) => sql.prepare(statement).run(...params),
    getFirstAsync: (statement, ...params) => sql.prepare(statement).get(...params),
    getAllAsync: (statement, ...params) => sql.prepare(statement).all(...params),
    closeAsync: () => {},
    async withExclusiveTransactionAsync(operation) {
      sql.exec('BEGIN');
      try {
        await operation(db);
        sql.exec('COMMIT');
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, sql };
}

test('linking an alert to a typed-in payment keeps the record and balances and closes the alert', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  const typed = { id: 7, type: 'expense', amount: -8, assetId: 2, date: day.toISOString(), title: 'Lunch', categoryId: 'food' };
  await store.restore({ transactions: [typed], assets: [{ id: 2, name: 'TNG', balance: 42 }], goals: [], categories,
    monthlyBudgets: {}, lastAsset: 2 });
  const draft = { id: 'cap-1', source: 'tng', type: 'expense', amountSen: 800, merchant: 'DEMO CAFE', postedAt: day.getTime() };
  await store.importDrafts([draft]);

  assert.equal(await store.linkDraftToTransaction('cap-1', 999), null);
  await store.importDrafts([{ ...draft, id: 'cap-2', amountSen: 900 }]);
  assert.equal(await store.linkDraftToTransaction('cap-2', 7), null, 'a different amount is not linked');
  await store.importDrafts([{ ...draft, id: 'cap-3', postedAt: day.getTime() + 86400000 }]);
  assert.equal(await store.linkDraftToTransaction('cap-3', 7), null, 'a record from another day is not linked');
  assert.equal(await store.linkDraftToTransaction('cap-1', 7, 3), null, 'a record in another account is not linked');
  await store.dismissDraft('cap-3');

  const linked = await store.linkDraftToTransaction('cap-1', 7);
  assert.equal(linked.paymentDraftId, 'cap-1');
  assert.equal(linked.merchant, 'DEMO CAFE');
  assert.equal(linked.source, 'tng');
  assert.equal(linked.title, 'Lunch');
  const saved = await store.read();
  assert.equal(saved.transactions.length, 1);
  assert.equal(saved.transactions[0].paymentDraftId, 'cap-1');
  assert.equal(saved.assets[0].balance, 42);
  assert.deepEqual((await store.pendingDrafts()).map(item => item.id), ['cap-2']);
  assert.equal(await store.linkDraftToTransaction('cap-2', 7), null, 'a linked record is not linked twice');
  sql.close();
});

test('a transfer alert marked as a payment links to a typed-in expense', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  const typed = { id: 7, type: 'expense', amount: -18, assetId: 2, date: day.toISOString(), title: 'Dinner share', categoryId: 'food' };
  await store.restore({ transactions: [typed], assets: [{ id: 2, name: 'TNG', balance: 42 }], goals: [], categories,
    monthlyBudgets: {}, lastAsset: 2 });
  await store.importDrafts([{ id: 'sent-1', source: 'tng', type: 'transfer', amountSen: 1800, merchant: 'TEST RECIPIENT', postedAt: day.getTime() }]);
  assert.equal(await store.linkDraftToTransaction('sent-1', 7), null, 'a transfer alert alone is not an expense');
  const linked = await store.linkDraftToTransaction('sent-1', 7, null, undefined, true);
  assert.equal(linked.paymentDraftId, 'sent-1');
  assert.equal(linked.merchant, 'TEST RECIPIENT');
  assert.equal((await store.read()).assets[0].balance, 42);
  sql.close();
});

test('an outgoing transfer to someone else is a payment, and one to your own name stays a transfer', () => {
  const own = ownNameKeys('TAY EE ZHE, Ee Zhe Tay');
  assert.deepEqual(own, ['ee tay zhe']);
  const sent = merchant => ({ id: 'a', type: 'transfer', merchant, source: 'tng', amountSen: 1800, postedAt: day.getTime() });
  assert.equal(sentMoneyUseFor(sent('TAY EE ZHE'), own), 'transfer');
  assert.equal(sentMoneyUseFor(sent('Tay Ee-Zhe'), own), 'transfer');
  assert.equal(sentMoneyUseFor(sent('TEST RECIPIENT'), own), 'expense');
  // Without a recipient or your name the alert still asks, unless you chose on the card.
  assert.equal(sentMoneyUseFor(sent(null), own), null);
  assert.equal(sentMoneyUseFor(sent('TEST RECIPIENT'), []), null);
  assert.equal(sentMoneyUseFor(sent(null), own, 'expense'), 'expense');
  assert.equal(sentMoneyUseFor(sent('TEST RECIPIENT'), own, 'transfer'), 'transfer');
  // Only outgoing transfer alerts are sorted this way.
  assert.equal(sentMoneyUseFor({ ...sent('TEST RECIPIENT'), type: 'incoming_transfer' }, own), null);
  assert.equal(sentMoneyUseFor({ ...sent('TEST RECIPIENT'), type: 'expense' }, own, 'transfer'), null);
  assert.deepEqual(ownNameKeys(' , '), []);
});
