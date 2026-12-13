import xlsx, { read as readWorkbook, utils } from 'xlsx';
import sax from 'sax';
import { transactionDay } from './budget-store.js';
import { expandWorkbook, WorkbookLimitError } from './statement-files.js';

// Shared core for both batch-import entry points: AI chat attachments and the
// Settings import. Everything here runs locally in the app except the AI
// extraction call itself.

const maxDrafts = 60;
const maxSheetRows = 20000;
const maxSheetColumns = 256;
const maxSheetCells = 500000;
export function excelRangeWithinLimits(range, totalCells = 0) {
  if (!range) return true;
  const rowCount = range.e.r - range.s.r + 1;
  const columnCount = range.e.c - range.s.c + 1;
  return rowCount > 0 && columnCount > 0 && rowCount <= maxSheetRows &&
    columnCount <= maxSheetColumns && totalCells + rowCount * columnCount <= maxSheetCells;
}
const clean = value => String(value ?? '').trim();
const roundSen = value => {
  const sen = Math.round(value * 100);
  return Number.isSafeInteger(sen) ? sen : null;
};

export function parseAmount(text) {
  const input = clean(text);
  const raw = input.replace(/^[-+]/, '');
  if (!raw || !/^\d+(?:[.,]\d+)*$/.test(raw)) return null;
  const marks = [...raw.matchAll(/[.,]/g)].map(match => match[0]);
  if (!marks.length) return roundSen(Number(raw));
  const groups = raw.split(/[.,]/);
  const sameMark = marks.every(mark => mark === marks[0]);
  let normalized;
  if (!sameMark) {
    const decimalLength = groups.at(-1).length;
    if (decimalLength < 1 || decimalLength > 2) return null;
    const integerGroups = groups.slice(0, -1);
    if (integerGroups[0].length < 1 || integerGroups[0].length > 3 || integerGroups.slice(1).some(group => group.length !== 3)) return null;
    normalized = integerGroups.join('') + '.' + groups.at(-1);
  } else if (groups.length > 2) {
    if (groups[0].length < 1 || groups[0].length > 3 || groups.slice(1).some(group => group.length !== 3)) return null;
    normalized = groups.join('');
  } else {
    const fractionLength = groups[1].length;
    if (fractionLength === 3) normalized = groups.join('');
    else if (fractionLength <= 2) normalized = groups[0] + '.' + groups[1];
    else return null;
  }
  return roundSen(Number(normalized));
}

// Date formats: D/M/Y, M/D/Y and Y-M-D (with / - . or space separators).
export const dateFormats = [
  { id: 'dmy', label: 'DD/MM/YYYY · 03/04/2026 = 3 April 2026' },
  { id: 'mdy', label: 'MM/DD/YYYY · 03/04/2026 = 4 March 2026' },
  { id: 'ymd', label: 'YYYY-MM-DD · 2026-04-03' },
];

const dateShape = /^(\d{1,4})[/.\- ](\d{1,2}|[A-Za-z]{3,})[/.\- ](\d{2,4})$/;
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function monthNumber(token) {
  if (/^\d{1,2}$/.test(token)) return Number(token);
  const match = monthNames.findIndex(name => name === token.slice(0, 3).toLowerCase());
  return match >= 0 ? match + 1 : null;
}

// Returns { day } for an unambiguous date, { needsFormat: true } for an
// ambiguous d/m vs m/d value, or null when the text is not a date.
export function parseDate(text, format) {
  const match = clean(text).match(dateShape);
  if (!match) return null;
  const [, first, monthToken, last] = match;
  const year = Number(first.length === 4 ? first : last.length === 4 ? last : NaN);
  if (!Number.isFinite(year) || year < 1970 || year > 2100) return null;
  const rest = first.length === 4 ? [monthToken, last] : [first, monthToken];
  if (first.length !== 4 && last.length !== 4) return null;
  const a = Number(rest[0]), b = Number(rest[1]);
  if (first.length === 4) {
    const month = monthNumber(monthToken);
    const day = Number(last);
    return validDay(year, month, day) ? { day: `${year}-${pad(month)}-${pad(day)}` } : null;
  }
  if (a > 12 && b <= 12) return validDay(year, b, a) ? { day: `${year}-${pad(b)}-${pad(a)}` } : null;
  if (b > 12 && a <= 12) return validDay(year, a, b) ? { day: `${year}-${pad(a)}-${pad(b)}` } : null;
  if (a === b) return validDay(year, a, a) ? { day: `${year}-${pad(a)}-${pad(a)}` } : null;
  if (a > 12 || b > 12) return null;
  if (!format || format === 'dmy') return needsFormat(year, b, a);
  if (format === 'mdy') return needsFormat(year, a, b);
  return null;
}

function needsFormat(year, x, y) {
  return { needsFormat: true, candidates: [`${year}-${pad(x)}-${pad(y)}`, `${year}-${pad(y)}-${pad(x)}`] };
}

function validDay(year, month, day) {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return false;
  return new Date(Date.UTC(year, month - 1, day)).getUTCDate() === day;
}

const pad = value => String(value).padStart(2, '0');

// Resolve a parsed date against the chosen format. Ambiguous d/m values keep
// both candidates so the review sheet can ask the user which format applies.
export function resolveDay(date, format) {
  if (!date) return { day: null };
  if (date.needsFormat) {
    if (!format || format === 'ymd') return { day: null, formatCandidates: date.candidates };
    return { day: format === 'mdy' ? date.candidates[1] : date.candidates[0] };
  }
  return { day: date.day };
}

export function sampleHasAmbiguousDates(samples) {
  return (samples ?? []).some(({ date, day, formatCandidates }) =>
    formatCandidates != null || parseDate(date)?.needsFormat === true);
}

// --- CSV ----------------------------------------------------------------

export function parseCsv(text) {
  const rows = [];
  let record = [], field = '', quoted = false;
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Pick one delimiter for the whole file: commas inside quoted fields or
  // decimal commas must not split a semicolon- or tab-delimited file.
  const lines = input.split('\n').filter(line => line.trim());
  const separatorCount = (line, mark) => {
    let count = 0, inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') {
        if (inQuotes && line[i + 1] === '"') i++;
        else inQuotes = !inQuotes;
      } else if (!inQuotes && line[i] === mark) count++;
    }
    return count;
  };
  const choices = [',', ';', '\t'].map(mark => {
    const counts = lines.map(line => separatorCount(line, mark)).filter(count => count > 0);
    if (!counts.length) return { mark, score: 0 };
    const average = counts.reduce((sum, count) => sum + count, 0) / counts.length;
    const variance = counts.reduce((sum, count) => sum + (count - average) ** 2, 0) / counts.length;
    let dateHits = 0, amountHits = 0;
    for (const line of lines) {
      const cells = line.split(mark).map(cell => cell.trim().replace(/^"|"$/g, ''));
      if (cells.some(cell => parseDate(cell))) dateHits++;
      if (cells.some(cell => parseAmount(cell) != null)) amountHits++;
    }
    return { mark, score: counts.length * 1000 + average * 10 - variance + dateHits * 3 + amountHits };
  }).sort((a, b) => b.score - a.score);
  const chosen = choices[0].score > 0 ? choices[0].mark : ',';
  for (let index = 0; index <= input.length; index++) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') { field += '"'; index++; }
        else quoted = false;
      } else field += character ?? '';
      continue;
    }
    if (character === '"' && !field) { quoted = true; continue; }
    if (character === chosen || character === '\n' || character === undefined) {
      record.push(field); field = '';
      if (character === '\n' || character === undefined) {
        if (record.some(cell => cell.trim() !== '')) rows.push(record);
        record = [];
      }
    } else field += character;
  }
  if (!rows.length) return { headers: [], rows: [] };
  // Header detection: the first row is a header when none of its cells parses
  // as a date or an amount (data rows nearly always contain one of those).
  const headerRow = rows[0];
  const firstIsHeader = !headerRow.some(cell => parseDate(cell) != null || parseAmount(cell) != null);
  return {
    headers: firstIsHeader ? headerRow.map((cell, index) => clean(cell) || 'Column ' + (index + 1)) : headerRow.map((_, index) => 'Column ' + (index + 1)),
    rows: firstIsHeader ? rows.slice(1) : rows,
  };
}

// Turn a simple statement XML document into a tabular sheet. Repeated record
// elements (for example <Transaction>) become rows; child element names are
// retained as headers so the normal field mapper can be used.
export function parseXml(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const root = { name: '#root', children: [] }, stack = [root];
  let parseError = null;
  const parser = sax.parser(true, { trim: true, normalize: true });
  parser.onerror = error => { parseError = error; };
  parser.onopentag = tag => {
    const node = { name: tag.name.split(':').pop(), attributes: tag.attributes ?? {}, text: '', children: [] };
    stack.at(-1).children.push(node); stack.push(node);
  };
  parser.ontext = value => { stack.at(-1).text += value; };
  parser.oncdata = value => { stack.at(-1).text += value; };
  parser.onclosetag = () => { if (stack.length > 1) stack.pop(); };
  try { parser.write(source).close(); } catch (error) { parseError = error; }
  if (parseError) return { error: 'Could not read the XML file.' };
  const all = [];
  const visit = node => { for (const child of node.children) { all.push(child); visit(child); } };
  visit(root);
  const groups = new Map();
  for (const node of all) {
    const key = node.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  const candidateGroups = [...groups].map(([name, records]) => {
    const rows = records.map(record => {
      const values = {};
      for (const [attribute, value] of Object.entries(record.attributes ?? {})) values['@' + attribute.split(':').pop()] = String(value);
      const flatten = (node, prefix = '') => {
        for (const [attribute, value] of Object.entries(node.attributes ?? {})) values[`${prefix || node.name}.@${attribute.split(':').pop()}`] = String(value);
        const parts = node.children;
        if (!parts.length) { const key = prefix || node.name; values[key] = node.text.trim(); return; }
        for (const child of parts) flatten(child, prefix ? `${prefix}.${child.name}` : (parts.length && child.children.length ? `${node.name}.${child.name}` : child.name));
      };
      for (const child of record.children) flatten(child, child.children.length ? child.name : '');
      return values;
    });
    const hasFields = rows.some(row => Object.keys(row).length > 0);
    return hasFields ? { name, rows, nodes: records } : null;
  }).filter(Boolean).filter(group => group.rows.length > 1);
  // A single transaction record is valid too; discard only the document root.
  const chosen = candidateGroups.length ? candidateGroups : [...groups].map(([name, nodes]) => ({ name, nodes }))
    .filter(({ nodes }) => nodes.length === 1 && (nodes[0].children.length > 1 || Object.keys(nodes[0].attributes).length > 0))
    .map(({ name, nodes }) => ({ name, rows: (() => {
      const values = {};
      for (const [attribute, value] of Object.entries(nodes[0].attributes ?? {})) values['@' + attribute.split(':').pop()] = String(value);
      const flatten = (node, prefix = '') => {
        for (const [attribute, value] of Object.entries(node.attributes ?? {})) values[`${prefix || node.name}.@${attribute.split(':').pop()}`] = String(value);
        if (!node.children.length) { values[prefix || node.name] = node.text.trim(); return; }
        for (const child of node.children) flatten(child, prefix ? `${prefix}.${child.name}` : child.name);
      };
      for (const child of nodes[0].children) flatten(child, child.children.length ? child.name : '');
      return [values];
    })() }));
  if (!chosen.length) return { error: 'No transaction elements were found in this XML file.' };
  return { sheets: chosen.map(({ name, rows }) => {
    const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
    return { name, headers, rows: rows.map(row => headers.map(header => row[header] ?? '')) };
  }) };
}

const guessMap = {
  date: /^(date|txn date|transaction date|post(ed)? date|tarikh|日期|时间|交易日期|value date|post date|booking date)$/i,
  description: /^(description|details|narration|payee|merchant|memo|reference|particulars|transaction|remarks|keterangan|描述|说明|交易|摘要)$/i,
  amount: /^(amount|total|jumlah|金额|数额|transaction amount|amt)$/i,
  type: /^(type|dr\/cr|d\/c|direction|transaction type|类别|类型)$/i,
  account: /^(account|account name|from|from account|source|wallet|bank|akaun|账户|账户名称)$/i,
  category: /^(category|categories|kategori|类别|分类)$/i,
  currency: /^(currency|ccy|currency code|curr)$/i,
  moneyIn: /^(money in|credit|credits|cr|deposit|deposits|amount credit|credit amount|money-in|income|收入|存入|贷方金额|credit\(s\))$/i,
  moneyOut: /^(money out|debit|debits|dr|withdrawal|withdrawals|amount debit|debit amount|money-out|expense|支出|支出金额|借方金额|debit\(s\)|paid out|withdrawal amount)$/i,
};

export function guessFieldMap(headers) {
  const map = {};
  headers.forEach((header, index) => {
    for (const [field, pattern] of Object.entries(guessMap)) {
      const normalized = clean(header);
      const leaf = normalized.split(/[.@]/).pop();
      if (map[field] == null && (pattern.test(normalized) || pattern.test(leaf))) { map[field] = index; break; }
    }
  });
  if (map.amount == null && map.moneyIn != null && map.moneyOut != null) map.amount = -1; // paired columns
  return map;
}

export const typeKeywords = {
  expense: /\b(expense|withdraw|withdrawal|debit|dr|purchase|payment|spent|belanja)\b|支出|支付|借方/i,
  income: /\b(income|salary|deposit|refund|credit|cr|received|money in)\b|收入|贷方/i,
  transfer: /\b(transfer|pindahan)\b|转账/i,
};

function typeSignals(text) {
  const value = clean(text);
  if (!value) return { type: null, ambiguous: false };
  if (typeKeywords.transfer.test(value)) return { type: 'transfer', ambiguous: false };
  const expense = typeKeywords.expense.test(value);
  const income = typeKeywords.income.test(value);
  if (expense && income) return { type: null, ambiguous: true };
  return { type: income ? 'income' : expense ? 'expense' : null, ambiguous: false };
}

export function buildCsvDrafts(rows, map, { dateFormat, negativeMeans = null } = {}) {
  const drafts = [];
  for (const [sourceIndex, row] of rows.entries()) {
    const date = parseDate(row[map.date]);
    const rowTitle = map.description != null ? clean(row[map.description]).slice(0, 100) : '';
    const { day, formatCandidates } = resolveDay(date, dateFormat);
    let amountSen = null, type = null;
    let needsReview = false, reviewNote = null, directionNeedsReview = false;
    const typeText = map.type != null ? clean(row[map.type]) : '';
    if (map.moneyIn != null && map.moneyOut != null) {
      const inRaw = clean(row[map.moneyIn]), outRaw = clean(row[map.moneyOut]);
      const inPresent = inRaw !== '', outPresent = outRaw !== '';
      const moneyIn = inPresent ? parseAmount(inRaw) : null;
      const moneyOut = outPresent ? parseAmount(outRaw) : null;
      // The dedicated credit/debit columns are authoritative. Type text may
      // only override them when it explicitly says this is a transfer.
      const inMoves = inPresent && moneyIn != null && moneyIn > 0;
      const outMoves = outPresent && moneyOut != null && moneyOut > 0;
      amountSen = inMoves && !outMoves ? moneyIn : outMoves && !inMoves ? moneyOut : null;
      const typeInfo = typeSignals(typeText);
      type = typeInfo.type === 'transfer' ? 'transfer' :
        inMoves && !outMoves ? 'income' : outMoves && !inMoves ? 'expense' :
        inPresent && !outPresent ? 'income' : 'expense';
      if (inMoves && outMoves) { type = null; needsReview = true; reviewNote = 'Both money-in and money-out have values'; }
      else if (inMoves || outMoves) {
        const otherInvalid = inMoves ? outPresent && moneyOut == null : inPresent && moneyIn == null;
        if (otherInvalid) { needsReview = true; reviewNote = 'Could not read the other money column'; }
      } else { needsReview = true; reviewNote = 'No nonzero amount was found'; }
      if ((inMoves && !outMoves && typeInfo.type === 'expense') ||
          (outMoves && !inMoves && typeInfo.type === 'income')) {
        needsReview = true;
        reviewNote = [reviewNote, 'Type text conflicts with the money-in or money-out column'].filter(Boolean).join('; ');
      }
    } else if (map.amount != null) {
      const rawAmount = clean(row[map.amount]);
      const typeInfo = map.type != null ? typeSignals(typeText) : { type: null, ambiguous: false };
      const negative = /^-/.test(rawAmount);
      amountSen = parseAmount(rawAmount);
      type = typeInfo.type ?? (typeInfo.ambiguous ? null : negativeMeans ? (negative === (negativeMeans === 'income') ? 'income' : 'expense') : null);
      if (typeInfo.ambiguous || (!type && !negativeMeans)) {
        needsReview = true; directionNeedsReview = true;
        reviewNote = typeInfo.ambiguous ? 'Type text has conflicting direction words' : 'Choose what a negative amount means';
      }
      if (typeInfo.type && typeInfo.type !== 'transfer' && negativeMeans &&
          typeInfo.type !== (negative === (negativeMeans === 'income') ? 'income' : 'expense')) {
        // Do not silently reinterpret the sign when the user's sign convention
        // and the explicit type column disagree.
        needsReview = true; directionNeedsReview = true;
        reviewNote = 'Amount sign conflicts with the type column';
        type = null;
      }
      if (amountSen == null) { needsReview = true; reviewNote = 'Amount could not be read'; }
    }
    if (!date) { needsReview = true; reviewNote = [reviewNote, 'Date could not be read'].filter(Boolean).join('; '); }
    if (!day && !formatCandidates) { needsReview = true; reviewNote = [reviewNote, 'Date could not be read'].filter(Boolean).join('; '); }
    if (amountSen === 0) { amountSen = null; needsReview = true; reviewNote = [reviewNote, 'Zero amount needs review'].filter(Boolean).join('; '); }
    drafts.push({
      type, amountSen, day, formatCandidates,
      title: rowTitle,
      account: map.account != null ? clean(row[map.account]).slice(0, 60) : null,
      category: map.category != null ? clean(row[map.category]).slice(0, 60) : null,
      currency: map.currency != null ? clean(row[map.currency]).toUpperCase() : null,
      needsReview, directionNeedsReview, reviewNote, index: sourceIndex,
    });
  }
  return drafts;
}

// Build drafts from the AI extract items (receipts and statement screenshots).
// The model reports dateFormat when the document's dates are ambiguous.
export function draftsFromExtract(extracted) {
  if (!Array.isArray(extracted)) return [];
  return extracted.filter(item => item && typeof item === 'object').map((item, index) => {
    const day = typeof item.date === 'string' && parseDate(item.date, item.dateFormat || 'ymd')?.day;
    const directionNeedsReview = Boolean(item.directionNeedsReview);
    const currency = typeof item.currency === 'string' ? item.currency.trim().toUpperCase() : null;
    const currencyNeedsConversion = Boolean(item.currencyNeedsConversion || (currency && currency !== 'MYR' && currency !== 'RM'));
    return {
      type: directionNeedsReview ? null : ['expense', 'income', 'transfer'].includes(item.type) ? item.type : null,
      amountSen: Number.isSafeInteger(item.amountSen) && item.amountSen > 0 ? item.amountSen : null,
      day: day ?? null,
      title: typeof item.title === 'string' ? item.title.trim().slice(0, 100) : '',
      account: typeof item.account === 'string' ? item.account.trim().slice(0, 60) : null,
      category: null,
      currency,
      sourceCurrencyAmount: item.sourceCurrencyAmount != null && Number.isFinite(Number(item.sourceCurrencyAmount)) ? Number(item.sourceCurrencyAmount) : null,
      currencyNeedsConversion,
      directionNeedsReview,
      needsReview: Boolean(item.needsReview) || directionNeedsReview || currencyNeedsConversion,
      reviewNote: typeof item.reviewNote === 'string' ? item.reviewNote.slice(0, 200) : null,
      index,
    };
  }).slice(0, maxDrafts);
}

// --- Excel (xlsx) ---------------------------------------------------------

export function parseExcel(buffer) {
  let workbook;
  try {
    // Keep date-formatted cells as raw Excel serials; converting them to JS
    // Dates applies a timezone and can shift a Malaysia calendar day.
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const options = { type: 'buffer', cellDates: false, cellNF: true };
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      workbook = xlsx.parse_zip(expandWorkbook(bytes), options);
    } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
      workbook = readWorkbook(bytes, options); // Legacy binary .xls
    } else {
      return { error: 'Choose an Excel workbook or import a CSV file instead.' };
    }
  } catch (error) {
    if (error instanceof WorkbookLimitError) return { error: error.message };
    return { error: 'Could not read the Excel file.' };
  }
  const sheets = workbook.SheetNames ?? [];
  if (!sheets.length) return { error: 'This Excel file has no sheets.' };
  const parsedSheets = [];
  let totalCells = 0;
  for (const name of sheets) {
    const sheet = workbook.Sheets[name];
    const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
    const range = sheet?.['!ref'] ? utils.decode_range(sheet['!ref']) : null;
    if (range) {
      const rowCount = range.e.r - range.s.r + 1;
      const columnCount = range.e.c - range.s.c + 1;
      if (!excelRangeWithinLimits(range, totalCells)) {
        return { error: 'This Excel file has a worksheet that is too large to import safely. Reduce its used range and try again.' };
      }
      totalCells += rowCount * columnCount;
    }
    const rows = [];
    if (range) {
      for (let r = range.s.r; r <= range.e.r; r++) {
        const row = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          const cell = sheet[utils.encode_cell({ r, c })] ?? null;
          row.push(cell && date1904 ? { ...cell, _date1904: true } : cell);
        }
        rows.push(row);
      }
    }
    const dataRows = rows.filter(row => row.some(cell => cell != null && String(cell?.v ?? '').trim() !== ''));
    const firstIsHeader = dataRows.length > 0 && !dataRows[0].some(cell =>
      cell?.t === 'n' || cell?.t === 'd' || parseDate(String(cell?.v ?? '')) != null);
    const headers = dataRows.length
      ? dataRows[0].map((cell, index) => clean(String(cell?.v ?? '')) || 'Column ' + (index + 1))
      : [];
    parsedSheets.push({ name, headers, rows: firstIsHeader ? dataRows.slice(1) : dataRows });
  }
  return { sheets: parsedSheets };
}

// Normalise one Excel cell to the string form the CSV path expects. Date
// formatted serials become YYYY-MM-DD without a timezone conversion; every
// other cell keeps its value.
export function excelCell(cell) {
  if (cell == null) return '';
  if (typeof cell !== 'object') return String(cell);
  if (cell.t === 'n' && typeof cell.v === 'number' && cell.z && xlsx.SSF.is_date(cell.z)) {
    const parts = xlsx.SSF.parse_date_code(cell.v, { date1904: Boolean(cell._date1904) });
    if (parts) return `${parts.y}-${pad(parts.m)}-${pad(parts.d)}`;
  }
  if (cell.t === 'd') {
    const date = cell.v instanceof Date ? cell.v : new Date(cell.v);
    if (!Number.isFinite(date.getTime())) return '';
    // SheetJS's Date can carry a timezone-adjusted instant even for a plain
    // Excel date serial. Prefer its formatted display value, which preserves
    // the workbook's calendar date (including late-night timestamps).
    const displayDate = String(cell.w ?? '').match(/^(\d{1,4}[/.\-]\d{1,2}[/.\-]\d{2,4})/)?.[1];
    if (displayDate) {
      const format = /d.*m/i.test(cell.z ?? '') && (cell.z ?? '').toLowerCase().indexOf('d') < (cell.z ?? '').toLowerCase().indexOf('m') ? 'dmy' :
        /m.*d/i.test(cell.z ?? '') && (cell.z ?? '').toLowerCase().indexOf('m') < (cell.z ?? '').toLowerCase().indexOf('d') ? 'mdy' : 'ymd';
      const parsed = parseDate(displayDate, format);
      if (parsed?.day) return parsed.day;
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const part = type => parts.find(item => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  }
  if (typeof cell.v === 'number') return String(cell.v);
  return String(cell.v ?? '');
}

export function excelSheetToRows(sheet) {
  return (sheet?.rows ?? []).map(row => row.map(excelCell));
}

export const buildExcelDrafts = buildCsvDrafts;

// --- Review drafts ------------------------------------------------------

// Review drafts are the editable rows shared by both entry points. Invalid
// amounts or dates flag the row instead of silently dropping it, and
// ambiguous dates keep both candidates until the user picks a format.
export function toReviewDrafts(drafts) {
  return (drafts ?? []).map((draft, index) => {
    const amountSen = Number.isSafeInteger(draft?.amountSen) && draft.amountSen > 0 ? draft.amountSen : null;
    const date = draft?.day ? parseDate(draft.day, 'ymd') : null;
    const directionNeedsReview = Boolean(draft?.directionNeedsReview);
    const currency = draft?.currency ? clean(draft.currency).toUpperCase() : null;
    const currencyNeedsConversion = Boolean(draft?.currencyNeedsConversion || (currency && currency !== 'MYR' && currency !== 'RM'));
    return {
      key: 'row-' + index,
      type: ['expense', 'income', 'transfer'].includes(draft?.type) && !directionNeedsReview ? draft.type : null,
      amountSen,
      day: date?.day ?? null,
      formatCandidates: date?.needsFormat ? date.candidates : draft?.formatCandidates ?? null,
      title: clean(draft?.title).slice(0, 100),
      account: draft?.account ? clean(draft.account).slice(0, 60) : null,
      accountId: null,
      toAccountId: null,
      category: draft?.category ?? null,
      currency,
      sourceCurrencyAmount: draft?.sourceCurrencyAmount != null && Number.isFinite(Number(draft.sourceCurrencyAmount)) ? Number(draft.sourceCurrencyAmount) : null,
      currencyNeedsConversion,
      directionNeedsReview,
      needsReview: Boolean(draft?.needsReview) || !amountSen || !date || currencyNeedsConversion || directionNeedsReview,
      reviewNote: draft?.reviewNote ?? (currencyNeedsConversion ? 'Foreign currency requires conversion' : directionNeedsReview ? 'Choose a transaction direction' : null),
      included: true,
      duplicate: false,
      duplicateOf: null,
    };
  });
}

const duplicateWindowDays = 3;
const numericKey = value => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const cleanName = value => clean(value).toLowerCase().replace(/['’\s.-]/g, '');

export function reviewAccount(row, assets, defaultAccountId) {
  const active = (assets ?? []).filter(asset => !asset.archived);
  const matches = row.account ? active.filter(asset => cleanName(asset.name) === cleanName(row.account)) : [];
  const id = row.accountId ?? (matches.length === 1 ? matches[0].id : defaultAccountId);
  return { account: active.find(asset => asset.id === id), unmatched: row.accountId == null && !!row.account && matches.length !== 1 };
}

// Recalculate against the same accounts used to save, preserving explicit
// switch choices when the user changes the batch default or edits a row.
export function flagDuplicates(drafts, transactions, { assets, defaultAccountId } = {}) {
  const rows = drafts.map(draft => ({ ...draft, duplicate: false, duplicateOf: null }));
  const seen = new Map();
  const ledger = (transactions ?? []).map(entry => ({
    day: transactionDay(entry.date), type: entry.type, assetId: entry.assetId ?? null, toAssetId: entry.toAssetId ?? null,
    amountSen: roundSen(Math.abs(entry.amount)), text: numericKey(entry.title),
  }));
  for (const row of rows) {
    const accountId = reviewAccount(row, assets, defaultAccountId).account?.id ?? row.accountId ?? defaultAccountId ?? null;
    const destination = row.type === 'transfer' ? row.toAccountId ?? null : null;
    const dates = row.day ? [row.day] : row.formatCandidates ?? [];
    const title = numericKey(row.title);
    const keys = dates.map(day => JSON.stringify([day, row.type, row.amountSen, title, accountId,
      accountId == null ? cleanName(row.account) : null, destination]));
    const match = keys.map(key => seen.get(key)).find(Boolean);
    if (match) row.duplicateOf = match.key;
    else for (const key of keys) seen.set(key, row);
    if (!match && row.amountSen != null) {
      for (const entry of ledger) {
        if (entry.assetId !== accountId || entry.toAssetId !== destination ||
            entry.type !== row.type || entry.amountSen !== row.amountSen) continue;
        const nearby = dates.some(day => Math.abs(Date.parse(day) - Date.parse(entry.day)) <= duplicateWindowDays * 86400000);
        if (nearby && (entry.text === title || !entry.text || !title)) {
          row.duplicateOf = 'ledger:' + entry.day;
          break;
        }
      }
    }
    row.duplicate = row.duplicateOf != null;
    row.included = row.inclusionOverride ?? !row.duplicate;
  }
  return rows;
}

export function reviewTotals(rows) {
  return rows.reduce((totals, row) => {
    if (!row.included) return totals;
    totals.count++;
    if (row.type === 'income') totals.moneyIn += row.amountSen ?? 0;
    if (row.type === 'expense') totals.moneyOut += row.amountSen ?? 0;
    return totals;
  }, { count: 0, moneyIn: 0, moneyOut: 0 });
}

// Rows become prepared entries in the shape used by prepareHelperEntries:
// row-level account choices win, then an account name matched from the file,
// then the batch default account. Each non-transfer row gets a category —
// unmatched or missing categories fall back to the type's first category so
// the ledger's Uncategorized/first budget bucket applies.
export function reviewEntries(rows, { assets, categories, defaultAccountId }) {
  const active = (assets ?? []).filter(asset => !asset.archived);
  const entries = [];
  for (const row of rows) {
    if (!row.included || !row.day || !Number.isSafeInteger(row.amountSen) || row.amountSen <= 0 ||
      !['expense', 'income', 'transfer'].includes(row.type) || row.directionNeedsReview || row.currencyNeedsConversion) continue;
    const { account } = reviewAccount(row, active, defaultAccountId);
    const toAccount = row.type === 'transfer' && row.toAccountId != null
      ? active.find(asset => asset.id === row.toAccountId) : null;
    const choices = row.type === 'transfer' ? [] : categories[row.type] ?? [];
    const category = choices.find(category => String(category.id) === String(row.category ?? '')) ??
      choices.find(category => category.name.toLowerCase() === String(row.category ?? '').toLowerCase()) ??
      choices.find(category => category.id === 'other') ?? choices[0];
    entries.push({
      type: row.type, title: row.title || 'Imported transaction', amount: row.type === 'expense' ? -row.amountSen / 100 : row.amountSen / 100,
      date: row.day, assetId: account?.id ?? null, toAssetId: toAccount?.id ?? null,
      ...(row.type === 'transfer' ? { subType: 'internal', categoryId: 'transfer' }
        : { categoryId: category?.id }),
    });
  }
  return entries;
}
