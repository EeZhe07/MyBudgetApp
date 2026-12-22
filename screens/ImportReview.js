import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './PocketText';
import { PocketIcon, TextAction, money } from './budgetUi';
import { dateFormats, flagDuplicates, parseDate, reviewAccount, reviewEntries, reviewTotals, sampleHasAmbiguousDates } from '../lib/import-transactions';
import { themedStyles, useTheme } from './theme';

const typeLabels = { expense: 'Expense', income: 'Income', transfer: 'Transfer' };
const typeKeys = ['expense', 'income', 'transfer'];
const hasForeignCurrency = row => Boolean(row.foreignCurrency || row.currencyNeedsConversion ||
  row.currency && !/^MYR$|^RM$/i.test(String(row.currency)));

// One shared review sheet for both import entry points. It receives review
// rows from lib/import-transactions and hands prepared entries to
// onImport, which saves them through the helper batch path.
export default function ImportReview({
  visible, title, sourceLabel, rows: initialRows, dateFormat, ambiguous, assets, categories, defaultAccountId,
  onImport, onClose, onRowsChanged, fromChat, transactions,
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [rows, setRows] = useState(() => initialRows ?? []);
  const [editingKey, setEditingKey] = useState(null);
  const [format, setFormat] = useState(dateFormat ?? null);
  const [askingFormat, setAskingFormat] = useState(sampleHasAmbiguousDates(initialRows ?? []));
  const [batchAccountId, setBatchAccountId] = useState(defaultAccountId ?? null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const activeAssets = useMemo(() => (assets ?? []).filter(asset => !asset.archived), [assets]);
  const initialAccountId = defaultAccountId ?? (activeAssets.length === 1 ? activeAssets[0].id : null);

  useEffect(() => {
    if (!visible) return;
    setRows(initialRows ?? []);
    setEditingKey(null);
    setFormat(dateFormat ?? null);
    setAskingFormat(sampleHasAmbiguousDates(initialRows ?? []));
    setBatchAccountId(initialAccountId);
    setError('');
  }, [visible, initialRows, dateFormat, initialAccountId]);

  const effectiveFormat = askingFormat ? null : format;
  const resolvedRows = useMemo(() => flagDuplicates(applyFormat(rows, effectiveFormat), transactions,
    { assets, defaultAccountId: batchAccountId }), [rows, effectiveFormat, transactions, assets, batchAccountId]);
  const totals = reviewTotals(resolvedRows);
  const entries = useMemo(() => reviewEntries(resolvedRows, { assets, categories, defaultAccountId: batchAccountId }),
    [resolvedRows, assets, categories, batchAccountId]);
  const saveableEntries = entries.filter(entry => entry.assetId != null &&
    (entry.type !== 'transfer' || entry.toAssetId != null && entry.toAssetId !== entry.assetId));
  const selectedCount = resolvedRows.filter(row => row.included).length;
  const invalidSelected = resolvedRows.filter(row => row.included && (!row.day || row.amountSen == null ||
    hasForeignCurrency(row) && !row.currencyConfirmed ||
    row.directionNeedsReview && !row.directionConfirmed));

  function update(next) {
    setRows(next);
    onRowsChanged?.(next);
  }

  function toggleRow(row) {
    patchRow(row.key, { inclusionOverride: !row.included });
  }

  function patchRow(key, patch) {
    update(rows.map(item => item.key === key ? { ...item, ...patch,
      needsReview: patch.needsReview ?? item.needsReview } : item));
  }

  async function importBatch() {
    if (busyRef.current) return;
    if (editingKey != null) { setError('Finish editing the open transaction before importing.'); return; }
    if (invalidSelected.length) { setError('Complete or remove every included row with a missing amount or date.'); return; }
    if (!entries.length) { setError('Choose at least one transaction to import.'); return; }
    if (entries.length !== selectedCount) { setError('Some selected transactions are incomplete. Edit them or remove them from the batch.'); return; }
    if (entries.some(entry => entry.assetId == null)) { setError('Choose a default account for this batch first.'); return; }
    if (entries.some(entry => entry.type === 'transfer' && (!entry.toAssetId || entry.toAssetId === entry.assetId))) {
      setError('Edit each transfer row and choose two different accounts.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onImport(entries, resolvedRows);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not import these transactions.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const datePicker = askingFormat && (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Choose the date format</Text>
      <Text style={styles.bodyText}>Some dates in this file, such as 03/04/2026, could be day-first or month-first.</Text>
      {dateFormats.map(option => (
        <TouchableOpacity key={option.id} accessibilityRole="button" style={styles.formatRow}
          onPress={() => { setFormat(option.id); setAskingFormat(false); setError(''); }}>
          <Text style={styles.formatLabel}>{option.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={busy || editingKey != null ? undefined : onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <Text style={styles.source}>{sourceLabel}</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close import review" disabled={busy || editingKey != null}
              onPress={onClose} style={styles.headerButton}>
              <PocketIcon name="close" size={22} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.list} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {datePicker}
            <View style={styles.summary}>
              <View style={styles.summaryItem}>
                <Text style={styles.summaryValue}>{selectedCount}</Text>
                <Text style={styles.summaryLabel}>selected</Text>
              </View>
              <View style={styles.summaryItem}>
                <Text style={[styles.summaryValue, { color: colors.income }]}>+{money(totals.moneyIn / 100)}</Text>
                <Text style={styles.summaryLabel}>money in</Text>
              </View>
              <View style={styles.summaryItem}>
                <Text style={[styles.summaryValue, { color: colors.expense }]}>−{money(totals.moneyOut / 100)}</Text>
                <Text style={styles.summaryLabel}>money out</Text>
              </View>
            </View>
            <Text style={styles.hint}>{saveableEntries.length} ready to save{invalidSelected.length ? ` · ${invalidSelected.length} need review or a date or amount` : ''}</Text>
            {resolvedRows.some(row => row.duplicate) && <Text style={styles.hint}>
              {resolvedRows.filter(row => row.duplicate && !row.included).length} possible duplicate{resolvedRows.filter(row => row.duplicate && !row.included).length === 1 ? '' : 's'} excluded. Turn on a row’s switch to include it.
            </Text>}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Default account for this batch</Text>
              {activeAssets.length > 1 ? (
                <View style={styles.chips}>
                  {activeAssets.map(asset => (
                    <TouchableOpacity key={asset.id} accessibilityRole="button" accessibilityState={{ selected: batchAccountId === asset.id }}
                      style={[styles.chip, batchAccountId === asset.id && styles.chipSelected]}
                      disabled={busy} onPress={() => setBatchAccountId(asset.id)}>
                      <Text style={[styles.chipText, batchAccountId === asset.id && styles.chipTextSelected]}>{asset.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                <Text style={styles.bodyText}>{activeAssets[0]?.name ?? 'No account available'}</Text>
              )}
              <Text style={styles.hint}>Rows without their own account will use this account. Transfers need a second account on the row.</Text>
            </View>
            {resolvedRows.map(row => (
              <ReviewRow key={row.key} row={row} batchAccountId={batchAccountId} assets={activeAssets}
                categories={categories} editing={editingKey === row.key} locked={editingKey != null} busy={busy}
                onToggle={() => toggleRow(row)} onEdit={() => { setError(''); if (editingKey == null) setEditingKey(row.key); }}
                onDone={() => setEditingKey(null)}
                onPatch={patch => patchRow(row.key, patch)} />
            ))}
          </ScrollView>
          {Boolean(error) && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <View style={styles.footer}>
            <TouchableOpacity accessibilityRole="button" style={[styles.footerButton, styles.cancelButton]} disabled={busy || editingKey != null} onPress={onClose}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" disabled={busy || !totals.count} style={[styles.footerButton, styles.importButton]}
              onPress={importBatch}>
              {busy ? <ActivityIndicator size="small" color={colors.onFill} /> :
                <Text style={styles.importText}>Import {saveableEntries.length} transaction{saveableEntries.length === 1 ? '' : 's'}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function applyFormat(rows, format) {
  if (!format) return rows;
  return rows.map(row => row.formatCandidates
    ? { ...row, day: format === 'mdy' ? row.formatCandidates[1] : row.formatCandidates[0] }
    : row);
}

function ReviewRow({ row, batchAccountId, assets, categories, editing, locked, busy, onToggle, onEdit, onDone, onPatch }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [amountText, setAmountText] = useState(row.amountSen != null ? (row.amountSen / 100).toFixed(2) : '');
  const [amountEdited, setAmountEdited] = useState(false);
  const [titleText, setTitleText] = useState(row.title);
  const [dateText, setDateText] = useState(row.day ?? '');
  const [editError, setEditError] = useState('');
  useEffect(() => {
    setAmountText(row.amountSen != null ? (row.amountSen / 100).toFixed(2) : '');
    setAmountEdited(false);
    setTitleText(row.title ?? '');
    setDateText(row.day ?? '');
    setEditError('');
  }, [row.key, row.amountSen, row.title, row.day]);
  const { account: resolvedAccount, unmatched } = reviewAccount(row, assets, batchAccountId);
  const sourceAccountId = resolvedAccount?.id ?? null;
  const accountName = resolvedAccount?.name ?? (row.account ?? 'No account');
  const transferInvalid = row.type === 'transfer' && row.toAccountId != null && row.toAccountId === sourceAccountId;
  const flagged = row.needsReview || row.amountSen == null || !row.day;
  return (
    <View style={[styles.card, !row.included && styles.excluded, flagged && styles.flaggedCard]}>
      <View style={styles.rowLine}>
        <Switch accessibilityLabel={'Include ' + (row.title || 'transaction')} value={row.included} disabled={busy || locked} onValueChange={onToggle}
          trackColor={{ false: colors.switchOff, true: colors.switchOn }} thumbColor={row.included ? colors.action : colors.switchThumb} />
        <TouchableOpacity accessibilityRole="button" style={styles.grow} disabled={busy || locked} onPress={onEdit}>
          <Text numberOfLines={1} style={styles.rowTitle}>{row.title || 'Untitled'}</Text>
          <Text numberOfLines={1} style={styles.rowMeta}>
            {typeLabels[row.type]} · {row.day ?? 'no date'} · {accountName}{row.toAccountId ? ' → ' + assets.find(a => a.id === row.toAccountId)?.name : ''}
          </Text>
        </TouchableOpacity>
        <Text style={[styles.rowAmount, { color: row.type === 'income' ? colors.income : row.type === 'expense' ? colors.expense : colors.transfer }]}>
          {row.amountSen != null ? money(row.amountSen / 100) : '—'}
        </Text>
        <PocketIcon name={editing ? 'down' : 'chevron'} size={15} color={colors.muted} />
      </View>
      {Boolean(row.duplicate) && (
        <View style={styles.flag}>
          <PocketIcon name="dots" size={14} color={colors.danger} />
          <Text style={styles.flagText}>Possible duplicate of an existing or repeated transaction. It is excluded by default. Turn on its switch to import it if this payment happened again.</Text>
        </View>
      )}
      {Boolean(row.reviewNote) && (
        <View style={styles.flag}>
          <PocketIcon name="search" size={14} color={colors.danger} />
          <Text style={styles.flagText}>Check {row.reviewNote}</Text>
        </View>
      )}
      {hasForeignCurrency(row) && (
        <View style={styles.flag}>
          <PocketIcon name="search" size={14} color={colors.danger} />
          <Text style={styles.flagText}>The source marks this amount as {row.currency || 'foreign currency'}{row.sourceCurrencyAmount != null ? ` (${row.sourceCurrencyAmount})` : ''}. {row.currencyConfirmed ? 'You entered the amount as converted RM.' : 'Enter the converted RM amount below to import.'}</Text>
        </View>
      )}
      {Boolean(row.directionNeedsReview && !row.directionConfirmed) && (
        <View style={styles.flag}><PocketIcon name="search" size={14} color={colors.danger} />
          <Text style={styles.flagText}>Confirm whether this transaction is money in or money out by choosing its type below.</Text></View>
      )}
      {unmatched && (
        <View style={styles.flag}><PocketIcon name="search" size={14} color={colors.danger} />
          <Text style={styles.flagText}>Could not uniquely match “{row.account}” to an account. This row will use {assets.find(a => a.id === batchAccountId)?.name ?? 'the batch default'}.</Text></View>
      )}
      {Boolean(!row.day) && (
        <View style={styles.flag}>
          <PocketIcon name="calendar" size={14} color={colors.danger} />
          <Text style={styles.flagText}>{row.formatCandidates ? 'The date is ambiguous (day-first or month-first). Choose the date format above.' : 'The date could not be read. Edit the row to set it.'}</Text>
        </View>
      )}
      {Boolean(row.amountSen == null) && (
        <View style={styles.flag}>
          <PocketIcon name="receipt" size={14} color={colors.danger} />
          <Text style={styles.flagText}>The amount could not be read. Edit the row to set it.</Text>
        </View>
      )}
      {editing && (
        <View style={styles.editForm}>
          <Text style={styles.editLabel}>Description</Text>
          <TextInput accessibilityLabel="Transaction description" style={styles.input} value={titleText} onChangeText={setTitleText}
            maxLength={100} editable={!busy} />
          <Text style={styles.editLabel}>Amount (RM)</Text>
          <TextInput accessibilityLabel="Transaction amount" style={styles.input} value={amountText} onChangeText={value => { setAmountText(value); setAmountEdited(true); }}
            keyboardType="decimal-pad" editable={!busy} />
          <Text style={styles.editLabel}>Date (YYYY-MM-DD)</Text>
          <TextInput accessibilityLabel="Transaction date" style={styles.input} value={dateText} onChangeText={setDateText}
            placeholder="2026-04-03" placeholderTextColor={colors.systemHint} editable={!busy} />
          <Text style={styles.editLabel}>Type</Text>
          <View style={styles.chips}>
            {typeKeys.map(type => (
              <TouchableOpacity key={type} accessibilityRole="button" accessibilityState={{ selected: row.type === type }}
                style={[styles.chip, row.type === type && styles.chipSelected]} disabled={busy}
                onPress={() => onPatch({ type, ...(row.directionNeedsReview ? {
                  directionNeedsReview: false, directionConfirmed: true,
                  reviewNote: /direction/i.test(row.reviewNote ?? '') ? null : row.reviewNote,
                } : {}) })}>
                <Text style={[styles.chipText, row.type === type && styles.chipTextSelected]}>{typeLabels[type]}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.editLabel}>{row.type === 'transfer' ? 'From account' : 'Account'}</Text>
          <View style={styles.chips}>
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: row.accountId == null }}
              style={[styles.chip, row.accountId == null && styles.chipSelected]} disabled={busy}
              onPress={() => onPatch({ accountId: null })}>
              <Text style={[styles.chipText, row.accountId == null && styles.chipTextSelected]}>Default</Text>
            </TouchableOpacity>
            {assets.map(asset => (
              <TouchableOpacity key={asset.id} accessibilityRole="button" accessibilityState={{ selected: row.accountId === asset.id }}
                style={[styles.chip, row.accountId === asset.id && styles.chipSelected]} disabled={busy}
                onPress={() => onPatch({ accountId: asset.id })}>
                <Text style={[styles.chipText, row.accountId === asset.id && styles.chipTextSelected]}>{asset.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {row.type === 'transfer' && (
            <>
              <Text style={styles.editLabel}>To account</Text>
              <View style={styles.chips}>
                {assets.filter(asset => asset.id !== sourceAccountId).map(asset => (
                  <TouchableOpacity key={asset.id} accessibilityRole="button" accessibilityState={{ selected: row.toAccountId === asset.id }}
                    style={[styles.chip, row.toAccountId === asset.id && styles.chipSelected]} disabled={busy}
                    onPress={() => onPatch({ toAccountId: asset.id })}>
                    <Text style={[styles.chipText, row.toAccountId === asset.id && styles.chipTextSelected]}>{asset.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {(!row.toAccountId || transferInvalid) && <Text style={styles.hint}>A transfer needs two different accounts.</Text>}
            </>
          )}
          {row.type !== 'transfer' && (
            <>
              <Text style={styles.editLabel}>Category</Text>
              <View style={styles.chips}>
                {(categories[row.type] ?? []).map(category => (
                  <TouchableOpacity key={category.id} accessibilityRole="button" accessibilityState={{ selected: row.category === category.id }}
                    style={[styles.chip, row.category === category.id && styles.chipSelected]} disabled={busy}
                    onPress={() => onPatch({ category: category.id })}>
                    <Text style={[styles.chipText, row.category === category.id && styles.chipTextSelected]}>{category.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
          <View style={styles.editActions}>
            <TextAction label="Remove from batch" onPress={() => { onPatch({ inclusionOverride: false }); onDone(); }} />
            <TextAction label="Done" onPress={() => {
              const parsed = Math.round(Number(amountText) * 100);
              const validAmount = Number.isSafeInteger(parsed) && parsed > 0 && /^\d+(?:\.\d{1,2})?$/.test(amountText.trim());
              const parsedDate = parseDate(dateText, 'ymd');
              if (!validAmount || !parsedDate?.day) {
                setEditError('Enter a positive amount with up to two decimals and a valid date in YYYY-MM-DD format.');
                return;
              }
              if (hasForeignCurrency(row) && !row.currencyConfirmed && !amountEdited) {
                setEditError('Enter the converted RM amount before continuing.');
                return;
              }
              onPatch({ title: titleText.trim(), amountSen: parsed, day: parsedDate.day, formatCandidates: null,
                currencyConfirmed: amountEdited ? true : row.currencyConfirmed,
                ...(hasForeignCurrency(row) && !row.currencyConfirmed && amountEdited ? { currencyNeedsConversion: false } : {}),
                reviewNote: hasForeignCurrency(row) && /foreign currency/i.test(row.reviewNote ?? '') ? null : row.reviewNote,
                needsReview: Boolean((row.reviewNote && !(hasForeignCurrency(row) && /foreign currency/i.test(row.reviewNote)) &&
                  !(row.directionNeedsReview && /direction/i.test(row.reviewNote))) || row.duplicate) });
              onDone();
            }} />
          </View>
          {Boolean(editError) && <Text accessibilityRole="alert" style={styles.error}>{editError}</Text>}
        </View>
      )}
    </View>
  );
}

const useStyles = themedStyles(colors => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.chatOverlay, paddingHorizontal: 10 },
  sheet: { backgroundColor: colors.paper, borderRadius: 26, paddingHorizontal: 14, paddingBottom: 10, paddingTop: 4,
    maxHeight: '92%', borderWidth: 1, borderColor: colors.line, gap: 8 },
  list: { flexGrow: 0, flexShrink: 1 },
  handle: { width: 32, height: 4, borderRadius: 3, backgroundColor: colors.line, alignSelf: 'center', marginTop: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1 },
  title: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  source: { color: colors.muted, fontSize: 13 },
  body: { paddingVertical: 10, gap: 10 },
  summary: { flexDirection: 'row', backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1,
    borderRadius: 16, padding: 13, gap: 8 },
  summaryItem: { flex: 1, alignItems: 'center', gap: 2 },
  summaryValue: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  summaryLabel: { color: colors.muted, fontSize: 12 },
  card: { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, borderRadius: 16, padding: 13, gap: 7 },
  cardTitle: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  bodyText: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  formatRow: { minHeight: 44, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  formatLabel: { color: colors.action, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 15, paddingHorizontal: 11, paddingVertical: 8,
    backgroundColor: colors.paper, minHeight: 40, justifyContent: 'center' },
  chipSelected: { borderColor: colors.action, backgroundColor: colors.mint },
  chipText: { color: colors.action, fontSize: 13, fontWeight: '600' },
  chipTextSelected: { color: colors.action, fontWeight: '800' },
  rowLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  rowMeta: { color: colors.muted, fontSize: 13 },
  rowAmount: { fontWeight: '800', fontSize: 15 },
  excluded: { opacity: 0.55 },
  flaggedCard: { borderColor: colors.flaggedLine },
  flag: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  flagText: { color: colors.danger, fontSize: 12, flex: 1, lineHeight: 16 },
  editForm: { gap: 7, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 10 },
  editLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  input: { color: colors.ink, backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1,
    borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  editActions: { flexDirection: 'row', justifyContent: 'space-between' },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  error: { color: colors.danger, paddingVertical: 6 },
  footer: { flexDirection: 'row', gap: 8, paddingVertical: 6 },
  footerButton: { flex: 1, minHeight: 50, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  cancelButton: { backgroundColor: colors.blush },
  importButton: { backgroundColor: colors.action },
  cancelText: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  importText: { color: colors.onFill, fontWeight: '800', fontSize: 15 },
}));

// Referenced by the summary card to keep money formatting consistent.
export const importSummary = reviewTotals;
