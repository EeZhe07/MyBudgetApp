import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { helperHistoryKey, recentHelperMessages } from '../lib/helper-history';
import { ActivityIndicator, Alert, Image, Keyboard, Modal, ScrollView, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Text, TextInput } from './PocketText';
import { money, PocketIcon, TextAction } from './budgetUi';
import { helperText, prepareHelperEntries, shorthandIntent, spendingReview } from '../lib/finance-helper';
import { withHelperWriteLock } from '../lib/helper-write';
import { draftsFromExtract, toReviewDrafts } from '../lib/import-transactions';
import ImportReview from './ImportReview';
import { isExcelStatement } from '../lib/statement-files';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { aiImageSize } from '../lib/ai-image';
import { themedStyles, useTheme } from './theme';

async function shrinkForAi(asset) {
  const context = ImageManipulator.manipulate(asset.uri);
  const size = aiImageSize(asset.width, asset.height);
  if (size) context.resize(size);
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.75, format: SaveFormat.JPEG, base64: true });
  if (!saved.base64) throw new Error('Image could not be encoded');
  return saved;
}

function actionLabel(language, key) {
  const labels = {
    send: ['Send', 'Hantar', '发送'], undo: ['Undo', 'Buat asal', '撤销'],
    undone: ['Undone', 'Dibatalkan', '已撤销'], recorded: ['Recorded', 'Direkodkan', '已记录'],
    records: ['View records', 'Lihat rekod', '查看明细'], hide: ['Hide records', 'Tutup rekod', '收起明细'],
    input: ['Message', 'Mesej', '消息'], thinking: ['Working…', 'Memproses…', '处理中…'],
    attach: ['Attach a receipt, screenshot or CSV', 'Lampirkan resit, tangkapan skrin atau CSV', '附加收据、截图或 CSV'],
    attached: ['Attachment', 'Lampiran', '附件'], removeAttachment: ['Remove attachment', 'Buang lampiran', '移除附件'],
    budgets: ['Category budgets', 'Bajet kategori', '分类预算'],
  };
  return helperText(language, ...labels[key]);
}

function detectedImageMimeType(base64, fallback) {
  if (typeof base64 !== 'string') return fallback || 'image/jpeg';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  let buffer = 0, bits = 0;
  for (const char of base64.slice(0, 32)) {
    const value = alphabet.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
  }
  const ascii = start => String.fromCharCode(...bytes.slice(start, start + 4));
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10') return 'image/png';
  if (ascii(0) === 'RIFF' && ascii(8) === 'WEBP') return 'image/webp';
  if (ascii(0) === 'GIF8') return 'image/gif';
  if (ascii(4) === 'ftyp') {
    const brand = ascii(8);
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return 'image/heic';
    if (/^(avif|avis)$/.test(brand)) return 'image/avif';
  }
  return fallback || 'image/jpeg';
}

function EntryRow({ row, onEdit, disabled }) {
  const { colors } = useTheme();
  const styles = useStyles();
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
      <PocketIcon name="chevron" size={15} color={colors.muted} />
    </TouchableOpacity>
  );
}

function Report({ report, language, onEdit, disabled }) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.reply}>
      <Text style={styles.meta}>{report.range}</Text>
      <Text accessibilityRole="header" style={styles.heading}>{report.title}</Text>
      <Text style={styles.paragraph}>{report.summary}</Text>
      {Boolean(report.suggestion) && <View style={styles.tip}><Text style={styles.paragraph}>{report.suggestion}</Text></View>}
      {report.budgets?.length > 0 && <View style={styles.budgets}>
        <Text style={styles.meta}>{actionLabel(language, 'budgets')}</Text>
        {report.budgets.map(item => (
          <View key={item.id} style={styles.budgetRow}
            accessibilityLabel={`${item.name}: ${money(item.spent)} of ${money(item.limit)}`}>
            <Text style={[styles.paragraph, styles.budgetName]} numberOfLines={1}>{item.name}</Text>
            <Text style={[styles.paragraph, item.left < 0 && styles.over]}>{money(item.spent)} / {money(item.limit)}</Text>
          </View>
        ))}
      </View>}
      {report.records.length > 0 &&
        <TextAction label={actionLabel(language, expanded ? 'hide' : 'records') + ' (' + report.records.length + ')'}
          onPress={() => setExpanded(!expanded)} />}
      {expanded && report.records.map(row => <EntryRow key={row.id} row={row} onEdit={onEdit} disabled={disabled} />)}
    </View>
  );
}

export default function FinanceHelper(props) {
  const { colors } = useTheme();
  const styles = useStyles();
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
  const [attachment, setAttachment] = useState(null);
  const [review, setReview] = useState(null);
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

  async function pickAttachment() {
    if (busy || pending) return;
    setError('');
    Keyboard.dismiss();
    const pickImage = async () => {
      try {
      const image = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (!image.canceled) {
        const asset = image.assets[0];
        const name = asset.fileName ?? 'Receipt image';
        try {
          const shrunk = await shrinkForAi(asset);
          setAttachment({ kind: 'image', name, uri: shrunk.uri, base64: shrunk.base64, mimeType: 'image/jpeg' });
        } catch {
          // Keep the original if this image format cannot be re-encoded.
          const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
          setAttachment({ kind: 'image', name, uri: asset.uri, base64, mimeType: detectedImageMimeType(base64, asset.mimeType) });
        }
      }
      } catch (problem) { setError(problem instanceof Error ? problem.message : tr('Could not attach that image.', 'Tidak dapat melampirkan imej itu.', '无法附加该图片。')); }
    };
    const pickDocument = async () => { try {
      const file = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'text/plain', 'application/xml', 'text/xml', 'application/octet-stream'],
        copyToCacheDirectory: true,
      });
      if (!file.canceled && file.assets?.length) {
        const asset = file.assets[0];
        if (isExcelStatement(asset)) {
          setAttachment({ kind: 'excel', name: asset.name, uri: asset.uri, mimeType: asset.mimeType, size: asset.size });
        } else {
          setAttachment({ kind: /\.xml$/i.test(asset.name) || /xml/i.test(asset.mimeType ?? '') ? 'xml' : 'csv', name: asset.name, uri: asset.uri, mimeType: asset.mimeType, size: asset.size });
        }
      }
    } catch (problem) { setError(problem instanceof Error ? problem.message : tr('Could not attach that file.', 'Tidak dapat melampirkan fail ini.', '无法附加该文件。')); } };
    Alert.alert(tr('Add attachment', 'Tambah lampiran', '添加附件'), tr('Choose an image or a data file.', 'Pilih imej atau fail data.', '选择图片或数据文件。'), [
      { text: tr('Image', 'Imej', '图片'), onPress: pickImage },
      { text: tr('CSV, Excel or XML', 'CSV, Excel atau XML', 'CSV、Excel 或 XML'), onPress: pickDocument },
      { text: tr('Cancel', 'Batal', '取消'), style: 'cancel' },
    ]);
  }

  function sendWithAttachment() {
    if (!attachment || busy || locked.current || !loaded) return;
    const message = input.trim();
    const trimmed = attachment;
    run(async () => {
      append({ kind: 'user', text: message || (actionLabel(language, 'attached') + ' · ' + trimmed.name) });
      if (trimmed.kind === 'image') {
        if (!trimmed.base64) throw new Error(tr('Could not read this image.', 'Tidak dapat membaca imej ini.', '无法读取该图片。'));
        const result = await latest.current.onExtract({ imageBase64: trimmed.base64, mimeType: trimmed.mimeType,
          userMessage: message || `Please review transactions in ${trimmed.name}.` });
        if (!active.current) return;
        if (result.kind !== 'extract' || !result.items?.length) {
          const noRows = result.reason || tr('No transactions could be read from this image.',
            'Tiada transaksi dapat dibaca daripada imej ini.', '无法从该图片读取任何交易。');
          append({ kind: 'text', text: result.omittedCount ? `${noRows} ${result.omittedCount} rows could not be shown.` : noRows });
          return;
        }
        const drafts = toReviewDrafts(draftsFromExtract(result.items));
        if (!drafts.length) {
          append({ kind: 'text', text: tr('No usable transactions were found in this image.',
            'Tiada transaksi boleh digunakan dalam imej ini.', '该图片中没有可用的交易。') });
          return;
        }
        setReview({ rows: drafts,
          title: tr('Review attachment', 'Semak lampiran', '确认附件'), sourceLabel: result.omittedCount
            ? `${trimmed.name} · ${result.omittedCount} rows omitted; check the original file` : trimmed.name });
      } else {
        if (!active.current) return;
        latest.current.onImportFile?.({ name: trimmed.name, uri: trimmed.uri, mimeType: trimmed.mimeType, size: trimmed.size, message });
      }
      setAttachment(null);
      setInput('');
    });
  }

  function saveReviewBatch(entries) {
    return withHelperWriteLock(writing, () => latest.current.onSaveImport(entries));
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
          if (message.kind === 'user') return <View key={index} style={[styles.reply, { alignSelf: 'flex-end', backgroundColor: colors.blush, maxWidth: '90%' }]}><Text style={styles.paragraph}>{message.text}</Text></View>;
          if (message.kind === 'text') return <View key={index} style={styles.reply}><Text style={styles.paragraph}>{message.text}</Text></View>;
          return <View key={index} style={styles.reply}>
            <View style={styles.line}><PocketIcon name="check" color={colors.action} size={20} />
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
        <ActivityIndicator size="small" color={colors.action} />
        <Text style={styles.meta}>{actionLabel(language, 'thinking')}</Text>
      </View>}
      <View style={styles.composer}>
        {attachment ? (
          <View style={styles.attachment}>
            {attachment.kind === 'image'
              ? <Image source={{ uri: attachment.uri }} style={styles.attachmentThumb} resizeMode="cover" />
              : <View style={styles.attachmentFile}><PocketIcon name="receipt" size={18} color={colors.action} /></View>}
            <Text numberOfLines={1} style={styles.attachmentName}>{attachment.name}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={actionLabel(language, 'removeAttachment')}
              disabled={busy} onPress={() => setAttachment(null)} style={styles.attachmentRemove}>
              <PocketIcon name="close" size={16} color={colors.muted} />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={actionLabel(language, 'attach')}
            disabled={!loaded || busy || Boolean(pending)} onPress={pickAttachment}
            style={[styles.attachButton, (busy || pending) && styles.dim]}>
            <PocketIcon name="plus" size={20} color={colors.action} />
            <Text style={styles.attachLabel}>{tr('Attach', 'Lampir', '附件')}</Text>
          </TouchableOpacity>
        )}
        <TextInput accessibilityLabel={actionLabel(language, 'input')} value={input} onChangeText={setInput}
          autoFocus={!props.initialReport} editable={loaded && !busy && !pending} maxLength={2000}
          multiline textAlignVertical="top" blurOnSubmit={false}
          placeholder={tr('Breakfast 5, TNG', 'Sarapan 5, TNG', '早餐五块，TNG')} placeholderTextColor={colors.muted}
          style={styles.input} />
        {attachment ? (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={actionLabel(language, 'send')}
            disabled={!loaded || busy || Boolean(pending)} onPress={sendWithAttachment}
            style={[styles.send, (busy || pending) && styles.dim]}>
            <Text style={styles.sendText}>{actionLabel(language, 'send')}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={actionLabel(language, 'send')}
            disabled={!loaded || !input.trim() || busy || Boolean(pending)} onPress={send}
            style={[styles.send, (!input.trim() || busy || pending) && styles.dim]}>
            <Text style={styles.sendText}>{actionLabel(language, 'send')}</Text>
          </TouchableOpacity>
        )}
      </View>
        </View>
      </View>
      {review && <ImportReview visible title={review.title} sourceLabel={review.sourceLabel}
        rows={review.rows} assets={props.assets} categories={props.categories} transactions={props.transactions}
        defaultAccountId={props.defaultAccountId}
        onImport={async entries => { const saved = await saveReviewBatch(entries); setReview(null); return saved; }}
        onClose={() => { setReview(null); history.current = []; }} />}
    </Modal>
  );
}

const useStyles = themedStyles(colors => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.chatOverlay, paddingHorizontal: 10 },
  sheet: { backgroundColor: colors.paper, borderRadius: 26, paddingHorizontal: 14, paddingBottom: 8, gap: 8, flexShrink: 1,
    borderWidth: 1, borderColor: colors.line },
  handle: { width: 32, height: 4, borderRadius: 3, backgroundColor: colors.line, alignSelf: 'center', marginTop: 8 },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  expandLabel: { color: colors.action, fontSize: 13, fontWeight: '700' },
  grow: { flex: 1 }, body: { paddingVertical: 14, gap: 12 },
  intro: { alignItems: 'center', paddingVertical: 16, gap: 8 },
  cup: { width: 90, height: 70 }, introText: { fontSize: 22, fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 3, flexWrap: 'wrap' },
  chip: { minHeight: 42, borderWidth: 1, borderColor: colors.line, borderRadius: 15, paddingHorizontal: 11,
    paddingVertical: 8, justifyContent: 'center', backgroundColor: colors.surface },
  chipText: { color: colors.action, fontSize: 14, fontWeight: '600' },
  reply: { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, borderRadius: 16,
    padding: 13, gap: 8 }, heading: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  paragraph: { color: colors.ink, fontSize: 15, lineHeight: 22 }, strong: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  meta: { color: colors.muted, fontSize: 13 }, line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entry: { minHeight: 46, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 7, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tip: { backgroundColor: colors.mint, padding: 10, borderRadius: 10 },
  budgets: { gap: 4, paddingTop: 4 },
  budgetRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  budgetName: { flex: 1 },
  over: { color: colors.danger, fontWeight: '700' },
  error: { color: colors.danger, paddingVertical: 6 }, composer: { flexDirection: 'row', gap: 8, paddingVertical: 8 },
  input: { color: colors.ink, backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, borderRadius: 15,
    flex: 1, paddingHorizontal: 13, paddingTop: 13, minHeight: 76, maxHeight: 120, fontSize: 16 }, send: { backgroundColor: colors.action,
    borderRadius: 15, paddingHorizontal: 15, justifyContent: 'center' }, sendText: { color: colors.onFill, fontWeight: '700' },
  attachButton: { minHeight: 44, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 2 },
  attachLabel: { color: colors.action, fontSize: 11, fontWeight: '700' },
  attachment: { minHeight: 44, maxWidth: 110, borderRadius: 15, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, gap: 4 },
  attachmentThumb: { width: 32, height: 32, borderRadius: 8 },
  attachmentFile: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mint },
  attachmentName: { flex: 1, color: colors.muted, fontSize: 11 },
  attachmentRemove: { width: 28, height: 44, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.5 },
}));
