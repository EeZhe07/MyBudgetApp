import React, { useRef, useState } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './PocketText';
import PocketSheet from './PocketSheet';
import { cardPayment, dueText } from '../lib/budget-cards';
import { cents } from '../lib/budget-store';
import { MoneyText, PrimaryButton, SectionHeader, TextAction, money, usePocketLayout } from './budgetUi';
import { themedStyles, useTheme } from './theme';

const longDay = day => new Date(day + 'T12:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'long' });

export function CardPaymentPanel({ account, payment, reminderIssue, onRecord, onEdit, onReminderSettings }) {
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  if (!payment) return <TextAction icon="calendar" label="Set statement and due dates" onPress={onEdit} />;
  const { statement, amount, corrected, paid, remaining, daysLeft, nextStatement } = payment;
  const late = daysLeft < 0;
  const reminder = account.card.reminderDays;
  return (
    <View style={[pocketLayout.card, styles.panel]}>
      <SectionHeader title="Card payment" action={<TextAction icon="edit" label="Edit" onPress={onEdit} />} />
      {remaining == null ? (
        <>
          <Text style={styles.strong}>{late ? 'Payment ' + dueText(payment) : 'Your payment is ' + dueText(payment)}</Text>
          <Text style={styles.meta}>This account was added after the {longDay(statement)} statement. Tap Edit to enter that statement’s amount.</Text>
        </>
      ) : remaining > 0 ? (
        <>
          <MoneyText value={remaining} style={[styles.amount, late && styles.late]} />
          <Text style={[styles.strong, late && styles.late]}>{late ? (paid > 0 ? 'Not fully paid, ' : 'Not paid yet, ') + dueText(payment)
            : dueText(payment).replace(/^d/, 'D') + (daysLeft > 1 ? ' · ' + daysLeft + ' days left' : '')}</Text>
        </>
      ) : <Text style={styles.strong}>{amount > 0 ? 'Paid in full' : 'Nothing to pay'}</Text>}
      {amount != null && (
        <Text style={[styles.meta, pocketLayout.figures]}>
          {longDay(statement)} statement: {money(amount)}{corrected ? ' (entered by you)' : ' from your records'}{paid > 0 ? ' · ' + money(paid) + ' paid' : ''}
        </Text>
      )}
      <Text style={styles.meta}>Next statement {longDay(nextStatement)}{reminder == null ? ' · No reminder'
        : ' · Reminder ' + reminder + (reminder === 1 ? ' day' : ' days') + ' before'}</Text>
      {reminder != null && !!reminderIssue && (
        <>
          <Text style={styles.meta}>{reminderIssue}</Text>
          {onReminderSettings && <TextAction label="Open device settings" onPress={onReminderSettings} />}
        </>
      )}
      {remaining !== 0 && <PrimaryButton icon="wallet" label="Record payment" onPress={onRecord} />}
    </View>
  );
}

const validDay = text => /^\d{1,2}$/.test(text) && Number(text) >= 1 && Number(text) <= 31;

export function CardPaymentSheet({ account, transactions, today, onSave, onRemove, onClose }) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const { card } = account;
  const [statementDay, setStatementDay] = useState(card ? String(card.statementDay) : '');
  const [dueDay, setDueDay] = useState(card ? String(card.dueDay) : '');
  const [reminderDays, setReminderDays] = useState(card ? card.reminderDays : 3);
  // Kept with the statement it was typed for, so changing the dates never moves it to another statement.
  const [entered, setEntered] = useState(() => card && cardPayment(account, transactions, today).corrected
    ? { statement: card.statement.day, text: String(card.statement.amount) } : { statement: null, text: '' });
  const [issue, setIssue] = useState('');
  const scroll = useRef(null);
  const typingAmount = useRef(false);

  const ready = validDay(statementDay) && validDay(dueDay);
  // Without the saved correction, to show what the records say for the dates being typed.
  const preview = ready ? cardPayment({ ...account, card: { statementDay: Number(statementDay), dueDay: Number(dueDay) } }, transactions, today) : null;
  const amount = preview && entered.statement === preview.statement ? entered.text : '';

  const save = () => {
    if (!preview) { setIssue('Enter each day as a number from 1 to 31.'); return; }
    const typed = amount.trim();
    const value = cents(Number(typed));
    if (typed && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(typed) || !Number.isSafeInteger(Math.round(value * 100)))) {
      setIssue('Enter the statement amount in ringgit and sen.');
      return;
    }
    onSave({ statementDay: Number(statementDay), dueDay: Number(dueDay), reminderDays,
      ...(typed ? { statement: { day: preview.statement, amount: value } } : {}) });
  };

  return (
    <PocketSheet compact aboveKeyboard title="Card payment dates" onClose={onClose}
      footer={() => <View style={styles.footer}><PrimaryButton label="Save" onPress={save} /></View>}>
      <ScrollView ref={scroll} onLayout={() => { if (typingAmount.current) scroll.current?.scrollToEnd({ animated: false }); }}
        style={styles.scroll} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          <View style={styles.field}>
            <Text style={styles.label}>Statement day</Text>
            <TextInput accessibilityLabel="Statement day of the month" style={[styles.input, pocketLayout.figures]} value={statementDay}
              onChangeText={setStatementDay} keyboardType="number-pad" maxLength={2} placeholder="1–31" placeholderTextColor={colors.muted} />
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Payment due day</Text>
            <TextInput accessibilityLabel="Payment due day of the month" style={[styles.input, pocketLayout.figures]} value={dueDay}
              onChangeText={setDueDay} keyboardType="number-pad" maxLength={2} placeholder="1–31" placeholderTextColor={colors.muted} />
          </View>
        </View>
        <Text style={styles.meta}>{preview
          ? 'Last statement ' + longDay(preview.statement) + ', payment due ' + longDay(preview.due) + '.'
          : 'Both are on your card statement. Day 31 means the last day of a shorter month.'}</Text>

        <Text style={styles.label}>Remind me before</Text>
        <View style={styles.choices}>
          {[null, 1, 3, 7].map(option => (
            <TouchableOpacity key={String(option)} accessibilityRole="button" accessibilityState={{ selected: option === reminderDays }}
              onPress={() => setReminderDays(option)} style={[styles.choice, option === reminderDays && styles.selected]}>
              <Text style={styles.link}>{option == null ? 'Off' : option === 1 ? '1 day' : option + ' days'}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {preview && (
          <>
            <Text style={styles.label}>Amount on the {longDay(preview.statement)} statement (RM, optional)</Text>
            <TextInput accessibilityLabel="Statement amount" style={[styles.input, pocketLayout.figures]} value={amount}
              onChangeText={text => setEntered({ statement: preview.statement, text })}
              onFocus={() => { typingAmount.current = true; scroll.current?.scrollToEnd({ animated: true }); }} onBlur={() => { typingAmount.current = false; }}
              keyboardType="decimal-pad" placeholder={preview.calculated == null ? '0.00' : preview.calculated.toFixed(2)} placeholderTextColor={colors.muted} />
            <Text style={styles.meta}>{preview.calculated == null
              ? 'This account was added after that statement, so your records can’t work it out.'
              : 'Leave this empty to use ' + money(preview.calculated) + ' from your records. It applies to this statement only.'}</Text>
          </>
        )}
        {!!issue && <Text accessibilityLiveRegion="polite" style={styles.issue}>{issue}</Text>}
        {card && <TextAction label="Stop tracking payments" onPress={onRemove} />}
      </ScrollView>
    </PocketSheet>
  );
}

const useStyles = themedStyles(colors => ({
  panel: { padding: 16, gap: 8 },
  amount: { fontSize: 28 },
  strong: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  late: { color: colors.danger },
  meta: { color: colors.muted, fontSize: 14 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  form: { paddingBottom: 8, gap: 8 },
  footer: { paddingTop: 8 },
  row: { flexDirection: 'row', gap: 8 },
  field: { flex: 1, gap: 5 },
  label: { color: colors.muted, fontSize: 14, marginTop: 5 },
  input: { backgroundColor: colors.surface, color: colors.ink, borderRadius: 12, padding: 14, fontSize: 18, borderWidth: 1, borderColor: colors.line },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  selected: { backgroundColor: colors.mint, borderColor: colors.action },
  link: { color: colors.action, fontSize: 14, fontWeight: '700' },
  issue: { color: colors.danger, fontSize: 14, fontWeight: '600' },
}));
