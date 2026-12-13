import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Text } from './PocketText';
import { PocketIcon, ScreenTitle, TextAction, pocket, pocketLayout } from './budgetUi';
import {
  buildCsvDrafts, dateFormats, excelSheetToRows, flagDuplicates, guessFieldMap, parseCsv,
  parseExcel, parseXml, resolveDay, toReviewDrafts,
} from '../lib/import-transactions';
import ImportReview from './ImportReview';

const fieldNames = {
  date: 'Date', description: 'Description', amount: 'Amount', type: 'Type (expense/income/transfer)',
  account: 'Account', category: 'Category', currency: 'Currency', moneyIn: 'Money in (credit)', moneyOut: 'Money out (debit)',
};
const maxImportFileBytes = 20 * 1024 * 1024;

// Hermes has no Node Buffer or atob, so decode base64 with plain JS.
function base64ToBytes(base64) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor(clean.length * 3 / 4));
  let length = 0, buffer = 0, bits = 0;
  for (const character of clean) {
    if (character === '=') break;
    buffer = (buffer << 6) | alphabet.indexOf(character);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[length++] = (buffer >> bits) & 0xFF;
    }
  }
  return bytes.subarray(0, length);
}

// Settings → Ledger → Import transactions. Lets the user pick a CSV or Excel
// export from another finance app, map fields locally, and review the batch
// in the shared sheet before anything is saved.
export default function ImportTransactions({ assets, categories, transactions, defaultAccountId, onImport, onBack, initialFile, initialMessage, initialFileName }) {
  const [file, setFile] = useState(null);
  const [sheets, setSheets] = useState(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [map, setMap] = useState(null);
  const [dateFormat, setDateFormat] = useState(null);
  const [negativeMeans, setNegativeMeans] = useState(null);
  const [reviewRows, setReviewRows] = useState(null);
  const [error, setError] = useState('');
  const [fileMessage, setFileMessage] = useState('');
  useEffect(() => {
    setFileMessage(initialMessage ?? '');
    if (initialFileName && !initialFile?.uri) setError('Choose the file "' + initialFileName + '" again to map its columns.');
  }, [initialMessage, initialFileName]);

  async function loadAsset(asset) {
    if (Number(asset.size) > maxImportFileBytes) {
      setError('This file is larger than 20 MB. Choose a smaller export to import safely.');
      return;
    }
    const isExcel = /\.xlsx?$/i.test(asset.name) || /excel|spreadsheet|officedocument/i.test(asset.mimeType ?? '');
    const isXml = /\.xml$/i.test(asset.name) || /xml/i.test(asset.mimeType ?? '');
    if (isExcel) {
      const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
      if (base64.length * 0.75 > maxImportFileBytes) { setError('This file is larger than 20 MB. Choose a smaller export to import safely.'); return; }
      const parsed = parseExcel(base64ToBytes(base64));
      if (parsed.error) { setError(parsed.error); return; }
      setFile({ kind: 'excel', name: asset.name }); setSheets(parsed.sheets); setSheetIndex(0); setMap(guessFieldMap(parsed.sheets[0].headers));
    } else {
      const text = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'utf8' });
      if (text.length > maxImportFileBytes) { setError('This file is larger than 20 MB. Choose a smaller export to import safely.'); return; }
      const parsed = isXml ? parseXml(text) : parseCsv(text);
      if (parsed.error) { setError(parsed.error); return; }
      const { headers, rows } = parsed.sheets?.[0] ?? parsed;
      if (!rows.length) { setError(`No transaction rows were found in this ${isXml ? 'XML' : 'CSV'} file.`); return; }
      setFile({ kind: isXml ? 'xml' : 'csv', name: asset.name }); setSheets(parsed.sheets ?? [{ name: null, headers, rows }]);
      setSheetIndex(0); setMap(guessFieldMap(headers));
    }
    setError('');
  }

  useEffect(() => {
    if (!initialFile?.uri) return;
    loadAsset(initialFile).catch(problem => setError(problem instanceof Error ? problem.message : 'Could not read that file.'));
  }, [initialFile?.uri]);

  async function pickFile() {
    setError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/xml', 'text/xml', 'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/octet-stream', 'text/plain'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.length) return;
      await loadAsset(result.assets[0]);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not read that file.');
    }
  }

  const currentSheet = sheets?.[sheetIndex] ?? null;
  const contextualAccounts = (assets ?? []).filter(asset => !asset.archived && asset.name && initialMessage &&
    initialMessage.toLocaleLowerCase().includes(String(asset.name).toLocaleLowerCase()));
  const contextualDefaultAccountId = contextualAccounts.length === 1 ? contextualAccounts[0].id : defaultAccountId;
  const csvRows = useMemo(() => currentSheet ? excelSheetToRows(currentSheet) : [], [currentSheet]);
  const csvSamples = csvRows.slice(0, 5);
  const mapReady = Boolean(map && (map.amount != null || (map.moneyIn != null && map.moneyOut != null)) && map.date != null);
  const ambiguous = useMemo(() => map?.date != null && csvRows.slice(0, 20)
    .some(row => {
      const cell = row[map.date] ?? '';
      const resolved = resolveDay(cell);
      return typeof cell === 'string' && parseCsvDateNeedsFormat(cell) && !resolved?.day;
    }), [map, csvRows]);
  const headers = currentSheet?.headers ?? [];

  function setField(field, value) {
    setMap(previous => {
      const next = { ...(previous ?? {}), [field]: value };
      if (field !== 'amount' && value === next.amount) next.amount = null;
      for (const other of ['moneyIn', 'moneyOut']) {
        if (field !== other && value === next[other]) next[other] = null;
      }
      return next;
    });
  }

  function startReview() {
    if (!file || !mapReady) return;
    if (csvRows.length > 60) { setError(`This file has ${csvRows.length} rows. Imports are limited to 60 rows; choose a smaller file.`); return; }
    const drafts = buildCsvDrafts(csvRows, map, { dateFormat, negativeMeans });
    if (!drafts?.length) { setError('No transactions could be built from these fields. Check the date and amount mapping.'); return; }
    setReviewRows(flagDuplicates(toReviewDrafts(drafts), transactions));
    setError('');
  }

  return (
    <View style={[pocketLayout.screen, styles.screen]}>
      <View style={styles.topRow}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to settings" onPress={onBack} style={styles.backButton}>
          <PocketIcon name="back" size={22} color={pocket.ink} />
        </TouchableOpacity>
        <ScreenTitle>Import transactions</ScreenTitle>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView contentContainerStyle={[pocketLayout.content, styles.body]} showsVerticalScrollIndicator={false}>
        <View style={[pocketLayout.card, styles.intro]}>
          <Text style={styles.introTitle}>Add records from another app</Text>
          <Text style={styles.introBody}>Choose a CSV, XML, or Excel (.xlsx) export. Records are read on this device, mapped to your fields, and appended only after you review them.</Text>
          {fileMessage ? <Text style={styles.sectionBody}>File context: {fileMessage}</Text> : null}
          {file ? (
            <View style={styles.fileRow}>
              <PocketIcon name="receipt" size={18} color={pocket.action} />
              <Text numberOfLines={1} style={styles.fileName}>{file.name}</Text>
              <TextAction label="Change file" onPress={pickFile} />
            </View>
          ) : (
            <TouchableOpacity accessibilityRole="button" style={styles.pickButton} onPress={pickFile}>
              <PocketIcon name="upload" size={20} color={pocket.action} />
              <Text style={styles.pickText}>Choose a .csv or .xlsx file</Text>
            </TouchableOpacity>
          )}
        </View>

        {(file?.kind === 'excel' || file?.kind === 'xml') && sheets?.length > 1 && (
          <View style={[pocketLayout.card, styles.section]}>
            <Text style={styles.sectionTitle}>Sheet</Text>
            <Text style={styles.sectionBody}>Pick the worksheet that holds the transactions.</Text>
            <View style={styles.chips}>
              {sheets.map((sheet, index) => (
                <TouchableOpacity key={sheet.name ?? index} accessibilityRole="button" accessibilityState={{ selected: sheetIndex === index }}
                  style={[styles.chip, sheetIndex === index && styles.chipSelected]}
                  onPress={() => { setSheetIndex(index); setMap(guessFieldMap(sheet.headers)); }}>
                  <Text style={[styles.chipText, sheetIndex === index && styles.chipTextSelected]}>
                    {sheet.name} ({sheet.rows.length})
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {currentSheet && (
          <View style={[pocketLayout.card, styles.section]}>
            <Text style={styles.sectionTitle}>Map fields</Text>
            <Text style={styles.sectionBody}>Match each column to the record detail it holds.</Text>
            <FieldPicker label={fieldNames.date} value={map?.date} options={headers}
              onChange={value => setField('date', value)} />
            <FieldPicker label={fieldNames.description} value={map?.description} options={headers}
              onChange={value => setField('description', value)} />
            <FieldPicker label={fieldNames.amount} value={map?.amount} options={headers}
              onChange={value => setField('amount', value)} hint="Skip if the file has separate money-in and money-out columns." />
            <FieldPicker label={fieldNames.moneyIn} value={map?.moneyIn} options={headers}
              onChange={value => setField('moneyIn', value)} />
            <FieldPicker label={fieldNames.moneyOut} value={map?.moneyOut} options={headers}
              onChange={value => setField('moneyOut', value)} />
            <FieldPicker label={fieldNames.type} value={map?.type} options={headers}
              onChange={value => setField('type', value)} hint="Optional. Values such as DR/CR or debit/credit decide the direction." />
            {map?.amount != null && (
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Choose what a negative amount means when type is blank</Text>
                <View style={styles.chips}>{[{ id: 'income', label: 'Income' }, { id: 'expense', label: 'Expense' }].map(option => (
                  <TouchableOpacity key={option.id} accessibilityRole="button" accessibilityState={{ selected: negativeMeans === option.id }}
                    style={[styles.chip, negativeMeans === option.id && styles.chipSelected]} onPress={() => setNegativeMeans(option.id)}>
                    <Text style={[styles.chipText, negativeMeans === option.id && styles.chipTextSelected]}>{option.label}</Text>
                  </TouchableOpacity>
                ))}</View>
              </View>
            )}
            <FieldPicker label={fieldNames.account} value={map?.account} options={headers}
              onChange={value => setField('account', value)} />
            <FieldPicker label={fieldNames.category} value={map?.category} options={headers}
              onChange={value => setField('category', value)} />
            <FieldPicker label={fieldNames.currency} value={map?.currency} options={headers}
              onChange={value => setField('currency', value)} hint="Foreign currency amounts need conversion before saving." />
            <Text style={styles.sectionTitle}>Date format</Text>
            <Text style={styles.sectionBody}>Choose only if dates such as 03/04/2026 are ambiguous; you will confirm before saving. Real Excel date cells are never ambiguous.</Text>
            <View style={styles.chips}>
              {[{ id: null, label: 'Auto / unambiguous' }, ...dateFormats.map(({ id, label }) => ({ id, label: label.split(' · ')[0] }))].map(option => (
                <TouchableOpacity key={option.id ?? 'auto'} accessibilityRole="button" accessibilityState={{ selected: dateFormat === option.id }}
                  style={[styles.chip, dateFormat === option.id && styles.chipSelected]} onPress={() => setDateFormat(option.id)}>
                  <Text style={[styles.chipText, dateFormat === option.id && styles.chipTextSelected]}>{option.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {csvSamples.length > 0 && map && (
          <View style={[pocketLayout.card, styles.section]}>
            <Text style={styles.sectionTitle}>Sample rows</Text>
            {csvSamples.map((row, index) => (
              <View key={index} style={styles.sampleRow}>
                <Text style={styles.sampleIndex}>{index + 1}</Text>
                <Text numberOfLines={2} style={styles.sampleText}>
                  {sampleText(row, map)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {Boolean(error) && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}

        {mapReady && (
          <TouchableOpacity accessibilityRole="button" style={styles.reviewButton} onPress={startReview}>
            <Text style={styles.reviewText}>Review transactions</Text>
            <PocketIcon name="chevron" size={16} color={pocket.white} />
          </TouchableOpacity>
        )}
      </ScrollView>
      {reviewRows && (
        <ImportReview visible title="Import transactions" sourceLabel={file?.name}
          rows={reviewRows} dateFormat={dateFormat} ambiguous={ambiguous}
          assets={assets} categories={categories} defaultAccountId={contextualDefaultAccountId}
          onImport={async entries => { await onImport(entries); setReviewRows(null); }} onClose={() => setReviewRows(null)} />
      )}
    </View>
  );
}

function FieldPicker({ label, value, options, onChange, hint }) {
  const [open, setOpen] = useState(false);
  const selected = value != null ? options[value] : null;
  return (
    <View style={styles.field}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.fieldRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <Text numberOfLines={1} style={styles.fieldValue}>{selected ?? 'Not mapped'}</Text>
        <PocketIcon name={open ? 'down' : 'chevron'} size={15} color={pocket.muted} />
      </TouchableOpacity>
      {open && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: value == null }}
            style={[styles.chip, value == null && styles.chipSelected]} onPress={() => { onChange(null); setOpen(false); }}>
            <Text style={[styles.chipText, value == null && styles.chipTextSelected]}>Not mapped</Text>
          </TouchableOpacity>
          {options.map((option, index) => (
            <TouchableOpacity key={index} accessibilityRole="button" accessibilityState={{ selected: value === index }}
              style={[styles.chip, value === index && styles.chipSelected]} onPress={() => { onChange(index); setOpen(false); }}>
              <Text style={[styles.chipText, value === index && styles.chipTextSelected]}>{String(option)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
      {Boolean(hint) && !open && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

function sampleText(row, map) {
  return ['date', 'description', 'amount', 'moneyIn', 'moneyOut', 'type', 'account', 'category', 'currency']
    .filter(field => map[field] != null)
    .map(field => fieldNames[field] + ': ' + String(row[map[field]] ?? '').trim())
    .join(' · ');
}

function parseCsvDateNeedsFormat(date) {
  const match = String(date ?? '').trim().match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2,4})$/);
  return Boolean(match) && Number(match[1]) <= 12 && Number(match[2]) <= 12;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  backButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 12 },
  intro: { padding: 16, gap: 10 },
  introTitle: { color: pocket.action, fontWeight: '800', fontSize: 20 },
  introBody: { color: pocket.muted, fontSize: 13, lineHeight: 19 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fileName: { flex: 1, color: pocket.ink, fontWeight: '700', fontSize: 14 },
  pickButton: { minHeight: 48, borderRadius: 12, backgroundColor: pocket.mint, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 8 },
  pickText: { color: pocket.action, fontWeight: '700' },
  section: { padding: 14, gap: 8 },
  sectionTitle: { color: pocket.ink, fontWeight: '700', fontSize: 15, marginTop: 4 },
  sectionBody: { color: pocket.muted, fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { borderWidth: 1, borderColor: pocket.line, borderRadius: 15, paddingHorizontal: 11, paddingVertical: 8,
    backgroundColor: pocket.paper, minHeight: 40, justifyContent: 'center' },
  chipSelected: { borderColor: pocket.action, backgroundColor: pocket.mint },
  chipText: { color: pocket.action, fontSize: 13, fontWeight: '600' },
  chipTextSelected: { fontWeight: '800' },
  field: { gap: 5 },
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: pocket.line },
  fieldLabel: { width: 140, color: pocket.ink, fontWeight: '700', fontSize: 13 },
  fieldValue: { flex: 1, color: pocket.muted, fontSize: 13, textAlign: 'right' },
  hint: { color: pocket.muted, fontSize: 12 },
  sampleRow: { flexDirection: 'row', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: pocket.line, paddingTop: 7 },
  sampleIndex: { color: pocket.muted, fontSize: 12, minWidth: 16 },
  sampleText: { flex: 1, color: pocket.ink, fontSize: 13, lineHeight: 18 },
  error: { color: pocket.danger, paddingVertical: 6 },
  reviewButton: { minHeight: 52, borderRadius: 15, backgroundColor: pocket.action, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6 },
  reviewText: { color: pocket.white, fontWeight: '800', fontSize: 16 },
});
