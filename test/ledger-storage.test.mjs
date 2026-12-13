import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { applyLedgerChange, createBudgetStore, createLedgerLoader, readBackup } from '../lib/budget-store.js';
import { postDueRules } from '../lib/budget-recurring.js';

test('reload keeps data, revision and recovery date together when older loads finish late', async () => {
  let revision = 0;
  const pending = [];
  const loader = createLedgerLoader({
    async readSnapshot() { return { revision: ++revision, data: 'snapshot ' + revision }; },
    recoveryInfo() { return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
  });
  const events = [];
  const load = () => loader.load(snapshot => events.push(snapshot), error => events.push(error));
  const first = load(), second = load(), latest = load();
  pending[2].resolve('today');
  await latest;
  pending[0].resolve('yesterday');
  pending[1].reject(new Error('stale failure'));
  await Promise.all([first, second]);
  const beforeWrite = load();
  loader.invalidate();
  pending[3].resolve('earlier');
  await beforeWrite;
  assert.deepEqual(events, [{ revision: 3, data: 'snapshot 3', recoveryDate: 'today' }]);
  const failure = load();
  pending[4].reject(new Error('current failure'));
  await failure;
  assert.equal(events[1].message, 'current failure');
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

const initial = {
  transactions: [{ id: 8, type: 'expense', amount: -12.34, date: '2026-12-01', assetId: 1 }],
  assets: [{ id: 1, name: 'Wallet', balance: 87.66 }],
  goals: [],
  categories: { expense: [{ id: 'food', name: 'Food' }], income: [] },
  monthlyBudgets: { '2026-12': 200 },
  recurringRules: [],
};

function dueRuleData(data = initial) {
  const rule = { id: 20, type: 'expense', title: 'Internet', categoryId: 'food', amount: 30,
    assetId: 1, frequency: 'monthly', startDay: '2026-12-01', nextDay: '2026-12-01', time: '08:00', reminderDays: null };
  return { ...data, recurringRules: [rule] };
}

test('a stale recurring confirmation cannot replace newer ledger data or confirm its draft', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  await store.restore(dueRuleData());
  await store.importDrafts([{ id: 'receipt', amountSen: 500, postedAt: Date.parse('2026-12-02T00:00:00Z'), source: 'tng', type: 'expense' }]);

  const snapshot = await store.readSnapshot();
  const due = postDueRules(snapshot.data, new Date('2026-12-15T00:00:00Z'));
  assert.ok(due);
  const newerBudget = { monthlyBudgets: { '2026-12': 250 } };
  await store.save(newerBudget, null, null, snapshot.revision);

  await assert.rejects(
    store.save(due, 'receipt', null, snapshot.revision),
    error => error.code === 'STALE_LEDGER',
  );
  const current = await store.readSnapshot();
  assert.equal(current.data.monthlyBudgets['2026-12'], 250);
  assert.deepEqual(current.data.transactions, initial.transactions);
  assert.equal((await store.pendingDrafts()).length, 1);
  sql.close();
});

test('confirming a deletion after a bill posts preserves the bill, next due date and closing balance', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  const data = dueRuleData();
  data.transactions = [{ ...initial.transactions[0], amount: -5 }];
  data.assets = [{ ...initial.assets[0], balance: 95 }];
  data.recurringRules[0].amount = 20;
  await store.restore(data);
  const before = await store.readSnapshot();
  const selected = before.data.transactions[0];
  const now = new Date(2026, 11, 13, 10);
  await store.save(postDueRules(before.data, now), null, null, before.revision);
  const after = await store.deleteTransaction(selected);
  assert.equal(after.data.assets[0].balance, 80);
  assert.deepEqual(after.data.transactions.map(row => row.title), ['Internet']);
  assert.equal(after.data.recurringRules[0].nextDay, '2027-01-01');
  assert.equal(postDueRules(after.data, now), null);
  assert.deepEqual(await store.readSnapshot(), after);
  await assert.rejects(store.restore(before.data, before.revision), { code: 'STALE_LEDGER' });
  assert.deepEqual(await store.readSnapshot(), after);
  sql.close();
});

test('restore checkpoints the ledger and pending reviews; recover rolls both back atomically', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => [], () => new Date('2026-12-13T02:00:00.000Z'));
  await store.restore(initial);
  await store.importDrafts([{ id: 'waiting', amountSen: 800, postedAt: Date.parse('2026-12-03T00:00:00Z'), source: 'tng', type: 'expense' }]);
  const replacement = { ...initial, transactions: [], assets: [{ id: 1, name: 'Wallet', balance: 100 }] };

  await store.restore(replacement);
  assert.deepEqual(await store.read(), replacement);
  assert.deepEqual(await store.pendingDrafts(), []);
  assert.equal(await store.recoveryInfo(), '2026-12-13T02:00:00.000Z');

  await store.recover();
  assert.deepEqual(await store.read(), initial);
  assert.deepEqual((await store.pendingDrafts()).map(draft => draft.id), ['waiting']);
  assert.equal(await store.recoveryInfo(), null);
  sql.close();
});

test('a failed restore rolls back its recovery checkpoint, ledger replacement, and draft updates', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  await store.restore(initial);
  await store.importDrafts([{ id: 'still-pending', amountSen: 900, postedAt: 1000, source: 'tng', type: 'expense' }]);
  sql.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON ledger_transactions BEGIN SELECT RAISE(ABORT, 'restore write failed'); END");

  await assert.rejects(store.restore({ ...initial, transactions: [{ id: 9, type: 'expense', amount: -1, date: '2026-12-02', assetId: 1 }] }), /restore write failed/);
  assert.deepEqual(await store.read(), initial);
  assert.deepEqual((await store.pendingDrafts()).map(draft => draft.id), ['still-pending']);
  assert.equal(await store.recoveryInfo(), null);
  sql.close();
});

test('deleteTransaction removes an unchanged target and rejects changed or repayment-linked targets', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  const expense = { id: 30, type: 'expense', amount: -25, date: '2026-12-01', assetId: 1, reimbursable: true };
  await store.restore({ ...initial, transactions: [expense] });
  const target = (await store.read()).transactions[0];
  const snapshot = await store.readSnapshot();
  const removed = await store.deleteTransaction(target);
  assert.deepEqual(removed.data.transactions, []);
  assert.equal(removed.data.assets[0].balance, 112.66);
  assert.equal(removed.revision, snapshot.revision + 1);

  await store.restore({ ...initial, transactions: [expense] });
  const changedTarget = (await store.read()).transactions[0];
  const edited = { ...expense, amount: -20 };
  await store.save({
    assets: applyLedgerChange(initial.assets, [], expense, edited).assets,
    transactions: [edited],
  });
  await assert.rejects(store.deleteTransaction(changedTarget), /changed/i);

  const repayment = { id: 31, type: 'income', amount: 5, date: '2026-12-02', assetId: 1, reimbursementFor: expense.id };
  await store.save({ transactions: [repayment, edited] });
  await assert.rejects(store.deleteTransaction(edited), /repayment/i);
  assert.deepEqual((await store.read()).transactions, [repayment, edited]);
  sql.close();
});

test('legacy raw budget rows migrate once into the ledger tables and survive a restart', async () => {
  const { db, sql } = fixture();
  await db.execAsync('CREATE TABLE budget (field TEXT PRIMARY KEY, value TEXT NOT NULL)');
  await db.execAsync('CREATE TABLE migrations (name TEXT PRIMARY KEY)');
  await db.runAsync('INSERT INTO migrations VALUES (?)', 'async-storage-v1');
  for (const [field, value] of Object.entries(initial)) {
    await db.runAsync('INSERT INTO budget VALUES (?, ?)', field, JSON.stringify(value));
  }
  const store = createBudgetStore(async () => db, async () => assert.fail('legacy key value store must not be read'));

  assert.deepEqual(await store.read(), initial);
  const migrated = await db.getAllAsync('SELECT field FROM budget ORDER BY field');
  assert.ok(migrated.some(row => row.field === 'transactions'));
  const row = await db.getFirstAsync('SELECT id, position, payload, amount_sen FROM ledger_transactions');
  assert.deepEqual({ ...row }, { id: '8', position: 0, payload: JSON.stringify(initial.transactions[0]), amount_sen: -1234 });

  const restarted = createBudgetStore(async () => db, async () => assert.fail('restart must use migrated SQLite rows'));
  assert.deepEqual(await restarted.read(), initial);
  sql.close();
});

test('a failed migration from old arrays leaves the source rows intact and retryable', async () => {
  const { db, sql } = fixture();
  await db.execAsync('CREATE TABLE budget (field TEXT PRIMARY KEY, value TEXT NOT NULL)');
  await db.execAsync('CREATE TABLE migrations (name TEXT PRIMARY KEY)');
  await db.runAsync('INSERT INTO migrations VALUES (?)', 'async-storage-v1');
  await db.execAsync(`CREATE TABLE ledger_transactions (
    id TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL, payload TEXT NOT NULL,
    amount_sen INTEGER NOT NULL, account_id TEXT, destination_id TEXT,
    entry_date TEXT NOT NULL, entry_type TEXT NOT NULL
  )`);
  for (const [field, value] of Object.entries(initial)) {
    await db.runAsync('INSERT INTO budget VALUES (?, ?)', field, JSON.stringify(value));
  }
  sql.exec("CREATE TRIGGER fail_legacy_import BEFORE INSERT ON ledger_transactions BEGIN SELECT RAISE(ABORT, 'legacy import failed'); END");
  const store = createBudgetStore(async () => db, async () => []);

  await assert.rejects(store.read(), /legacy import failed/);
  assert.equal((await db.getFirstAsync("SELECT value FROM budget WHERE field = 'transactions'")).value,
    JSON.stringify(initial.transactions));
  assert.equal((await db.getAllAsync('SELECT * FROM ledger_transactions')).length, 0);
  assert.equal((await db.getFirstAsync("SELECT name FROM migrations WHERE name = 'ledger-rows-v1'")), undefined);

  sql.exec('DROP TRIGGER fail_legacy_import');
  assert.deepEqual(await store.read(), initial);
  assert.equal((await db.getFirstAsync("SELECT name FROM migrations WHERE name = 'ledger-rows-v1'")).name, 'ledger-rows-v1');
  sql.close();
});

test('ledger transaction rows use encoded IDs and incremental writes preserve unchanged rows', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  await store.restore(initial);
  const before = await db.getFirstAsync('SELECT id, position, payload, amount_sen FROM ledger_transactions');
  assert.deepEqual({ ...before }, { id: '8', position: 0, payload: JSON.stringify(initial.transactions[0]), amount_sen: -1234 });

  const added = { id: 'new-entry', type: 'income', amount: 4.56, date: '2026-12-03', assetId: 1 };
  const next = { ...applyLedgerChange(initial.assets, initial.goals, null, added), transactions: [added, ...initial.transactions] };
  await store.save(next);
  const rows = (await db.getAllAsync('SELECT id, position, payload, amount_sen FROM ledger_transactions ORDER BY position')).map(row => ({ ...row }));
  assert.deepEqual(rows, [
    { id: '"new-entry"', position: -1, payload: JSON.stringify(added), amount_sen: 456 },
    { ...before, position: 0 },
  ]);
  assert.deepEqual(await store.read(), { ...initial, ...next });
  sql.close();
});

test('unsupported backup versions fail closed without changing the ledger', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  await store.restore(initial);
  const futureBackup = JSON.stringify({ format: 'MyBudgetApp', version: 999, data: initial });
  assert.throws(() => readBackup(futureBackup), /version/i);
  assert.deepEqual(await store.read(), initial);
  sql.close();
});

test('large ledgers batch SQL parameters and a new payment leaves existing database rows untouched', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  const transactions = Array.from({ length: 1000 }, (_, id) => ({ ...initial.transactions[0], id }));
  await store.restore({ ...initial, transactions });
  sql.exec(`CREATE TRIGGER protect_existing BEFORE INSERT ON ledger_transactions
    WHEN EXISTS (SELECT 1 FROM ledger_transactions WHERE id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'rewrote an unchanged transaction'); END`);
  const added = { ...initial.transactions[0], id: 'new', amount: -0.01 };
  const updated = [added, ...transactions];
  await store.save({ transactions: updated, ...applyLedgerChange(initial.assets, [], null, added) });
  const stored = await store.read();
  assert.deepEqual(stored.transactions, updated);
  assert.equal(stored.assets[0].balance, 87.65);
  sql.close();
});

test('a rejected undo leaves the recovery copy intact and a fresh undo restores the previous ledger', async () => {
  const { db, sql } = fixture();
  const store = createBudgetStore(async () => db, async () => []);
  await store.restore(initial);
  await store.restore({ ...initial, transactions: [] });
  const snapshot = await store.readSnapshot();
  await store.save({ monthlyBudgets: { '2026-12': 45 } }, null, null, snapshot.revision);
  await assert.rejects(store.recover(snapshot.revision), { code: 'STALE_LEDGER' });
  assert.ok(await store.recoveryInfo());
  const newer = await store.readSnapshot();
  assert.equal(newer.data.monthlyBudgets['2026-12'], 45);
  await store.recover(newer.revision);
  assert.deepEqual(await store.read(), initial);
  sql.close();
});
