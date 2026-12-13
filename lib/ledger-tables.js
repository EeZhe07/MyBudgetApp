// Table and column names come only from this module. Bind all ledger values,
// including IDs (JSON encoding distinguishes a numeric ID from a text ID).
const tables = {
  transactions: 'ledger_transactions',
  assets: 'ledger_accounts',
  goals: 'ledger_goals',
  recurringRules: 'ledger_rules',
};
const fields = Object.keys(tables);
export const isRowField = field => Object.hasOwn(tables, field);
const key = id => JSON.stringify(id ?? null);

export const ledgerSchema = `
  CREATE TABLE IF NOT EXISTS ledger_state (
    id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO ledger_state VALUES (1, 0);
  CREATE TABLE IF NOT EXISTS ledger_recovery (
    id INTEGER PRIMARY KEY CHECK (id = 1), saved_at TEXT NOT NULL, data TEXT NOT NULL, pending_ids TEXT NOT NULL
  );
  ${fields.map(field => `
    CREATE TABLE IF NOT EXISTS ${tables[field]} (
      id TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL, payload TEXT NOT NULL,
      amount_sen INTEGER NOT NULL${field === 'transactions' ?
        ', account_id TEXT, destination_id TEXT, entry_date TEXT NOT NULL, entry_type TEXT NOT NULL' : ''}
    );
    CREATE INDEX IF NOT EXISTS ${tables[field]}_position ON ${tables[field]} (position);
  `).join('')}
  CREATE INDEX IF NOT EXISTS ledger_by_account ON ledger_transactions (account_id, entry_date);
  CREATE INDEX IF NOT EXISTS ledger_by_destination ON ledger_transactions (destination_id, entry_date);
  CREATE INDEX IF NOT EXISTS ledger_by_date ON ledger_transactions (entry_date, entry_type);
`;

function amountSen(field, record) {
  const value = field === 'assets' ? record.balance : field === 'goals'
    ? record.savedAmount ?? record.saved_amount : record.amount;
  const sen = Math.round(value * 100);
  if (!Number.isSafeInteger(sen)) throw new Error('Amount is outside the supported range.');
  return sen;
}

// A new payment normally goes at the front. Keep the positions of the
// existing rows so this changes just the new payment and its account(s).
export async function writeCollection(db, field, items) {
  const table = tables[field];
  const previous = await db.getAllAsync(`SELECT id, position, payload FROM ${table} ORDER BY position`);
  const old = new Map(previous.map(row => [row.id, row]));
  const ids = items.map(item => key(item.id));
  const keep = new Set(ids);
  if (keep.size !== items.length) throw new Error(`Duplicate ID in ${field}.`);
  const removed = previous.filter(row => !keep.has(row.id));
  for (let i = 0; i < removed.length; i += 400) {
    const batch = removed.slice(i, i + 400).map(row => row.id);
    await db.runAsync(`DELETE FROM ${table} WHERE id IN (${batch.map(() => '?').join(',')})`, ...batch);
  }
  const first = ids.findIndex(id => old.has(id));
  let position = first < 0 ? 0 : old.get(ids[first]).position - first;
  const transaction = field === 'transactions';
  const columns = 'id,position,payload,amount_sen' +
    (transaction ? ',account_id,destination_id,entry_date,entry_type' : '');
  const tuple = transaction ? '(?,?,?,?,?,?,?,?)' : '(?,?,?,?)';
  const pending = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index], id = ids[index], prior = old.get(id);
    if (prior && prior.position > position) position = prior.position;
    const payload = JSON.stringify(item);
    if (prior?.position !== position || prior.payload !== payload) {
      const values = [id, position, payload, amountSen(field, item)];
      if (transaction) values.push(key(item.assetId), key(item.toAssetId), item.date, item.type);
      pending.push(values);
    }
    position++;
  }
  for (let i = 0; i < pending.length; i += 100) {
    const batch = pending.slice(i, i + 100);
    await db.runAsync(`INSERT OR REPLACE INTO ${table} (${columns}) VALUES ${batch.map(() => tuple).join(',')}`, ...batch.flat());
  }
  // Preserve the distinction between absent fields and explicitly empty lists.
  await db.runAsync('INSERT OR REPLACE INTO budget VALUES (?, ?)', field, JSON.stringify({ rows: items.length }));
}

export async function clearCollections(db) {
  for (const table of Object.values(tables)) await db.runAsync(`DELETE FROM ${table}`);
}

export async function readCollection(db, field) {
  const rows = await db.getAllAsync(`SELECT payload FROM ${tables[field]} ORDER BY position`);
  return rows.map(row => JSON.parse(row.payload));
}

// One SQL statement gives widgets, exports and the app a consistent snapshot
// even if another connection commits while the result is being decoded.
const snapshotSql = [
  "SELECT 'revision' AS field, revision AS value, NULL AS position FROM ledger_state",
  'SELECT field, value, NULL AS position FROM budget',
  ...fields.map(field => `SELECT '${field}', payload, position FROM ${tables[field]}`),
].join(' UNION ALL ') + ' ORDER BY field, position';

export async function readLedgerSnapshot(db) {
  const data = {}, counts = {};
  let revision;
  for (const { field, value, position } of await db.getAllAsync(snapshotSql)) {
    if (field === 'revision') revision = value;
    else if (!isRowField(field)) data[field] = JSON.parse(value);
    else if (position == null) {
      data[field] = [];
      counts[field] = JSON.parse(value).rows;
    } else data[field].push(JSON.parse(value));
  }
  for (const field of Object.keys(counts)) {
    if (data[field].length !== counts[field]) throw new Error(`Incomplete ledger data for ${field}.`);
  }
  return { data, revision };
}
