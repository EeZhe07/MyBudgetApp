import React, { useState } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { cents, localDay } from '../lib/budget-store';
import { periodTotals } from '../lib/budget-insights';
import MonthCalendar from './MonthCalendar';
import { Text } from './PocketText';
import { CategoryBadge, EmptyState, LedgerGroup, MoneyText, PageHeader, PocketIcon, SectionHeader, TextAction, categoryLabel,
  groupTransactions, money, usePocketLayout } from './budgetUi';
import { themedStyles, useTheme } from './theme';

export default function BudgetPlan({ limits, month, budget, allowance, transactions, categories, reimbursements, onMonth, onEdit,
  onBack, onCategory, onOpen, recordActions }) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const [day, setDay] = useState(null);
  const today = localDay(new Date());
  const monthKey = localDay(month).slice(0, 7);
  const selected = day?.startsWith(monthKey) ? day : today.startsWith(monthKey) ? today : monthKey + '-01';
  const expenses = transactions.filter(item => item.type === 'expense');
  const groups = new Map(groupTransactions(expenses));
  const totals = periodTotals(expenses, 'monthly', month, reimbursements);
  const hasBudget = budget > 0;
  const remaining = cents(budget - totals.expense);
  const over = hasBudget && remaining < 0;
  const funded = categories.expense.filter(category => limits[category.id] > 0);
  const allocated = cents(Object.values(limits).reduce((sum, n) => sum + n, 0));
  const unallocated = cents(budget - allocated);
  const otherSpent = cents(totals.expense - funded.reduce((sum, category) => sum + (totals.expenseCategories.get(category.id) ?? 0), 0));
  const uncategorizedLeft = cents(unallocated - otherSpent);
  const used = hasBudget ? Math.max(0, totals.expense / budget) : 0;
  const spentByDay = new Map([...groups].map(([key, entries]) => [key, periodTotals(entries, 'monthly', month, reimbursements).expense]));
  const planned = key => key >= today ? allowance[Number(key.slice(-2)) - Number(today.slice(-2))] : undefined;

  return (
    <ScrollView style={pocketLayout.screen} contentContainerStyle={pocketLayout.content}>
      <TextAction icon="back" label="Home" onPress={onBack} />
      <PageHeader title="Budget" icon="calendar" action={<TextAction icon="calendar"
        label={month.toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })} onPress={onMonth} />} />
      <View style={styles.summary}>
        <Text style={styles.caption}>{hasBudget ? over ? 'Over monthly budget' : 'Monthly budget remaining' : 'Spent this month'}</Text>
        <MoneyText value={hasBudget ? Math.abs(remaining) : totals.expense} style={[styles.amount, over && styles.expense]} />
        {hasBudget && <>
          <View style={styles.track} accessibilityLabel={Math.round(used * 100) + '% of monthly budget used'}>
            <View style={[styles.spentFill, { width: Math.min(1, used) * 100 + '%' }, over && styles.overFill]} />
          </View>
          <View style={styles.chartRow}>
            <Text style={styles.caption}>{money(totals.expense)} spent · {Math.round(used * 100)}%</Text>
            <TextAction icon="edit" label={money(budget) + ' limit'} onPress={() => onEdit({ mode: 'monthly' })} />
          </View>
        </>}
        {!hasBudget && <TextAction icon="edit" label="Set monthly budget" onPress={() => onEdit({ mode: 'monthly' })} />}
        {hasBudget && <View style={styles.allocations}>
          <View style={styles.chartRow}>
            <View><Text style={styles.sectionTitle}>Category budgets</Text>
              <Text style={styles.caption}>{money(allocated)} allocated</Text></View>
            {funded.length < categories.expense.length && <TextAction icon="plus" label="Add category" onPress={() => onEdit({ mode: 'category' })} />}
          </View>
          {funded.map(category => {
            const limit = limits[category.id];
            const spent = totals.expenseCategories.get(category.id) ?? 0;
            const left = cents(limit - spent);
            return <TouchableOpacity key={category.id} accessibilityRole="button" style={styles.budgetRow}
              onPress={() => onEdit({ mode: 'category', id: category.id })}>
              <CategoryBadge category={category} size={38} />
              <View style={styles.rowDetails}>
                <View style={styles.chartRow}>
                  <Text style={styles.rowName}>{categoryLabel(category)}</Text>
                  <Text style={[styles.balance, left < 0 && styles.expense]}>{money(Math.abs(left))} {left < 0 ? 'over' : 'left'}</Text>
                </View>
                <View style={styles.miniTrack}><View style={[styles.spentFill, { width: Math.max(0, Math.min(1, spent / limit)) * 100 + '%' }, left < 0 && styles.overFill]} /></View>
                <Text style={styles.caption}>{money(spent)} spent of {money(limit)}</Text>
              </View>
              <PocketIcon name="chevron" size={14} color={colors.muted} />
            </TouchableOpacity>;
          })}
          <View style={styles.unassigned}>
            <Text style={styles.rowName}>Uncategorized budget</Text>
            <Text style={[styles.balance, uncategorizedLeft < 0 && styles.expense]}>{money(Math.abs(uncategorizedLeft))} {uncategorizedLeft < 0 ? 'over' : 'left'}</Text>
            <Text style={styles.otherSpent}>{money(otherSpent)} spent of {money(unallocated)}</Text>
          </View>
        </View>}
      </View>
      <SectionHeader title="Daily budget" />
      <Text style={styles.caption}>{allowance.length ? '− Actual spending   ~ Suggested daily allowance' : '− Actual spending'}</Text>
      <MonthCalendar month={month} selected={selected} onSelect={setDay} valuesForDay={key => {
        const spent = spentByDay.get(key);
        const suggestion = planned(key);
        return [
          ...(spent != null ? [{ label: 'Spent', sign: '−', amount: spent }] : []),
          ...(suggestion != null ? [{ label: 'Suggested allowance', sign: '~', amount: suggestion }] : []),
        ];
      }} />
      <View style={[pocketLayout.card, styles.panel]}>
        {planned(selected) != null && <Text style={[styles.caption, pocketLayout.figures]}>{money(planned(selected))} suggested for this day</Text>}
        <LedgerGroup day={selected} entries={groups.get(selected) ?? []}
          categories={categories} onOpen={onOpen} recordActions={recordActions} />
        {!groups.has(selected) && <Text style={styles.caption}>No expenses on this day.</Text>}
      </View>
      <SectionHeader title="Spending by category" />
      {totals.expenseCategories.size === 0 && <EmptyState title="No spending this month" />}
      {[...totals.expenseCategories].sort((a, b) => b[1] - a[1]).map(([id, value]) => {
        const category = categories.expense.find(item => item.id === id);
        return (
          <TouchableOpacity key={id} accessibilityRole="button" style={[pocketLayout.card, styles.category]} onPress={() => onCategory(id)}>
            <CategoryBadge category={category ?? { id }} size={34} />
            <Text style={styles.name}>{categoryLabel(category, id)}</Text>
            <MoneyText value={value} style={styles.categoryAmount} />
            <PocketIcon name="chevron" size={15} color={colors.muted} />
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const useStyles = themedStyles(colors => ({
  summary: { padding: 14, borderRadius: 22, backgroundColor: colors.planCover, gap: 8 },
  allocations: { backgroundColor: colors.coverInset, padding: 12, borderRadius: 16, gap: 8 },
  sectionTitle: { color: colors.ink, fontSize: 18, fontWeight: '800' },
  chartRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 8, rowGap: 3 },
  rowDetails: { flex: 1, gap: 5 },
  rowName: { color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  budgetRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  unassigned: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 5, backgroundColor: colors.planPanel, borderRadius: 10, padding: 12 },
  otherSpent: { width: '100%', color: colors.muted, fontSize: 13 },
  track: { height: 8, overflow: 'hidden', borderRadius: 5, backgroundColor: colors.planTrack },
  miniTrack: { height: 4, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.planMiniTrack },
  spentFill: { height: '100%', backgroundColor: colors.action },
  overFill: { backgroundColor: colors.danger },
  balance: { fontWeight: '700', color: colors.action },
  panel: { paddingHorizontal: 12, paddingVertical: 8 },
  caption: { color: colors.muted, fontSize: 13 },
  amount: { fontSize: 34 },
  expense: { color: colors.danger },
  category: { flexDirection: 'row', minHeight: 56, padding: 10, gap: 8, alignItems: 'center' },
  name: { flex: 1, color: colors.ink, fontWeight: '700' },
  categoryAmount: { fontSize: 15, flexShrink: 1 },
}));
