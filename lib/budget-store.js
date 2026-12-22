import { sameLedgerPayment } from './capture-memory.js';
import { clearCollections, isRowField, ledgerSchema, readCollection, readLedgerSnapshot, writeCollection } from './ledger-tables.js';
import { DEFAULT_CATEGORIES, accountAppearance, categoryAppearance, isColorKey, isIconKey } from './budget-icons.js';

export const paymentSources = { tng: 'Touch \u2019n Go', bsn: 'myBSN', hlb: 'HLB Connect', shopeepay: 'ShopeePay', ifast: 'iFAST Pay' };

export const keys = {
  transactions: '@my_budget_data',
  assets: '@my_budget_assets',
  goals: '@my_budget_goals',
  categories: '@my_budget_categories',
  budget: '@my_budget_plan',
  lastAsset: '@my_budget_last_asset',
};

const legacyFields = Object.keys(keys);
const fields = legacyFields.filter(field => field !== 'budget').concat('monthlyBudgets');
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => Number.isSafeInteger(value) || (typeof value === 'string' && value.length > 0);
const isDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isDay = value => isDate(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(value).toISOString().slice(0, 10) === value;
const hasId = value => isRecord(value) && isId(value.id);
const validAppearance = value => (value.iconKey === undefined || isIconKey(value.iconKey)) &&
  (value.colorKey === undefined || isColorKey(value.colorKey));
const isMonthDay = value => Number.isInteger(value) && value >= 1 && value <= 31;
// Statement and due dates of a credit card. See budget-cards.js.
const isCard = value => isRecord(value) && isMonthDay(value.statementDay) && isMonthDay(value.dueDay) &&
  value.statementDay !== value.dueDay && (value.reminderDays === null || [1, 3, 7].includes(value.reminderDays)) &&
  (value.statement === undefined || (isRecord(value.statement) && isDay(value.statement.day) &&
    Number.isFinite(value.statement.amount) && value.statement.amount >= 0 && Number.isSafeInteger(Math.round(value.statement.amount * 100))));
const isCategory = value => hasId(value) && typeof value.name === 'string' && validAppearance(value);
const validators = {
  transactions: value => Array.isArray(value) && value.every(item =>
    hasId(item) && Number.isFinite(item.amount) && isDate(item.date) &&
    ['expense', 'income', 'transfer'].includes(item.type) && validAppearance(item) &&
    (item.reimbursable === undefined || (item.type === 'expense' && typeof item.reimbursable === 'boolean')) &&
    (item.reimbursementFor === undefined || (item.type === 'income' && isId(item.reimbursementFor)))),
  assets: value => Array.isArray(value) && value.every(item =>
    hasId(item) && typeof item.name === 'string' && Number.isFinite(item.balance) && validAppearance(item) &&
    (item.accountType === undefined || ['asset', 'liability'].includes(item.accountType)) &&
    (item.archived === undefined || typeof item.archived === 'boolean') &&
    (item.card === undefined || isCard(item.card)) &&
    (item.openingAmount === undefined || Number.isFinite(item.openingAmount)) &&
    (item.openingDate === undefined || (isDate(item.openingDate) && /^\d{4}-\d{2}-\d{2}$/.test(item.openingDate)))),
  goals: value => Array.isArray(value) && value.every(item =>
    hasId(item) && typeof item.title === 'string' && validAppearance(item) &&
    Number.isFinite(item.targetAmount ?? item.target_amount) &&
    Number.isFinite(item.savedAmount ?? item.saved_amount) &&
    (item.targetDate == null || isDay(item.targetDate)) &&
    (item.backgroundImage == null || typeof item.backgroundImage === 'string')),
  categories: value => isRecord(value) && ['expense', 'income'].every(type =>
    Array.isArray(value[type]) && value[type].every(isCategory)),
  budget: value => Number.isFinite(value),
  monthlyBudgets: value => isRecord(value) && Object.entries(value).every(([month, amount]) =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number.isFinite(amount) && amount > 0),
  categoryBudgets: value => isRecord(value) && Object.entries(value).every(([month, limits]) =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && isRecord(limits) &&
    Object.values(limits).every(amount => Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(Math.round(amount * 100)))),
  recurringRules: value => Array.isArray(value) && new Set(value.map(rule => rule?.id)).size === value.length &&
    value.every(rule => hasId(rule) && ['expense', 'income', 'transfer'].includes(rule.type) &&
      typeof rule.title === 'string' && Number.isFinite(rule.amount) && Number.isSafeInteger(Math.round(rule.amount * 100)) && rule.amount > 0 &&
      isId(rule.assetId) && (rule.type === 'transfer' ? isId(rule.toAssetId) && rule.toAssetId !== rule.assetId : isId(rule.categoryId)) &&
      (rule.merchant === undefined || typeof rule.merchant === 'string') &&
      (rule.autoRecord === undefined || typeof rule.autoRecord === 'boolean') &&
      ['weekly', 'monthly', 'yearly'].includes(rule.frequency) && isDay(rule.startDay) && isDay(rule.nextDay) &&
      rule.nextDay >= rule.startDay && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rule.time) &&
      (rule.reminderDays === null || [1, 3, 7].includes(rule.reminderDays))),
  lastAsset: value => isId(value),
};

function validate(field, value) {
  if (!validators[field]?.(value)) throw new Error(`Invalid budget data for ${field}.`);
}

class LegacyMigrationError extends Error {}

function checkRestoredTransactionIds(transactions) {
  const seen = new Set();
  for (const { id } of transactions) {
    if (seen.has(id)) throw new Error(`Duplicate transaction ID "${id}" in this backup.`);
    seen.add(id);
  }
}

/** Validate references and cross-record constraints that cannot be checked field by field. */
export function validateRestoredLedger(data) {
  if (!isRecord(data)) throw new Error('Invalid budget data for restore.');
  const uniqueIds = (records, label) => {
    const seen = new Set();
    for (const record of records ?? []) {
      if (seen.has(record.id)) throw new Error(`Duplicate ${label} ID "${record.id}" in this backup.`);
      seen.add(record.id);
    }
    return seen;
  };

  const accounts = uniqueIds(data.assets, 'account');
  const goals = uniqueIds(data.goals, 'goal');
  const accountsKnown = Array.isArray(data.assets);
  const goalsKnown = Array.isArray(data.goals);
  // Expense and income categories intentionally have separate namespaces.
  uniqueIds(data.categories?.expense, 'expense category');
  uniqueIds(data.categories?.income, 'income category');
  checkRestoredTransactionIds(data.transactions ?? []);
  for (const rule of data.recurringRules ?? []) {
    if (accountsKnown && (!accounts.has(rule.assetId) || (rule.type === 'transfer' && !accounts.has(rule.toAssetId)))) {
      throw new Error(`Schedule "${rule.title}" refers to a missing account.`);
    }
  }
  for (const [month, limits] of Object.entries(data.categoryBudgets ?? {})) {
    const allocated = Object.values(limits).reduce((sum, amount) => sum + Math.round(amount * 100), 0);
    if (allocated > Math.round((data.monthlyBudgets?.[month] ?? 0) * 100)) {
      throw new Error(`Category limits exceed the monthly budget for ${month}.`);
    }
  }

  const transactions = data.transactions ?? [];
  const expenseById = new Map(transactions
    .filter(item => item.type === 'expense')
    .map(item => [item.id, item]));
  const repaymentsByExpense = new Map();
  const movements = new Map(), openings = new Map();

  for (const item of transactions) {
    if (item.type !== 'transfer' && ['internal', 'opening', 'adjustment', 'goal_deposit'].includes(item.subType)) {
      throw new Error(`Transaction "${item.id}" uses a transfer subtype on an ${item.type}.`);
    }
    if (item.subType === 'opening') {
      if (openings.has(item.assetId)) throw new Error('An account has more than one opening balance.');
      openings.set(item.assetId, item.amount);
    }
    const affected = item.subType === 'internal' ? [item.assetId, item.toAssetId] : [item.assetId];
    for (const id of affected) {
      const sen = Math.round(accountMovement(item, id) * 100);
      movements.set(id, (movements.get(id) ?? 0) + sen);
    }
    if (accountsKnown && item.assetId != null && !accounts.has(item.assetId)) {
      throw new Error(`Transaction "${item.id}" refers to missing account "${item.assetId}".`);
    }
    if (accountsKnown && item.toAssetId != null && !accounts.has(item.toAssetId)) {
      throw new Error(`Transaction "${item.id}" refers to missing destination account "${item.toAssetId}".`);
    }

    if (item.type === 'transfer' && item.subType === 'internal') {
      if (!isId(item.assetId) || !isId(item.toAssetId) || item.assetId === item.toAssetId) {
        throw new Error(`Transfer "${item.id}" must reference two different existing accounts.`);
      }
    }
    if (item.type === 'transfer' && item.subType === 'goal_deposit') {
      if (goalsKnown && !goals.has(item.goalId)) throw new Error(`Goal deposit "${item.id}" refers to a missing goal.`);
    } else if (goalsKnown && item.goalId != null && !goals.has(item.goalId)) {
      throw new Error(`Transaction "${item.id}" refers to missing goal "${item.goalId}".`);
    }

    if (item.reimbursementFor === undefined) continue;
    const expense = expenseById.get(item.reimbursementFor);
    if (!expense || expense.reimbursable !== true) {
      throw new Error(`Repayment "${item.id}" must refer to an expense marked reimbursable.`);
    }
    if (item.id === expense.id) throw new Error(`Repayment "${item.id}" cannot refer to itself.`);
    if (transactionDay(item.date) < transactionDay(expense.date)) {
      throw new Error(`Repayment "${item.id}" cannot be dated before its expense.`);
    }
    const total = Math.round((repaymentsByExpense.get(expense.id) ?? 0) + Math.abs(item.amount) * 100);
    repaymentsByExpense.set(expense.id, total);
    if (total > Math.round(Math.abs(expense.amount) * 100)) {
      throw new Error(`Repayments for expense "${expense.id}" exceed its amount.`);
    }
  }
  // Older accounts often have a balance but no opening record. Only reconcile
  // accounts that explicitly contain the opening entry and its original value.
  for (const account of data.assets ?? []) {
    if (account.openingAmount == null || !openings.has(account.id)) continue;
    if (Math.round(account.openingAmount * 100) !== Math.round(openings.get(account.id) * 100) ||
        Math.round(account.balance * 100) !== movements.get(account.id)) {
      throw new Error(`The balance for "${account.name}" does not match its recorded activity.`);
    }
  }
}

export function readBackup(file, today = new Date()) {
  const backup = JSON.parse(file);
  if (backup?.format !== 'MyBudgetApp' || ![1, 2, 3, 4, 5].includes(backup.version) || !isRecord(backup.data)) {
    throw new Error('Choose a MyBudgetApp backup (version 1 through 5).');
  }
  // Version 5 has the same fields as 4. Its schedules can be yearly or wait for the payment, which
  // older versions of the app would reject or record by themselves.
  const backupFields = backup.version >= 4 ? [...fields, 'recurringRules', 'categoryBudgets'] : backup.version === 3 ? [...fields, 'recurringRules'] : fields;
  for (const field of backup.version === 1 ? legacyFields : backupFields) {
    const value = backup.data[field];
    if (value === null && field === 'lastAsset') continue;
    validate(field, value);
  }
  validateRestoredLedger(backup.data);
  return Object.fromEntries(backupFields.map(field => [field, field === 'monthlyBudgets' && backup.version === 1
    ? migrateBudget(backup.data.budget, today) : backup.data[field]]));
}

function migrateBudget(budget, today) {
  return budget > 0 ? { [localDay(today).slice(0, 7)]: budget } : {};
}

function upgradeIcons(field, value) {
  const convert = (items, appearance) => items.some(item => Object.hasOwn(item, 'icon'))
    ? items.map(item => {
      if (!Object.hasOwn(item, 'icon')) return item;
      const { icon, ...record } = item;
      return { ...record, ...appearance(item) };
    }) : items;

  if (field === 'assets') return convert(value, accountAppearance);
  if (field === 'transactions') return convert(value, entry => categoryAppearance(undefined, entry));
  if (field === 'categories') {
    const expense = convert(value.expense, category => categoryAppearance(category));
    const income = convert(value.income, category => categoryAppearance(category));
    if (expense !== value.expense || income !== value.income) return { ...value, expense, income };
  }
  return value;
}

async function writeRows(db, changes) {
  for (const [field, value] of Object.entries(changes)) {
    if (field === 'lastAsset' && value === null) {
      await db.runAsync('DELETE FROM budget WHERE field = ?', field);
      continue;
    }
    validate(field, value);
    const upgraded = upgradeIcons(field, value);
    if (isRowField(field)) await writeCollection(db, field, upgraded);
    else await db.runAsync('INSERT OR REPLACE INTO budget VALUES (?, ?)', field, JSON.stringify(upgraded));
  }
  await db.runAsync('UPDATE ledger_state SET revision = revision + 1 WHERE id = 1');
}

const paymentMatchWindowMs = 5 * 60 * 1000;
const draftColumns = 'id, amount_sen AS amountSen, merchant, posted_at AS postedAt, transaction_type AS type, source';
const captureDirection = type => type === 'transfer' ? 'outgoing'
  : ['incoming_transfer', 'income'].includes(type) ? 'incoming' : null;

async function readField(db, field, fallback) {
  if (isRowField(field)) return readCollection(db, field);
  const row = await db.getFirstAsync('SELECT value FROM budget WHERE field = ?', field);
  return row ? JSON.parse(row.value) : fallback;
}

function validCapture(draft) {
  return draft && typeof draft.id === 'string' && draft.id.length > 0 &&
    Object.hasOwn(paymentSources, draft.source) && captureDirection(draft.type) != null &&
    Number.isSafeInteger(draft.amountSen) && draft.amountSen > 0 &&
    Number.isSafeInteger(draft.postedAt) && draft.postedAt > 0;
}

function matchesTransfer(entry, draft) {
  return entry.type === 'transfer' && entry.subType === 'internal' &&
    isId(entry.assetId) && isId(entry.toAssetId) && entry.assetId !== entry.toAssetId &&
    entry.amount === draft.amountSen / 100 &&
    Math.floor(Date.parse(entry.date) / 60000) === Math.floor(draft.postedAt / 60000);
}

function captureMetadata({ id, source, type, amountSen, postedAt }) {
  return { id, source, type, amountSen, postedAt };
}

function matchMetadata({ outgoing, incoming }) {
  return { outgoing: captureMetadata(outgoing), incoming: captureMetadata(incoming) };
}

function recordedDraftIds(transactions) {
  return new Set(transactions.flatMap(entry => [
    entry.paymentDraftId, entry.paymentMatch?.outgoing?.id, entry.paymentMatch?.incoming?.id,
  ]).filter(id => typeof id === 'string'));
}

async function findPaymentMatches(db, transactions) {
  const pending = await db.getAllAsync(`SELECT ${draftColumns} FROM payment_drafts WHERE status = 'pending'`);
  const recordedIds = recordedDraftIds(transactions);
  const candidates = pending.filter(draft => validCapture(draft) && !recordedIds.has(draft.id))
    .map(draft => ({ draft: { ...draft, status: 'pending' }, transaction: null }));
  if (!candidates.length) return [];

  const legacyDrafts = new Map();
  if (transactions.some(entry => entry.type === 'transfer' && entry.subType === 'internal' &&
    typeof entry.paymentDraftId === 'string' && entry.paymentCapture == null && entry.paymentMatch == null)) {
    let earliest = Infinity;
    let latest = -Infinity;
    for (const { draft } of candidates) {
      earliest = Math.min(earliest, draft.postedAt);
      latest = Math.max(latest, draft.postedAt);
    }
    const confirmed = await db.getAllAsync(`SELECT ${draftColumns} FROM payment_drafts
      WHERE status = 'confirmed' AND posted_at BETWEEN ? AND ?`,
    earliest - paymentMatchWindowMs, latest + paymentMatchWindowMs);
    for (const draft of confirmed) legacyDrafts.set(draft.id, draft);
  }
  for (const entry of transactions) {
    if (entry.paymentMatch != null) continue;
    const draft = entry.paymentCapture ?? legacyDrafts.get(entry.paymentDraftId);
    if (!validCapture(draft) || draft.id !== entry.paymentDraftId || draft.source !== entry.source ||
      !matchesTransfer(entry, draft)) continue;
    if (entry.paymentCapture && (draft.route?.assetId !== entry.assetId || draft.route?.toAssetId !== entry.toAssetId)) continue;
    candidates.push({ draft: { ...captureMetadata(draft), status: 'confirmed' }, transaction: entry });
  }

  const byDirection = { outgoing: new Map(), incoming: new Map() };
  for (const candidate of candidates) {
    const bucket = byDirection[captureDirection(candidate.draft.type)];
    const amount = candidate.draft.amountSen;
    if (!bucket.has(amount)) bucket.set(amount, []);
    bucket.get(amount).push(candidate);
  }
  const pairs = [];
  const matchCounts = new Map();
  for (const { draft: pending, transaction } of candidates) {
    if (transaction) continue;
    const isOutgoing = captureDirection(pending.type) === 'outgoing';
    const opposite = byDirection[isOutgoing ? 'incoming' : 'outgoing'];
    for (const { draft: other, transaction: recorded } of opposite.get(pending.amountSen) ?? []) {
      // Two pending drafts are counted when visiting the outgoing side.
      if ((!isOutgoing && !recorded) || pending.source === other.source ||
        Math.abs(pending.postedAt - other.postedAt) > paymentMatchWindowMs) continue;
      const [outgoing, incoming] = isOutgoing ? [pending, other] : [other, pending];
      pairs.push({ outgoing, incoming, transaction: recorded });
      for (const id of [outgoing.id, incoming.id]) matchCounts.set(id, (matchCounts.get(id) ?? 0) + 1);
    }
  }
  return pairs.filter(({ outgoing, incoming }) => matchCounts.get(outgoing.id) === 1 && matchCounts.get(incoming.id) === 1);
}

function requestedMatch(matches, { outgoingId, incomingId }) {
  return matches.find(({ outgoing, incoming }) => outgoing.id === outgoingId && incoming.id === incomingId);
}

export function createBudgetStore(openDatabase, readLegacy, now = () => new Date()) {
  let opening;
  let writes = Promise.resolve();

  function ready(recovery = null) {
    opening ??= (async () => {
      const db = await openDatabase();
      try {
        await db.execAsync(`
          PRAGMA busy_timeout = 5000;
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS budget (field TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
          ${ledgerSchema}
          CREATE TABLE IF NOT EXISTS payment_drafts (
            id TEXT PRIMARY KEY, amount_sen INTEGER NOT NULL, merchant TEXT,
            posted_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
          );
          CREATE INDEX IF NOT EXISTS payment_drafts_status_posted_at ON payment_drafts (status, posted_at);
        `);
        await db.withExclusiveTransactionAsync(async transaction => {
          const columns = await transaction.getAllAsync('PRAGMA table_info(payment_drafts)');
          if (!columns.some(column => column.name === 'transaction_type')) {
            await transaction.execAsync("ALTER TABLE payment_drafts ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'expense'");
          }
          if (!columns.some(column => column.name === 'source')) {
            await transaction.execAsync("ALTER TABLE payment_drafts ADD COLUMN source TEXT NOT NULL DEFAULT 'tng'");
          }
        });
        const marker = 'async-storage-v1';
        if (!await db.getFirstAsync('SELECT name FROM migrations WHERE name = ?', marker)) {
          const changes = { ...recovery };
          if (!recovery) {
            try {
              const rows = new Map(await readLegacy(Object.values(keys)));
              for (const [field, key] of Object.entries(keys)) {
                const raw = rows.get(key);
                if (raw == null) continue;
                // AsyncStorage saved the last account ID as text.
                changes[field] = field === 'lastAsset'
                  ? (/^-?\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : raw)
                  : JSON.parse(raw);
                validate(field, changes[field]);
              }
            } catch {
              throw new LegacyMigrationError('Could not read the existing budget. You can retry or restore from a backup.');
            }
          }
          await db.withExclusiveTransactionAsync(async transaction => {
            await transaction.execAsync('PRAGMA busy_timeout = 5000');
            const inserted = await transaction.runAsync('INSERT OR IGNORE INTO migrations VALUES (?)', marker);
            if (inserted.changes) await writeRows(transaction, changes);
          });
        }
        if (!await db.getFirstAsync('SELECT name FROM migrations WHERE name = ?', 'monthly-budgets-v2')) {
          await db.withExclusiveTransactionAsync(async transaction => {
            await transaction.execAsync('PRAGMA busy_timeout = 5000');
            const inserted = await transaction.runAsync('INSERT OR IGNORE INTO migrations VALUES (?)', 'monthly-budgets-v2');
            if (!inserted.changes) return;
            const row = await transaction.getFirstAsync("SELECT value FROM budget WHERE field = 'budget'");
            if (row) {
              const budget = JSON.parse(row.value);
              validate('budget', budget);
              await writeRows(transaction, { monthlyBudgets: migrateBudget(budget, now()) });
              await transaction.runAsync("DELETE FROM budget WHERE field = 'budget'");
            }
          });
        }
        const iconMigration = 'bundled-icons-v1';
        if (!await db.getFirstAsync('SELECT name FROM migrations WHERE name = ?', iconMigration)) {
          await db.withExclusiveTransactionAsync(async transaction => {
            await transaction.execAsync('PRAGMA busy_timeout = 5000');
            const inserted = await transaction.runAsync('INSERT OR IGNORE INTO migrations VALUES (?)', iconMigration);
            if (!inserted.changes) return;
            const rows = await transaction.getAllAsync("SELECT field, value FROM budget WHERE field IN ('assets', 'categories', 'transactions')");
            for (const { field, value } of rows) {
              const previous = JSON.parse(value);
              if (isRowField(field) && !Array.isArray(previous) && Number.isInteger(previous?.rows)) continue;
              validate(field, previous);
              const updated = upgradeIcons(field, previous);
              if (updated !== previous) await writeRows(transaction, { [field]: updated });
            }
          });
        }
        // Convert old arrays and their markers together. A failed conversion
        // rolls back, leaving the existing ledger available for a retry.
        await db.withExclusiveTransactionAsync(async transaction => {
          await transaction.execAsync('PRAGMA busy_timeout = 5000');
          const rows = await transaction.getAllAsync(
            "SELECT field, value FROM budget WHERE field IN ('assets','transactions','goals','recurringRules') AND substr(ltrim(value),1,1) = '['");
          if (rows.length) await writeRows(transaction, Object.fromEntries(rows.map(row => [row.field, JSON.parse(row.value)])));
          await transaction.runAsync("INSERT OR IGNORE INTO migrations VALUES ('ledger-rows-v1')");
        });
        return db;
      } catch (error) {
        await db.closeAsync();
        throw error;
      }
    })().catch(error => {
      opening = undefined;
      throw error;
    });
    return opening;
  }

  function write(operation, expectedRevision) {
    const result = writes.then(async () => {
      const db = await ready();
      let value;
      await db.withExclusiveTransactionAsync(async transaction => {
        await transaction.execAsync('PRAGMA busy_timeout = 5000');
        if (expectedRevision !== undefined) {
          const { revision } = await transaction.getFirstAsync('SELECT revision FROM ledger_state WHERE id = 1');
          if (revision !== expectedRevision) {
            const error = new Error('Your ledger has changed. Review the latest records and try again.');
            error.code = 'STALE_LEDGER';
            throw error;
          }
        }
        value = await operation(transaction);
      });
      return value;
    });
    writes = result.catch(() => {});
    return result;
  }

  async function replaceLedger(db, data) {
    await clearCollections(db);
    await db.runAsync('DELETE FROM budget');
    await writeRows(db, data);
    await db.runAsync("UPDATE payment_drafts SET status = 'dismissed' WHERE status = 'pending'");
  }

  return {
    async readSnapshot() {
      return readLedgerSnapshot(await ready());
    },
    async read() {
      return (await readLedgerSnapshot(await ready())).data;
    },
    save(changes, draftId = null, paymentMatch = null, expectedRevision) {
      return write(async db => {
        if (paymentMatch) {
          const transactions = await readField(db, 'transactions', []);
          const match = requestedMatch(await findPaymentMatches(db, transactions), paymentMatch);
          if (!match || match.transaction || ![match.outgoing.id, match.incoming.id].includes(draftId)) return false;

          const entry = changes.transactions?.find(item => item.id === paymentMatch.transactionId);
          if (!entry || entry.paymentDraftId !== draftId ||
            ![match.outgoing, match.incoming].some(draft => matchesTransfer(entry, draft)) ||
            transactions.some(item => item.id === entry.id)) return false;

          const assets = await readField(db, 'assets', []);
          if (![entry.assetId, entry.toAssetId].every(id => assets.some(asset => asset.id === id && !asset.archived))) return false;
          const source = draftId === match.outgoing.id ? match.outgoing.source : match.incoming.source;
          const saved = { ...entry, source, paymentMatch: matchMetadata(match) };
          const goals = await readField(db, 'goals', []);
          const ledger = applyLedgerChange(assets, goals, null, saved);
          await db.runAsync("UPDATE payment_drafts SET status = 'confirmed' WHERE id IN (?, ?) AND status = 'pending'",
            match.outgoing.id, match.incoming.id);
          await writeRows(db, { ...changes, ...ledger, transactions: [saved, ...transactions] });
          return saved;
        }

        let captured;
        if (draftId) {
          const draft = await db.getFirstAsync(`SELECT ${draftColumns} FROM payment_drafts WHERE id = ? AND status = 'pending'`, draftId);
          if (!draft) return false;
          const entry = changes.transactions?.find(item => item.paymentDraftId === draftId);
          if (entry && validCapture(draft)) {
            const route = matchesTransfer(entry, draft) ? { assetId: entry.assetId, toAssetId: entry.toAssetId } : null;
            captured = { ...entry, source: draft.source, paymentCapture: { ...captureMetadata(draft), route } };
            changes = { ...changes, transactions: changes.transactions.map(item => item === entry ? captured : item) };
          }
          await db.runAsync("UPDATE payment_drafts SET status = 'confirmed' WHERE id = ? AND status = 'pending'", draftId);
        }
        await writeRows(db, changes);
        return captured ?? true;
      }, expectedRevision);
    },
    deleteTransaction(target) {
      return write(async db => {
        const { data, revision } = await readLedgerSnapshot(db);
        const transactions = data.transactions ?? [];
        const current = transactions.find(entry => entry.id === target.id);
        if (!current || JSON.stringify(current) !== JSON.stringify(target)) {
          throw new Error('This entry has changed. Open Records and review it again.');
        }
        if (transactions.some(entry => entry.reimbursementFor === current.id)) {
          throw new Error('Unlink or delete the repayments before deleting this expense.');
        }
        const changes = {
          ...applyLedgerChange(data.assets ?? [], data.goals ?? [], current, null),
          transactions: transactions.filter(entry => entry.id !== current.id),
        };
        await writeRows(db, changes);
        return { data: { ...data, ...changes }, revision: revision + 1 };
      });
    },
    async paymentMatches() {
      const db = await ready();
      return findPaymentMatches(db, await readField(db, 'transactions', []));
    },
    changeHelperBatch({ rows, undoIds, limit = 25, source = 'helper', expectedRevision }) {
      return write(async db => {
        let assets = await readField(db, 'assets', []);
        const transactions = await readField(db, 'transactions', []);
        const categories = await readField(db, 'categories', DEFAULT_CATEGORIES);
        const undo = Array.isArray(undoIds);
        const entries = undo ? transactions.filter(entry => undoIds.includes(entry.id)) : rows;
        if (!entries?.length || entries.length > limit || (undo && entries.length !== undoIds.length)) {
          throw new Error('These records have changed. Open Records to review them.');
        }
        const ids = new Set(transactions.map(item => item.id));
        let nextId = Date.now();
        const saved = [];
        for (const entry of entries) {
          if (undo) {
            if (entry.source !== 'helper' || transactions.some(t => t.reimbursementFor === entry.id)) {
              throw new Error('This record has linked activity. Review it in Records.');
            }
            if (entry.paymentDraftId) await db.runAsync("UPDATE payment_drafts SET status = 'pending' WHERE id = ? AND status = 'confirmed'", entry.paymentDraftId);
            assets = applyLedgerChange(assets, [], entry, null).assets;
          } else {
            const account = assets.find(a => a.id === entry.assetId && !a.archived);
            const dest = assets.find(a => a.id === entry.toAssetId && !a.archived);
            if (!account || !Number.isSafeInteger(Math.round(entry.amount * 100)) || !entry.amount ||
              (entry.type === 'transfer' ? !dest || dest.id === account.id || entry.subType !== 'internal'
                : !categories[entry.type]?.some(c => c.id === entry.categoryId))) {
              throw new Error('The accounts or categories changed. Please send the entry again.');
            }
            if (entry.paymentDraftId) {
              const result = await db.runAsync("UPDATE payment_drafts SET status = 'confirmed' WHERE id = ? AND status = 'pending' AND source = 'tng' AND transaction_type = 'expense' AND amount_sen = ?",
                entry.paymentDraftId, Math.round(-entry.amount * 100));
              if (result.changes !== 1) throw new Error('The matching payment was already reviewed.');
            }
            while (ids.has(nextId)) nextId++;
            const record = { ...entry, assetName: account.name, ...(dest && { toAssetName: dest.name }), id: nextId++, source };
            assets = applyLedgerChange(assets, [], null, record).assets;
            saved.push(record);
          }
        }
        const updated = undo ? transactions.filter(entry => !undoIds.includes(entry.id)) : [...saved, ...transactions];
        await writeRows(db, { assets, transactions: updated });
        return { assets, transactions: updated, saved };
      }, expectedRevision);
    },
    linkPaymentMatch(selection, expectedRevision) {
      return write(async db => {
        const transactions = await readField(db, 'transactions', []);
        const match = requestedMatch(await findPaymentMatches(db, transactions), selection);
        if (!match?.transaction || match.transaction.id !== selection.transactionId) return false;

        const pending = match.outgoing.status === 'pending' ? match.outgoing : match.incoming;
        const saved = { ...match.transaction, paymentMatch: matchMetadata(match) };
        await db.runAsync("UPDATE payment_drafts SET status = 'confirmed' WHERE id = ? AND status = 'pending'", pending.id);
        await writeRows(db, { transactions: transactions.map(item => item === match.transaction ? saved : item) });
        return saved;
      }, expectedRevision);
    },
    async restore(data, expectedRevision) {
      validateRestoredLedger(data);
      let recoveringLegacy = false;
      try {
        await ready();
      } catch (error) {
        if (!(error instanceof LegacyMigrationError)) throw error;
        recoveringLegacy = true;
        await ready(data);
      }
      return write(async db => {
        const current = await readLedgerSnapshot(db);
        const pending = await db.getAllAsync("SELECT id FROM payment_drafts WHERE status = 'pending'");
        if (!recoveringLegacy && (Object.keys(current.data).length || pending.length)) {
          await db.runAsync('INSERT OR REPLACE INTO ledger_recovery VALUES (1, ?, ?, ?)',
            now().toISOString(), JSON.stringify(current.data), JSON.stringify(pending.map(draft => draft.id)));
        }
        await replaceLedger(db, data);
      }, expectedRevision);
    },
    async recoveryInfo() {
      const db = await ready();
      return (await db.getFirstAsync('SELECT saved_at FROM ledger_recovery WHERE id = 1'))?.saved_at ?? null;
    },
    recover(expectedRevision) {
      return write(async db => {
        const checkpoint = await db.getFirstAsync('SELECT data, pending_ids FROM ledger_recovery WHERE id = 1');
        if (!checkpoint) throw new Error('No earlier ledger is available.');
        await replaceLedger(db, JSON.parse(checkpoint.data));
        for (const id of JSON.parse(checkpoint.pending_ids)) {
          await db.runAsync("UPDATE payment_drafts SET status = 'pending' WHERE id = ?", id);
        }
        await db.runAsync('DELETE FROM ledger_recovery WHERE id = 1');
      }, expectedRevision);
    },
    importDrafts(drafts) {
      return write(async db => {
        const recorded = recordedDraftIds(await readField(db, 'transactions', []));
        for (const draft of drafts) {
          const type = ['transfer', 'incoming_transfer', 'income'].includes(draft.type) ? draft.type : 'expense';
          await db.runAsync(
            'INSERT OR IGNORE INTO payment_drafts (id, amount_sen, merchant, posted_at, transaction_type, source, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            draft.id, draft.amountSen, draft.merchant ?? null, draft.postedAt, type,
            Object.hasOwn(paymentSources, draft.source) ? draft.source : 'tng', recorded.has(draft.id) ? 'confirmed' : 'pending');
        }
      });
    },
    async pendingDrafts() {
      const db = await ready();
      return db.getAllAsync(`
        SELECT ${draftColumns} FROM payment_drafts WHERE status = 'pending' ORDER BY posted_at DESC
      `);
    },
    // Marks a captured alert as the same payment as a record entered by hand. Balances do not change.
    // asPayment lets an outgoing transfer alert you marked as a payment match a typed-in expense.
    linkDraftToTransaction(draftId, transactionId, accountId = null, expectedRevision, asPayment = false) {
      return write(async db => {
        const draft = await db.getFirstAsync(`SELECT ${draftColumns} FROM payment_drafts WHERE id = ? AND status = 'pending'`, draftId);
        if (!draft) return null;
        const transactions = await readField(db, 'transactions', []);
        const entry = transactions.find(item => item.id === transactionId);
        const compared = asPayment && draft.type === 'transfer' ? { ...draft, type: 'expense' } : draft;
        if (!sameLedgerPayment(compared, entry, accountId)) return null;
        const linked = { ...entry, merchant: entry.merchant ?? draft.merchant ?? undefined, source: draft.source,
          paymentDraftId: draft.id };
        await db.runAsync("UPDATE payment_drafts SET status = 'confirmed' WHERE id = ? AND status = 'pending'", draftId);
        await writeRows(db, { transactions: transactions.map(item => item === entry ? linked : item) });
        return linked;
      }, expectedRevision);
    },
    dismissDraft(id) {
      return write(db => db.runAsync(
        "UPDATE payment_drafts SET status = 'dismissed' WHERE id = ? AND status = 'pending'", id));
    },
  };
}

// A new load or committed write supersedes every outstanding read, including
// late failures that would otherwise replace a working screen with an error.
export function createLedgerLoader(store) {
  let generation = 0;
  return {
    invalidate() { generation++; },
    async load(apply, fail) {
      const request = ++generation;
      try {
        const [snapshot, recoveryDate] = await Promise.all([store.readSnapshot(), store.recoveryInfo()]);
        if (request === generation) apply({ ...snapshot, recoveryDate });
      } catch (error) {
        if (request === generation) fail(error);
      }
    },
  };
}

export function localDay(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function transactionDay(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDay(new Date(date));
}

export function accountMovement(transaction, assetId) {
  if (!transaction) return 0;
  if (['opening', 'adjustment'].includes(transaction.subType)) {
    return transaction.assetId === assetId ? transaction.amount : 0;
  }
  const amount = Math.abs(transaction.amount);
  const outgoing = transaction.assetId === assetId ? (transaction.type === 'income' ? amount : -amount) : 0;
  const incoming = transaction.subType === 'internal' && transaction.toAssetId === assetId ? amount : 0;
  return outgoing + incoming;
}

export function accountClosingBalance(asset, transactions, day) {
  return cents(transactions.reduce((balance, entry) =>
    transactionDay(entry.date) > day ? balance - accountMovement(entry, asset.id) : balance, asset.balance));
}

export function accountHistory(asset, transactions, today = new Date(), days = 30) {
  const byDay = new Map();
  const cursor = new Date(today);
  for (const transaction of transactions) {
    const change = accountMovement(transaction, asset.id);
    if (change) {
      const day = transactionDay(transaction.date);
      byDay.set(day, cents((byDay.get(day) ?? 0) + change));
    }
  }
  let balance = asset.balance;
  const todayKey = localDay(cursor);
  for (const [day, change] of byDay) {
    if (day > todayKey) balance = cents(balance - change);
  }
  const result = [];
  for (let index = 0; index < days; index++) {
    const day = localDay(cursor);
    if (asset.openingDate && day < asset.openingDate) break;
    result.push({ day, value: balance });
    balance = cents(balance - (byDay.get(day) ?? 0));
    cursor.setDate(cursor.getDate() - 1);
  }
  return result.reverse();
}

export const cents = amount => Math.round(amount * 100) / 100;

export function reimbursementTotals(transactions) {
  const expenses = new Set(transactions.filter(entry => entry.type === 'expense' && entry.reimbursable).map(entry => entry.id));
  const repaid = new Map();
  const payments = new Set();
  for (const entry of transactions) {
    if (entry.type !== 'income' || !expenses.has(entry.reimbursementFor)) continue;
    payments.add(entry.id);
    repaid.set(entry.reimbursementFor, cents((repaid.get(entry.reimbursementFor) ?? 0) + Math.abs(entry.amount)));
  }
  return { repaid, payments };
}

export function netExpense(entry, repaid) {
  return Math.max(0, cents(Math.abs(entry.amount) - (repaid.get(entry.id) ?? 0)));
}

// A future payment hasn't reduced today's cost, but recording it again would
// overpay the expense. When editing, make the original payment available.
export function repaymentBalance(entry, posted, all, editing) {
  const original = editing?.reimbursementFor === entry.id ? Math.abs(editing.amount) : 0;
  const outstanding = cents(netExpense(entry, posted.repaid) + (editing && posted.payments.has(editing.id) ? original : 0));
  const available = cents(netExpense(entry, all.repaid) + original);
  return { outstanding, available, scheduled: cents(outstanding - available) };
}

export function reimbursementIssue(entry, transactions) {
  const repayments = transactions.filter(item => item.type === 'income' && item.reimbursementFor === entry.id);
  if (repayments.length) {
    if (!entry.reimbursable || entry.type !== 'expense') return 'Unlink the repayments before removing Split / Reimbursable.';
    if (repayments.some(item => transactionDay(item.date) < transactionDay(entry.date))) {
      return 'The expense date must be on or before its repayments.';
    }
    const repaid = cents(repayments.reduce((total, item) => total + Math.abs(item.amount), 0));
    if (repaid > Math.abs(entry.amount)) return 'The expense cannot be smaller than its linked repayments.';
  }
  if (entry.reimbursementFor == null) return null;
  if (entry.id === entry.reimbursementFor) return 'A repayment must be linked to a different entry.';
  const original = transactions.find(item => item.id === entry.reimbursementFor && item.reimbursable && item.type === 'expense');
  if (!original) return 'Choose an expense marked Split / Reimbursable.';
  if (transactionDay(entry.date) < transactionDay(original.date)) return 'The repayment date must be on or after the expense.';
  const otherRepayments = transactions.filter(item => item.type === 'income' && item.id !== entry.id);
  const { repaid } = reimbursementTotals([original, ...otherRepayments]);
  const remaining = netExpense(original, repaid);
  return entry.amount > remaining ? 'The unpaid portion is ' + formatMoney(remaining) + '.' : null;
}

export function calculateAmount(text) {
  const tokens = text.match(/\d+(?:\.\d*)?|\.\d+|[+\-*/]/g);
  if (!tokens || tokens.join('') !== text) return NaN;
  let index = 0;
  const number = () => {
    const negative = tokens[index] === '-';
    if (negative) index++;
    const token = tokens[index++];
    return /^(?:\d|\.\d)/.test(token) ? (negative ? -1 : 1) * Number(token) : NaN;
  };
  let sum = 0;
  let term = number();
  while (index < tokens.length) {
    const operator = tokens[index++];
    const value = number();
    if (operator === '*') term *= value;
    else if (operator === '/') term /= value;
    else if (operator === '+' || operator === '-') {
      sum += term;
      term = operator === '+' ? value : -value;
    } else return NaN;
  }
  return cents(sum + term);
}

export function formatMoney(value) {
  const amount = Math.abs(value).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '−' : ''}RM ${amount}`;
}

export function applyLedgerChange(assets, goals, before, after) {
  const goalDelta = (transaction, goalId) =>
    transaction?.subType === 'goal_deposit' && transaction.goalId === goalId
      ? Math.abs(transaction.amount) : 0;
  const updatedAssets = assets.map(asset => {
    const change = accountMovement(after, asset.id) - accountMovement(before, asset.id);
    return change ? { ...asset, balance: cents(asset.balance + change) } : asset;
  });
  const updatedGoals = goals.map(goal => {
    const change = goalDelta(after, goal.id) - goalDelta(before, goal.id);
    return change ? { ...goal, savedAmount: cents((goal.savedAmount ?? goal.saved_amount) + change) } : goal;
  });
  return { assets: updatedAssets, goals: updatedGoals };
}

export function widgetTotals({ transactions = [], monthlyBudgets = {} }, today = new Date()) {
  const day = localDay(today);
  const month = day.slice(0, 7);
  let todayExpense = 0;
  let monthExpense = 0;
  const posted = transactions.filter(entry => transactionDay(entry.date) <= day);
  const { repaid } = reimbursementTotals(posted);
  for (const transaction of posted) {
    if (transaction.type !== 'expense') continue;
    const date = transactionDay(transaction.date);
    const cost = netExpense(transaction, repaid);
    if (date === day) todayExpense += cost;
    if (date.startsWith(month)) monthExpense += cost;
  }
  return { monthlyBudget: monthlyBudgets[month] ?? 0, totalExpense: cents(todayExpense), monthExpense: cents(monthExpense) };
}
