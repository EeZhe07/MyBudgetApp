import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { helperHistoryKey, recentHelperMessages } from '../lib/helper-history';
import { ActivityIndicator, Image, Keyboard, Modal, ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Text, TextInput } from './PocketText';
import { categoryLabel, CategoryBadge, IdentityBadge, journalSerif, money, PocketIcon, TextAction, useReducedMotion } from './budgetUi';
import { accountAppearance } from '../lib/budget-icons';
import { periodTotals } from '../lib/budget-insights';
import { cents, localDay, transactionDay } from '../lib/budget-store';
import { draftEntry, helperDay, helperText, prepareHelperEntries, shorthandIntent, spendingReview } from '../lib/finance-helper';
import { withHelperWriteLock } from '../lib/helper-write';
import { draftsFromExtract, toReviewDrafts } from '../lib/import-transactions';
import ImportReview from './ImportReview';
import { Report, SavedSlip, Slip } from './HelperReplies';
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

// The questions the phone answers by itself, without the AI.
const questions = [
  { topic: 'drivers', period: 'month', words: ['Why am I spending more?', 'Kenapa belanja saya naik?', '为什么花多了？'] },
  { topic: 'dining', period: 'week', words: ['Eating out this week', 'Makan di luar minggu ini', '本周外食花了多少？'] },
  { topic: 'overview', period: 'last_month', words: ['How did last month go?', 'Bagaimana dengan bulan lepas?', '上个月花得怎么样？'] },
];

function Starter({ icon, label, onPress, disabled }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" disabled={disabled} onPress={onPress} style={styles.starter}>
      <PocketIcon name={icon} size={20} color={colors.action} />
      <Text style={styles.starterText}>{label}</Text>
    </TouchableOpacity>
  );
}

function AttachChoice({ icon, title, detail, onPress }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={title + ', ' + detail} onPress={onPress} style={styles.attachChoice}>
      <PocketIcon name={icon} size={24} color={colors.action} />
      <Text style={styles.strong}>{title}</Text>
      <Text style={styles.meta}>{detail}</Text>
    </TouchableOpacity>
  );
}

function FileLine({ file, children }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.fileLine}>
      {file.uri && file.kind === 'image' ? <Image source={{ uri: file.uri }} style={styles.thumb} resizeMode="cover" />
        : <PocketIcon name={file.kind === 'image' ? 'photo' : 'file'} size={20} color={colors.action} />}
      <Text numberOfLines={1} style={styles.fileName}>{file.name}</Text>
      {children}
    </View>
  );
}

export default function FinanceHelper(props) {
  const { colors } = useTheme();
  const styles = useStyles();
  const reduced = useReducedMotion();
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
  const [attaching, setAttaching] = useState(false);
  const [typing, setTyping] = useState(false);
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
  const active = useRef(true), locked = useRef(false), writing = useRef(false);
  // The newest exchange starts at the top of the conversation, or ends at the bottom when it is short.
  const scroll = useRef(null), following = useRef(true), newest = useRef(0), chase = useRef(null);
  const place = useRef({ at: 0, height: 0, content: 0 });
  // Android can report a new layout before it draws it, and then cuts a scroll short at the old end. So look at where
  // the page really is, and try again until it gets there.
  function follow(tries = 12) {
    clearTimeout(chase.current);
    const { at, height, content } = place.current;
    const y = Math.max(0, Math.min(newest.current - 12, content - height));
    if (!following.current || Math.abs(at - y) < 2) return;
    scroll.current?.scrollTo({ y, animated: false });
    if (tries > 0) chase.current = setTimeout(follow, 50, tries - 1);
  }
  useEffect(() => () => clearTimeout(chase.current), []);
  const history = useRef([]);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const tr = (...labels) => helperText(language, ...labels);
  function close() {
    if (writing.current) return;
    active.current = false;
    Keyboard.dismiss();
    props.onClose();
  }
  function append(message) {
    const added = { ...message, createdAt: Date.now() };
    following.current = true;
    updateMessages(previous => [...previous, added]);
    return added;
  }
  const remove = message => updateMessages(previous => previous.filter(item => item !== message));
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
    setAttaching(false);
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
      setTyping(false);
      Keyboard.dismiss();
      return;
    }
    writing.current = true;
    const saved = await latest.current.onSave(result.rows);
    if (!active.current) return;
    if (!Array.isArray(saved) || !saved.length) throw new Error(tr('No records saved.', 'Tiada rekod disimpan.', '未保存记录。'));
    history.current = [];
    setPending(null);
    // The keyboard stays up, ready for the next thing bought.
    append({ kind: 'saved', rows: saved, language: lang });
  }
  // Nothing came of the message, so it goes back in the box, ahead of anything typed since.
  const putBack = message => setInput(current => [message, current.trim()].filter(Boolean).join('\n'));
  // Sends what is in the box, or an earlier message again, which leaves the box alone.
  function send(again) {
    const message = again ?? input.trim();
    if (!message || pending || locked.current || !loaded) return;
    run(async () => {
      const sent = append({ kind: 'user', text: message, awaitsReply: true });
      if (again == null) setInput('');
      const context = history.current;
      try {
        const parsed = !context.length && shorthandIntent(message, latest.current);
        const intent = parsed || await latest.current.onInterpret(message, context);
        if (!active.current) return;
        addHistory('user', message);
        await handleIntent(intent);
      } catch (problem) {
        history.current = context;
        if (active.current) {
          remove(sent);
          putBack(message);
        }
        throw problem;
      }
    });
  }

  function toggleAttach() {
    if (busy || pending) return;
    setError('');
    Keyboard.dismiss();
    setAttaching(open => !open);
  }
  async function pickImage() {
    setAttaching(false);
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
  }
  async function pickDocument() {
    setAttaching(false);
    try {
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
    } catch (problem) { setError(problem instanceof Error ? problem.message : tr('Could not attach that file.', 'Tidak dapat melampirkan fail ini.', '无法附加该文件。')); }
  }

  function sendWithAttachment(again) {
    const { file, message } = again ?? { file: attachment, message: input.trim() };
    if (!file || busy || locked.current || !loaded) return;
    run(async () => {
      // An image is read here, so closing Ask can drop it. Its place on the phone is kept to send it again.
      const sent = append({ kind: 'user', text: message, file: { kind: file.kind, name: file.name,
        ...(file.kind === 'image' && { uri: file.uri, mimeType: file.mimeType }) }, awaitsReply: file.kind === 'image' });
      if (!again) {
        setAttachment(null);
        setInput('');
      }
      try {
        if (file.kind !== 'image') {
          latest.current.onImportFile?.({ name: file.name, uri: file.uri, mimeType: file.mimeType, size: file.size, message });
          return;
        }
        if (!file.base64) throw new Error(tr('Could not read this image.', 'Tidak dapat membaca imej ini.', '无法读取该图片。'));
        const result = await latest.current.onExtract({ imageBase64: file.base64, mimeType: file.mimeType,
          userMessage: message || `Please review transactions in ${file.name}.` });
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
        setReview({ rows: drafts, name: file.name,
          title: tr('Review attachment', 'Semak lampiran', '确认附件'), sourceLabel: result.omittedCount
            ? `${file.name} · ${result.omittedCount} rows omitted; check the original file` : file.name });
      } catch (problem) {
        if (active.current) {
          remove(sent);
          setAttachment(file);
          putBack(message);
        }
        throw problem;
      }
    });
  }

  async function sendAgain(message) {
    if (busy || pending) return;
    if (!message.file) {
      remove(message);
      send(message.text);
      return;
    }
    try {
      const base64 = await FileSystem.readAsStringAsync(message.file.uri, { encoding: 'base64' });
      remove(message);
      sendWithAttachment({ file: { ...message.file, base64 }, message: message.text });
    } catch {
      setError(tr('This image is no longer available. Attach it again.', 'Imej ini tidak lagi tersedia. Lampirkan semula.', '该图片已不可用，请重新附加。'));
    }
  }
  function saveReviewBatch(entries) {
    return withHelperWriteLock(writing, () => latest.current.onSaveImport(entries));
  }
  async function importReviewed(entries) {
    const saved = await saveReviewBatch(entries);
    const count = saved?.length ?? entries.length;
    setReview(null);
    append({ kind: 'text', text: tr(`Added ${count} ${count === 1 ? 'record' : 'records'} from ${review.name}.`,
      `${count} rekod ditambah daripada ${review.name}.`, `已从 ${review.name} 添加 ${count} 条记录。`) });
    return saved;
  }
  function closeReview() {
    setReview(null);
    history.current = [];
    append({ kind: 'text', text: tr(`Nothing was added from ${review.name}.`, `Tiada apa-apa ditambah daripada ${review.name}.`, `没有从 ${review.name} 添加记录。`) });
  }
  function cancelEntry() {
    setPending(null);
    setError('');
    history.current = [];
    append({ kind: 'text', text: tr('Cancelled. Nothing was recorded.', 'Dibatalkan. Tiada apa-apa direkodkan.', '已取消，没有记录。') });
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
  function askLocally({ topic, period, words }) {
    if (busy || pending) return;
    setError('');
    setAttaching(false);
    history.current = [];
    append({ kind: 'user', text: tr(...words) });
    append({ kind: 'analysis', topic, period, language, report: spendingReview({ ...latest.current, topic, period, language }) });
    Keyboard.dismiss();
  }
  const rowsById = new Map(props.transactions.map(row => [row.id, row]));
  const openRow = row => { const current = rowsById.get(row.id); if (current) props.onEdit(current); };
  const defaultAccount = props.assets.find(account => account.id === props.defaultAccountId);
  const examples = [
    tr('Breakfast 5', 'Sarapan 5', '早餐 5') + (defaultAccount ? tr(', ', ', ', '，') + defaultAccount.name : ''),
    tr('Lunch 12 and parking 3', 'Makan tengah hari 12, parkir 3', '午餐 12，停车 3'),
  ];
  const answering = history.current.length > 0;
  const draft = !answering && !attachment && !pending ? draftEntry(input, props) : null;
  const empty = loaded && !messages.length && !pending;
  // Where the newest exchange starts: at the question, when the last message answers one.
  const last = messages.length - 1;
  const newestIndex = messages[last]?.kind !== 'user' && messages[last - 1]?.kind === 'user' ? last - 1 : last;
  const today = localDay(new Date());
  const dayOf = message => message && localDay(new Date(message.createdAt));
  const canSend = loaded && !busy && Boolean(attachment || input.trim());

  // The page behind is covered, so say what an expense just recorded did to the month's budget.
  function budgetLeft(message) {
    const month = today.slice(0, 7), budget = props.monthlyBudgets?.[month];
    if (message?.kind !== 'saved' || message.undone || !(budget > 0) || dayOf(message) !== today ||
      !message.rows.some(row => row.type === 'expense' && rowsById.has(row.id) && transactionDay(row.date).startsWith(month))) return null;
    const left = cents(budget - periodTotals(props.transactions.filter(row => transactionDay(row.date) <= today), 'monthly', new Date()).expense);
    const amount = money(Math.abs(left));
    return left < 0 ? tr(`${amount} over this month's budget.`, `Lebih ${amount} daripada bajet bulan ini.`, `超出本月预算 ${amount}。`)
      : tr(`${amount} left in this month's budget.`, `Baki bajet bulan ini ${amount}.`, `本月预算还剩 ${amount}。`);
  }
  const leftNow = budgetLeft(messages[last]);

  function reply(message) {
    if (message.kind === 'analysis') return <Report language={message.language} categories={props.categories}
      report={message.report ?? spendingReview({ ...props, ...message, now: new Date(message.createdAt) })}
      onOpen={busy ? undefined : openRow} onExpand={() => { following.current = false; }} />;
    if (message.kind === 'text') return <Text accessibilityLiveRegion="polite" style={styles.paragraph}>{message.text}</Text>;
    if (message.kind === 'saved') return <SavedSlip message={message} categories={props.categories} rowsById={rowsById} busy={busy}
      onEdit={openRow} onUndo={() => undo(message)} />;
    return (
      <View style={styles.said}>
        {message.file && <FileLine file={{ kind: message.file.kind, name: message.file.name }} />}
        {Boolean(message.text) && <Text style={styles.paragraph}>{message.text}</Text>}
      </View>
    );
  }

  const conversation = messages.map((message, index) => {
    const day = dayOf(message);
    const newDay = day !== dayOf(messages[index - 1]) && (index > 0 || day !== today);
    // Closing Ask while it waits for the AI drops the message, so say that nothing came of it.
    const dropped = message.awaitsReply && !pending && !review && !(busy && index === last) && (messages[index + 1]?.kind ?? 'user') === 'user';
    return (
      <View key={message.createdAt + message.kind} style={styles.turn}
        onLayout={index === newestIndex ? event => { newest.current = event.nativeEvent.layout.y; follow(); } : undefined}>
        {newDay && <Text style={styles.day}>{helperDay(day, language)}</Text>}
        {reply(message)}
        {index === last && leftNow && <Text style={styles.meta}>{leftNow}</Text>}
        {dropped && <View style={styles.dropped}>
          <Text style={styles.meta}>{tr('Ask was closed before this finished. Nothing was recorded.',
            'Ask ditutup sebelum ini selesai. Tiada apa-apa direkodkan.', '在完成之前已关闭，没有记录。')}</Text>
          {!busy && !attachment && <TextAction label={tr('Send again', 'Hantar semula', '重新发送')} onPress={() => sendAgain(message)} />}
        </View>}
      </View>
    );
  });

  return (
    <Modal transparent animationType={reduced ? 'none' : 'slide'} onRequestClose={close} statusBarTranslucent>
      <View ref={overlay} style={[styles.overlay, { paddingBottom: keyboardOverlap }]}
        onLayout={() => overlay.current?.measureInWindow((x, y, width, height) => setFrame({ top: y, bottom: y + height }))}>
        {/* As tall as the conversation, about half a page to begin with. With the keyboard up it takes all the room that is left. */}
        <View style={[styles.sheet, keyboardTop == null ? { maxHeight: availableHeight, paddingBottom: Math.max(12, insets.bottom) }
          : { height: availableHeight, paddingBottom: 8 }]}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{tr('Ask', 'Tanya', '提问')}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={tr('Close', 'Tutup', '关闭')} style={styles.close} onPress={close}>
              <PocketIcon name="close" size={22} />
            </TouchableOpacity>
          </View>
          <ScrollView ref={scroll} style={styles.conversation} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}
            onLayout={event => { place.current.height = event.nativeEvent.layout.height; follow(); }}
            onContentSizeChange={(width, height) => { place.current.content = height; follow(); }}
            onScroll={event => { place.current.at = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
            onScrollBeginDrag={() => { following.current = false; }}>
            {empty && <View>
              <View style={styles.greeting}>
                <Image source={require('../assets/kopitiam-cup.png')} accessible={false} resizeMode="contain" style={styles.cup} />
                <View style={styles.grow}>
                  <Text style={styles.greetingText}>{tr('What did you spend?', 'Apa yang anda belanjakan?', '今天花了什么？')}</Text>
                  <Text style={styles.meta}>{tr('Type it the way you would say it.', 'Taip seperti anda bercakap.', '像平常说话那样输入就行。')}</Text>
                </View>
              </View>
              {examples.map(text => <Starter key={text} icon="edit" label={text} onPress={() => setInput(text)} />)}
              {questions.slice(0, 2).map(question => <Starter key={question.topic} icon="chart" label={tr(...question.words)} onPress={() => askLocally(question)} />)}
              <Starter icon="receipt" label={tr('Read a receipt or statement', 'Baca resit atau penyata', '读取收据或账单')} onPress={toggleAttach} />
            </View>}
            {conversation}
            {busy && <View accessibilityLiveRegion="polite" style={styles.working}>
              <ActivityIndicator size="small" color={colors.action} />
              <Text style={styles.meta}>{messages[last]?.file ? tr('Reading the attachment', 'Membaca lampiran', '正在读取附件')
                : tr('Working on it', 'Sedang diproses', '处理中')}</Text>
            </View>}
          </ScrollView>
          <View style={styles.tray}>
            {Boolean(error) && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            {pending ? <Slip rows={[pending.draft]} categories={props.categories} language={pending.intent.language}
              waitingFor={pending.field === 'chosenCategoryId' ? undefined : tr('which one?', 'yang mana?', '哪一个？')}>
              <View style={styles.question}>
                <Text accessibilityLiveRegion="polite" style={styles.strong}>{pending.question}</Text>
                <ScrollView style={{ maxHeight: availableHeight * 0.4 }} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.choices}>
                  {pending.choices.map(option => {
                    const category = pending.field === 'chosenCategoryId';
                    return (
                      <TouchableOpacity key={option.id} accessibilityRole="button" disabled={busy} onPress={() => choose(option.id)}
                        style={[styles.choice, busy && styles.dim]}>
                        {category ? <CategoryBadge category={option} size={28} /> : <IdentityBadge appearance={accountAppearance(option)} size={28} />}
                        <Text style={styles.choiceText}>{category ? categoryLabel(option) : option.name}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                {!busy && <TextAction label={tr('Cancel entry', 'Batal rekod', '取消记录')} onPress={cancelEntry} />}
              </View>
            </Slip> : <>
              {attaching ? <View style={styles.attachChoices}>
                <AttachChoice icon="photo" title={tr('Photo', 'Gambar', '图片')} onPress={pickImage}
                  detail={tr('Receipt or screenshot', 'Resit atau tangkapan skrin', '收据或截图')} />
                <AttachChoice icon="file" title={tr('Statement', 'Penyata', '账单文件')} onPress={pickDocument}
                  detail={tr('CSV, Excel or XML', 'CSV, Excel atau XML', 'CSV、Excel 或 XML')} />
              </View>
                : draft ? <Slip rows={[draft.row]} categories={props.categories} language={draft.language}
                  waitingFor={tr('account to choose', 'akaun belum dipilih', '待选账户')} />
                  : !empty && !busy && !input.trim() && !attachment && !answering && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                      style={styles.suggestions} contentContainerStyle={styles.suggestionRow}>
                      {questions.map(question => (
                        <TouchableOpacity key={question.topic} accessibilityRole="button" onPress={() => askLocally(question)} style={styles.suggestion}>
                          <Text style={styles.suggestionText}>{tr(...question.words)}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}
              <View style={[styles.composer, typing && styles.composerActive]}>
                {attachment && <View style={styles.attached}><FileLine file={attachment}>
                  <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => setAttachment(null)} style={styles.iconButton}
                    accessibilityLabel={tr('Remove attachment', 'Buang lampiran', '移除附件')}>
                    <PocketIcon name="close" size={18} color={colors.muted} />
                  </TouchableOpacity>
                </FileLine></View>}
                <View style={styles.inputRow}>
                  {!attachment && <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: attaching }}
                    accessibilityLabel={attaching ? tr('Close attachment options', 'Tutup pilihan lampiran', '收起附件选项')
                      : tr('Attach a receipt, screenshot or statement', 'Lampirkan resit, tangkapan skrin atau penyata', '附加收据、截图或账单')}
                    disabled={!loaded || busy} onPress={toggleAttach} style={[styles.iconButton, busy && styles.dim]}>
                    <PocketIcon name={attaching ? 'close' : 'plus'} size={22} color={colors.action} />
                  </TouchableOpacity>}
                  <TextInput accessibilityLabel={tr('Message', 'Mesej', '消息')} value={input} multiline maxLength={2000}
                    onChangeText={text => { setInput(text); setAttaching(false); if (error) setError(''); }}
                    onFocus={() => { setTyping(true); setAttaching(false); }} onBlur={() => setTyping(false)}
                    textAlignVertical="center" blurOnSubmit={false}
                    placeholder={attachment ? tr('Add a note', 'Tambah nota', '添加备注') : answering ? tr('Your answer', 'Jawapan anda', '你的回答')
                      : tr('Record or ask', 'Catat atau tanya', '记账或提问')}
                    placeholderTextColor={colors.muted} style={[styles.input, attachment && styles.inputAlone]} />
                  <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !canSend }} disabled={!canSend}
                    onPress={() => attachment ? sendWithAttachment() : send()} style={[styles.send, !canSend && styles.sendOff]}>
                    <Text style={[styles.sendText, !canSend && styles.sendTextOff]}>
                      {draft ? tr('Record', 'Rekod', '记录') : tr('Send', 'Hantar', '发送')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </>}
          </View>
        </View>
      </View>
      {review && <ImportReview visible title={review.title} sourceLabel={review.sourceLabel}
        rows={review.rows} assets={props.assets} categories={props.categories} transactions={props.transactions}
        defaultAccountId={props.defaultAccountId} onImport={importReviewed} onClose={closeReview} />}
    </Modal>
  );
}

const useStyles = themedStyles(colors => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.chatOverlay },
  sheet: { backgroundColor: colors.sheet, borderTopLeftRadius: 26, borderTopRightRadius: 26, flexShrink: 1 },
  grow: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 10, paddingTop: 8 },
  title: { color: colors.ink, fontSize: 32, fontFamily: journalSerif, fontStyle: 'italic', letterSpacing: -1 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  conversation: { flexGrow: 1, flexShrink: 1 },
  body: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 16, gap: 18 },
  paragraph: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  strong: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },

  greeting: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 10 },
  cup: { width: 62, height: 56 },
  greetingText: { color: colors.ink, fontSize: 23, fontFamily: journalSerif, letterSpacing: -0.6 },
  starter: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  starterText: { flex: 1, color: colors.ink, fontSize: 16 },

  turn: { gap: 10 },
  day: { color: colors.muted, fontSize: 14, fontWeight: '500' },
  said: { alignSelf: 'flex-end', maxWidth: '86%', backgroundColor: colors.blush, borderRadius: 18, borderBottomRightRadius: 5,
    paddingHorizontal: 14, paddingVertical: 10, gap: 6 },
  dropped: { alignItems: 'flex-end' },
  working: { flexDirection: 'row', alignItems: 'center', gap: 10 },

  tray: { paddingHorizontal: 12, paddingTop: 6, gap: 8 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 21, paddingHorizontal: 8 },
  question: { gap: 10, paddingTop: 2 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, paddingRight: 14, borderRadius: 14, backgroundColor: colors.well },
  choiceText: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  attachChoices: { flexDirection: 'row', gap: 8 },
  attachChoice: { flex: 1, gap: 2, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.cardLine, backgroundColor: colors.surface },
  suggestions: { flexGrow: 0, marginHorizontal: -12 },
  suggestionRow: { gap: 8, paddingHorizontal: 12 },
  suggestion: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.cardLine, backgroundColor: colors.surface },
  suggestionText: { color: colors.action, fontSize: 14, fontWeight: '600' },

  composer: { borderRadius: 24, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, padding: 3 },
  composerActive: { borderColor: colors.action },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, color: colors.ink, fontSize: 16, minHeight: 44, maxHeight: 132, paddingHorizontal: 4, paddingVertical: 10 },
  inputAlone: { paddingLeft: 14 },
  send: { minHeight: 44, minWidth: 64, paddingHorizontal: 16, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.action },
  sendOff: { backgroundColor: colors.disabled },
  sendText: { color: colors.onFill, fontSize: 15, fontWeight: '700' },
  sendTextOff: { color: colors.muted },
  fileLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  attached: { paddingLeft: 9, paddingTop: 5 },
  thumb: { width: 40, height: 40, borderRadius: 12 },
  fileName: { flexShrink: 1, flexGrow: 1, color: colors.ink, fontSize: 14 },
  dim: { opacity: 0.5 },
}));
