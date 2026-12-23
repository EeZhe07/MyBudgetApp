import React from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from './PocketText';
import { awaitingPayment, recurringAccounts, waitsForPayment } from '../lib/budget-recurring';
import { EmptyState, MoneyText, PageHeader, PrimaryButton, SectionHeader, TextAction, usePocketLayout } from './budgetUi';
import { themedStyles } from './theme';

const frequencies = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
const mediumDate = day => new Date(day + 'T12:00:00').toLocaleDateString('en-MY', { dateStyle: 'medium' });

export default function ScheduledTransactions({ rules, assets, reminderIssue, suggestions = [], onSuggestion, onIgnore,
  onBack, onAdd, onEdit, onDelete, onRecord, onSkip, onReminderSettings }) {
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const allowed = assets.some(asset => !asset.archived);
  return (
    <ScrollView style={pocketLayout.screen} contentContainerStyle={pocketLayout.content}>
      <TextAction icon="back" label="Settings" onPress={onBack} />
      <PageHeader title="Scheduled transactions" icon="calendar" />
      <Text style={styles.meta}>Due entries are recorded when you open the app, unless they wait for the payment. Top-up rules track transfers in your ledger.</Text>
      {allowed && <PrimaryButton icon="plus" label="New schedule" onPress={onAdd} />}
      {!!reminderIssue && (
        <View style={[pocketLayout.card, styles.card]}>
          <Text style={styles.meta}>{reminderIssue}</Text>
          {onReminderSettings && <TextAction label="Open device settings" onPress={onReminderSettings} />}
        </View>
      )}
      {suggestions.length > 0 && (
        <View style={styles.suggestions}>
          <SectionHeader title="Payments that repeat" />
          {suggestions.map(item => (
            <View key={item.key} style={[pocketLayout.card, styles.card]}>
              <View style={styles.heading}>
                <Text style={styles.title}>{item.title}</Text>
                <MoneyText value={-item.amount} style={styles.amount} />
              </View>
              <Text style={styles.meta}>{frequencies[item.frequency]} · {assets.find(asset => asset.id === item.assetId)?.name} · last paid {mediumDate(item.lastDay)}</Text>
              {item.varies && <Text style={styles.meta}>The amount changes, so this schedule would wait for each payment.</Text>}
              <View style={styles.actions}>
                <TextAction icon="plus" label="Add schedule" onPress={() => onSuggestion(item)} />
                <TextAction icon="close" label="Not a subscription" onPress={() => onIgnore(item)} />
              </View>
            </View>
          ))}
          {rules.length > 0 && <SectionHeader title="Your schedules" />}
        </View>
      )}
      {!rules.length && <EmptyState title="No scheduled transactions" description={allowed ? undefined : 'Add an account to create a schedule.'} />}
      {[...rules].sort((a, b) => a.nextDay.localeCompare(b.nextDay)).map(rule => {
        const accounts = recurringAccounts(rule, assets);
        const next = mediumDate(rule.nextDay);
        const waiting = accounts && awaitingPayment(rule);
        const reminder = rule.reminderDays == null ? '' : ' · Remind ' + rule.reminderDays + (rule.reminderDays === 1 ? ' day before' : ' days before');
        return (
          <View key={rule.id} style={[pocketLayout.card, styles.card]}>
            <View style={styles.heading}>
              <Text style={styles.title}>{rule.title}</Text>
              <MoneyText value={rule.type === 'expense' ? -rule.amount : rule.amount} style={styles.amount} />
            </View>
            <Text style={styles.meta}>{frequencies[rule.frequency]} · {next}{waitsForPayment(rule) ? '' : ' at ' + rule.time}{reminder}</Text>
            <Text style={styles.meta}>{accounts ? [accounts.from.name, accounts.to?.name].filter(Boolean).join(' → ') : 'Waiting for an active account'}</Text>
            {waitsForPayment(rule) && <Text style={waiting ? styles.due : styles.meta}>{waiting
              ? 'Due ' + next + ' and not recorded yet' : 'Waits for the payment. The amount shown is an estimate.'}</Text>}
            {waiting && (
              <View style={styles.actions}>
                <TextAction icon="plus" label="Record payment" onPress={() => onRecord(rule)} />
                <TextAction icon="chevron" label="Skip this time" onPress={() => onSkip(rule)} />
              </View>
            )}
            <View style={styles.actions}>
              {allowed && <TextAction icon="edit" label="Edit schedule" onPress={() => onEdit(rule)} />}
              <TextAction icon="trash" label="Delete schedule" onPress={() => onDelete(rule)} />
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

const useStyles = themedStyles(colors => ({
  card: { padding: 14, gap: 5 },
  heading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  amount: { fontSize: 16 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  due: { color: colors.danger, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  suggestions: { gap: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
}));
