import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { helperHistoryKey, recentHelperMessages } from '../lib/helper-history';
import { ActivityIndicator, Image, Keyboard, Modal, ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from './PocketText';
import { money, PocketIcon, pocket, TextAction } from './budgetUi';
import { helperText, prepareHelperEntries, shorthandIntent, spendingReview } from '../lib/finance-helper';

function actionLabel(language, key) {
  const labels = {
    send: ['Send', 'Hantar', '发送'], undo: ['Undo', 'Buat asal', '撤销'],
    undone: ['Undone', 'Dibatalkan', '已撤销'], recorded: ['Recorded', 'Direkodkan', '已记录'],
    records: ['View records', 'Lihat rekod', '查看明细'], hide: ['Hide records', 'Tutup rekod', '收起明细'],
    input: ['Message', 'Mesej', '消息'], thinking: ['Working…', 'Memproses…', '处理中…'],
  };
  return helperText(language, ...labels[key]);
}

function EntryRow({ row, onEdit, disabled }) {
  const account = row.toAssetName ? row.assetName + ' → ' + row.toAssetName : row.assetName;
  const label = row.title + ', ' + money(row.amount) + ', ' + account;
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      onPress={() => onEdit(row)} style={styles.entry}>
      <View style={styles.grow}>
        <Text style={styles.strong}>{row.title}</Text>
        <Text style={styles.meta}>{account}</Text>
      </View>
      <Text style={styles.strong}>{money(row.amount)}</Text>
      <PocketIcon name="chevron" size={15} color={pocket.muted} />
    </TouchableOpacity>
  );
}

function Report({ report, language, onEdit, disabled }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.reply}>
      <Text style={styles.meta}>{report.range}</Text>
      <Text accessibilityRole="header" style={styles.heading}>{report.title}</Text>
      <Text style={styles.paragraph}>{report.summary}</Text>
      {Boolean(report.suggestion) && <View style={styles.tip}><Text style={styles.paragraph}>{report.suggestion}</Text></View>}
      {report.records.length > 0 &&
        <TextAction label={actionLabel(language, expanded ? 'hide' : 'records') + ' (' + report.records.length + ')'}
          onPress={() => setExpanded(!expanded)} />}
      {expanded && report.records.map(row => <EntryRow key={row.id} row={row} onEdit={onEdit} disabled={disabled} />)}
    </View>
  );
}

export default function FinanceHelper(props) {
  const [expanded, setExpanded] = useState(Boolean(props.initialReport));
  const [keyboardTop, setKeyboardTop] = useState(null);
  const [frame, setFrame] = useState({ top: 0, bottom: 0 });
  const overlay = useRef(null);
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboardOverlap = keyboardTop == null ? 0 : Math.max(0, frame.bottom - keyboardTop);
  const availableHeight = Math.max(160, (frame.bottom - frame.top || windowHeight) - keyboardOverlap - insets.top - 12);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => setKeyboardTop(event.endCoordinates.screenY));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardTop(null));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [language, setLanguage] = useState(props.initialLanguage ?? 'en');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState(() => props.initialReport ? [{
    createdAt: Date.now(),
    kind: 'analysis', period: props.initialReport === 'weekly' ? 'last_week' : 'last_month',
    topic: 'overview', language: props.initialLanguage ?? 'en',
  }] : []);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const stored = useRef([]);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(helperHistoryKey).then(raw => {
      if (!mounted) return;
      let saved = [];
      try { saved = recentHelperMessages(JSON.parse(raw)); } catch {}
      stored.current = recentHelperMessages([...saved, ...messages]);
      setMessages(stored.current);
      setLoaded(true);
    }).catch(() => { if (mounted) { stored.current = messages; setLoaded(true); } });
    return () => { mounted = false; };
  }, []);
  function updateMessages(update) {
    const next = recentHelperMessages(update(stored.current));
    stored.current = next;
    setMessages(next);
    writes.current = writes.current.catch(() => {}).then(() => AsyncStorage.setItem(helperHistoryKey, JSON.stringify(next)));
    writes.current.catch(() => { if (active.current) setError('Could not save conversation history.'); });
  }
  const latest = useRef(props);
  latest.current = props;
  const active = useRef(true), locked = useRef(false), writing = useRef(false), scroll = useRef(null);
  const history = useRef([]);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const tr = (...labels) => helperText(language, ...labels);
  function close() {
    if (writing.current) return;
    active.current = false;
    Keyboard.dismiss();
    props.onClose();
  }
  function append(message) { updateMessages(previous => [...previous, { ...message, createdAt: Date.now() }]); }
  const addHistory = (role, content) => { history.current = [...history.current, { role, content }].slice(-4); };
  function rememberLanguage(value) {
    if (!['en', 'ms', 'zh'].includes(value)) return;
    setLanguage(value);
    latest.current.onLanguage?.(value);
  }
  async function run(work) {
    if (locked.current || !active.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (problem) {
      if (active.current) setError(problem instanceof Error ? problem.message : tr('Please try again.', 'Sila cuba lagi.', '请重试。'));
    } finally {
      locked.current = false;
      writing.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function handleIntent(intent) {
    const lang = intent?.language ?? language;
    rememberLanguage(lang);
    if (intent?.kind === 'clarify' && typeof intent.question === 'string' && intent.question.trim()) {
      addHistory('assistant', intent.question);
      append({ kind: 'text', text: intent.question });
      return;
    }
    if (intent?.kind === 'analysis') {
      history.current = [];
      append({ ...intent, language: lang, report: spendingReview({ ...latest.current, ...intent }) });
      Keyboard.dismiss();
      return;
    }
    if (intent?.kind !== 'record') throw new Error(tr('Please describe an expense or ask a spending question.', 'Terangkan perbelanjaan atau tanya tentang belanja anda.', '请输入收支记录或询问消费情况。'));
    const result = prepareHelperEntries(intent, latest.current);
    if (result.choices) {
      setPending({ intent, ...result });
      Keyboard.dismiss();
      return;
    }
    writing.current = true;
    const saved = await latest.current.onSave(result.rows);
    if (!active.current) return;
    if (!Array.isArray(saved) || !saved.length) throw new Error(tr('No records saved.', 'Tiada rekod disimpan.', '未保存记录。'));
    history.current = [];
    setPending(null);
    append({ kind: 'saved', rows: saved, language: lang });
    Keyboard.dismiss();
  }
  function send() {
    const message = input.trim();
    if (!message || pending || locked.current || !loaded) return;
    run(async () => {
      append({ kind: 'user', text: message });
      const context = history.current;
      const parsed = !context.length && shorthandIntent(message, latest.current);
      const intent = parsed || await latest.current.onInterpret(message, context);
      if (!active.current) return;
      const prior = history.current;
      addHistory('user', message);
      try {
        await handleIntent(intent);
        if (active.current) setInput('');
      } catch (e) {
        history.current = prior;
        throw e;
      }
    });
  }
  function choose(id) {
    run(() => {
      const entries = pending.intent.entries.map((item, index) =>
        index === pending.index ? { ...item, [pending.field]: id } : item);
      return handleIntent({ ...pending.intent, entries });
    });
  }
  function undo(message) {
    run(async () => {
      writing.current = true;
      await latest.current.onUndo(message.rows.map(row => row.id));
      if (active.current) updateMessages(previous => previous.map(item => item === message ? { ...item, undone: true } : item));
    });
  }
  function localReport(topic, period) {
    if (busy || pending) return;
    setError('');
    history.current = [];
    append({ kind: 'user', text: topic === 'drivers' ? quickA : quickB });
    append({ kind: 'analysis', topic, period, language, report: spendingReview({ ...latest.current, topic, period, language }) });
    Keyboard.dismiss();
  }
  const rowsById = new Map(props.transactions.map(row => [row.id, row]));
  const quickA = tr('Why am I spending more?', 'Kenapa belanja saya naik?', '为什么花多了？');
  const quickB = tr('Eating out this week', 'Makan di luar minggu ini', '本周外食花了多少？');
  return (
    <Modal transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View ref={overlay} style={[styles.overlay, { paddingBottom: keyboardOverlap + (keyboardTop == null ? Math.max(12, insets.bottom) : 8) }]}
        onLayout={() => overlay.current?.measureInWindow((x, y, width, height) => setFrame({ top: y, bottom: y + height }))}>
        <View style={[styles.sheet, { maxHeight: availableHeight }, expanded && { height: availableHeight }]}>
          <View style={styles.handle} />
          <View style={styles.line}>
            <Image source={require('../assets/kopitiam-cup.png')} style={{ width: 38, height: 42 }} resizeMode="contain" />
            <Text style={[styles.strong, styles.grow]}>{tr('Record or ask', 'Catat atau tanya', '记账或提问')}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={expanded ? 'Collapse conversation' : 'Expand conversation'}
              style={styles.headerButton} onPress={() => setExpanded(!expanded)}>
              <Text style={styles.expandLabel}>{expanded ? tr('Collapse', 'Kecilkan', '收起') : tr('History', 'Sejarah', '历史')}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" style={styles.headerButton} onPress={close}>
              <PocketIcon name="close" size={22} />
            </TouchableOpacity>
          </View>
      {expanded && <ScrollView ref={scroll} style={styles.grow} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}
        onContentSizeChange={() => { if (!pending) scroll.current?.scrollToEnd({ animated: false }); }}>
        {!messages.length && !pending && <View style={styles.intro}>
          <Image source={require('../assets/kopitiam-cup.png')} accessible={false} resizeMode="contain" style={styles.cup} />
          <Text style={styles.introText}>{tr('What did you spend?', 'Apa yang anda belanjakan?', '今天花了什么？')}</Text>
        </View>}
        {!pending && <View style={styles.chips}>{[[quickA, 'drivers', 'month'], [quickB, 'dining', 'week']].map(([label, topic, period]) =>
          <TouchableOpacity key={topic} accessibilityRole="button" disabled={busy} style={styles.chip} onPress={() => localReport(topic, period)}>
            <Text style={styles.chipText}>{label}</Text>
          </TouchableOpacity>)}</View>}
        {messages.map((message, index) => {
          if (message.kind === 'analysis') return <Report key={index} language={message.language}
            report={message.report ?? spendingReview({ ...props, ...message, now: new Date(message.createdAt) })}
            onEdit={row => { const current = rowsById.get(row.id); if (current) props.onEdit(current); }} disabled={busy} />;
          if (message.kind === 'user') return <View key={index} style={[styles.reply, { alignSelf: 'flex-end', backgroundColor: pocket.blush, maxWidth: '90%' }]}><Text style={styles.paragraph}>{message.text}</Text></View>;
          if (message.kind === 'text') return <View key={index} style={styles.reply}><Text style={styles.paragraph}>{message.text}</Text></View>;
          return <View key={index} style={styles.reply}>
            <View style={styles.line}><PocketIcon name="check" color={pocket.action} size={20} />
              <Text accessibilityLiveRegion="polite" style={[styles.strong, styles.grow]}>
                {actionLabel(message.language, message.undone ? 'undone' : 'recorded')} · {message.rows.length}
              </Text>
              {!message.undone && !busy && message.rows.every(row => rowsById.has(row.id)) &&
                <TextAction label={actionLabel(message.language, 'undo')} onPress={() => undo(message)} />}
            </View>
            {!message.undone && message.rows.map(row =>
              <EntryRow key={row.id} row={rowsById.get(row.id) ?? row} onEdit={props.onEdit} disabled={busy || !rowsById.has(row.id)} />)}
          </View>;
        })}
      </ScrollView>}
      {!expanded && messages.length > 0 && <Text accessibilityLiveRegion="polite" numberOfLines={2} style={styles.meta}>
        {busy ? actionLabel(language, 'thinking') : messages[messages.length - 1].kind === 'saved' ?
          actionLabel(language, messages[messages.length - 1].undone ? 'undone' : 'recorded') :
          tr('Open history to see your conversation.', 'Buka sejarah untuk melihat perbualan.', '展开历史查看对话。')}
      </Text>}
      {pending && <View style={styles.reply}>
        <Text style={styles.strong}>{pending.question}</Text>
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
          {pending.choices.map(option => <TouchableOpacity key={option.id} accessibilityRole="button" disabled={busy}
            onPress={() => choose(option.id)} style={styles.chip}><Text style={styles.chipText}>{option.name}</Text></TouchableOpacity>)}
        </ScrollView>
        {!busy && <TextAction label={tr('Cancel entry', 'Batal rekod', '取消记录')} onPress={() => { setPending(null); history.current = []; setError(''); }} />}
      </View>}
      {Boolean(error) && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {busy && <View accessibilityLiveRegion="polite" style={styles.line}>
        <ActivityIndicator size="small" color={pocket.action} />
        <Text style={styles.meta}>{actionLabel(language, 'thinking')}</Text>
      </View>}
      <View style={styles.composer}>
        <TextInput accessibilityLabel={actionLabel(language, 'input')} value={input} onChangeText={setInput}
          autoFocus={!props.initialReport} editable={loaded && !busy && !pending} maxLength={2000}
          multiline textAlignVertical="top" blurOnSubmit={false}
          placeholder={tr('Breakfast 5, TNG', 'Sarapan 5, TNG', '早餐五块，TNG')} placeholderTextColor={pocket.muted}
          style={styles.input} />
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={actionLabel(language, 'send')}
          disabled={!loaded || !input.trim() || busy || Boolean(pending)} onPress={send}
          style={[styles.send, (!input.trim() || busy || pending) && styles.dim]}>
          <Text style={styles.sendText}>{actionLabel(language, 'send')}</Text>
        </TouchableOpacity>
      </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#2F292655', paddingHorizontal: 10 },
  sheet: { backgroundColor: pocket.paper, borderRadius: 26, paddingHorizontal: 14, paddingBottom: 8, gap: 8, flexShrink: 1,
    borderWidth: 1, borderColor: pocket.line },
  handle: { width: 32, height: 4, borderRadius: 3, backgroundColor: pocket.line, alignSelf: 'center', marginTop: 8 },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  expandLabel: { color: pocket.action, fontSize: 13, fontWeight: '700' },
  grow: { flex: 1 }, body: { paddingVertical: 14, gap: 12 },
  intro: { alignItems: 'center', paddingVertical: 16, gap: 8 },
  cup: { width: 90, height: 70 }, introText: { fontSize: 22, fontWeight: '700', color: pocket.ink },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 3, flexWrap: 'wrap' },
  chip: { minHeight: 42, borderWidth: 1, borderColor: pocket.line, borderRadius: 15, paddingHorizontal: 11,
    paddingVertical: 8, justifyContent: 'center', backgroundColor: pocket.white },
  chipText: { color: pocket.action, fontSize: 14, fontWeight: '600' },
  reply: { backgroundColor: pocket.white, borderColor: pocket.line, borderWidth: 1, borderRadius: 16,
    padding: 13, gap: 8 }, heading: { color: pocket.ink, fontSize: 19, fontWeight: '700' },
  paragraph: { color: pocket.ink, fontSize: 15, lineHeight: 22 }, strong: { color: pocket.ink, fontWeight: '700', fontSize: 15 },
  meta: { color: pocket.muted, fontSize: 13 }, line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entry: { minHeight: 46, borderTopWidth: 1, borderTopColor: pocket.line, paddingTop: 7, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tip: { backgroundColor: pocket.mint, padding: 10, borderRadius: 10 },
  error: { color: pocket.danger, paddingVertical: 6 }, composer: { flexDirection: 'row', gap: 8, paddingVertical: 8 },
  input: { color: pocket.ink, backgroundColor: pocket.white, borderColor: pocket.line, borderWidth: 1, borderRadius: 15,
    flex: 1, paddingHorizontal: 13, paddingTop: 13, minHeight: 76, maxHeight: 120, fontSize: 16 }, send: { backgroundColor: pocket.action,
    borderRadius: 15, paddingHorizontal: 15, justifyContent: 'center' }, sendText: { color: pocket.white, fontWeight: '700' },
  dim: { opacity: 0.5 },
});
