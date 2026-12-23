import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './PocketText';
import PocketSheet from './PocketSheet';
import IconPicker from './IconPicker';
import { categoryIconKeys } from '../lib/budget-icons';
import { CategoryBadge, categoryLabel, money, PocketIcon, useReducedMotion } from './budgetUi';
import { themedStyles, useTheme } from './theme';

function Dialog({ title, onClose, children }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  return (
    <Modal transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" style={styles.close} onPress={onClose}>
              <PocketIcon name="close" size={19} />
            </TouchableOpacity>
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Period({ children, onPrevious, onNext, unit }) {
  const styles = useStyles();
  return (
    <View style={styles.period}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Previous ${unit}`} style={styles.close} onPress={onPrevious}>
        <Text style={styles.arrow}>‹</Text>
      </TouchableOpacity>
      <Text style={styles.periodText}>{children}</Text>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Next ${unit}`} style={styles.close} onPress={onNext}>
        <Text style={styles.arrow}>›</Text>
      </TouchableOpacity>
    </View>
  );
}

export function MonthPicker({ month, onSelect, onClose }) {
  const styles = useStyles();
  const [year, setYear] = useState(month.getFullYear());

  return (
    <Dialog title="Choose month" onClose={onClose}>
      <Period unit="year" onPrevious={() => setYear(year - 1)} onNext={() => setYear(year + 1)}>{year}</Period>
      <View style={styles.grid}>
        {Array.from({ length: 12 }, (_, index) => {
          const date = new Date(year, index, 1);
          const active = year === month.getFullYear() && index === month.getMonth();
          return (
            <TouchableOpacity key={index} accessibilityRole="button" accessibilityState={{ selected: active }}
              style={[styles.month, active && styles.selected]} onPress={() => onSelect(date)}>
              <Text style={[styles.choice, active && styles.selectedText]}>{date.toLocaleDateString('en-MY', { month: 'short' })}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </Dialog>
  );
}

export function DatePicker({ title = 'Choose date', date, cursor, onMonth, onSelect, onClose }) {
  const styles = useStyles();
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const offset = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();

  return (
    <Dialog title={title} onClose={onClose}>
      <Period unit="month" onPrevious={() => onMonth(new Date(year, month - 1, 1))}
        onNext={() => onMonth(new Date(year, month + 1, 1))}>
        {cursor.toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })}
      </Period>
      <View style={styles.grid}>
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => <Text key={day} style={styles.weekday}>{day}</Text>)}
        {Array.from({ length: offset + days }, (_, index) => {
          if (index < offset) return <View key={index} style={styles.day} />;
          const day = index - offset + 1;
          const value = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const active = value === date;
          return (
            <TouchableOpacity key={index} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={new Date(year, month, day).toLocaleDateString('en-MY', { dateStyle: 'long' })}
              style={[styles.day, active && styles.selected]} onPress={() => onSelect(value)}>
              <Text style={[styles.choice, active && styles.selectedText]}>{day}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </Dialog>
  );
}

export function FilterPicker({ title, options, selected, onSelect, onClose, multiple = false }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Dialog title={title} onClose={onClose}>
      <ScrollView style={styles.filterList} contentContainerStyle={multiple && styles.filterChips} keyboardShouldPersistTaps="handled">
        {options.map(({ id, label }) => {
          const active = multiple ? (id == null ? selected.length === 0 : selected.includes(id)) : id === selected;
          return (
            <TouchableOpacity key={id ?? 'all'} accessibilityRole="button" accessibilityState={{ selected: active }}
              onPress={() => onSelect(id)} style={[multiple ? styles.filterChip : styles.filterRow, active && styles.activeFilter]}>
              <Text style={styles.choice}>{label}</Text>
              {active && <PocketIcon name="check" size={18} color={colors.action} />}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      {multiple && <Submit onPress={onClose}>Done</Submit>}
    </Dialog>
  );
}

export function BudgetLimit({ editor, budget, categories, limits, onSave, onClose }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const monthly = editor.mode === 'monthly';
  const editing = editor.id != null;
  const [id, setId] = useState(editor.id);
  const initialAmount = monthly ? budget : limits[editor.id];
  const [value, setValue] = useState(initialAmount ? String(initialAmount) : '');
  const [choosing, setChoosing] = useState(false);
  const selected = categories.find(item => item.id === id);
  const allocated = Object.values(limits).reduce((sum, n) => sum + Math.round(n * 100), 0);
  const available = Math.round(budget * 100) - allocated + Math.round((limits[id] ?? 0) * 100);
  const amount = Math.round(Number(value) * 100);
  const numeric = /^\d+(?:\.\d{0,2})?$/.test(value.trim()) && Number.isSafeInteger(amount);
  const valid = numeric && (monthly ? amount >= allocated : selected && amount > 0 && amount <= available);
  function save(remove = false) {
    const next = { ...limits };
    if (remove) delete next[id];
    else if (!monthly) next[id] = amount / 100;
    onSave(monthly ? amount / 100 : budget, next);
  }
  const title = monthly ? 'Monthly budget' : editing ? 'Edit category budget' : 'Add category budget';
  return <PocketSheet compact title={title} onClose={onClose}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.budgetFields} style={styles.categoryForm}>
      {monthly ? <Text style={styles.label}>Monthly spending limit</Text> :
        <TouchableOpacity accessibilityRole="button" disabled={editing} accessibilityState={{ expanded: choosing }} onPress={() => setChoosing(open => !open)} style={styles.selectedCategory}>
          {selected ? <CategoryBadge category={selected} size={40} /> : <View style={styles.emptyBadge}><PocketIcon name="plus" size={20} color={colors.action} /></View>}
          <Text style={styles.choiceText}>{selected ? categoryLabel(selected) : 'Choose category'}</Text>
          {!editing && <PocketIcon name="down" size={16} />}
        </TouchableOpacity>}
      {choosing && <ScrollView horizontal keyboardShouldPersistTaps="always" contentContainerStyle={styles.choices}>
        {categories.filter(item => !limits[item.id]).map(item =>
          <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={categoryLabel(item)} style={styles.choice}
            onPress={() => { setId(item.id); setChoosing(false); }}>
            <CategoryBadge category={item} size={30} /><Text style={styles.choiceText}>{categoryLabel(item)}</Text>
          </TouchableOpacity>)}
      </ScrollView>}
      <View style={styles.currencyField}>
        <Text style={styles.currency}>RM</Text>
        <TextInput accessibilityLabel={monthly ? 'Monthly budget in ringgit' : 'Category limit in ringgit'}
          style={styles.budgetInput} keyboardType="decimal-pad" autoFocus selectTextOnFocus
          value={value} onChangeText={setValue} placeholder="0.00" placeholderTextColor={colors.muted} />
      </View>
      <Text style={styles.label}>{monthly ? money(allocated / 100) + ' allocated to categories' :
        'Uncategorized budget · ' + money((available - (numeric ? amount : 0)) / 100)}</Text>
      {numeric && (monthly ? amount < allocated : amount <= 0 || amount > available) && <Text style={{ color: colors.danger }}>{monthly ? 'Reduce category limits before lowering the total.' :
        amount > available ? 'Amount exceeds the available budget.' : 'Enter an amount above zero.'}</Text>}
      <Submit disabled={!valid} onPress={() => save()}>{monthly ? 'Save monthly budget' : 'Save category budget'}</Submit>
      {editing && <TouchableOpacity accessibilityRole="button" onPress={() => save(true)} style={styles.remove}>
        <Text style={{ color: colors.danger }}>Remove category limit</Text>
      </TouchableOpacity>}
    </ScrollView>
  </PocketSheet>;
}

export function NewCategory({ name, appearance, onName, onAppearance, onSave, onClose }) {
  const styles = useStyles();
  return (
    <Dialog title="New category" onClose={onClose}>
      <ScrollView style={styles.categoryForm} contentContainerStyle={styles.categoryFields} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Category name</Text>
        <TextInput accessibilityLabel="Category name" style={styles.input} value={name} onChangeText={onName} autoFocus />
        <IconPicker appearance={appearance} suggestedIcons={categoryIconKeys} onChange={onAppearance} />
      </ScrollView>
      <Submit disabled={!name.trim()} onPress={onSave}>Add category</Submit>
    </Dialog>
  );
}

function Submit({ disabled, children, onPress }) {
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[styles.submit, disabled && styles.disabled]}>
      <Text style={[styles.submitText, disabled && styles.label]}>{children}</Text>
    </TouchableOpacity>
  );
}

const useStyles = themedStyles(colors => ({
  emptyBadge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  choices: { gap: 8, paddingVertical: 2 },
  choice: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 12, backgroundColor: colors.surface },
  choiceText: { flexShrink: 1, color: colors.ink, fontSize: 16, fontWeight: '700' },
  selectedCategory: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  budgetFields: { gap: 12, paddingVertical: 10 },
  currencyField: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: 16 },
  currency: { fontSize: 19, color: colors.muted },
  budgetInput: { flex: 1, color: colors.ink, fontSize: 28, fontWeight: '700', padding: 12 },
  remove: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  categoryForm: { flexGrow: 0, flexShrink: 1 },
  categoryFields: { gap: 8 },
  filterList: { maxHeight: 360 },
  filterChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 6 },
  filterChip: { minHeight: 48, paddingHorizontal: 12, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 6, borderColor: colors.line, borderWidth: 1, maxWidth: '100%' },
  filterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 4, borderRadius: 12, backgroundColor: colors.surface },
  activeFilter: { backgroundColor: colors.blush },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', alignItems: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 385, maxHeight: '100%', padding: 16, borderRadius: 12, backgroundColor: colors.sheet, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, color: colors.ink, fontSize: 22, fontWeight: '800' },
  close: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.surface },
  arrow: { color: colors.action, fontSize: 27, lineHeight: 30 },
  period: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  periodText: { flexShrink: 1, textAlign: 'center', color: colors.ink, fontSize: 17, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  month: { width: '31.33%', margin: '1%', minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 13, backgroundColor: colors.surface },
  day: { width: '14.28%', minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 12 },
  weekday: { width: '14.28%', textAlign: 'center', color: colors.muted, marginBottom: 4, fontSize: 13 },
  choice: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  selected: { backgroundColor: colors.action },
  selectedText: { color: colors.onFill },
  label: { color: colors.muted, fontSize: 14 },
  input: { minHeight: 47, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, borderColor: colors.line, borderWidth: 1, backgroundColor: colors.surface, color: colors.ink, fontSize: 17 },
  submit: { minHeight: 48, borderRadius: 8, justifyContent: 'center', alignItems: 'center', marginTop: 4, backgroundColor: colors.action },
  submitText: { color: colors.onFill, fontSize: 15, fontWeight: '800' },
  disabled: { backgroundColor: colors.disabled },
}));
