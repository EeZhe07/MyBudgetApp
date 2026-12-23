import React from 'react';
import { Image, ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import JournalPaper from './JournalPaper';
import { Text } from './PocketText';
import { cents, localDay } from '../lib/budget-store';
import { dueText } from '../lib/budget-cards';
import { goalAppearance } from '../lib/budget-icons';
import { EmptyState, IdentityBadge, LedgerList, MoneyText, PocketIcon, PrimaryButton, ScreenTitle, SectionHeader, TextAction,
  money, usePocketLayout } from './budgetUi';
import { themedStyles, useTheme } from './theme';

const tabs = [
  ['home', 'Home', 'home'], ['assets', 'Assets', 'wallet'],
  ['helper', 'Ask', 'chat'],
  ['stats', 'Insights', 'chart'], ['settings', 'Settings', 'settings'],
];

export function BudgetNavigation({ page, onNavigate, inset = 0 }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const parent = { asset_detail: 'assets', goal_detail: 'home', goals: 'home', budget: 'home', activity: 'home', recurring: 'settings' }[page] ?? page;
  return (
    <View style={[styles.navShell, { marginBottom: inset + 10 }]}>
    <View style={styles.nav}>
      <JournalPaper wash="nav" />
      {tabs.map(([id, label, icon]) => {
        const active = id === parent;
        return (
          <TouchableOpacity key={id} accessibilityRole="tab" accessibilityState={{ selected: active }}
            onPress={() => onNavigate(id)} style={styles.tab}>
            <View style={[styles.tabIcon, active && styles.activeTab]}>
              {id === 'helper' ? <Image source={require('../assets/kopitiam-cup.png')} style={{ width: 29, height: 25 }} resizeMode="contain" /> :
                <PocketIcon name={icon} size={20} color={active ? colors.action : colors.muted} />}
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
              style={[styles.tabLabel, active && styles.activeLabel]}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
    </View>
  );
}

export default function BudgetHome({
  month, spending, income, cashFlow, budget, allowance, drafts, cards = [], onCard, groups, categories, hasAccounts,
  onMonth, onBudget, onActivity, onInbox, onRecord, onTransaction, recordActions,
  onGoals, onAddAccount, onRestore, reviews = [], onReport, update, onUpdate,
}) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const current = localDay(month).slice(0, 7) === localDay(new Date()).slice(0, 7);
  const monthLabel = month.toLocaleDateString('en-MY', { month: 'long', ...(current ? {} : { year: 'numeric' }) });
  const hasBudget = budget > 0;
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 365 || fontScale > 1.2;
  const remaining = cents(budget - spending);
  const over = hasBudget && remaining < 0;
  const used = hasBudget ? spending / budget : 0;
  const progress = Math.min(used * 100, 100);
  const usedLabel = used.toLocaleString('en-MY', { style: 'percent', maximumFractionDigits: 1 }) + ' used';

  return (
    <View style={pocketLayout.screen}>
      <ScrollView contentContainerStyle={[pocketLayout.content, hasAccounts && pocketLayout.navClearance]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.grow}>
            <Text style={styles.dateline}>{new Date().toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'short' })}</Text>
            <ScreenTitle>My ledger</ScreenTitle>
          </View>
          <View style={styles.goalShortcut}><TextAction label="Savings goals" icon="goal" onPress={onGoals} /></View>
        </View>
        <View style={styles.summary}>
          <JournalPaper wash="home" grid />
          <View style={styles.coverTop}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Choose month, ' + monthLabel} onPress={onMonth} style={styles.month}>
            <PocketIcon name="calendar" size={17} color={colors.action} />
            <Text style={styles.rowTitle}>{monthLabel}</Text>
            <PocketIcon name="down" size={14} color={colors.muted} />
          </TouchableOpacity>
          <Image accessible={false} source={require('../assets/kopitiam-cup.png')} resizeMode="contain"
            style={[styles.cup, compact && styles.smallCup]} />
          </View>
          <TouchableOpacity accessibilityRole="button" style={styles.summaryLink} onPress={onBudget}>
            <Text style={styles.meta}>{current ? 'Spent this month' : 'Spent in ' + monthLabel}</Text>
            <MoneyText value={spending} style={styles.hero} />
            <View style={styles.monthMetrics}>
              <View style={styles.metric}>
                <Text style={styles.metricLabel}>Monthly income</Text>
                <MoneyText value={income} style={styles.income} />
              </View>
              <View style={styles.metric}>
                <Text style={styles.metricLabel}>Net cash flow</Text>
                <MoneyText value={cashFlow} style={cashFlow < 0 ? styles.over : styles.income} />
                {cashFlow !== cents(income - spending) && <Text style={styles.metricLabel}>By payment date</Text>}
              </View>
            </View>
            {hasBudget ? (
              <View style={styles.budgetProgress}>
                <View style={styles.header}>
                  <Text style={[styles.link, pocketLayout.figures, over && styles.over]}>
                    {money(Math.abs(remaining))} {over ? 'over budget' : 'left'}
                  </Text>
                  <View style={styles.budgetStatus}>
                    <Text style={[styles.meta, pocketLayout.figures]}>{usedLabel}</Text>
                    <PocketIcon name="chevron" size={15} color={colors.action} />
                  </View>
                </View>
                <View style={[styles.track, styles.coverTrack]} accessibilityRole="progressbar" accessibilityLabel="Monthly budget used"
                  accessibilityValue={{ min: 0, max: 100, now: Math.round(progress), text: usedLabel }}>
                  <View style={[styles.fill, { width: progress + '%' }, over && styles.overFill]} />
                </View>
                {allowance != null && <Text style={[styles.meta, pocketLayout.figures]}>{money(allowance)} / day safe to spend</Text>}
              </View>
            ) : (
              <View style={styles.budgetLink}>
                <Text style={styles.link}>Set monthly budget</Text>
                <PocketIcon name="chevron" size={15} color={colors.action} />
              </View>
            )}
          </TouchableOpacity>
        </View>
        {!hasAccounts && (
          <View style={styles.section}>
            <PrimaryButton icon="plus" label="Add your first account" onPress={onAddAccount} />
            <TextAction label="Restore from backup" onPress={onRestore} />
          </View>
        )}

        {reviews.map(({ period }) => <TextAction key={period} icon="chart" label={period === 'weekly' ?
          'Your weekly spending review is ready' : 'Your monthly spending review is ready'} onPress={() => onReport(period)} />)}
        {update && <TextAction icon="download" label={'Version ' + update.version + ' is available · Download'} onPress={onUpdate} />}
        {drafts > 0 && (
          <TouchableOpacity accessibilityRole="button" onPress={onInbox} style={styles.inbox}>
            <PocketIcon name="receipt" color={colors.action} />
            <Text style={[styles.rowTitle, styles.grow]}>Review {drafts} {drafts === 1 ? 'payment' : 'payments'}</Text>
            <PocketIcon name="chevron" size={17} color={colors.action} />
          </TouchableOpacity>
        )}

        {cards.map(item => (
          <TouchableOpacity key={item.account.id} accessibilityRole="button" onPress={() => onCard(item.account)} style={[styles.inbox, styles.cardDue]}>
            <PocketIcon name="calendar" color={item.daysLeft < 0 ? colors.danger : colors.action} />
            <View style={styles.grow}>
              <Text style={styles.rowTitle}>{item.account.name}</Text>
              <Text style={[styles.meta, pocketLayout.figures, item.daysLeft < 0 && styles.over]}>
                {item.remaining == null ? 'Payment' : money(item.remaining)} {dueText(item)}
              </Text>
            </View>
            <PocketIcon name="chevron" size={17} color={colors.action} />
          </TouchableOpacity>
        ))}

        <View style={styles.section}>
          <SectionHeader title="Recent records" action={<TextAction label="See all" onPress={onActivity} />} />
          {groups.length > 0
            ? <LedgerList groups={groups} categories={categories} onOpen={onTransaction} recordActions={recordActions} />
            : <EmptyState title="No transactions this month" />}
        </View>
      </ScrollView>
      {hasAccounts && (
        <View pointerEvents="box-none" style={styles.addRecord}>
          <PrimaryButton icon="plus" label="Add record" onPress={onRecord} />
        </View>
      )}
    </View>
  );
}

export function SavingsGoals({ goals, onBack, onGoal, onNewGoal, onPinGoal }) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  return (
    <ScrollView style={pocketLayout.screen} contentContainerStyle={pocketLayout.content}>
      <TextAction icon="back" label="Home" onPress={onBack} />
      <SectionHeader title="Savings goals" action={<TextAction icon="plus" label="New goal" onPress={onNewGoal} />} />
      {goals.length === 0 && <EmptyState title="No savings goals yet" />}
      {[...goals].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))).map(goal => {
        const target = goal.targetAmount ?? goal.target_amount;
        const saved = goal.savedAmount ?? goal.saved_amount;
        const progress = target > 0 ? Math.max(0, Math.min(saved / target * 100, 100)) : 0;
        return (
          <TouchableOpacity key={goal.id} accessibilityRole="button" accessibilityHint="Long press to toggle pin"
            onPress={() => onGoal(goal)} onLongPress={() => onPinGoal(goal)} style={[pocketLayout.card, styles.goal]}>
            <View style={styles.goalHeader}>
              {goal.backgroundImage
                ? <Image accessible={false} source={{ uri: goal.backgroundImage }} style={styles.goalImage} resizeMode="cover" />
                : <IdentityBadge appearance={goalAppearance(goal)} />}
              <View style={styles.grow}>
                <Text style={styles.rowTitle}>{goal.title}</Text>
                <Text style={[styles.meta, pocketLayout.figures]}>{money(saved)} of {money(target)}</Text>
              </View>
              <PocketIcon name="chevron" size={16} color={colors.action} />
            </View>
            {goal.pinned && <Text style={styles.meta}>Pinned</Text>}
            <Text style={[styles.meta, pocketLayout.figures]}>{saved >= target ? 'Goal reached' : money(target - saved) + ' remaining'}</Text>
            <View accessibilityRole="progressbar" accessibilityLabel="Saved" accessibilityValue={{ min: 0, max: 100, now: Math.round(progress) }} style={styles.track}>
              <View style={[styles.fill, { width: progress + '%' }]} />
            </View>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const useStyles = themedStyles(colors => ({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  dateline: { color: colors.muted, fontSize: 12, fontWeight: '600', marginBottom: 2 },
  goalShortcut: { backgroundColor: colors.feature, borderRadius: 24, paddingHorizontal: 12 },
  coverTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8 },
  cup: { width: 111, height: 97, marginTop: 1, marginBottom: -5, transform: [{ rotate: '4deg' }] },
  smallCup: { width: 78, height: 76 },
  month: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 7, paddingRight: 5 },
  summary: { padding: 8, backgroundColor: colors.homeCover, borderColor: colors.homeCoverLine, borderWidth: 1, borderRadius: 27, overflow: 'hidden' },
  summaryLink: {
    gap: 8, paddingTop: 12, paddingHorizontal: 16, borderRadius: 20, borderColor: colors.homePanelLine, borderWidth: 1,
    backgroundColor: colors.homePanel, elevation: 2, shadowColor: colors.homeShadow, shadowOpacity: 0.15,
    shadowRadius: 7, shadowOffset: { width: 0, height: 2 },
  },
  monthMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 3 },
  metric: { flexGrow: 1, flexBasis: 120, backgroundColor: colors.coverWell, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, gap: 2 },
  metricLabel: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  income: { color: colors.income },
  budgetLink: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.coverLine },
  budgetProgress: { gap: 8, paddingTop: 10, paddingBottom: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.coverLine },
  budgetStatus: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  link: { color: colors.action, fontWeight: '800', fontSize: 14 },
  addRecord: { position: 'absolute', right: 16, bottom: 8, maxWidth: '90%' },
  hero: { fontSize: 41, letterSpacing: -1.5 },
  over: { color: colors.danger },
  track: { height: 5, backgroundColor: colors.line, borderRadius: 4, overflow: 'hidden' },
  coverTrack: { backgroundColor: colors.coverLine },
  fill: { height: '100%', backgroundColor: colors.action },
  overFill: { backgroundColor: colors.danger },
  inbox: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, padding: 12, backgroundColor: colors.inboxRow, borderRadius: 12 },
  cardDue: { backgroundColor: colors.dueRow },
  section: { gap: 8 },
  grow: { flex: 1 },
  rowTitle: { fontSize: 16, color: colors.ink, fontWeight: '600', flexShrink: 1 },
  meta: { fontSize: 14, color: colors.muted },
  goal: { padding: 14, gap: 10 },
  goalHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  goalImage: { width: 52, height: 52, borderRadius: 8 },
  navShell: { marginHorizontal: 12, marginTop: 2, backgroundColor: colors.surface, borderRadius: 30, elevation: 4, shadowColor: colors.navShadow, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  nav: { flexDirection: 'row', overflow: 'hidden', borderRadius: 30, borderWidth: 1, borderColor: colors.navLine, paddingVertical: 3, paddingHorizontal: 6 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 52, gap: 2 },
  tabIcon: { width: 48, height: 26, borderRadius: 999, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  activeTab: { backgroundColor: colors.mint },
  tabLabel: { fontSize: 12, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  activeLabel: { color: colors.action, fontWeight: '700' },
}));
