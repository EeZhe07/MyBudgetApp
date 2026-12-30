import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Text } from './PocketText';
import { categoryLabel, CategoryBadge, journalSerif, money, PocketIcon, TextAction, transactionAmount, usePocketLayout,
  useReducedMotion, WalletBadge } from './budgetUi';
import { cents, localDay, transactionDay } from '../lib/budget-store';
import { helperDay, helperRange, helperText } from '../lib/finance-helper';
import { themedStyles, useTheme } from './theme';

function EntryLine({ row, categories, language, onPress, gone, waitingFor }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { amount } = usePocketLayout();
  const day = transactionDay(row.date);
  const category = categories[row.type]?.find(item => item.id === row.categoryId);
  const details = [day !== localDay(new Date()) && helperDay(day, language), categoryLabel(category)].filter(Boolean).join(', ');
  const total = transactionAmount(row);
  const transfer = row.type === 'transfer';
  const gap = <Text style={styles.gap}>{waitingFor}</Text>;
  return (
    <TouchableOpacity accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} style={styles.entry}
      accessibilityLabel={[row.title, total, details, row.assetName, row.toAssetName].filter(Boolean).join(', ')}
      accessibilityHint={onPress ? helperText(language, 'Opens this record', 'Membuka rekod ini', '打开这条记录') : undefined}>
      <View style={gone && styles.faded}><CategoryBadge category={category} entry={row} size={38} /></View>
      <View style={styles.entryText}>
        <Text style={[styles.entryTitle, gone && styles.struck]}>{row.title}</Text>
        <View style={styles.entryDetails}>
          {details ? <Text style={styles.meta}>{details}</Text> : null}
          {row.assetName ? <WalletBadge name={row.assetName} /> : gap}
          {transfer && <Text style={styles.meta}>→</Text>}
          {transfer && (row.toAssetName ? <WalletBadge name={row.toAssetName} /> : gap)}
        </View>
      </View>
      <Text style={[amount, styles.entryAmount, { color: colors[row.type] ?? colors.ink }, gone && styles.struck]}>{total}</Text>
    </TouchableOpacity>
  );
}

function TornEdge({ width }) {
  const { colors } = useTheme();
  const teeth = Math.max(1, Math.round(width / 11));
  const step = width / teeth;
  const cut = Array.from({ length: teeth }, (_, index) => `L${((index + 0.5) * step).toFixed(1)} 6.5L${((index + 1) * step).toFixed(1)} 1`).join('');
  return (
    <Svg width={width} height={8} style={{ marginTop: -1 }} accessible={false}>
      <Path d={`M0 0V1${cut}V0Z`} fill={colors.surface} />
      <Path d={`M0 1${cut}`} fill="none" stroke={colors.cardLine} strokeWidth={1} strokeLinejoin="round" />
    </Svg>
  );
}

// A record as an order slip. While it is typed or has a gap it is a dashed draft; once it is in the ledger it is
// torn off the pad.
export function Slip({ rows, categories, language, torn, fresh, gone, onOpen, waitingFor, children }) {
  const styles = useStyles();
  const { amount } = usePocketLayout();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  // A new slip comes up from the box it was typed in. Later renders are no longer fresh, so only the first one counts.
  const [rise] = useState(() => new Animated.Value(fresh ? 28 : 0));
  useEffect(() => {
    const motion = Animated.timing(rise, { toValue: 0, duration: reduced ? 0 : 220, useNativeDriver: false, isInteraction: false });
    motion.start();
    return () => motion.stop();
  }, [reduced, rise]);
  const showTotal = rows.length > 1 && rows[0].type !== 'transfer' && rows.every(row => row.type === rows[0].type && !gone?.(row));
  return (
    <Animated.View onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={{ transform: [{ translateY: rise }] }}>
      <View style={[styles.slip, torn ? styles.tornSlip : styles.draftSlip]}>
        {rows.map((row, index) => (
          <View key={row.id ?? index} style={index > 0 && styles.ruled}>
            <EntryLine row={row} categories={categories} language={language} gone={gone?.(row)} waitingFor={waitingFor}
              onPress={onOpen && !gone?.(row) ? () => onOpen(row) : undefined} />
          </View>
        ))}
        {showTotal && (
          <View style={[styles.total, styles.ruled]}>
            <Text style={styles.meta}>{helperText(language, 'Total', 'Jumlah', '合计')}</Text>
            <Text style={[amount, styles.entryAmount]}>{money(rows.reduce((sum, row) => cents(sum + Math.abs(row.amount)), 0))}</Text>
          </View>
        )}
        {children}
      </View>
      {torn && width > 0 && <TornEdge width={width} />}
    </Animated.View>
  );
}

export function SavedSlip({ message, categories, rowsById, busy, onEdit, onUndo }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { language, rows, undone } = message;
  const tr = (...words) => helperText(language, ...words);
  const kept = rows.filter(row => rowsById.has(row.id));
  const count = rows.length;
  const status = undone ? tr('Undone', 'Dibatalkan', '已撤销')
    : !kept.length ? tr('No longer in your records', 'Tiada lagi dalam rekod anda', '已不在记录中')
      : count === 1 ? tr('Recorded', 'Direkodkan', '已记录')
        : tr(`${count} recorded`, `${count} direkodkan`, `已记录 ${count} 笔`);
  return (
    <Slip rows={rows.map(row => rowsById.get(row.id) ?? row)} categories={categories} language={language} torn
      fresh={Date.now() - message.createdAt < 1000} gone={row => undone || !rowsById.has(row.id)} onOpen={busy ? undefined : onEdit}>
      <View style={[styles.status, styles.ruled]}>
        {!undone && kept.length > 0 && <PocketIcon name="check" color={colors.action} size={18} />}
        <Text accessibilityLiveRegion="polite" style={[styles.statusText, !undone && kept.length > 0 && styles.recorded]}>
          {status}
        </Text>
        {!undone && !busy && kept.length === rows.length && <TextAction label={tr('Undo', 'Buat asal', '撤销')} onPress={onUndo} />}
      </View>
    </Slip>
  );
}

function Bars({ items }) {
  const styles = useStyles();
  const { figures } = usePocketLayout();
  const longest = Math.max(...items.map(item => item.amount));
  return (
    <View style={styles.bars}>
      {items.map((item, index) => (
        <View key={index} accessible accessibilityLabel={item.label + ': ' + money(item.amount)} style={styles.barGroup}>
          <View style={styles.spread}>
            <Text style={[styles.meta, styles.grow]}>{item.label}</Text>
            <Text style={[styles.body, figures]}>{money(item.amount)}</Text>
          </View>
          <View style={[styles.bar, index > 0 && styles.earlierBar, { width: Math.max(1, item.amount / longest * 100) + '%' }]} />
        </View>
      ))}
    </View>
  );
}

function Budget({ item, language }) {
  const styles = useStyles();
  const { figures } = usePocketLayout();
  const over = item.left < 0;
  const left = money(Math.abs(item.left));
  return (
    <View style={styles.barGroup} accessible accessibilityLabel={`${item.name}: ${money(item.spent)} / ${money(item.limit)}`}>
      <View style={styles.spread}>
        <Text numberOfLines={1} style={[styles.body, styles.grow]}>{item.name}</Text>
        <Text style={[styles.meta, figures, over && styles.over]}>
          {over ? helperText(language, `${left} over`, `Lebih ${left}`, `超出 ${left}`) : helperText(language, `${left} left`, `Baki ${left}`, `剩余 ${left}`)}
        </Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, over && styles.overFill, { width: Math.max(0, Math.min(1, item.spent / item.limit)) * 100 + '%' }]} />
      </View>
    </View>
  );
}

const shownBudgets = 3;

// An answer sits straight on the page: what happened, the comparison behind it, then what to do next.
export function Report({ report, categories, language, onOpen, onExpand }) {
  const styles = useStyles();
  const { figures } = usePocketLayout();
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [budgetsOpen, setBudgetsOpen] = useState(false);
  const tr = (...words) => helperText(language, ...words);
  const { records, budgets = [], compared = [], rises = [], notes = [] } = report;
  const count = records.length;
  const hiddenBudgets = budgets.length - shownBudgets;
  const advice = [...notes, report.suggestion].filter(Boolean).join(' ');
  const toggle = change => () => { onExpand(); change(open => !open); };
  return (
    <View style={styles.report}>
      <View>
        <Text accessibilityRole="header" style={styles.reportTitle}>{report.title}</Text>
        <Text style={styles.meta}>{helperRange(report.range, language)}</Text>
      </View>
      {/* Answers saved by an older version only have the summary. */}
      <Text accessibilityLiveRegion="polite" style={styles.lead}>{report.headline ?? report.summary}</Text>
      {compared.length > 0 && <Bars items={compared} />}
      {rises.length > 0 && (
        <View>
          <Text style={styles.meta}>{tr('Where it went up', 'Kategori yang naik', '增加的类别')}</Text>
          {rises.map(item => (
            <View key={item.name} style={styles.rise}>
              <Text numberOfLines={1} style={[styles.body, styles.grow]}>{item.name}</Text>
              <Text style={[styles.body, figures]}>+{money(item.amount)}</Text>
            </View>
          ))}
        </View>
      )}
      {budgets.length > 0 && (
        <View style={styles.bars}>
          <Text style={styles.meta}>{tr('Category budgets', 'Bajet kategori', '分类预算')}</Text>
          {(budgetsOpen ? budgets : budgets.slice(0, shownBudgets)).map(item => <Budget key={item.id} item={item} language={language} />)}
          {hiddenBudgets > 0 && (
            <TextAction onPress={toggle(setBudgetsOpen)} label={budgetsOpen ? tr('Show fewer budgets', 'Tunjuk kurang bajet', '收起预算')
              : tr(`Show ${hiddenBudgets} more ${hiddenBudgets === 1 ? 'budget' : 'budgets'}`, `Tunjuk ${hiddenBudgets} lagi bajet`, `再显示 ${hiddenBudgets} 个预算`)} />
          )}
        </View>
      )}
      {Boolean(advice) && <View style={styles.tip}><Text style={styles.body}>{advice}</Text></View>}
      {count > 0 && (
        <View>
          <TextAction onPress={toggle(setRecordsOpen)} label={recordsOpen ? tr('Hide payments', 'Sembunyikan bayaran', '收起明细')
            : count === 1 ? tr('Show the payment', 'Tunjuk bayaran', '查看这笔支出') : tr(`Show ${count} payments`, `Tunjuk ${count} bayaran`, `查看 ${count} 笔支出`)} />
          {recordsOpen && records.map(row => (
            <View key={row.id} style={styles.ruled}>
              <EntryLine row={row} categories={categories} language={language} onPress={onOpen && (() => onOpen(row))} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const useStyles = themedStyles(colors => ({
  grow: { flex: 1 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  spread: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },

  slip: { backgroundColor: colors.surface, paddingHorizontal: 14, borderWidth: 1 },
  draftSlip: { borderRadius: 14, borderStyle: 'dashed', borderColor: colors.muted },
  tornSlip: { borderColor: colors.cardLine, borderBottomWidth: 0, borderTopLeftRadius: 14, borderTopRightRadius: 14, paddingBottom: 2 },
  entry: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  entryText: { flex: 1, gap: 2 },
  entryTitle: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  entryDetails: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  entryAmount: { fontSize: 17, textAlign: 'right' },
  gap: { color: colors.action, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  struck: { color: colors.muted, textDecorationLine: 'line-through' },
  faded: { opacity: 0.45 },
  total: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  status: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusText: { flex: 1, color: colors.muted, fontSize: 14 },
  recorded: { color: colors.action, fontWeight: '600' },

  report: { gap: 14 },
  reportTitle: { color: colors.ink, fontSize: 23, fontFamily: journalSerif, letterSpacing: -0.6 },
  lead: { color: colors.ink, fontSize: 17, lineHeight: 25, fontWeight: '600' },
  bars: { gap: 12 },
  barGroup: { gap: 5 },
  bar: { height: 10, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: colors.action },
  earlierBar: { backgroundColor: colors.switchOn },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.line },
  fill: { height: '100%', borderRadius: 3, backgroundColor: colors.action },
  over: { color: colors.danger, fontWeight: '600' },
  overFill: { backgroundColor: colors.danger },
  rise: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 6 },
  tip: { backgroundColor: colors.mint, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
}));
