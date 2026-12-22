import React, { useState } from 'react';
import { Keyboard, ScrollView, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './PocketText';
import PocketSheet from './PocketSheet';
import { localDay, paymentSources, transactionDay } from '../lib/budget-store';
import { uncertainDuplicate } from '../lib/capture-memory';
import { IdentityBadge, PocketIcon, TextAction, categoryLabel, money } from './budgetUi';
import { accountAppearance, categoryAppearance } from '../lib/budget-icons';
import { themedStyles, useTheme } from './theme';

const types = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer']];
const receivedMoneySources = [
  ['transfer', 'My other account'],
  ['income', 'Someone paid me'],
  ['repayment', 'Repayment'],
];
const sentMoneyUses = [
  ['transfer', 'My other account'],
  ['expense', 'Paid someone'],
  ['split', 'Lent or split bill'],
];
const keys = [
  ['7', '7'], ['8', '8'], ['9', '9'], ['÷', '/', 'Divide'],
  ['4', '4'], ['5', '5'], ['6', '6'], ['×', '*', 'Multiply'],
  ['1', '1'], ['2', '2'], ['3', '3'], ['−', '-', 'Subtract'],
  ['.', '.', 'Decimal point'], ['0', '0'], ['⌫', 'backspace', 'Delete digit'], ['+', '+', 'Add'],
];

function Accounts({ label, assets, selected, onSelect, onAdd, emptyMessage }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, selected == null && styles.action]}>{selected == null ? 'Choose ' + label.toLowerCase() : label}</Text>
      {assets.length === 0 && emptyMessage && <Text style={styles.detailsPreview}>{emptyMessage}</Text>}
      {assets.length === 0 && onAdd && <TextAction icon="plus"
        label={emptyMessage ? 'Add an account' : 'Add your first account'} onPress={onAdd} />}
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountList}>
        {assets.map(asset => {
          const active = asset.id === selected;
          return (
            <TouchableOpacity key={asset.id} accessibilityRole="button" accessibilityState={{ selected: active }}
              style={[styles.account, active && styles.accountActive]} onPress={() => onSelect(asset.id)}>
              <IdentityBadge appearance={accountAppearance(asset)} size={26} />
              {active && <PocketIcon name="check" size={15} color={colors.action} />}
              <Text style={[styles.accountText, active && styles.action]}>{asset.name}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default function TransactionEntry({
  amount, setAmount, note, setNote, type, onType, assets, selectedAssetId, onAsset, toAssetId, onDestination,
  categories, category, onCategory, onNewCategory, date, time, onDate, onTime,
  editing, draft, draftType, goalDeposit, goalName, split, onSplit, linkedExpense, onLinkExpense,
  receivedMoneySource, onReceivedMoneySource, sentMoneyUse, onSentMoneyUse, pairedTransfer, matchIssue,
  schedule, onScheduleChange, onAddAccount, onAddDestinationAccount, onSave, onClose,
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const [detailsOpen, setDetailsOpen] = useState(Boolean(draft && (!date || !time)));

  const incomingReceipt = !pairedTransfer && draftType === 'incoming_transfer';
  const outgoingAlert = Boolean(draft) && !pairedTransfer && draftType === 'transfer' && !schedule;
  const awaitingUse = outgoingAlert && sentMoneyUse == null;
  const activeUse = sentMoneyUse === 'expense' && split ? 'split' : sentMoneyUse;
  const awaitingSource = (incomingReceipt && receivedMoneySource == null) || awaitingUse;
  const repayment = incomingReceipt && receivedMoneySource === 'repayment';
  const incomingTransfer = incomingReceipt && receivedMoneySource === 'transfer';
  const distinctAccounts = incomingTransfer || pairedTransfer;
  const noteLabel = incomingReceipt ? 'Sender or note' : draft ? 'Merchant or note' : 'Note';
  const title = schedule ? (schedule.id == null ? 'New schedule' : 'Edit schedule')
    : pairedTransfer ? 'Review matched transfer'
    : incomingReceipt ? 'Review ' + draft + ' receipt'
    : draft ? 'Review ' + draft + ({ transfer: ' transfer', income: ' receipt', expense: ' payment' }[type])
    : editing ? 'Edit transaction' : goalDeposit ? 'Add money' : 'Record ' + type;
  const categoryId = categories.find(item => item.id === category?.id)?.id ?? (draft ? undefined : categories[0]?.id);
  const saveable = !awaitingSource && !matchIssue && amount !== '' && assets.some(asset => asset.id === selectedAssetId) &&
    (!draft || ((type === 'transfer' || (repayment ? linkedExpense : categoryId != null)) && date && time)) &&
    (type !== 'transfer' || goalDeposit || (assets.some(asset => asset.id === toAssetId) && toAssetId !== selectedAssetId));
  const saveText = schedule ? 'Save schedule'
    : awaitingUse ? 'Confirm payment'
    : awaitingSource ? 'Confirm receipt'
    : repayment ? 'Confirm repayment'
    : draft ? 'Confirm ' + type : goalDeposit && !editing ? 'Add money' : 'Save';
  const dayLabel = date === localDay(new Date()) ? 'Today' : date;
  const footer = keyboardOpen => (
    <View style={styles.footer}>
      <View style={styles.entryValues}>
        <View style={styles.amountCard}>
          <View style={styles.amountContent}>
            <Text style={styles.amount} accessibilityLabel={`Amount, ${amount || '0.00'} ringgit`}>RM {amount || '0.00'}</Text>
          </View>
          {!!amount && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear amount" style={styles.clear} onPress={() => setAmount('')}>
            <PocketIcon name="close" size={16} color={colors.action} />
          </TouchableOpacity>}
        </View>
        <TextInput accessibilityLabel={noteLabel} style={[styles.input, styles.note]} value={note}
          onChangeText={setNote} placeholder={noteLabel} placeholderTextColor={colors.muted} returnKeyType="done" />
      </View>
      {!keyboardOpen && (
        <View style={styles.keypad}>
          {keys.map(([symbol, key, label], index) => (
            <TouchableOpacity key={symbol} accessibilityRole="button" accessibilityLabel={label ?? symbol}
              style={[styles.key, (index % 4 === 3 || key === 'backspace') && styles.keyAccent]}
              onPress={() => setAmount(previous => key === 'backspace' ? previous.slice(0, -1) : previous + key)}>
              <Text style={[styles.keyText, (index % 4 === 3 || key === 'backspace') && styles.action]}>{symbol}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {!!matchIssue && <Text accessibilityLiveRegion="polite" style={styles.draftRoute}>{matchIssue}</Text>}
      <View style={styles.saveRow}>
        {!editing && !draft && !goalDeposit && !schedule && (
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !saveable }} disabled={!saveable}
            style={styles.saveAnother} onPress={() => onSave(false)}>
            <Text style={[styles.link, !saveable && styles.muted]}>Save & add another</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !saveable }} disabled={!saveable}
          onPress={() => onSave(true)} style={[styles.save, !saveable && styles.saveDisabled]}>
          <Text style={[styles.saveText, !saveable && styles.muted]}>{saveText}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <PocketSheet title={title} onClose={onClose} footer={footer}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.fields} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {pairedTransfer && (
          <Text style={styles.draftRoute}>Confirming records one transfer and clears both matching alerts.</Text>
        )}
        {incomingReceipt && (
          <View style={styles.field}>
            <Text style={[styles.label, awaitingSource && styles.action]}>Where did the money come from?</Text>
            <View style={styles.choices}>
              {receivedMoneySources.map(([source, label]) => {
                const active = source === receivedMoneySource;
                return (
                  <TouchableOpacity key={source} accessibilityRole="button" accessibilityState={{ selected: active }}
                    style={[styles.choice, active && styles.accountActive]} onPress={() => onReceivedMoneySource(source)}>
                    <Text style={[styles.accountText, active && styles.action]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
        {outgoingAlert && (
          <View style={styles.field}>
            <Text style={[styles.label, awaitingUse && styles.action]}>Where did the money go?</Text>
            <View style={styles.choices}>
              {sentMoneyUses.map(([use, label]) => {
                const active = use === activeUse;
                return (
                  <TouchableOpacity key={use} accessibilityRole="button" accessibilityState={{ selected: active }}
                    style={[styles.choice, active && styles.accountActive]} onPress={() => onSentMoneyUse(use)}>
                    <Text style={[styles.accountText, active && styles.action]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
        {!pairedTransfer && !outgoingAlert && (!draft || draft === paymentSources.bsn) && !goalDeposit && (
          <View style={styles.types}>
            {types.filter(([id]) => !draft || id !== (draftType === 'income' ? 'expense' : 'income')).map(([id, text]) => (
              <TouchableOpacity key={id} accessibilityRole="button" accessibilityState={{ selected: id === type }}
                onPress={() => onType(id)} style={[styles.type, id === type && styles.typeActive]}>
                <Text style={[styles.typeText, id === type && styles.action]}>{text}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {goalName && <Text style={styles.dateText}>{goalName}</Text>}
        {!awaitingSource && (
          <Accounts label={type === 'transfer' ? (incomingTransfer ? 'Sending account' : 'From account') : incomingReceipt ? 'Receiving account' : 'Account'}
            assets={distinctAccounts ? assets.filter(asset => asset.id !== toAssetId) : assets}
            selected={selectedAssetId} onSelect={onAsset} onAdd={onAddAccount}
            emptyMessage={distinctAccounts && toAssetId != null ? 'Add the account that sent the money.' : undefined} />
        )}
        {!awaitingSource && type === 'transfer' && !goalDeposit && (
          <Accounts label={incomingTransfer ? 'Receiving account' : 'To account'}
            assets={distinctAccounts ? assets.filter(asset => asset.id !== selectedAssetId) : assets}
            selected={toAssetId} onSelect={onDestination}
            onAdd={distinctAccounts && assets.length > 0 ? onAddDestinationAccount : undefined}
            emptyMessage={distinctAccounts && selectedAssetId != null ? 'Add the account that received the money.' : undefined} />
        )}
        {!schedule && type === 'expense' && (
          <TouchableOpacity accessibilityRole="switch" accessibilityState={{ checked: split }}
            onPress={() => onSplit(!split)} style={[styles.detailsButton, split && styles.accountActive]}>
            <PocketIcon name="receipt" size={18} color={colors.action} />
            <Text style={[styles.dateText, styles.amountContent]}>Split / Reimbursable</Text>
            <Text style={styles.link}>{split ? 'On' : 'Off'}</Text>
          </TouchableOpacity>
        )}
        {repayment && !onLinkExpense && (
          <Text accessibilityLiveRegion="polite" style={styles.draftRoute}>No reimbursable expenses are available to link.</Text>
        )}
        {onLinkExpense && type === 'income' && !schedule && (!incomingReceipt || repayment) && (
          <TouchableOpacity accessibilityRole="button" onPress={onLinkExpense}
            style={[styles.detailsButton, linkedExpense && styles.accountActive]}>
            <PocketIcon name="receipt" size={18} color={colors.action} />
            <View style={styles.amountContent}>
              <Text style={styles.dateText}>{repayment ? 'Choose reimbursable expense' : 'Link repayment'}</Text>
              {linkedExpense && <Text style={styles.detailsPreview}>{linkedExpense}</Text>}
            </View>
            <PocketIcon name="chevron" size={16} color={colors.action} />
          </TouchableOpacity>
        )}
        {schedule && (
          <View style={styles.field}>
            <ScheduleOptions label="Repeat" value={schedule.frequency} options={['weekly', 'monthly', 'yearly']}
              onSelect={frequency => onScheduleChange({ ...schedule, frequency })} />
            {type !== 'transfer' && (
              <>
                <ScheduleOptions label="When it’s due" value={schedule.autoRecord === false ? 'wait' : 'record'} options={['record', 'wait']}
                  onSelect={choice => onScheduleChange({ ...schedule, autoRecord: choice === 'record' })} />
                <Text style={styles.detailsPreview}>{schedule.autoRecord === false
                  ? 'Nothing is recorded until the payment is in your ledger, from an alert or entered by you. Best for bills that change.'
                  : 'The amount above is recorded for you on the due date.'}</Text>
              </>
            )}
            <ScheduleOptions label="Remind me before" value={schedule.reminderDays} options={[null, 1, 3, 7]}
              onSelect={reminderDays => onScheduleChange({ ...schedule, reminderDays })} />
          </View>
        )}

        <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: detailsOpen }}
          style={styles.detailsButton} onPress={() => { if (detailsOpen) Keyboard.dismiss(); setDetailsOpen(!detailsOpen); }}>
          <PocketIcon name="receipt" size={18} color={colors.action} />
          <View style={styles.amountContent}>
            <Text style={styles.dateText}>{schedule ? 'Next due date and time' : 'Date and time'}</Text>
            <Text style={styles.detailsPreview} numberOfLines={1}>{[dayLabel, time].filter(Boolean).join(' · ')}</Text>
          </View>
          <View style={detailsOpen && styles.openChevron}><PocketIcon name="down" size={17} color={colors.muted} /></View>
        </TouchableOpacity>
        {detailsOpen && (
            <View style={styles.dateTime}>
              <View style={styles.dateField}>
                <Text style={styles.label}>Date</Text>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Choose date, ${date}`} style={styles.date} onPress={onDate}>
                  <PocketIcon name="calendar" size={17} color={colors.action} /><Text style={styles.dateText}>{date}</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.timeField}>
                <Text style={styles.label}>Time</Text>
                <TextInput accessibilityLabel="Time in hours and minutes" style={styles.input} value={time} onChangeText={onTime}
                  placeholder="HH:MM" placeholderTextColor={colors.muted} returnKeyType="done" />
              </View>
            </View>
        )}
        {!awaitingSource && !repayment && type !== 'transfer' && (
          <View style={styles.field}>
            <View style={styles.fieldHeader}>
                <Text style={[styles.label, draft && categoryId == null && styles.action]}>{draft && categoryId == null ? 'Choose a category' : 'Category'}</Text>
              <TouchableOpacity accessibilityRole="button" style={styles.newCategory} onPress={onNewCategory}>
                <PocketIcon name="plus" size={15} color={colors.action} />
                <Text style={styles.link}>New category</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.categories}>
              {categories.map(item => {
                const active = item.id === categoryId;
                const appearance = categoryAppearance(item);
                return (
                  <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityState={{ selected: active }}
                    style={[styles.category, { backgroundColor: colors.swatches[appearance.colorKey].ink + '14' },
                      (fontScale > 1.2 || width < 360) && styles.largeCategory, active && styles.categoryActive]} onPress={() => onCategory(item)}>
                    <IdentityBadge appearance={appearance} size={32} />
                    <Text style={[styles.categoryText, active && styles.action]}>{categoryLabel(item)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

      </ScrollView>
    </PocketSheet>
  );
}

const scheduleLabels = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly', record: 'Record it for me', wait: 'Wait for the payment' };

function ScheduleOptions({ label, value, options, onSelect }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {options.map(option => {
          const active = option === value;
          const text = option == null ? 'Off' : option === 1 ? '1 day' : typeof option === 'number'
            ? option + ' days' : scheduleLabels[option];
          return (
            <TouchableOpacity key={text} accessibilityRole="button" accessibilityState={{ selected: active }}
              style={[styles.choice, active && styles.accountActive]} onPress={() => onSelect(option)}>
              <Text style={styles.link}>{text}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// Where a captured payment would go, from what you chose before for this merchant and app.
function draftRoute(draft, suggestion) {
  const account = suggestion.account?.name;
  if (draft.type === 'incoming_transfer') return ['Choose where this money came from', account ? 'To ' + account : 'Choose receiving account'];
  if (draft.type === 'transfer') return [account ?? 'Choose an account',
    draft.sentMoneyUse === 'transfer' ? 'Choose which account received it' : 'Choose where the money went'];
  return [account ?? (draft.type === 'income' ? 'Choose receiving account' : 'Choose an account'),
    suggestion.categoryName ?? 'Choose a category'];
}

const noSuggestion = () => ({ account: null, category: null, categoryName: null });

export function PaymentInbox({ drafts, matches = [], busy, suggest = noSuggestion, duplicateOf = () => null, onSame,
  onMatch, onReview, onDecline, onAccept, onSentMoneyUse, onClose }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const pending = new Set(drafts.map(draft => draft.id));
  return (
    <PocketSheet title="Payment inbox" onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.fields}>
        {drafts.length === 0 && <Text style={styles.label}>You’re all caught up.</Text>}
        {matches.filter(({ outgoing, incoming, transaction }) => transaction
          ? pending.has(outgoing.status === 'pending' ? outgoing.id : incoming.id)
          : pending.has(outgoing.id) && pending.has(incoming.id)).map(match => (
          <View key={match.outgoing.id + ':' + match.incoming.id} style={styles.draft}>
            <Text style={styles.draftTitle}>{match.transaction ? 'Already recorded this transfer?' : 'Two alerts for one transfer?'}</Text>
            <Text style={styles.draftRoute}>{money(match.outgoing.amountSen / 100)} from {paymentSources[match.outgoing.source]} to {paymentSources[match.incoming.source]}</Text>
            <Text style={styles.muted}>{new Date(match.outgoing.postedAt).toLocaleString('en-MY')}</Text>
            {match.transaction && <Text style={styles.draftRoute}>
              {match.transaction.assetName} → {match.transaction.toAssetName}. Linking the alert keeps your current balances.
            </Text>}
            <TouchableOpacity accessibilityRole="button" disabled={busy != null} style={[styles.save, busy != null && styles.saveDisabled]}
              onPress={() => onMatch(match)}>
              <Text style={styles.saveText}>{match.transaction ? 'Link to recorded transfer' : 'Review as one transfer'}</Text>
            </TouchableOpacity>
          </View>
        ))}
        {drafts.map(draft => {
          const suggestion = suggest(draft);
          const duplicate = duplicateOf(draft);
          const ready = ['expense', 'income'].includes(draft.type) && suggestion.account && suggestion.category;
          const disabled = busy != null;
          return (
          <View key={draft.id} style={styles.draft}>
            <View style={styles.draftHeader}>
              <PocketIcon name="receipt" color={colors.action} />
              <View style={styles.amountContent}>
                <Text style={styles.draftTitle}>{draft.merchant || ({ expense: 'Payment', income: 'Funds received' }[draft.type] ?? 'Transfer')}</Text>
                <Text style={styles.muted}>{paymentSources[draft.source]}</Text>
                <Text style={styles.muted}>{new Date(draft.postedAt).toLocaleString('en-MY')}</Text>
              </View>
              <Text style={styles.draftAmount}>{money(draft.amountSen / 100)}</Text>
            </View>
            <Text style={styles.draftRoute}>{draftRoute(draft, suggestion).join('  ·  ')}</Text>
            {'sentMoneyUse' in draft && onSentMoneyUse && (
              <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Where did the money go?">
                {sentMoneyUses.filter(([use]) => use !== 'split').map(([use, label]) => {
                  const active = draft.sentMoneyUse === use;
                  return (
                    <TouchableOpacity key={use} accessibilityRole="radio" accessibilityState={{ checked: active, disabled }}
                      disabled={disabled} style={[styles.choice, active && styles.accountActive]} onPress={() => onSentMoneyUse(draft, use)}>
                      <Text style={[styles.accountText, active && styles.action]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
            {suggestion.rememberedCategory && !duplicate && <Text style={styles.muted}>Category from your last payment here</Text>}
            {duplicate && <Text style={styles.draftWarn}>
              {uncertainDuplicate(draft, duplicate) ? 'Same amount as a scheduled payment. Is this ' : 'Looks like you already recorded this: '}
              {duplicate.title || 'a record'} ({duplicate.assetName}) {transactionDay(duplicate.date) === localDay(new Date(draft.postedAt))
                ? 'at ' + new Date(duplicate.date).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit' })
                : 'on ' + new Date(duplicate.date).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}{uncertainDuplicate(draft, duplicate) ? '?' : '.'}
            </Text>}
            <View style={[styles.saveRow, styles.draftActions]} accessibilityState={{ busy: busy === draft.id }}>
              {duplicate ? <>
                <TouchableOpacity accessibilityRole="button" disabled={disabled} style={[styles.save, styles.draftButton, disabled && styles.saveDisabled]} onPress={() => onSame(draft, duplicate)}>
                  <Text style={[styles.saveText, disabled && styles.muted]}>Same payment</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" disabled={disabled} style={[styles.saveAnother, styles.draftButton]} onPress={() => onAccept(draft)}>
                  <Text style={styles.link}>{ready ? 'Different' : 'Review'}</Text>
                </TouchableOpacity>
              </> : <>
                <TouchableOpacity accessibilityRole="button" disabled={disabled} style={[styles.save, styles.draftButton, disabled && styles.saveDisabled]} onPress={() => onAccept(draft)}>
                  <Text style={[styles.saveText, disabled && styles.muted]}>{ready ? 'Accept' : 'Review'}</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" disabled={disabled} style={[styles.saveAnother, styles.draftButton]} onPress={() => onDecline(draft)}>
                  <Text style={[styles.link, styles.muted]}>Decline</Text>
                </TouchableOpacity>
              </>}
              <TouchableOpacity accessibilityRole="button" disabled={disabled} style={[styles.saveAnother, styles.draftButton, styles.draftEdit]} onPress={() => onReview(draft)}>
                <PocketIcon name="edit" size={16} color={colors.action} /><Text style={styles.link}>Edit</Text>
              </TouchableOpacity>
            </View>
          </View>
          );
        })}
      </ScrollView>
    </PocketSheet>
  );
}

const useStyles = themedStyles(colors => ({
  scroll: { flex: 1 },
  fields: { paddingTop: 6, paddingBottom: 12, gap: 11 },
  entryValues: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  amountCard: { flexGrow: 2, flexBasis: 155, minHeight: 48, backgroundColor: colors.peach, paddingLeft: 10, paddingVertical: 3, borderRadius: 10, flexDirection: 'row', alignItems: 'center' },
  note: { flexGrow: 1, flexBasis: 105, minHeight: 48 },
  amountContent: { flex: 1 },
  amount: { color: colors.ink, fontSize: 27, fontWeight: '600', fontVariant: ['tabular-nums'] },
  clear: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  label: { color: colors.muted, fontSize: 14, fontWeight: '500' },
  link: { color: colors.action, fontSize: 13, fontWeight: '800', textAlign: 'center' },
  action: { color: colors.action },
  muted: { color: colors.muted },
  types: { flexDirection: 'row', padding: 3, borderRadius: 13, backgroundColor: colors.segment, gap: 4 },
  type: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, borderRadius: 10 },
  typeActive: { backgroundColor: colors.surface },
  typeText: { textAlign: 'center', color: colors.muted, fontSize: 13, fontWeight: '800' },
  field: { gap: 5 },
  fieldHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 42, gap: 8 },
  newCategory: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  accountList: { gap: 7 },
  account: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 13, paddingHorizontal: 10 },
  accountActive: { borderColor: colors.action, backgroundColor: colors.blush },
  accountText: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 13, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  categories: { flexDirection: 'row', flexWrap: 'wrap' },
  category: { width: '31.8%', marginRight: '1.5%', marginBottom: 6, minHeight: 60, paddingHorizontal: 5, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 12, borderColor: 'transparent', borderWidth: 1 },
  largeCategory: { width: '48.5%', minHeight: 68, paddingHorizontal: 4 },
  categoryActive: { borderColor: colors.action, backgroundColor: colors.blush },
  categoryText: { textAlign: 'center', color: colors.ink, fontSize: 12, fontWeight: '700' },
  input: { minHeight: 45, paddingVertical: 8, paddingHorizontal: 11, color: colors.ink, backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, borderRadius: 12, fontSize: 15 },
  dateTime: { flexDirection: 'row', gap: 8 },
  dateField: { flex: 1, gap: 5 },
  timeField: { flex: 0.65, gap: 5 },
  date: { minHeight: 45, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 5 },
  dateText: { flexShrink: 1, color: colors.ink, fontSize: 14, fontWeight: '700' },
  detailsButton: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  detailsPreview: { color: colors.muted, fontSize: 12, marginTop: 2 },
  openChevron: { transform: [{ rotate: '180deg' }] },
  footer: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6, gap: 6 },
  keypad: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 4 },
  key: { width: '24%', minHeight: 48, backgroundColor: colors.surface, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  keyAccent: { backgroundColor: colors.blush },
  keyText: { color: colors.ink, fontSize: 21, fontWeight: '700' },
  saveRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  saveAnother: { minHeight: 48, paddingHorizontal: 8, flex: 0.8, justifyContent: 'center', alignItems: 'center', borderRadius: 13 },
  save: { minHeight: 48, flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, backgroundColor: colors.action },
  saveDisabled: { backgroundColor: colors.disabled },
  saveText: { color: colors.onFill, fontWeight: '800', fontSize: 15, textAlign: 'center' },
  draft: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 15, padding: 12, gap: 8 },
  draftHeader: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  draftTitle: { color: colors.ink, fontSize: 15, fontWeight: '800', flexShrink: 1 },
  draftAmount: { color: colors.ink, fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'], maxWidth: '45%', textAlign: 'right' },
  draftRoute: { color: colors.action, backgroundColor: colors.blush, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13 },
  draftWarn: { color: colors.danger, backgroundColor: colors.peach, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13, fontWeight: '600' },
  draftActions: { flexWrap: 'wrap' },
  draftButton: { flexBasis: 'auto', flexGrow: 1, flexShrink: 0 },
  draftEdit: { flexDirection: 'row', gap: 4, borderWidth: 1, borderColor: colors.line, borderRadius: 8 },
}));
