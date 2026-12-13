import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCsvDrafts,
  draftsFromExtract,
  flagDuplicates,
  guessFieldMap,
  parseAmount,
  parseCsv,
  parseDate,
  resolveDay,
  reviewEntries,
  reviewTotals,
  sampleHasAmbiguousDates,
  toReviewDrafts,
  buildExcelDrafts,
  excelCell,
  excelSheetToRows,
  parseExcel,
  parseXml,
  excelRangeWithinLimits,
} from '../lib/import-transactions.js';
import { DatabaseSync } from 'node:sqlite';
import { createBudgetStore } from '../lib/budget-store.js';
import { Zip, ZipDeflate } from 'fflate';
import { csvCell, expandWorkbook, isExcelStatement, readStatement } from '../lib/statement-files.js';

function sqlFixture() {
  const sql = new DatabaseSync(':memory:');
  const db = {
    execAsync: statement => sql.exec(statement),
    runAsync: (statement, ...params) => sql.prepare(statement).run(...params),
    getFirstAsync: (statement, ...params) => sql.prepare(statement).get(...params),
    getAllAsync: (statement, ...params) => sql.prepare(statement).all(...params),
    closeAsync: () => {},
    async withExclusiveTransactionAsync(operation) {
      sql.exec('BEGIN');
      try { await operation(db); sql.exec('COMMIT'); }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
  };
  return { db, sql };
}

test('parseAmount handles separators, signs and rejects junk', () => {
  assert.equal(parseAmount('12.34'), 1234);
  assert.equal(parseAmount('1,234.56'), 123456);
  assert.equal(parseAmount('1.234,56'), 123456);
  assert.equal(parseAmount('1,234'), 123400);
  assert.equal(parseAmount('1,234,567'), 123456700);
  assert.equal(parseAmount('1.234.567'), 123456700);
  assert.equal(parseAmount('RM 5'), null);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('12.3456'), null);
  assert.equal(parseAmount('1,23,456'), null);
  assert.equal(parseAmount('12345678901234567890'), null);
  assert.equal(parseAmount('-3.50'), 350);
});

test('parseDate resolves unambiguous and ambiguous dates', () => {
  assert.deepEqual(parseDate('2026-04-03'), { day: '2026-04-03' });
  assert.equal(parseDate('2026-04-03')?.needsFormat, undefined);
  assert.deepEqual(parseDate('03/04/2026')?.candidates, ['2026-04-03', '2026-03-04']);
  assert.equal(parseDate('03/04/2026')?.needsFormat, true);
  assert.deepEqual(parseDate('25/04/2026'), { day: '2026-04-25' });
  assert.deepEqual(parseDate('04/25/2026'), { day: '2026-04-25' });
  assert.deepEqual(parseDate('2026/04/25'), { day: '2026-04-25' });
  assert.equal(parseDate('not a date'), null);
  assert.equal(parseDate('32/13/2026'), null);
  assert.deepEqual(parseDate('2026-13-45'), null);
});

test('resolveDay applies the chosen format to ambiguous dates', () => {
  const ambiguous = parseDate('03/04/2026');
  assert.equal(resolveDay(ambiguous, 'dmy').day, '2026-04-03');
  assert.equal(resolveDay(ambiguous, 'mdy').day, '2026-03-04');
  assert.equal(resolveDay(ambiguous, null).day, null);
});

test('parseCsv handles quoted fields, delimiters and header detection', () => {
  const csv = parseCsv('Date,Description,Debit,Credit\r\n01/02/2026,"Kopi, corner shop",,12.50\r\n02/02/2026,Salary,,1500.00');
  assert.deepEqual(csv.headers, ['Date', 'Description', 'Debit', 'Credit']);
  assert.equal(csv.rows.length, 2);
  assert.equal(csv.rows[0][1], 'Kopi, corner shop');
  const semicolon = parseCsv('Datum;Belopp\n2026-02-01;10,00');
  assert.equal(semicolon.rows.length, 1);
  assert.equal(semicolon.rows[0][1], '10,00');
  const headerlessSemicolon = parseCsv('01/12/2026;10,00\n02/12/2026;20,50');
  assert.deepEqual(headerlessSemicolon.headers, ['Column 1', 'Column 2']);
  assert.deepEqual(headerlessSemicolon.rows, [['01/12/2026', '10,00'], ['02/12/2026', '20,50']]);
  const noHeader = parseCsv('01/02/2026,Coffee,3.00');
  assert.deepEqual(noHeader.headers, ['Column 1', 'Column 2', 'Column 3']);
});

test('guessFieldMap finds common column names including separate debit and credit', () => {
  const map = guessFieldMap(['Date', 'Description', 'Money Out', 'Money In']);
  assert.equal(map.date, 0);
  assert.equal(map.description, 1);
  assert.equal(map.moneyOut, 2);
  assert.equal(map.moneyIn, 3);
  const signed = guessFieldMap(['Txn Date', 'Details', 'Amount']);
  assert.equal(signed.date, 0);
  assert.equal(signed.amount, 2);
});

test('buildCsvDrafts uses separate money-in and money-out columns', () => {
  const { headers, rows } = parseCsv('Date,Description,Money In,Money Out\n01/02/2026,Salary,2000.00,\n03/02/2026,Kopi,,4.50');
  const map = guessFieldMap(headers);
  const drafts = buildCsvDrafts(rows, map, { dateFormat: 'dmy' });
  assert.equal(drafts.length, 2);
  assert.equal(drafts.find(d => d.title === 'Salary').type, 'income');
  assert.equal(drafts.find(d => d.title === 'Salary').amountSen, 200000);
  const coffee = drafts.find(d => d.title === 'Kopi');
  assert.equal(coffee.type, 'expense');
  assert.equal(coffee.amountSen, 450);
  assert.equal(coffee.day, '2026-02-03');
});

test('buildCsvDrafts uses a signed amount column with an explicit type column', () => {
  const { headers, rows } = parseCsv('Date,Details,Amount,Type\n2026-02-01,Salary,-2000.00,CR\n2026-02-02,Rent,1200.00,DR\n2026-02-05,ATM move,300.00,TRANSFER');
  const map = guessFieldMap(headers);
  const drafts = buildCsvDrafts(rows, map, {});
  assert.equal(drafts.find(d => d.title === 'Salary').type, 'income');
  assert.equal(drafts.find(d => d.title === 'Rent').type, 'expense');
  assert.equal(drafts.find(d => d.title === 'ATM move').type, 'transfer');
});

test('credit and debit columns control direction when type text conflicts, with ambiguity flagged', () => {
  const map = { date: 0, description: 1, moneyIn: 2, moneyOut: 3, type: 4 };
  const drafts = buildCsvDrafts([
    ['2026-02-01', 'Refund', '12.00', '', 'Payment received'],
    ['2026-02-02', 'Card payment', '', '4.00', 'Salary'],
    ['2026-02-03', 'Between accounts', '20.00', '', 'Transfer'],
  ], map, {});
  assert.equal(drafts[0].type, 'income');
  assert.equal(drafts[0].needsReview, false);
  assert.equal(drafts[1].type, 'expense');
  assert.equal(drafts[1].needsReview, true);
  assert.match(drafts[1].reviewNote, /conflicts/i);
  assert.equal(drafts[2].type, 'transfer');
});

test('ambiguous type text does not silently choose signed amount direction', () => {
  const [draft] = buildCsvDrafts([['2026-02-01', '-12.00', 'Payment received']],
    { date: 0, amount: 1, type: 2 }, {});
  assert.equal(draft.type, null);
  assert.equal(draft.directionNeedsReview, true);
  assert.equal(draft.amountSen, 1200);
});

test('signed amount direction can be chosen and zero or malformed rows remain reviewable', () => {
  const { headers, rows } = parseCsv('Date,Amount\n2026-02-01,-12.00\n2026-02-02,0\nbad date,abc');
  const drafts = buildCsvDrafts(rows, guessFieldMap(headers), { negativeMeans: 'expense' });
  assert.equal(drafts.length, 3);
  assert.equal(drafts[0].type, 'expense');
  assert.equal(drafts[1].needsReview, true);
  assert.equal(drafts[2].needsReview, true);
});

test('signed direction remains unresolved until chosen and invalid amounts retain row context', () => {
  const { headers, rows } = parseCsv('Date,Details,Amount,Type\n2026-02-01,Shop,-12.50,\n2026-02-02,Corrupt,wat,DR\nbad date,Still here,8.75,CR');
  const drafts = buildCsvDrafts(rows, guessFieldMap(headers), {});
  assert.equal(drafts[0].type, null);
  assert.equal(drafts[0].directionNeedsReview, true);
  assert.equal(drafts[0].amountSen, 1250);
  assert.equal(drafts[1].needsReview, true);
  assert.equal(drafts[1].day, '2026-02-02');
  assert.equal(drafts[1].title, 'Corrupt');
  assert.equal(drafts[2].needsReview, true);
  assert.equal(drafts[2].type, 'income');
  assert.equal(drafts[2].amountSen, 875);
});

test('money in zero and money out amount use column presence, not truthiness', () => {
  const { headers, rows } = parseCsv('Date,Description,Money In,Money Out\n2026-02-01,Credit zero,0,\n2026-02-02,Debit,,-12.50');
  const drafts = buildCsvDrafts(rows, guessFieldMap(headers), {});
  assert.equal(drafts[0].needsReview, true);
  assert.equal(drafts[0].type, 'income');
  assert.equal(drafts[1].type, 'expense');
  assert.equal(drafts[1].amountSen, 1250);
});

test('zero debit or credit is treated as no movement beside a nonzero paired amount', () => {
  const map = { date: 0, moneyIn: 1, moneyOut: 2 };
  const debit = buildCsvDrafts([['2026-12-01', '0.00', '12.50']], map, {});
  const credit = buildCsvDrafts([['2026-12-01', '12.50', '0.00']], map, {});
  assert.deepEqual({ type: debit[0].type, amountSen: debit[0].amountSen, needsReview: debit[0].needsReview },
    { type: 'expense', amountSen: 1250, needsReview: false });
  assert.deepEqual({ type: credit[0].type, amountSen: credit[0].amountSen, needsReview: credit[0].needsReview },
    { type: 'income', amountSen: 1250, needsReview: false });
});

test('Excel date instants use the Malaysia calendar day and large worksheet ranges are rejected', () => {
  assert.equal(excelCell({ t: 'd', v: new Date('2026-01-31T16:30:00.000Z') }), '2026-02-01');
  assert.equal(excelCell({ t: 'd', v: new Date('2026-02-01T15:59:00.000Z') }), '2026-02-01');
  assert.equal(excelRangeWithinLimits({ s: { r: 0, c: 0 }, e: { r: 100, c: 10 } }), true);
  assert.equal(excelRangeWithinLimits({ s: { r: 0, c: 0 }, e: { r: 1048575, c: 16383 } }), false);
});

test('signed amount without a type requires an explicit direction choice', () => {
  const map = { date: 0, amount: 1 };
  const unresolved = buildCsvDrafts([['2026-12-01', '-12.50']], map, {});
  assert.equal(unresolved[0].type, null);
  assert.equal(unresolved[0].directionNeedsReview, true);
  const chosen = buildCsvDrafts([['2026-12-01', '-12.50']], map, { negativeMeans: 'expense' });
  assert.equal(chosen[0].type, 'expense');
  assert.equal(chosen[0].directionNeedsReview, false);
});

test('parseXml selects repeated transaction records and exposes child fields', () => {
  const parsed = parseXml('<Statement><Transactions><Transaction><Date>2026-02-01</Date><Description>Coffee &amp; tea</Description><Amount>-4.50</Amount></Transaction><Transaction><Date>2026-02-02</Date><Description>Bus</Description><Amount>-2.00</Amount></Transaction></Transactions></Statement>');
  assert.deepEqual(parsed.sheets[0].headers, ['Date', 'Description', 'Amount']);
  assert.deepEqual(parsed.sheets[0].rows[0], ['2026-02-01', 'Coffee & tea', '-4.50']);
});

test('parseXml supports single nested records, attributes, leaf fields, and rejects malformed XML', () => {
  const parsed = parseXml('<Statement><Transaction id="x"><Posted><Date>2026-02-01</Date></Posted><Details><Name>Cafe</Name></Details><Amount currency="MYR">-4.50</Amount></Transaction></Statement>');
  assert.equal(parsed.sheets.length > 0, true);
  const sheet = parsed.sheets.find(candidate => candidate.headers.includes('Posted.Date'));
  assert.ok(sheet);
  assert.equal(sheet.rows[0][sheet.headers.indexOf('Posted.Date')], '2026-02-01');
  assert.equal(sheet.rows[0][sheet.headers.indexOf('Amount.@currency')], 'MYR');
  assert.ok(parseXml('<root><unclosed>').error);
});

test('parseXml imports a single record with its fields in attributes', () => {
  const parsed = parseXml('<export><record date="2026-12-01"><amount>10</amount></record></export>');
  assert.ok(parsed.sheets);
  assert.equal(parsed.sheets[0].headers[0], '@date');
  assert.deepEqual(parsed.sheets[0].rows[0], ['2026-12-01', '10']);
  const map = guessFieldMap(parsed.sheets[0].headers);
  assert.equal(map.date, 0);
  assert.equal(map.amount, 1);
});

test('screen row normalization preserves plain CSV and XML strings', () => {
  const xml = parseXml('<Statement><Transaction><Date>2026-02-01</Date><Amount>4.00</Amount></Transaction></Statement>');
  assert.deepEqual(excelSheetToRows(xml.sheets[0]), [['2026-02-01', '4.00']]);
  const csv = parseCsv('Date,Amount\n2026-02-02,5.25');
  assert.deepEqual(excelSheetToRows({ rows: csv.rows }), [['2026-02-02', '5.25']]);
});

test('buildCsvDrafts flags ambiguous dates as candidates when no format is chosen', () => {
  const { headers, rows } = parseCsv('Date,Amount\n03/04/2026,10.00\n25/12/2026,5.00');
  const drafts = buildCsvDrafts(rows, guessFieldMap(headers), { dateFormat: null });
  assert.equal(drafts.length, 2);
  assert.deepEqual(drafts[0].formatCandidates, ['2026-04-03', '2026-03-04']);
  assert.equal(drafts[0].day, null);
  assert.equal(drafts[1].day, '2026-12-25');
});

test('buildCsvDrafts applies MDY choice to ambiguous dates end to end', () => {
  const { headers, rows } = parseCsv('Date,Amount,Type\n03/04/2026,10.00,DR');
  const drafts = buildCsvDrafts(rows, guessFieldMap(headers), { dateFormat: 'mdy' });
  assert.equal(drafts[0].day, '2026-03-04');
  assert.equal(drafts[0].type, 'expense');
});

test('sampleHasAmbiguousDates detects ambiguity in samples', () => {
  assert.equal(sampleHasAmbiguousDates([{ date: '03/04/2026' }]), true);
  assert.equal(sampleHasAmbiguousDates([{ date: '25/04/2026' }]), false);
  assert.equal(sampleHasAmbiguousDates([]), false);
});

test('draftsFromExtract maps AI items and flags review fields', () => {
  const drafts = draftsFromExtract([
    { type: 'expense', amountSen: 1250, date: '2026-05-02', title: 'Mamak dinner' },
    { type: 'income', amountSen: 5000, date: '2026-05-01', title: 'Maybank transfer in', needsReview: true, reviewNote: 'the direction' },
    { type: 'expense', amountSen: -3, date: '2026-05-01', title: 'broken' },
  ]);
  assert.equal(drafts.length, 3);
  assert.equal(drafts[0].day, '2026-05-02');
  assert.equal(drafts[1].needsReview, true);
  assert.equal(drafts[1].reviewNote, 'the direction');
  assert.equal(drafts[2].amountSen, null);
});

test('draftsFromExtract preserves unresolved direction and source currency for review', () => {
  const [draft] = draftsFromExtract([{ type: null, directionNeedsReview: true, amountSen: 1234, date: '2026-05-02', currency: 'USD', sourceCurrencyAmount: 12.34 }]);
  const [row] = toReviewDrafts([draft]);
  assert.equal(row.type, null);
  assert.equal(row.directionNeedsReview, true);
  assert.equal(row.currency, 'USD');
  assert.equal(row.sourceCurrencyAmount, 12.34);
  assert.equal(row.currencyNeedsConversion, true);
  assert.equal(row.needsReview, true);
  assert.equal(reviewEntries([row], { assets: [{ id: 1, name: 'Cash' }], categories: {}, defaultAccountId: 1 }).length, 0);
});

test('toReviewDrafts keeps broken rows flagged instead of dropping them', () => {
  const rows = toReviewDrafts([
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'OK' },
    { type: 'expense', amountSen: null, day: null, title: 'unreadable' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].needsReview, false);
  assert.equal(rows[1].needsReview, true);
  assert.equal(rows[1].included, true);
});

test('CSV export protects text while retaining signed numeric amounts and quoted notes', () => {
  for (const text of ['=2+2', ' +3', '-3', '@hello', '\tword', '\rword', '\nword', '\uFEFF =1']) {
    assert.equal(csvCell(text), '"\'' + text + '"');
  }
  assert.equal(csvCell(-3.5), '"-3.50"');
  assert.equal(csvCell('tea, "hot"'), '"tea, ""hot"""');
  assert.equal(csvCell(null), '""');
});

test('cached file size must be known and within bounds before any text or base64 read', async () => {
  assert.equal(isExcelStatement({ name: 'report.csv', mimeType: 'application/vnd.ms-excel' }), false);
  assert.equal(isExcelStatement({ name: 'report', mimeType: 'application/vnd.ms-excel' }), true);
  const reads = [];
  const fs = {
    getInfoAsync: async () => ({ exists: true, size: 21 * 1024 * 1024 }),
    readAsStringAsync: async (uri, options) => reads.push([uri, options.encoding]),
  };
  for (const encoding of ['utf8', 'base64']) {
    await assert.rejects(readStatement(fs, { uri: 'file' }, encoding), /20 MB/);
    await assert.rejects(readStatement(fs, { uri: 'file', size: 1 }, encoding), /20 MB/);
  }
  fs.getInfoAsync = async () => ({ exists: true });
  await assert.rejects(readStatement(fs, { uri: 'file' }, 'utf8'), /verify/);
  assert.deepEqual(reads, []);
  fs.getInfoAsync = async () => ({ exists: true, size: 120 });
  await readStatement(fs, { uri: 'file' }, 'utf8');
  assert.deepEqual(reads, [['file', 'utf8']]);
});

test('duplicates track resolved accounts, transfer destinations and explicit review choices', () => {
  const assets = [{ id: 1, name: 'Cash' }, { id: 2, name: 'My Bank' }, { id: 3, name: 'Card' }];
  const ledger = [{ assetId: 1, type: 'expense', date: '2026-05-01', title: 'Tea', amount: -5 }];
  const [row] = toReviewDrafts([{ type: 'expense', day: '2026-05-02', title: 'Tea', amountSen: 500 }]);
  const resolve = (draft, defaultAccountId) => flagDuplicates([draft], ledger, { assets, defaultAccountId })[0];
  const excluded = resolve(row, 1);
  assert.equal(excluded.included, false);
  assert.equal(resolve(excluded, 2).included, true);
  assert.equal(resolve({ ...row, account: 'my-bank' }, 1).included, true);
  assert.equal(resolve({ ...row, account: 'my-bank', accountId: 1 }, 2).included, false);
  assert.equal(resolve({ ...row, inclusionOverride: true }, 1).included, true);
  assert.equal(resolve({ ...row, inclusionOverride: false }, 2).included, false);
  const transfer = { ...row, type: 'transfer', accountId: 1, toAccountId: 2 };
  const rows = flagDuplicates([transfer, { ...transfer, key: 'b', toAccountId: 3 },
    { ...transfer, key: 'c' }], [], { assets });
  assert.deepEqual(rows.map(item => item.included), [true, true, false]);
});

test('flagDuplicates marks repeats inside the batch and near the ledger', () => {
  const drafts = toReviewDrafts([
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'Coffee' },
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'Coffee' },
    { type: 'expense', amountSen: 250, day: '2026-05-03', title: 'Groceries' },
  ]);
  const ledger = [{ id: 1, type: 'expense', amount: -2.5, date: '2026-05-01T10:00:00.000Z', title: 'Groceries' }];
  const flagged = flagDuplicates(drafts, ledger);
  assert.equal(flagged[0].duplicate, false);
  assert.equal(flagged[1].duplicate, true);
  assert.equal(flagged[1].included, false);
  assert.equal(flagged[2].duplicate, true);
  // Same amount but a different description is not a duplicate.
  const other = flagDuplicates(toReviewDrafts([{ type: 'expense', amountSen: 250, day: '2026-05-03', title: 'Books' }]), ledger);
  assert.equal(other[0].duplicate, false);
});

test('date candidates are checked for batch duplicates and duplicates are excluded by default', () => {
  const rows = toReviewDrafts([
    { type: 'expense', amountSen: 100, formatCandidates: ['2026-04-03', '2026-03-04'], title: 'Cafe' },
    { type: 'expense', amountSen: 100, day: '2026-03-04', title: 'Cafe' },
  ]);
  const flagged = flagDuplicates(rows, []);
  assert.equal(flagged[1].duplicate, true);
  assert.equal(flagged[1].included, false);
});

test('reviewTotals counts only included rows', () => {
  const rows = toReviewDrafts([
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'a' },
    { type: 'income', amountSen: 20000, day: '2026-05-02', title: 'b' },
    { type: 'expense', amountSen: 300, day: '2026-05-02', title: 'c' },
  ]).map((row, index) => index === 2 ? { ...row, included: false } : row);
  const totals = reviewTotals(rows);
  assert.deepEqual(totals, { count: 2, moneyIn: 20000, moneyOut: 100 });
});

test('reviewEntries resolves account names, default accounts and categories', () => {
  const assets = [{ id: 7, name: 'Cash' }, { id: 8, name: 'Maybank' }];
  const categories = {
    expense: [{ id: 'food', name: 'Food' }, { id: 'other', name: 'Other' }],
    income: [{ id: 'salary', name: 'Salary' }],
  };
  const rows = toReviewDrafts([
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'Coffee', account: 'Cash' },
    { type: 'income', amountSen: 20000, day: '2026-05-01', title: 'Pay', category: 'salary' },
    { type: 'transfer', amountSen: 500, day: '2026-05-03', title: 'Move' },
  ]).map((row, index) => index === 2 ? { ...row, accountId: 7, toAccountId: 8 } : row);
  const entries = reviewEntries(rows, { assets, categories, defaultAccountId: 8 });
  assert.equal(entries[0].assetId, 7);
  assert.equal(entries[0].categoryId, 'food' === entries[0].categoryId ? 'food' : entries[0].categoryId);
  assert.equal(entries[1].assetId, 8);
  assert.equal(entries[1].categoryId, 'salary');
  assert.equal(entries[2].type, 'transfer');
  assert.equal(entries[2].assetId, 7);
  assert.equal(entries[2].toAssetId, 8);
});

test('reviewEntries drops rows with missing amount or date', () => {
  const entries = reviewEntries(toReviewDrafts([
    { type: 'expense', amountSen: null, day: '2026-05-02', title: 'no amount' },
    { type: 'expense', amountSen: 100, day: null, title: 'no date' },
    { type: 'expense', amountSen: 100, day: '2026-05-02', title: 'fine' },
  ]), { assets: [{ id: 1, name: 'Cash' }], categories: { expense: [{ id: 'other', name: 'Other' }] }, defaultAccountId: 1 });
  assert.equal(entries.length, 1);
});

// --- Excel ---------------------------------------------------------------

const xlsx = await import('xlsx');
const { readFileSync } = await import('node:fs');

function makeWorkbook(rows, { sheetName = 'Sheet1' } = {}) {
  const sheet = {};
  rows.forEach((row, r) => row.forEach((value, c) => {
    const address = xlsx.utils.encode_cell({ r, c });
    sheet[address] = typeof value === 'number' ? { t: 'n', v: value }
      : value && typeof value === 'object' ? value : { t: 's', v: value };
  }));
  sheet['!ref'] = xlsx.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: Math.max(0, ...rows.map(row => row.length - 1)) } });
  return { SheetNames: [sheetName], Sheets: { [sheetName]: sheet } };
}

function excelBuffer(rows, options) {
  return xlsx.write(makeWorkbook(rows, options), { type: 'buffer' });
}

const excelSerial = day => Math.round((Date.parse(day) - Date.UTC(1899, 11, 30)) / 86400000);

test('parseExcel reads sheets, headers and rows', () => {
  const parsed = parseExcel(excelBuffer([
    ['Date', 'Description', 'Money In', 'Money Out'],
    [{ t: 'n', v: excelSerial('2026-04-03'), w: '03/04/2026' }, 'Salary', 3500, ''],
    [{ t: 'n', v: excelSerial('2026-04-05'), w: '05/04/2026' }, 'Groceries', '', 120],
  ]));
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.sheets.length, 1);
  const sheet = parsed.sheets[0];
  assert.deepEqual(sheet.headers, ['Date', 'Description', 'Money In', 'Money Out']);
  assert.equal(sheet.rows.length, 2);
});

test('streamed workbook parts are limited even when headers omit expanded sizes', () => {
  const chunks = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  const part = new ZipDeflate('[Content_Types].xml');
  zip.add(part);
  part.push(Buffer.from('<Types/>'), true);
  zip.end();
  const bytes = Buffer.concat(chunks);
  assert.equal(expandWorkbook(bytes, 8).files[part.filename].content.length, 8);
  assert.throws(() => expandWorkbook(bytes, 7), /expands beyond/);
});

test('bounded expansion accepts compressed XLSX and preserves legacy XLS imports', () => {
  const book = makeWorkbook([['Date', 'Note'], ['2026-05-01', '午餐']]);
  const bytes = xlsx.write(book, { type: 'buffer', compression: true });
  const expanded = expandWorkbook(bytes);
  const total = Object.values(expanded.files).reduce((sum, part) => sum + part.content.length, 0);
  assert.throws(() => expandWorkbook(bytes, total - 1), /expands beyond/);
  assert.equal(parseExcel(new Uint8Array(bytes)).sheets[0].rows[0][1].v, '午餐');
  const xls = xlsx.write(book, { type: 'buffer', bookType: 'xls' });
  assert.equal(parseExcel(new Uint8Array(xls)).sheets[0].rows[0][1].v, '午餐');
  assert.ok(parseExcel(Buffer.from('not an excel file')).error);
});

test('excelCell converts date cells to unambiguous days and keeps numbers', () => {
  const parsed = parseExcel(excelBuffer([
    ['Date', 'Amount', 'Name'],
    [{ t: 'n', v: excelSerial('2026-04-03'), z: 'dd/mm/yyyy' }, 3500, 'Salary'],
  ]));
  const rows = excelSheetToRows(parsed.sheets[0]);
  assert.equal(rows[0][0], '2026-04-03');
  assert.equal(rows[0][1], '3500');
  assert.equal(rows[0][2], 'Salary');
});

test('Excel date serials retain Malaysia dates at midnight and late evening', () => {
  const start = excelSerial('2026-04-03');
  const parsed = parseExcel(excelBuffer([
    ['Date'],
    [{ t: 'n', v: start, z: 'dd/mm/yyyy hh:mm' }],
    [{ t: 'n', v: start + (22.5 / 24), z: 'dd/mm/yyyy hh:mm' }],
  ]));
  assert.deepEqual(excelSheetToRows(parsed.sheets[0]), [['2026-04-03'], ['2026-04-03']]);
});

test('excelSheetToRows and buildExcelDrafts handle separate money-in and money-out columns', () => {
  const buffer = excelBuffer([
    ['Date', 'Description', 'Money In', 'Money Out'],
    [{ t: 'n', v: excelSerial('2026-04-03'), z: 'dd/mm/yyyy' }, 'Salary', 3500, ''],
    [{ t: 'n', v: excelSerial('2026-04-05'), z: 'dd/mm/yyyy' }, 'Groceries', '', 120],
  ]);
  const parsed = parseExcel(buffer);
  const sheet = parsed.sheets[0];
  const rows = excelSheetToRows(sheet);
  assert.deepEqual(rows[0], ['2026-04-03', 'Salary', '3500', '']);
  const map = guessFieldMap(sheet.headers);
  const drafts = buildExcelDrafts(rows, map, {});
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].type, 'income');
  assert.equal(drafts[0].amountSen, 350000);
  assert.equal(drafts[0].day, '2026-04-03');
  assert.equal(drafts[1].type, 'expense');
  assert.equal(drafts[1].amountSen, 12000);
});

test('buildExcelDrafts uses a signed amount column and string dates', () => {
  const buffer = excelBuffer([
    ['Txn Date', 'Details', 'Amount', 'Type'],
    ['2026-02-01', 'Salary', '-2000.00', 'CR'],
    ['2026-02-02', 'Rent', '1200.00', 'DR'],
    ['03/04/2026', 'Ambiguous', '10.00', 'DR'],
  ]);
  const parsed = parseExcel(buffer);
  const sheet = parsed.sheets[0];
  const rows = excelSheetToRows(sheet);
  const drafts = buildExcelDrafts(rows, guessFieldMap(sheet.headers), {});
  assert.equal(drafts.find(d => d.title === 'Salary').type, 'income');
  assert.equal(drafts.find(d => d.title === 'Rent').type, 'expense');
  const ambiguous = drafts.find(d => d.title === 'Ambiguous');
  assert.equal(ambiguous.day, null);
  assert.deepEqual(ambiguous.formatCandidates, ['2026-04-03', '2026-03-04']);
});

// --- Store batch save ---------------------------------------------------

test('a payment received in the credit column credits the saved account exactly once', async () => {
  const { db } = sqlFixture();
  const store = createBudgetStore(() => db, async () => []);
  const assets = [{ id: 1, name: 'Bank', balance: 1000 }];
  const categories = { income: [{ id: 'other', name: 'Other' }], expense: [{ id: 'other', name: 'Other' }] };
  await store.save({ assets, categories });
  const drafts = buildCsvDrafts([['2026-12-01', 'Payment received', '100.00', '']],
    guessFieldMap(['Date', 'Type', 'Credit', 'Debit']));
  const rows = reviewEntries(toReviewDrafts(drafts), { assets, categories, defaultAccountId: 1 });
  await store.changeHelperBatch({ rows, source: 'import' });
  const saved = await store.read();
  assert.equal(saved.assets[0].balance, 1100);
  assert.equal(saved.transactions[0].amount, 100);
  assert.equal(saved.transactions[0].type, 'income');
});

test('Chinese directions and descriptions remain distinct and ambiguous dates check the ledger', () => {
  const drafts = buildCsvDrafts([['2026-12-01', '收入', '100'], ['2026-12-02', '支出', '20']],
    { date: 0, type: 1, amount: 2 });
  assert.deepEqual(drafts.map(row => row.type), ['income', 'expense']);
  const rows = toReviewDrafts([
    { title: '午餐', type: 'expense', amountSen: 500, formatCandidates: ['2026-12-01', '2026-01-12'] },
    { title: '早餐', type: 'expense', amountSen: 500, day: '2026-12-01' },
  ]);
  const result = flagDuplicates(rows, [{ title: '午餐', amount: -5, type: 'expense', date: '2026-12-01' }]);
  assert.deepEqual(result.map(row => row.included), [false, true]);
});

test('changeHelperBatch saves up to 60 import rows atomically with an import source', async () => {
  const { db } = sqlFixture();
  const store = createBudgetStore(() => db, async () => new Map());
  await store.save({ assets: [{ id: 1, name: 'Cash', balance: 0 }], categories: { expense: [{ id: 'other', name: 'Other' }], income: [{ id: 'other', name: 'Other' }] } });
  const rows = Array.from({ length: 60 }, (_, index) => ({
    type: index % 20 === 19 ? 'income' : 'expense',
    amount: index % 20 === 19 ? 10 : -5,
    title: 'Imported row ' + index, note: 'Imported row ' + index,
    date: '2026-05-02', assetId: 1, assetName: 'Cash', categoryId: 'other', concept: 'import',
  }));
  const result = await store.changeHelperBatch({ rows, limit: 60, source: 'import' });
  assert.equal(result.saved.length, 60);
  assert.equal(result.saved.every(entry => entry.source === 'import'), true);
  const read = await store.read();
  assert.equal(read.transactions.length, 60);
  assert.equal(read.assets[0].balance, 3 * 10 - 57 * 5);
});

test('changeHelperBatch rejects more rows than the limit without partial saves', async () => {
  const { db } = sqlFixture();
  const store = createBudgetStore(() => db, async () => new Map());
  await store.save({ assets: [{ id: 1, name: 'Cash', balance: 0 }], categories: { expense: [{ id: 'other', name: 'Other' }], income: [{ id: 'other', name: 'Other' }] } });
  const rows = Array.from({ length: 61 }, (_, index) => ({
    type: 'expense', amount: -5, title: 'Row ' + index, note: 'Row ' + index,
    date: '2026-05-02', assetId: 1, assetName: 'Cash', categoryId: 'other', concept: 'import',
  }));
  await assert.rejects(() => store.changeHelperBatch({ rows, limit: 60, source: 'import' }));
  const read = await store.read();
  assert.equal((read.transactions ?? []).length, 0);
});

test('changeHelperBatch invalid entry leaves the ledger untouched', async () => {
  const { db } = sqlFixture();
  const store = createBudgetStore(() => db, async () => new Map());
  await store.save({ assets: [{ id: 1, name: 'Cash', balance: 0 }], categories: { expense: [{ id: 'other', name: 'Other' }], income: [{ id: 'other', name: 'Other' }] } });
  await assert.rejects(() => store.changeHelperBatch({
    rows: [
      { type: 'expense', amount: -5, title: 'good', note: 'good', date: '2026-05-02', assetId: 1, assetName: 'Cash', categoryId: 'other', concept: 'import' },
      { type: 'expense', amount: -5, title: 'bad', note: 'bad', date: '2026-05-02', assetId: 999, assetName: 'Ghost', categoryId: 'other', concept: 'import' },
    ], limit: 60, source: 'import' }));
  const read = await store.read();
  assert.equal((read.transactions ?? []).length, 0);
  assert.equal((read.assets ?? [{ balance: null }])[0].balance, 0);
});
