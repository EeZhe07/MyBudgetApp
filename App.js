import { View, TouchableOpacity, ScrollView, Platform, Modal, KeyboardAvoidingView, Alert, Image, Linking, BackHandler, AppState, Keyboard, PermissionsAndroid, StatusBar as NativeStatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { requireOptionalNativeModule } from 'expo';
import * as ImagePicker from 'expo-image-picker';
import * as QuickActions from 'expo-quick-actions';
import { requestWidgetUpdate } from 'react-native-android-widget';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import AsyncStorage from '@react-native-async-storage/async-storage';
import FinanceHelper from './screens/FinanceHelper';
import ImportTransactions from './screens/ImportTransactions';
import { checkAi, classifyNotice, configureAi, extractTransactions, getAiMode, getHelperUrl, interpretMessage, normalizeHelperUrl, setHelperUrl } from './lib/ilmu-client';
import * as SecureStore from 'expo-secure-store';
import * as Application from 'expo-application';
import { csvCell } from './lib/statement-files';
import { buildCaptureMemory, findLedgerDuplicate, ownNameKeys, sentMoneyUseFor, suggestForDraft } from './lib/capture-memory';
import { InfoWidget } from './widgets/InfoWidget';
import { ActionWidget } from './widgets/ActionWidget';
import { budgetStore } from './lib/budget-db';
import { accountClosingBalance, applyLedgerChange, calculateAmount, cents, createLedgerLoader, localDay, netExpense, reimbursementIssue, repaymentBalance,
  paymentSources, reimbursementTotals, transactionDay, widgetTotals } from './lib/budget-store';
import { awaitingPayment, nextRecurringDay, postDueRules } from './lib/budget-recurring';
import { createIgnoredList, findSubscriptions } from './lib/budget-subscriptions';
import { cardPayment, cardsDue, lastPaidFrom, tracksPayment } from './lib/budget-cards';
import { notifyBudget, onNotificationRoute, requestReminderPermission, scheduleMonthlyReview, syncBudgetReminders } from './lib/budget-reminders';
import { budgetAlertMessage, checkBudgetAlerts } from './lib/budget-alerts';
import { DEFAULT_CATEGORIES, accountAppearance, accountIconKeys, categoryAppearance, goalAppearance, goalColors,
  goalIconKeys, suggestAccountAppearance } from './lib/budget-icons';
import { inBothThemes } from './lib/theme-colors';
import { iconCatalog } from './assets/lucide-icons';
import { exportBudgetBackup, restoreBudgetBackup, saveGoalPicture } from './lib/budget-backup';
import BudgetSettings from './screens/BudgetSettings';
import { checkForUpdate } from './lib/app-update';
import { Text, TextInput } from './screens/PocketText';
import BudgetAssets from './screens/BudgetAssets';
import BudgetStats from './screens/BudgetStats';
import BudgetActivity from './screens/BudgetActivity';
import BudgetPlan from './screens/BudgetPlan';
import IconPicker from './screens/IconPicker';
import PocketSheet from './screens/PocketSheet';
import ScheduledTransactions from './screens/ScheduledTransactions';
import { AccountDetail, GoalDetail, Receipt } from './screens/BudgetDetails';
import { CardPaymentPanel, CardPaymentSheet } from './screens/CardPayment';
import { currentLedger, dailyAllowances, periodBounds, periodTotals } from './lib/budget-insights';
import BudgetHome, { BudgetNavigation, SavingsGoals } from './screens/BudgetHome';
import TransactionEntry, { PaymentInbox } from './screens/TransactionEntry';
import { IdentityIcon, PocketIcon, TextAction, categoryLabel, dateLabel, groupTransactions, isTngAccount, money, usePocketLayout,
  useReducedMotion } from './screens/budgetUi';
import { BudgetLimit, DatePicker, FilterPicker, MonthPicker, NewCategory } from './screens/BudgetPickers';
import { ThemeProvider, themedStyles, useTheme } from './screens/theme';

const tngCapture = Platform.OS === 'android' ? requireOptionalNativeModule('TngCapture') : null;
const ILMU_KEY_NAME = 'ilmu-api-key';
const canCopyTransaction = entry => !['adjustment', 'goal_deposit'].includes(entry.subType);

const CustomAlert = ({ visible, title, message, buttons, onClose, reduced }) => {
  const { colors } = useTheme();
  return (
    <Modal transparent={true} visible={visible} animationType={reduced ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.alertOverlay, justifyContent: 'center', alignItems: 'center' }}>
        <View style={{ width: '80%', backgroundColor: colors.surface, borderRadius: 20, padding: 24, borderWidth: 1, borderColor: colors.line }}>
          <Text style={{ fontSize: 20, fontWeight: 'bold', color: colors.ink, marginBottom: 10, textAlign: 'center' }}>{title}</Text>
          {message ? <Text style={{ fontSize: 16, color: colors.muted, marginBottom: 16, lineHeight: 22 }}>{message}</Text> : null}

          <View style={{ gap: 8 }}>
            {buttons.map((btn, index) => (
              <TouchableOpacity
                key={index}
                accessibilityRole="button"
                style={{
                  minHeight: 48,
                  backgroundColor: btn.style === 'destructive' ? colors.dangerSoft : (btn.style === 'cancel' ? colors.blush : colors.action),
                  paddingVertical: 12,
                  borderRadius: 8,
                  alignItems: 'center',
                  borderWidth: btn.style === 'cancel' ? 1 : 0,
                  borderColor: colors.line
                }}
                onPress={() => {
                  onClose();
                  btn.onPress?.();
                }}
              >
                <Text style={{
                  color: btn.style === 'destructive' ? colors.danger : (btn.style === 'cancel' ? colors.muted : colors.onAlert),
                  fontWeight: 'bold', fontSize: 16
                }}>
                  {btn.text}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
};

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ThemeProvider>
        <BudgetApp />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function BudgetApp() {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const androidTopInset = Platform.OS === 'android' ? Math.max(insets.top, NativeStatusBar.currentHeight ?? 0) : undefined;
  const reduced = useReducedMotion();
  const [alertVisible, setAlertVisible] = useState(false);
  const [alertConfig, setAlertConfig] = useState({ title: '', message: '', buttons: [] });

  const [storageStatus, setStorageStatus] = useState('loading');
  const [ledgerRevision, setLedgerRevision] = useState(null);
  const ledgerLoader = useMemo(() => createLedgerLoader(budgetStore), []);
  const [recoveryDate, setRecoveryDate] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [transferMatches, setTransferMatches] = useState([]);
  const [pairedTransfer, setPairedTransfer] = useState(null);
  const [receivedMoneySource, setReceivedMoneySource] = useState(null);
  const [sentMoneyUse, setSentMoneyUse] = useState(null);
  // Your names as payment apps print them, and the "Paid someone" / "My other account" choice
  // made on an inbox card before the alert is recorded.
  const [ownNames, setOwnNames] = useState('');
  const [draftUses, setDraftUses] = useState({});
  const [draftBusy, setDraftBusy] = useState(null);
  const resolvingDraft = useRef(false);
  const [paymentInboxVisible, setPaymentInboxVisible] = useState(false);
  const lastUsedAssetId = useRef(null);
  const [draftId, setDraftId] = useState(null);
  const [captureStatus, setCaptureStatus] = useState(null);
  const [aiCaptureError, setAiCaptureError] = useState(null);
  const [appUpdate, setAppUpdate] = useState({ enabled: true, latest: null, checking: false, message: '' });
  const updateChecks = useRef(true);
  const checkingUpdate = useRef(false);
  const [captureError, setCaptureError] = useState(false);
  const savingTransaction = useRef(false);
  const refreshingCapture = useRef(null);
  const lastReconnect = useRef(0);

  const showAlert = (title, message, buttons) => {
    if (!buttons) { Alert.alert(title, message); return; }
    // Normalize buttons if strictly native API format was used (text, style, onPress)
    const formattedButtons = buttons.map(b => ({
      text: b.text || 'OK',
      onPress: b.onPress,
      style: b.style || 'default'
    }));
    setAlertConfig({ title, message, buttons: formattedButtons });
    setAlertVisible(true);
  };

  const [modalVisible, setModalVisible] = useState(false);
  const [assetModalVisible, setAssetModalVisible] = useState(false);
  const newAccountIsDestination = useRef(false);
  const [goalModalVisible, setGoalModalVisible] = useState(false);

  const [currentPage, setCurrentPage] = useState('home'); // 'home' | 'stats'
  const viewingRecurring = currentPage === 'recurring';
  const openRecordSwipe = useRef(null);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [importPageVisible, setImportPageVisible] = useState(false);
  const [importPendingFile, setImportPendingFile] = useState(null);
  const [statsDate, setStatsDate] = useState(new Date());
  const [statsRange, setStatsRange] = useState('monthly'); // 'weekly' | 'monthly' | 'yearly'

  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [type, setType] = useState('expense'); // 'expense', 'income', 'transfer'
  const [selectedAssetId, setSelectedAssetId] = useState(null); // 'From' Asset
  const [toAssetId, setToAssetId] = useState(null); // 'To' Asset
  const [selectedCategory, setSelectedCategory] = useState(DEFAULT_CATEGORIES.expense[0]);
  const [editingId, setEditingId] = useState(null);
  const [reimbursable, setReimbursable] = useState(false);
  const [reimbursementFor, setReimbursementFor] = useState(null);
  const [reimbursementPicker, setReimbursementPicker] = useState(false);
  const [ruleDraft, setRuleDraft] = useState(null);
  const [receiptRoute, setReceiptRoute] = useState(null);
  const [fundingGoalId, setFundingGoalId] = useState(null);
  const [transactionDate, setTransactionDate] = useState(''); // YYYY-MM-DD
  const [transactionTime, setTransactionTime] = useState(''); // HH:mm

  const [newAssetName, setNewAssetName] = useState('');
  const [newAssetBalance, setNewAssetBalance] = useState('');
  const [newAccountType, setNewAccountType] = useState('asset');
  const [accountOverrides, setAccountOverrides] = useState({});
  const selectedAccountAppearance = { ...suggestAccountAppearance(newAssetName, newAccountType), ...accountOverrides };
  const [activeAssetId, setActiveAssetId] = useState(null);
  const [adjustingAsset, setAdjustingAsset] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState(null); // Asset ID being edited

  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalTarget, setNewGoalTarget] = useState('');
  const [newGoalAppearance, setNewGoalAppearance] = useState(() => goalAppearance({}));
  const [newGoalImage, setNewGoalImage] = useState(null);
  const [newGoalDate, setNewGoalDate] = useState(null);
  const [newGoalStartingBalance, setNewGoalStartingBalance] = useState('');
  const [goalDateVisible, setGoalDateVisible] = useState(false);
  const goalFormScroll = useRef(null);
  const revealGoalCover = useRef(false);
  const goalSwatch = colors.swatches[newGoalAppearance.colorKey];
  const [editingGoalId, setEditingGoalId] = useState(null); // ID of goal being edited

  const [activeGoalId, setActiveGoalId] = useState(null);

  // Calendar Picker State (Phase 9 & 12)
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [calendarCursor, setCalendarCursor] = useState(new Date()); // Viewing Year/Month
  const [monthModalVisible, setMonthModalVisible] = useState(false); // For Month Picker
  const [activity, setActivity] = useState({ from: 'home', period: 'monthly', date: new Date(), query: '', account: null, category: null, type: null });

  const [transactions, setTransactions] = useState([]);
  const [recurringRules, setRecurringRules] = useState([]);
  const [ignoredSubscriptions, setIgnoredSubscriptions] = useState([]);
  const [reminderIssue, setReminderIssue] = useState('');
  const [cardEditorId, setCardEditorId] = useState(null);
  const [assets, setAssets] = useState([]);
  const [goals, setGoals] = useState([]);
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [helper, setHelper] = useState(null);
  const [reviewDay, setReviewDay] = useState(() => localDay(new Date()));
  // Keep future records available for editing, but do not count them as cash
  // movements, repayments or spending until the local calendar day arrives.
  const posted = useMemo(() => currentLedger({ assets, goals, transactions }, reviewDay),
    [assets, goals, transactions, reviewDay]);
  const postedRepayments = useMemo(() => reimbursementTotals(posted.transactions), [posted.transactions]);
  const [helperSession, setHelperSession] = useState({ language: 'en' });
  const helperPreferences = useRef(null);
  const [helperAddress, setHelperAddress] = useState(getHelperUrl());
  const [helperHealth, setHelperHealth] = useState(null);
  const [aiMode, setAiMode] = useState('helper');
  const [aiKey, setAiKey] = useState({ saved: false, ending: '' });
  const ilmuKey = useRef(undefined);
  const backgroundAiSync = useRef(Promise.resolve());
  const testHelper = async () => {
    setHelperHealth({ checking: true, message: 'Checking the AI connection…' });
    setHelperHealth(await checkAi());
  };
  const saveHelperAddress = async input => {
    const url = normalizeHelperUrl(input);
    if (!url) return 'Use an https:// address, or http://127.0.0.1:4319 for the USB helper.';
    setHelperUrl(url);
    setHelperAddress(url);
    await AsyncStorage.setItem('helper-url', url).catch(() => {});
    testHelper();
    return null;
  };
  // In Direct mode the native side keeps its own encrypted copy of the key, so alerts the app cannot
  // read are classified as they arrive, with the app closed. Any other mode, or no key, deletes it.
  // Rejects when the native side could not save or delete its copy.
  // Saves and deletes run one after another, in the order they were asked for, so a save that is
  // still running can never finish after a later delete and bring the key back.
  const syncBackgroundAi = (mode, key) => {
    if (!tngCapture?.setBackgroundAi) return Promise.resolve();
    const run = backgroundAiSync.current.then(() => tngCapture.setBackgroundAi(mode === 'direct' && key ? key : null));
    backgroundAiSync.current = run.catch(() => {});
    return run;
  };
  // Deleting the native copy must finish before the app treats background AI as off.
  const stopBackgroundAi = async () => {
    try {
      await syncBackgroundAi(null, null);
      return true;
    } catch {
      showAlert('Could not turn off background AI',
        'Alerts the app cannot read may still be sent to ILMU in the background. Try again; if it keeps failing, turn off AI for unfamiliar alerts.');
      return false;
    }
  };
  const chooseAiMode = async next => {
    if (next !== 'direct' && !await stopBackgroundAi()) return;
    configureAi({ mode: next });
    if (next === 'direct') syncBackgroundAi(next, ilmuKey.current).catch(() => {});
    setAiMode(next);
    setHelperHealth(null);
    await AsyncStorage.setItem('ai-mode', next).catch(() => {});
  };
  // The ILMU key lives only in the phone's encrypted keystore, never in app state or backups.
  const saveIlmuKey = async input => {
    const value = String(input ?? '').trim();
    if (!/^\S{16,400}$/.test(value)) return 'Paste the whole ILMU API key (no spaces).';
    await SecureStore.setItemAsync(ILMU_KEY_NAME, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    ilmuKey.current = value;
    setAiKey({ saved: true, ending: value.slice(-4) });
    await chooseAiMode('direct');
    testHelper();
    return null;
  };
  const removeIlmuKey = async () => {
    if (!await stopBackgroundAi()) return;
    await SecureStore.deleteItemAsync(ILMU_KEY_NAME).catch(() => {});
    ilmuKey.current = null;
    setAiKey({ saved: false, ending: '' });
    setHelperHealth(null);
  };
  useEffect(() => {
    configureAi({
      getKey: async () => {
        if (ilmuKey.current === undefined) ilmuKey.current = await SecureStore.getItemAsync(ILMU_KEY_NAME).catch(() => null);
        return ilmuKey.current;
      },
      // On Android the daily count lives with the background reader, so the two share one limit.
      usage: tngCapture?.consumeAiQuota ? {
        read: async () => JSON.parse(await tngCapture.aiUsage()),
        write: async () => {},
        consume: limit => tngCapture.consumeAiQuota(limit),
      } : {
        read: async () => JSON.parse(await AsyncStorage.getItem('ai-usage') ?? 'null'),
        write: value => AsyncStorage.setItem('ai-usage', JSON.stringify(value)),
      },
    });
    (async () => {
      const [savedUrl, savedMode, key] = await Promise.all([
        AsyncStorage.getItem('helper-url'), AsyncStorage.getItem('ai-mode'),
        SecureStore.getItemAsync(ILMU_KEY_NAME).catch(() => null),
      ]);
      if (savedUrl) { setHelperUrl(savedUrl); setHelperAddress(getHelperUrl()); }
      ilmuKey.current = key;
      setAiKey({ saved: Boolean(key), ending: key ? key.slice(-4) : '' });
      const mode = savedMode === 'direct' || savedMode === 'helper' ? savedMode : key ? 'direct' : 'helper';
      configureAi({ mode });
      setAiMode(mode);
      // Also gives installs from before background reading their copy of the key. In any other mode
      // the native copy is deleted, with the usual warning if that fails.
      if (mode === 'direct') syncBackgroundAi(mode, key).catch(() => {});
      else stopBackgroundAi();
    })().catch(() => {});
  }, []);
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem('helper-review-settings').then(raw => {
      if (mounted && raw && !helperPreferences.current) {
        const settings = JSON.parse(raw);
        if (settings && typeof settings === 'object') setHelperSession(settings);
      }
    }).catch(() => {});
    let timer;
    const tick = () => {
      clearTimeout(timer);
      const now = new Date();
      setReviewDay(localDay(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(tick, midnight - now + 100);
    };
    tick();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') tick(); });
    return () => { mounted = false; clearTimeout(timer); subscription.remove(); };
  }, []);
  const rememberHelper = patch => {
    const settings = { ...(helperPreferences.current ?? helperSession), ...patch };
    helperPreferences.current = settings;
    setHelperSession(settings);
    AsyncStorage.setItem('helper-review-settings', JSON.stringify(settings)).catch(() => {});
  };
  const reviews = ['weekly', 'monthly'].map(period => {
    const [boundary] = periodBounds(period, new Date(reviewDay + 'T12:00:00'));
    const stamp = localDay(boundary);
    const previous = new Date(boundary.getFullYear(), boundary.getMonth(), boundary.getDate() - 1);
    const start = localDay(periodBounds(period, previous)[0]);
    return { period, stamp, available: transactions.some(t => t.type === 'expense' &&
      transactionDay(t.date) >= start && transactionDay(t.date) < stamp) };
  });
  const openReport = period => {
    rememberHelper({ [period]: reviews.find(r => r.period === period).stamp });
    setHelper(period);
  };
  const defaultAccount = assets.find(a => a.helperDefault && !a.archived);
  const categoryRules = Object.fromEntries(['expense', 'income'].flatMap(type =>
    categories[type].flatMap(c => (Array.isArray(c.helperConcepts) ? c.helperConcepts : []).map(word => [type + ':' + word, c.id]))));
  const activeAsset = assets.find(asset => asset.id === activeAssetId);
  const editedCard = cardEditorId == null ? null : assets.find(asset => asset.id === cardEditorId);
  const activeCardPayment = useMemo(() => tracksPayment(activeAsset) ? cardPayment(activeAsset, transactions, reviewDay) : null,
    [activeAsset, transactions, reviewDay]);
  const cardNotices = useMemo(() => cardsDue(assets, transactions, reviewDay), [assets, transactions, reviewDay]);
  const activeGoal = goals.find(goal => goal.id === activeGoalId);
  const activeTransaction = transactions.find(entry => entry.id === receiptRoute?.id);
  const activePaymentDraft = drafts.find(draft => draft.id === draftId);
  const reimbursements = useMemo(() => reimbursementTotals(transactions), [transactions]);
  const originalExpense = transactions.find(entry => entry.id === activeTransaction?.reimbursementFor && entry.reimbursable);
  const linkedRepayments = activeTransaction?.reimbursable
    ? transactions.filter(entry => entry.reimbursementFor === activeTransaction.id) : [];
  const editedEntry = transactions.find(entry => entry.id === editingId);
  const entryAccounts = assets.filter(asset => !asset.archived || editedEntry?.assetId === asset.id || editedEntry?.toAssetId === asset.id);
  const hasAccounts = assets.some(asset => !asset.archived);
  const editingGoalDeposit = fundingGoalId != null || editingId != null &&
    transactions.some(transaction => transaction.id === editingId && transaction.subType === 'goal_deposit');
  const clearEntryExtras = () => {
    setPairedTransfer(null);
    setReceivedMoneySource(null);
    setSentMoneyUse(null);
    setRuleDraft(null);
    setReimbursable(false);
    setReimbursementFor(null);
    setReimbursementPicker(false);
  };

  useEffect(() => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;

    QuickActions.setItems([
      {
        title: "Record food expense",
        icon: "compose",
        id: "quick_food",
        params: { categoryId: 'food' },
      },
      {
        title: "Record transport expense",
        icon: "car",
        id: "quick_transport",
        params: { categoryId: 'transport' },
      },
      {
        title: "Record bubble tea",
        icon: "heart",
        id: "quick_tea",
        params: { categoryId: 'food', note: 'Bubble tea' },
      },
    ]);

    const openShortcut = action => {
      if (!action || savingTransaction.current) return;
      clearEntryExtras();
      const now = new Date();
      setDraftId(null);
      setFundingGoalId(null);
      setEditingId(null);
      setType('expense');
      setAmount('');
      setNote(action.params?.note ?? '');
      setSelectedCategory(DEFAULT_CATEGORIES.expense.find(category => category.id === action.params?.categoryId) ?? DEFAULT_CATEGORIES.expense[0]);
      setTransactionDate(localDay(now));
      setTransactionTime(now.toTimeString().slice(0, 5));
      setSelectedAssetId(lastUsedAssetId.current);
      setToAssetId(null);
      setModalVisible(true);
    };
    openShortcut(QuickActions.initial);
    const subscription = QuickActions.addListener(openShortcut);
    return () => subscription.remove();
  }, []);

  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatAppearance, setNewCatAppearance] = useState(() => categoryAppearance());

  // Budget State (Phase 15)
  const [categoryBudgets, setCategoryBudgets] = useState({});
  const [monthlyBudgets, setMonthlyBudgets] = useState({});
  const [budgetEditor, setBudgetEditor] = useState(null);

  useEffect(() => {
    loadData();
  }, []);

  // Runs `action` once no record is being saved; checks again every 300 ms for up to a minute.
  const afterSaving = (action, tries = 200) => {
    if (!savingTransaction.current) action();
    else if (tries > 0) setTimeout(() => afterSaving(action, tries - 1), 300);
  };

  useEffect(() => {
    const handleDeepLink = (event) => {
      const url = event.url || event;
      // Tapping a captured-payment notification opens the Payment inbox; the app refreshes the
      // capture queue whenever it comes to the front.
      if (/^mybudgetapp(?:-test)?:\/\/capture(?:\/[0-9a-f]{64})?\/?$/.test(url)) {
        afterSaving(() => setPaymentInboxVisible(true));
        return;
      }
      if (/^mybudgetapp(?:-test)?:\/\/add\/?(?:[?#].*)?$/.test(url) && !savingTransaction.current) {
        // Auto-open Add Transaction Modal
        clearEntryExtras();
        const now = new Date();
        setTransactionDate(localDay(now));
        setTransactionTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
        setType('expense');
        setSelectedCategory(DEFAULT_CATEGORIES.expense[0]);
        setSelectedAssetId(lastUsedAssetId.current);
        setToAssetId(null);
        setAmount('');
        setNote('');
        setDraftId(null);
        setFundingGoalId(null);
        setEditingId(null);
        setModalVisible(true);
      }
    };

    // Check if app was opened via deep link
    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink(url);
    });

    // Listen for deep links while app is running
    const subscription = Linking.addEventListener('url', handleDeepLink);
    return () => subscription.remove();
  }, []);

  const loadData = () => ledgerLoader.load(
    ({ data, revision, recoveryDate }) => {
      setLedgerRevision(revision);
      setRecoveryDate(recoveryDate);
      const loadedAssets = data.assets ?? [];
      setTransactions(data.transactions ?? []);
      setRecurringRules(data.recurringRules ?? []);
      setAssets(loadedAssets);
      setGoals(data.goals ?? []);
      setCategories(data.categories ?? DEFAULT_CATEGORIES);
      setCategoryBudgets(data.categoryBudgets ?? {});
      setMonthlyBudgets(data.monthlyBudgets ?? {});
      const lastAsset = loadedAssets.find(asset => !asset.archived && String(asset.id) === String(data.lastAsset));
      lastUsedAssetId.current = lastAsset?.id ?? loadedAssets.find(asset => !asset.archived)?.id ?? null;
      setSelectedAssetId(lastUsedAssetId.current);
      setStorageStatus('ready');
    },
    error => setStorageStatus(error.message || 'Could not open the budget.'),
  );

  // Capture the revision from this render, including in delayed dialog
  // callbacks. A successful ledger write advances it exactly once.
  const commitLedger = async operation => {
    try {
      const result = await operation(ledgerRevision);
      if (result) {
        ledgerLoader.invalidate();
        setLedgerRevision(ledgerRevision + 1);
      }
      return result;
    } catch (error) {
      if (error.code === 'STALE_LEDGER') await loadData();
      throw error;
    }
  };
  const persist = async (changes, paymentDraftId = null, match = null) => {
    try {
      return await commitLedger(revision => budgetStore.save(changes, paymentDraftId, match, revision));
    } catch (error) {
      showAlert('Could not save', error.message);
      return null;
    }
  };

  const saveAssets = data => persist({ assets: data });
  const saveGoals = data => persist({ goals: data });
  const saveCategories = data => persist({ categories: data });

  const changeDefault = async id => {
    if (savingTransaction.current) return;
    savingTransaction.current = true;
    try {
      const updated = assets.map(a => ({ ...a, helperDefault: a.id === id && !a.archived }));
      if (await saveAssets(updated)) setAssets(updated);
    } finally { savingTransaction.current = false; }
  };
  const helperBatch = async (rows, undoIds) => {
    if (savingTransaction.current) throw new Error('Another record is being saved. Please try again.');
    savingTransaction.current = true;
    try {
      if (rows) {
        const pending = await budgetStore.pendingDrafts();
        const used = new Set();
        for (const row of rows) {
          if (row.type !== 'expense' || !isTngAccount(row.assetName)) continue;
          const matches = pending.filter(d => !used.has(d.id) && d.source === 'tng' && d.type === 'expense' &&
            d.amountSen === Math.round(-row.amount * 100) && localDay(new Date(d.postedAt)) === transactionDay(row.date));
          for (const match of matches) {
            const choice = await new Promise(resolve => Alert.alert('Matching TNG payment',
              [row.title, money(-row.amount), match.merchant, new Date(match.postedAt).toLocaleTimeString()].filter(Boolean).join(' · '),
              [{ text: 'Cancel', onPress: () => resolve('cancel') }, { text: 'Separate payment', onPress: () => resolve('skip') },
                { text: 'Use this payment', onPress: () => resolve('use') }], { cancelable: true, onDismiss: () => resolve('cancel') }));
            if (choice === 'cancel') throw new Error('Recording cancelled.');
            if (choice === 'use') { row.paymentDraftId = match.id; used.add(match.id); break; }
          }
        }
      }
      const result = await commitLedger(expectedRevision => budgetStore.changeHelperBatch({ rows, undoIds, expectedRevision }));
      setTransactions(result.transactions);
      setAssets(result.assets);
      budgetStore.pendingDrafts().then(setDrafts).catch(() => {});
      return result.saved;
    } finally { savingTransaction.current = false; }
  };

  // Atomic batch import shared by the chat attachment flow and Settings import.
  // Runs through changeHelperBatch so balances, budgets and category rules all
  // update together, and one tap guard prevents double saves.
  const importBatch = async entries => {
    if (savingTransaction.current) throw new Error('Another record is being saved. Please try again.');
    savingTransaction.current = true;
    try {
      const result = await commitLedger(expectedRevision => budgetStore.changeHelperBatch({
        rows: entries.map(entry => ({ ...entry, title: entry.title, note: entry.title, concept: 'import' })),
        limit: 60, source: 'import', expectedRevision,
      }));
      setTransactions(result.transactions);
      setAssets(result.assets);
      return result.saved;
    } finally { savingTransaction.current = false; }
  };

  useEffect(() => {
    if (storageStatus !== 'ready' || !recurringRules.length) return;
    const post = async () => {
      if (savingTransaction.current || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      const changes = postDueRules({ recurringRules, assets, transactions, categories });
      if (!changes) return;
      savingTransaction.current = true;
      try {
        if (await persist(changes)) {
          setRecurringRules(changes.recurringRules);
          setAssets(changes.assets);
          setTransactions(changes.transactions);
        }
      } finally {
        savingTransaction.current = false;
      }
    };
    post();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') post(); });
    const timer = setInterval(post, 30000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [storageStatus, recurringRules, assets, transactions, categories, ledgerRevision]);

  useEffect(() => {
    if (storageStatus !== 'ready') return;
    let current = true;
    const sync = () => syncBudgetReminders(recurringRules, assets, transactions).then(available => {
      if (current) setReminderIssue(available === false ? 'Allow notifications in device settings to receive reminders.'
        : available === 'unavailable' ? 'This build does not have local notifications available.' : '');
    }).catch(() => { if (current) setReminderIssue('Could not schedule reminders. Open this screen again to retry.'); });
    sync();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') sync(); });
    return () => { current = false; subscription.remove(); };
  }, [storageStatus, recurringRules, assets, transactions, viewingRecurring]);

  // Repeated payments that could be a schedule. "Not a subscription" is remembered on this phone.
  const ignoredList = useMemo(() => createIgnoredList({
    read: async () => {
      const value = await AsyncStorage.getItem('ignored-subscriptions');
      try { return JSON.parse(value ?? '[]'); } catch { return []; }
    },
    write: keys => AsyncStorage.setItem('ignored-subscriptions', JSON.stringify(keys)),
  }), []);
  const lookingAtSchedules = viewingRecurring || currentPage === 'settings';
  // Loads once; if that fails, it tries again the next time these screens open.
  useEffect(() => {
    if (lookingAtSchedules) ignoredList.load().then(setIgnoredSubscriptions).catch(() => {});
  }, [lookingAtSchedules]);
  const subscriptions = useMemo(() => lookingAtSchedules
    ? findSubscriptions({ transactions, recurringRules, assets, categories, ignored: ignoredSubscriptions }) : [],
  [lookingAtSchedules, transactions, recurringRules, assets, categories, ignoredSubscriptions]);
  const ignoreSubscription = item => {
    const saved = ignoredList.add(item.key);
    setIgnoredSubscriptions(ignoredList.keys());
    saved.catch(() => showAlert('Could not save this choice', item.title + ' may be suggested again after you restart the app.'));
  };
  const dueSchedules = lookingAtSchedules ? recurringRules.filter(rule => awaitingPayment(rule)).length : 0;
  const scheduleNote = [dueSchedules && dueSchedules + (dueSchedules === 1 ? ' payment due' : ' payments due'),
    subscriptions.length && subscriptions.length + (subscriptions.length === 1 ? ' repeated payment found' : ' repeated payments found'),
  ].filter(Boolean).join(' · ') || undefined;

  // Releases come from GitHub (see .github/workflows/release.yml). Test builds are installed from a computer instead.
  const appVersion = Application.nativeApplicationVersion;
  const updatesSupported = Platform.OS === 'android' && !__DEV__ && !String(Application.applicationId ?? '').endsWith('.test');
  const updateStorage = useMemo(() => ({
    read: async () => JSON.parse(await AsyncStorage.getItem('app-update') ?? 'null'),
    write: value => AsyncStorage.setItem('app-update', JSON.stringify(value)),
  }), []);
  const runUpdateCheck = async (force = false) => {
    if (!updatesSupported || checkingUpdate.current) return;
    checkingUpdate.current = true;
    setAppUpdate(state => ({ ...state, checking: true, message: force ? '' : state.message }));
    try {
      const { latest } = await checkForUpdate({ currentVersion: appVersion, storage: updateStorage, force });
      setAppUpdate(state => ({ ...state, latest, message: force && !latest ? 'You have the latest version.' : '' }));
    } catch (error) {
      // The daily check stays quiet when offline; only a check you asked for says why it failed.
      if (force) setAppUpdate(state => ({ ...state, message: 'Could not check for updates: ' + error.message }));
    } finally {
      checkingUpdate.current = false;
      setAppUpdate(state => ({ ...state, checking: false }));
    }
  };
  useEffect(() => {
    if (storageStatus !== 'ready' || !updatesSupported) return;
    let current = true;
    const check = () => { if (current && updateChecks.current) runUpdateCheck(); };
    AsyncStorage.getItem('update-checks').then(value => {
      updateChecks.current = value !== 'off';
      if (current) setAppUpdate(state => ({ ...state, enabled: updateChecks.current }));
    }).catch(() => {}).finally(check);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { current = false; subscription.remove(); };
  }, [storageStatus]);
  useEffect(() => {
    AsyncStorage.getItem('own-names').then(value => setOwnNames(value ?? '')).catch(() => {});
  }, []);
  const saveOwnNames = value => {
    const next = value.split(/[,;\n]/).map(name => name.replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
    setOwnNames(next);
    AsyncStorage.setItem('own-names', next).catch(() => {});
  };
  const toggleUpdateChecks = enabled => {
    updateChecks.current = enabled;
    setAppUpdate(state => ({ ...state, enabled, latest: enabled ? state.latest : null, message: '' }));
    AsyncStorage.setItem('update-checks', enabled ? 'on' : 'off').catch(() => {});
    if (enabled) runUpdateCheck();
  };
  const downloadUpdate = () => {
    if (!appUpdate.latest) return;
    Linking.openURL(appUpdate.latest.url).catch(() =>
      showAlert('Could not open the download', 'Open github.com/EeZhe07/MyBudgetApp/releases in your browser to download version ' + appUpdate.latest.version + '.'));
  };

  const refreshCapture = () => {
    if (!tngCapture) return;
    if (refreshingCapture.current) return refreshingCapture.current;
    const refresh = (async () => {
      try {
        const importQueue = async () => {
          const queue = Object.values(JSON.parse(await tngCapture.readQueue()));
          if (queue.length) {
            await budgetStore.importDrafts(queue);
            await tngCapture.acknowledge(queue.map(draft => draft.id));
          }
        };
        await importQueue();
        if (tngCapture.scanScreenshots) {
          // Then screenshots Android has not reported yet. Reading pictures can take a while, or fail,
          // so the payments already here are shown first.
          setDrafts(await budgetStore.pendingDrafts());
          await tngCapture.scanScreenshots().catch(() => {});
          await importQueue();
        }
        const pending = await budgetStore.pendingDrafts();
        setDrafts(pending);
        // Nothing left to review: remove any captured-payment notification still showing.
        if (!pending.length && !Object.keys(JSON.parse(await tngCapture.readQueue())).length) {
          await tngCapture.clearCaptureNotifications?.();
        }
        let status = await tngCapture.status();
        // Access is granted but Android is not delivering alerts: ask it to bind the listener again,
        // at most once a minute so a slow bind is not interrupted.
        if (status.granted && status.connected === false && tngCapture.reconnect &&
            Date.now() - lastReconnect.current > 60000) {
          lastReconnect.current = Date.now();
          await tngCapture.reconnect();
          await new Promise(resolve => setTimeout(resolve, 1500));
          status = await tngCapture.status();
        }
        setCaptureStatus(status);
        setAiCaptureError(null);
        if (status.aiEnabled && getAiMode() === 'direct' && status.backgroundAi && tngCapture.classifyPending) {
          // The background reader has the key: let it work through the queue, so the two never both
          // send the same alert or count it twice.
          try {
            const result = await tngCapture.classifyPending();
            await importQueue();
            if (result?.error) setAiCaptureError(result.error);
          } catch (error) { setAiCaptureError(error?.message || 'The AI could not be reached.'); }
          setDrafts(await budgetStore.pendingDrafts());
          setCaptureStatus(await tngCapture.status());
        } else if (status.aiEnabled) {
          try {
            const notices = Object.values(JSON.parse(await tngCapture.aiPending()));
            for (const notice of notices) {
              const current = JSON.parse(await tngCapture.aiPending())[notice.id];
              if (current?.evidence !== notice.evidence) continue;
              let result;
              try {
                result = await classifyNotice(notice.evidence);
              } catch (error) {
                // ILMU answered but nothing usable came back for this alert: set it aside so it does not
                // block the alerts behind it or spend the daily limit on every refresh.
                if (!error?.unusable) throw error;
                result = { type: 'unreadable' };
              }
              await tngCapture.resolveAi(notice.id, notice.evidence, result.type, result.amountSen ?? 0);
              await importQueue();
            }
          } catch (error) { setAiCaptureError(error?.message || 'The AI could not be reached.'); }
          setDrafts(await budgetStore.pendingDrafts());
          setCaptureStatus(await tngCapture.status());
        }
        setCaptureError(false);
      } catch {
        setCaptureError(true);
      }
    })();
    refreshingCapture.current = refresh;
    refresh.finally(() => { refreshingCapture.current = null; });
    return refresh;
  };

  // A payment accepted, declined or linked no longer needs its notification.
  const shownDrafts = useRef(new Set());
  useEffect(() => {
    const current = new Set(drafts.map(draft => draft.id));
    for (const id of shownDrafts.current) if (!current.has(id)) tngCapture?.clearCaptureNotification?.(id).catch(() => {});
    shownDrafts.current = current;
  }, [drafts]);

  // Category budget alerts at 80% and over 100%, checked whenever records or limits change.
  const checkingBudgets = useRef(Promise.resolve());
  useEffect(() => {
    if (storageStatus !== 'ready') return;
    checkingBudgets.current = checkingBudgets.current.then(async () => {
      const now = new Date();
      const saved = JSON.parse(await AsyncStorage.getItem('budget-alerts') ?? 'null');
      const { alerts, state } = checkBudgetAlerts({ transactions: posted.transactions, limits: categoryBudgets[localDay(now).slice(0, 7)] ?? {},
        categories: categories.expense, reimbursements: postedRepayments, saved, now });
      for (const alert of alerts) {
        const shown = await notifyBudget({ id: 'budget-alert-' + alert.category.id, ...budgetAlertMessage(alert, categoryLabel(alert.category)) })
          .catch(() => false);
        // Not shown (notifications off): keep the earlier level so the alert is tried again this month.
        if (!shown) state.categories[alert.category.id].level = saved?.month === state.month ? saved.categories?.[alert.category.id]?.level ?? 0 : 0;
      }
      await AsyncStorage.setItem('budget-alerts', JSON.stringify(state));
    }).catch(() => {});
  }, [storageStatus, posted.transactions, categoryBudgets, categories, postedRepayments]);

  // Also on every return to the app, so turning notifications on in Android settings takes effect.
  useEffect(() => {
    if (storageStatus !== 'ready') return undefined;
    scheduleMonthlyReview().catch(() => {});
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') scheduleMonthlyReview().catch(() => {});
    });
    return () => subscription.remove();
  }, [storageStatus]);

  // Tapping a budget alert opens this month's budget; the monthly review notification opens the review.
  // A tap that starts the app arrives before the accounts load, so its route waits for them.
  const openRoute = useRef(null);
  const waitingRoute = useRef(null);
  openRoute.current = route => {
    if (storageStatus !== 'ready') {
      waitingRoute.current = route;
      return;
    }
    if (savingTransaction.current) {
      afterSaving(() => openRoute.current?.(route));
      return;
    }
    if (route === 'budget') {
      setCurrentMonth(new Date());
      setCurrentPage('budget');
    } else if (route === 'review-monthly') {
      openReport('monthly');
    } else if (route.startsWith('account:')) {
      const account = assets.find(asset => 'account:' + asset.id === route);
      if (account) { setActiveAssetId(account.id); setCurrentPage('asset_detail'); }
    }
  };
  useEffect(() => onNotificationRoute(route => openRoute.current?.(route)), []);
  useEffect(() => {
    const route = waitingRoute.current;
    if (storageStatus !== 'ready' || !route) return;
    waitingRoute.current = null;
    openRoute.current(route);
  }, [storageStatus]);

  const captureAction = async action => {
    try {
      await action();
      await refreshingCapture.current;
      await refreshCapture();
    } catch {
      setCaptureError(true);
    }
  };

  // Reading ShopeePay screenshots needs access to all photos: a new screenshot is never among
  // pictures chosen one by one, which Android 14 and later also offer.
  const toggleScreenshots = async enabled => {
    if (enabled) {
      const { READ_MEDIA_IMAGES, READ_MEDIA_VISUAL_USER_SELECTED, READ_EXTERNAL_STORAGE } = PermissionsAndroid.PERMISSIONS;
      const wanted = Platform.Version >= 34 ? [READ_MEDIA_IMAGES, READ_MEDIA_VISUAL_USER_SELECTED]
        : [Platform.Version >= 33 ? READ_MEDIA_IMAGES : READ_EXTERNAL_STORAGE];
      const answers = await PermissionsAndroid.requestMultiple(wanted).catch(() => ({}));
      if (answers[wanted[0]] !== PermissionsAndroid.RESULTS.GRANTED) {
        showAlert('Access to all photos is needed',
          'In App info, open Permissions → Photos and videos and allow all of them. You can also share a ShopeePay screenshot to MyBudgetApp without this access.',
          [{ text: 'Not now', style: 'cancel' }, { text: 'Open App info', onPress: () => tngCapture.openAppInfo().catch(() => {}) }]);
        return;
      }
    }
    await captureAction(() => tngCapture.setScreenshotsEnabled(enabled));
    // Without notifications, drafts from screenshots would arrive with no alert to tap.
    if (enabled && await requestReminderPermission().catch(() => false)) {
      await scheduleMonthlyReview().catch(() => {});
      await refreshCapture();
    }
  };

  useEffect(() => {
    if (!tngCapture || storageStatus !== 'ready') return;
    refreshCapture();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshCapture();
    });
    return () => subscription.remove();
  }, [storageStatus, currentPage]);

  const closeTransaction = () => {
    if (savingTransaction.current) return;
    Keyboard.dismiss();
    setModalVisible(false);
    setEditingId(null);
    if (draftId != null) setPaymentInboxVisible(true);
    setDraftId(null);
    setFundingGoalId(null);
    clearEntryExtras();
  };

  useEffect(() => {
    let current = true;
    if (paymentInboxVisible && drafts.length) {
      budgetStore.paymentMatches().then(matches => {
        if (current) setTransferMatches(matches);
      }).catch(() => { if (current) setCaptureError(true); });
    }
    return () => { current = false; };
  }, [paymentInboxVisible, drafts, transactions]);

  const wallets = assets.filter(asset => !asset.archived && isTngAccount(asset.name));
  const draftAccount = wallets.length === 1 ? wallets[0] : null;
  const draftCategory = categories.expense.find(item => item.id === 'other');
  const captureMemory = useMemo(() => buildCaptureMemory(transactions), [transactions]);
  // Category and account to pre-fill for a captured payment: what you chose for this merchant and
  // payment app before, falling back to your only TNG wallet and "Other" for TNG payments.
  const draftSuggestion = draft => {
    const remembered = suggestForDraft(draft, captureMemory, { assets, categories });
    const account = remembered.account ?? (draft.source === 'tng' ? draftAccount : null);
    const category = remembered.category ?? (draft.source === 'tng' && draft.type === 'expense' ? draftCategory ?? null : null);
    return { ...remembered, account, category, categoryName: category ? categoryLabel(category) : null };
  };
  // An outgoing transfer alert to someone else is a payment; one to your own name, or one you
  // marked "My other account", stays a transfer that asks which account received it.
  const ownNameKeyList = useMemo(() => ownNameKeys(ownNames), [ownNames]);
  const inboxDraft = draft => {
    const use = sentMoneyUseFor(draft, ownNameKeyList, draftUses[draft.id]);
    return draft.type === 'transfer' ? { ...draft, type: use === 'expense' ? 'expense' : 'transfer', sentMoneyUse: use } : draft;
  };
  const inboxDrafts = drafts.map(inboxDraft);
  const draftDuplicate = draft => findLedgerDuplicate(draft, transactions, draftSuggestion(draft).account?.id ?? null);
  const draftFields = draft => {
    const date = new Date(draft.postedAt);
    return {
      amount: Number.isSafeInteger(draft.amountSen) && draft.amountSen > 0 ? (draft.amountSen / 100).toFixed(2) : '',
      note: draft.merchant ?? '',
      transactionDate: Number.isFinite(date.valueOf()) ? localDay(date) : '',
      transactionTime: Number.isFinite(date.valueOf()) ? date.toTimeString().slice(0, 5) : '',
    };
  };
  const reviewDraft = (draft, pair = null) => {
    if (resolvingDraft.current || savingTransaction.current) return;
    clearEntryExtras();
    if (draft.sentMoneyUse) setSentMoneyUse(draft.sentMoneyUse);
    const fields = draftFields(draft);
    const incoming = draft.type === 'incoming_transfer';
    const nextType = incoming ? 'transfer' : draft.type;
    setPaymentInboxVisible(false);
    setDraftId(draft.id);
    setPairedTransfer(pair);
    setFundingGoalId(null);
    setEditingId(null);
    setType(nextType);
    setToAssetId((incoming && draft.source === 'tng') || pair?.incoming.source === 'tng' ? draftAccount?.id ?? null : null);
    setAmount(fields.amount);
    setNote(fields.note);
    setTransactionDate(fields.transactionDate);
    setTransactionTime(fields.transactionTime);
    const suggestion = draftSuggestion(draft);
    setSelectedCategory(suggestion.category ?? categories[nextType]?.find(category => category.id === 'other') ?? null);
    setSelectedAssetId(!incoming ? suggestion.account?.id ?? null : null);
    setModalVisible(true);
  };

  const chooseReceivedMoneySource = source => {
    if (receivedMoneySource === source) return;
    const walletId = (type === 'transfer' ? toAssetId : selectedAssetId) ?? (activePaymentDraft?.source === 'tng' ? draftAccount?.id : null) ?? null;
    setReceivedMoneySource(source);
    setReimbursementFor(null);
    setType(source === 'transfer' ? 'transfer' : 'income');
    setSelectedAssetId(source === 'transfer' ? null : walletId);
    setToAssetId(source === 'transfer' ? walletId : null);
    setSelectedCategory(categories.income.find(item => item.id === 'other') ?? null);
  };

  // A transfer alert can be a move between your own accounts, a payment to someone
  // (QR pay, a friend), or money you paid for others and expect back.
  const chooseSentMoneyUse = use => {
    if (!activePaymentDraft) return;
    const walletId = selectedAssetId ?? (activePaymentDraft.source === 'tng' ? draftAccount?.id : null) ?? null;
    const transfer = use === 'transfer';
    setSentMoneyUse(transfer ? 'transfer' : 'expense');
    setReimbursable(use === 'split');
    setType(transfer ? 'transfer' : 'expense');
    setSelectedAssetId(walletId);
    setToAssetId(null);
    if (!transfer && sentMoneyUse !== 'expense') {
      setSelectedCategory(draftSuggestion({ ...activePaymentDraft, type: 'expense' }).category ??
        categories.expense.find(item => item.id === 'other') ?? null);
    }
  };

  const pairedFields = pairedTransfer && draftFields(pairedTransfer.outgoing);
  const matchIssue = pairedTransfer && (calculateAmount(amount) !== pairedTransfer.outgoing.amountSen / 100 ||
    transactionDate !== pairedFields.transactionDate || transactionTime !== pairedFields.transactionTime)
    ? 'Use the amount and time shown on the alerts, or review each alert separately.' : null;

  const reviewTransferMatch = async match => {
    if (resolvingDraft.current || savingTransaction.current) return;
    if (!match.transaction) {
      reviewDraft(match.outgoing, match);
      return;
    }
    const pendingId = match.outgoing.status === 'pending' ? match.outgoing.id : match.incoming.id;
    resolvingDraft.current = true;
    savingTransaction.current = true;
    setDraftBusy(pendingId);
    try {
      const linked = await commitLedger(revision => budgetStore.linkPaymentMatch({
        outgoingId: match.outgoing.id, incomingId: match.incoming.id, transactionId: match.transaction.id,
      }, revision));
      if (linked) {
        setTransactions(current => current.map(item => item.id === linked.id ? linked : item));
        setDrafts(current => current.filter(item => item.id !== pendingId));
      } else {
        setTransferMatches([]);
        setDrafts(await budgetStore.pendingDrafts());
        showAlert('Match changed', 'Review the current alerts in your inbox.');
      }
    } catch (error) {
      showAlert('Could not link payment', error.message);
    } finally {
      resolvingDraft.current = false;
      savingTransaction.current = false;
      setDraftBusy(null);
    }
  };

  const resolveDraft = async (draft, accept) => {
    if (resolvingDraft.current || savingTransaction.current) return;
    const fields = draftFields(draft);
    const suggestion = draftSuggestion(draft);
    if (accept && (!['expense', 'income'].includes(draft.type) || !suggestion.account || !suggestion.category ||
        !fields.amount || !fields.transactionDate)) {
      reviewDraft(draft);
      return;
    }
    resolvingDraft.current = true;
    setDraftBusy(draft.id);
    try {
      if (accept) {
        await handleSaveTransaction(true, {
          ...fields, draftId: draft.id, selectedAssetId: suggestion.account.id, selectedCategory: suggestion.category,
          type: draft.type, editingId: null, fundingGoalId: null, toAssetId: null,
          capturedAt: draft.postedAt,
          reimbursable: false, reimbursementFor: null, ruleDraft: null,
        });
      } else {
        await budgetStore.dismissDraft(draft.id);
        setDrafts(current => current.filter(item => item.id !== draft.id));
      }
    } catch (error) {
      showAlert('Could not update payment', error.message);
    } finally {
      resolvingDraft.current = false;
      setDraftBusy(null);
    }
  };

  const linkDuplicate = async (draft, entry) => {
    if (resolvingDraft.current || savingTransaction.current) return;
    resolvingDraft.current = true;
    savingTransaction.current = true;
    setDraftBusy(draft.id);
    try {
      const linked = await commitLedger(revision => budgetStore.linkDraftToTransaction(draft.id, entry.id, null, revision,
        draft.sentMoneyUse === 'expense'));
      if (linked) {
        setTransactions(current => current.map(item => item.id === linked.id ? linked : item));
        setDrafts(current => current.filter(item => item.id !== draft.id));
      } else {
        setDrafts(await budgetStore.pendingDrafts());
        showAlert('Payment changed', 'Review the current alerts in your inbox.');
      }
    } catch (error) {
      showAlert('Could not link payment', error.message);
    } finally {
      resolvingDraft.current = false;
      savingTransaction.current = false;
      setDraftBusy(null);
    }
  };

  const replaceLedger = async operation => {
    if (savingTransaction.current) throw new Error('Wait for the current record to finish saving, then try again.');
    savingTransaction.current = true;
    try {
      await operation();
      setCurrentPage('home');
      await loadData();
      await refreshCapture();
    } finally {
      savingTransaction.current = false;
    }
  };
  const restoreBackup = () => restoreBudgetBackup(data => replaceLedger(() =>
    budgetStore.restore(data, storageStatus === 'ready' ? ledgerRevision : undefined)),
    storageStatus === 'ready' ? showAlert : Alert.alert);
  const recoverLedger = () => showAlert('Undo the last restore?',
    'This replaces your current ledger and pending payment reviews with the copy saved before the last restore. Any changes since then will be lost. Export a backup first if you need to keep them.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Undo restore', style: 'destructive', onPress: async () => {
        try { await replaceLedger(() => budgetStore.recover(ledgerRevision)); }
        catch (error) { showAlert('Could not undo restore', error.message); }
      } },
    ]);

  useEffect(() => {
    if (Platform.OS !== 'android' || storageStatus !== 'ready') return;
    const updateWidget = async () => {
      try {
        const totals = widgetTotals({ transactions, monthlyBudgets });
        await requestWidgetUpdate({
          widgetName: 'InfoWidget',
          renderWidget: () => inBothThemes(colors => <InfoWidget {...totals} colors={colors} />),
        });
        await requestWidgetUpdate({
          widgetName: 'ActionWidget',
          renderWidget: () => inBothThemes(colors => <ActionWidget colors={colors} />),
        });
      } catch {
        // Launcher or widget may be unavailable.
      }
    };
    updateWidget();
  }, [storageStatus, transactions, monthlyBudgets, reviewDay]);

  const receiptBack = receiptRoute?.from ?? 'home';
  const activityBack = activity.from;
  const tabPage = currentPage === 'transaction_detail' ? receiptBack : currentPage;

  useEffect(() => { openRecordSwipe.current?.(); }, [currentPage]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (importPageVisible) { setImportPageVisible(false); setImportPendingFile(null); return true; }
      if (currentPage === 'home') return false;
      const previous = { transaction_detail: receiptBack, activity: activityBack, asset_detail: 'assets', goal_detail: 'goals', recurring: 'settings' };
      setCurrentPage(previous[currentPage] ?? 'home');
      return true;
    });
    return () => subscription.remove();
  }, [currentPage, receiptBack, activityBack, importPageVisible]);

  const openReceipt = (entry, from = currentPage) => {
    Keyboard.dismiss();
    setReceiptRoute({ id: entry.id, from });
    setCurrentPage('transaction_detail');
  };

  const openActivity = (filters = {}) => {
    setActivity({ from: 'home', period: 'monthly', date: currentMonth, query: '', account: null, category: null, type: null, day: 'all', ...filters });
    setCurrentPage('activity');
  };

  const monthKey = localDay(currentMonth).slice(0, 7);
  const monthlyBudget = monthlyBudgets[monthKey] ?? 0;
  const homeTransactions = useMemo(() => posted.transactions.filter(entry => entry.subType !== 'opening' &&
    transactionDay(entry.date).slice(0, 7) === monthKey), [posted.transactions, monthKey]);
  const homeGroups = useMemo(() => groupTransactions([...homeTransactions]
    .sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 7)), [homeTransactions]);
  const homeTotals = useMemo(() => periodTotals(homeTransactions, 'monthly', currentMonth, postedRepayments),
    [homeTransactions, currentMonth, postedRepayments]);
  const homeSpending = homeTotals.expense;
  const allowance = dailyAllowances(currentMonth, monthlyBudget, homeSpending);
  const openNewTransaction = (template, accountId, goalId = null) => {
    if (savingTransaction.current) return;
    clearEntryExtras();
    Keyboard.dismiss();
    const now = new Date();
    const nextType = goalId != null ? 'transfer' : template?.type ?? 'expense';
    const choices = categories[nextType] ?? [];
    const sourceId = accountId ?? template?.assetId ?? lastUsedAssetId.current;
    const account = assets.find(asset => !asset.archived && asset.id === sourceId);
    setDraftId(null);
    setEditingId(null);
    setFundingGoalId(goalId);
    setAmount(template ? Math.abs(template.amount).toString() : '');
    setNote(template?.title ?? '');
    setType(nextType);
    setSelectedAssetId(account?.id ?? assets.find(asset => !asset.archived)?.id ?? null);
    setToAssetId(assets.find(asset => !asset.archived && asset.id === template?.toAssetId)?.id ?? null);
    setSelectedCategory(choices.find(category => category.id === template?.categoryId) ?? choices[0] ?? null);
    setTransactionDate(localDay(now));
    setTransactionTime(now.toTimeString().slice(0, 5));
    setModalVisible(true);
  };

  const openRepayment = entry => {
    if (savingTransaction.current) return;
    const { outstanding, available, scheduled } = repaymentBalance(entry, postedRepayments, reimbursements);
    const add = () => {
      openNewTransaction(null, entry.assetId);
      setType('income');
      setSelectedCategory(categories.income.find(category => category.id === 'other') ?? categories.income[0] ?? null);
      setReimbursementFor(entry.id);
      setAmount(String(available));
    };
    if (!scheduled) return add();
    const next = linkedRepayments.filter(item => transactionDay(item.date) > reviewDay)
      .sort((a, b) => transactionDay(a.date).localeCompare(transactionDay(b.date)))[0];
    if (!next) return;
    showAlert('Future repayment', money(outstanding) + ' is still unpaid. ' + money(scheduled) +
      ' is already scheduled. You can review the ' + money(next.amount) + ' repayment for ' +
      dateLabel(transactionDay(next.date)) + ' and move it to today.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Review for today', onPress: () => {
        openEditTransactionModal(next);
        setTransactionDate(reviewDay);
        setTransactionTime(new Date().toTimeString().slice(0, 5));
      } },
      ...(available > 0 ? [{ text: 'Add ' + money(available), onPress: add }] : []),
    ]);
  };

  const openSchedule = rule => {
    if (savingTransaction.current) return;
    openNewTransaction(rule);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setTransactionDate(rule?.nextDay ?? localDay(tomorrow));
    setTransactionTime(rule?.time ?? '09:00');
    setRuleDraft({ id: rule?.id ?? null, frequency: rule?.frequency ?? 'monthly', reminderDays: rule?.reminderDays ?? null,
      autoRecord: rule?.autoRecord ?? true, merchant: rule?.merchant, nextDay: rule?.nextDay, startDay: rule?.startDay,
      suggestedFrequency: rule?.frequency });
  };

  // Moves a waiting schedule to its next date without recording anything.
  const skipSchedule = async rule => {
    if (savingTransaction.current) return;
    savingTransaction.current = true;
    try {
      const updated = recurringRules.map(item => item.id === rule.id
        ? { ...item, nextDay: nextRecurringDay(item.nextDay, item.frequency, item.startDay) } : item);
      if (await persist({ recurringRules: updated })) setRecurringRules(updated);
    } finally {
      savingTransaction.current = false;
    }
  };

  const openNewAccount = (requestedType, destination = false) => {
    newAccountIsDestination.current = destination;
    setNewAssetName('');
    setNewAssetBalance('');
    setNewAccountType(requestedType === 'liability' ? 'liability' : 'asset');
    setAccountOverrides({});
    setEditingAssetId(null);
    setAdjustingAsset(false);
    setAssetModalVisible(true);
  };

  const openEditAsset = (asset, adjust = false) => {
    setNewAssetName(asset.name);
    setNewAccountType(asset.accountType ?? 'asset');
    setAccountOverrides(accountAppearance(asset));
    const today = localDay(new Date());
    setNewAssetBalance(String(adjust ? accountClosingBalance(asset, transactions, today) : asset.balance));
    setEditingAssetId(asset.id);
    setAdjustingAsset(adjust);
    if (adjust) setTransactionDate(today);
    setAssetModalVisible(true);
  };

  const saveCard = async (accountId, card) => {
    if (savingTransaction.current) return;
    savingTransaction.current = true;
    try {
      if (card?.reminderDays != null) await requestReminderPermission().catch(() => false);
      const updated = assets.map(asset => {
        if (asset.id !== accountId) return asset;
        const { card: previous, ...account } = asset;
        return card ? { ...account, card } : account;
      });
      if (!await saveAssets(updated)) return;
      setAssets(updated);
      setCardEditorId(null);
    } finally {
      savingTransaction.current = false;
    }
  };

  // Opens a transfer into the card for what is left to pay. It only records a payment you make elsewhere.
  const recordCardPayment = (account, remaining) => {
    if (savingTransaction.current) return;
    const live = assets.filter(asset => !asset.archived && asset.id !== account.id);
    const source = lastPaidFrom(account.id, transactions, assets) ??
      (live.find(asset => asset.id === lastUsedAssetId.current && asset.accountType !== 'liability') ??
        live.find(asset => asset.accountType !== 'liability'))?.id ?? null;
    openNewTransaction(null, source);
    setType('transfer');
    setAmount(remaining > 0 ? remaining.toFixed(2) : '');
    setNote(account.name + ' payment');
    setSelectedAssetId(source);
    setToAssetId(account.id);
  };

  const handleAddAsset = async () => {
    if (savingTransaction.current) return;
    const name = newAssetName.trim();
    const balance = cents(Number(newAssetBalance.trim()));
    const editing = editingAssetId != null;
    if (!name) {
      showAlert('Enter an account name', 'Choose a name such as Wallet or Cash.');
      return;
    }
    if ((!editing || adjustingAsset) && (!Number.isSafeInteger(Math.round(balance * 100)) || (adjustingAsset && !newAssetBalance.trim()))) {
      showAlert('Invalid balance', 'Enter the balance in ringgit and sen.');
      return;
    }
    savingTransaction.current = true;
    try {
      if (editing) {
        const account = assets.find(asset => asset.id === editingAssetId);
        if (!account) return;
        if (adjustingAsset) {
          if (account.openingDate && transactionDate < account.openingDate) {
            showAlert('Choose a later date', 'The adjustment date must be on or after the account was opened.');
            return;
          }
          const adjustment = {
            id: Date.now(), type: 'transfer', subType: 'adjustment', title: 'Balance adjustment',
            amount: cents(balance - accountClosingBalance(account, transactions, transactionDate)),
            date: transactionDate, assetId: account.id, assetName: account.name,
          };
          const ledger = applyLedgerChange(assets, goals, null, adjustment);
          const updated = adjustment.amount ? [adjustment, ...transactions] : transactions;
          if (!await persist({ assets: ledger.assets, transactions: updated })) return;
          setAssets(ledger.assets);
          setTransactions(updated);
        } else {
          const updated = assets.map(asset => asset.id === editingAssetId ? { ...asset, name, ...selectedAccountAppearance } : asset);
          if (!await saveAssets(updated)) return;
          setAssets(updated);
        }
      } else {
        const id = Date.now();
        const openingDate = localDay(new Date());
        const openingAmount = newAccountType === 'liability' && balance !== 0 ? -Math.abs(balance) : balance;
        const account = { id, name, accountType: newAccountType, balance: 0, ...selectedAccountAppearance, openingAmount, openingDate };
        const entry = { id, type: 'transfer', subType: 'opening', title: 'Opening balance',
          amount: openingAmount, date: openingDate, assetId: id, assetName: account.name };
        const ledger = applyLedgerChange([...assets, account], goals, null, entry);
        const updated = [entry, ...transactions];
        if (!await persist({ assets: ledger.assets, transactions: updated, lastAsset: id })) return;
        setAssets(ledger.assets);
        setTransactions(updated);
        lastUsedAssetId.current = id;
        if (newAccountIsDestination.current) setToAssetId(id);
        else setSelectedAssetId(id);
      }
      setAssetModalVisible(false);
    } finally {
      savingTransaction.current = false;
    }
  };

  const closeAccountSheet = () => {
    if (savingTransaction.current) return;
    Keyboard.dismiss();
    setAssetModalVisible(false);
  };

  const pickImage = async () => {
    Keyboard.dismiss();
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.6,
        base64: true,
      });
      if (!result.canceled) {
        const { base64, uri } = result.assets[0];
        revealGoalCover.current = !newGoalImage;
        setNewGoalImage({ uri, base64, picked: true });
      }
    } catch (error) {
      showAlert('Could not open cover picker', error.message);
    }
  };

  const closeGoal = () => {
    if (savingTransaction.current) return;
    revealGoalCover.current = false;
    Keyboard.dismiss();
    setGoalModalVisible(false);
  };

  const handleAddGoal = async () => {
    if (savingTransaction.current) return;
    const title = newGoalTitle.trim();
    const targetAmount = cents(Number(newGoalTarget));
    if (!title || !Number.isSafeInteger(Math.round(targetAmount * 100)) || targetAmount <= 0) {
      showAlert('Check the goal details', 'Enter a goal name and a positive target amount.');
      return;
    }

    const previous = goals.find(goal => goal.id === editingGoalId);
    const openingInput = newGoalStartingBalance.trim();
    const startingBalance = cents(Number(openingInput));
    if (!previous && openingInput && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(openingInput) ||
      !Number.isSafeInteger(Math.round(startingBalance * 100)))) {
      showAlert('Check the starting balance', 'Enter a non-negative amount in ringgit and sen.');
      return;
    }

    savingTransaction.current = true;
    try {
      let backgroundImage = newGoalImage?.uri ?? null;
      if (newGoalImage?.picked) {
        backgroundImage = await saveGoalPicture(newGoalImage.uri, newGoalImage.base64);
        setNewGoalImage({ uri: backgroundImage });
      }
      const goal = { ...(previous ?? { id: Date.now(), savedAmount: startingBalance }), title, targetAmount,
        ...newGoalAppearance, targetDate: newGoalDate, backgroundImage };
      const updated = previous ? goals.map(item => item.id === previous.id ? goal : item) : [...goals, goal];
      if (!await saveGoals(updated)) return;
      setGoals(updated);
      revealGoalCover.current = false;
      Keyboard.dismiss();
      setGoalModalVisible(false);
    } catch (error) {
      showAlert('Could not save cover photo', error.message);
    } finally {
      savingTransaction.current = false;
    }
  };

  const openEditGoal = (goal) => {
    setNewGoalTitle(goal.title);
    setNewGoalTarget(String(goal.targetAmount ?? goal.target_amount));
    setNewGoalAppearance(goalAppearance(goal));
    setNewGoalImage(goal.backgroundImage ? { uri: goal.backgroundImage } : null);
    setNewGoalDate(goal.targetDate ?? null);
    setEditingGoalId(goal.id);
    setGoalModalVisible(true);
  };

  const handleDeleteTransaction = async target => {
    if (savingTransaction.current) return;
    if (transactions.some(entry => entry.reimbursementFor === target.id)) {
      showAlert('This expense has repayments', 'Unlink or delete the repayments before deleting this expense.');
      return;
    }
    savingTransaction.current = true;
    try {
      const { data, revision } = await budgetStore.deleteTransaction(target);
      ledgerLoader.invalidate();
      setLedgerRevision(revision);
      setAssets(data.assets);
      setTransactions(data.transactions);
      setGoals(data.goals);
      setRecurringRules(data.recurringRules ?? []);
      if (receiptRoute?.id === target.id) {
        setCurrentPage(page => page === 'transaction_detail' ? receiptBack : page);
      }
    } catch (error) {
      showAlert('Could not delete transaction', error.message);
    } finally {
      savingTransaction.current = false;
    }
  };

  const handleAddCategory = async () => {
    if (savingTransaction.current || !newCatName.trim()) return;
    const newCat = {
      id: Date.now().toString(),
      name: newCatName.trim(),
      ...newCatAppearance,
    };

    const updatedCategories = { ...categories };
    if (type === 'expense') {
      updatedCategories.expense = [...updatedCategories.expense, newCat];
    } else {
      updatedCategories.income = [...updatedCategories.income, newCat];
    }

    savingTransaction.current = true;
    try {
      if (!await saveCategories(updatedCategories)) return;
      setCategories(updatedCategories);
      setSelectedCategory(newCat);
      setNewCatName('');
      setNewCatAppearance(categoryAppearance());
      setCategoryModalVisible(false);
    } finally {
      savingTransaction.current = false;
    }
  };

  const handleSaveTransaction = (shouldClose, quickPayment) => commitTransaction(shouldClose, {
    amount, note, transactionDate, transactionTime, selectedAssetId, selectedCategory, type,
    toAssetId, editingId, draftId, fundingGoalId, reimbursable, reimbursementFor, ruleDraft, ...quickPayment,
  }, Boolean(quickPayment));

  const commitTransaction = async (shouldClose, {
    amount, note, transactionDate, transactionTime, selectedAssetId, selectedCategory, type,
    toAssetId, editingId, draftId, fundingGoalId, capturedAt, reimbursable, reimbursementFor, ruleDraft,
  }, quickPayment) => {
    if (savingTransaction.current) return;
    const pair = !quickPayment && draftId ? pairedTransfer : null;
    const incomingReceipt = !quickPayment && activePaymentDraft?.type === 'incoming_transfer' && !pair;
    if (incomingReceipt && (!receivedMoneySource ||
        (receivedMoneySource === 'repayment' && reimbursementFor == null))) {
      showAlert('Review received money', receivedMoneySource ? 'Choose the expense being repaid.' : 'Choose where the money came from.');
      return;
    }
    if (!quickPayment && !pair && activePaymentDraft?.type === 'transfer' && !sentMoneyUse) {
      showAlert('Review sent money', 'Choose where the money went.');
      return;
    }
    if (pair && (type !== 'transfer' || matchIssue)) {
      showAlert('Check transfer details', matchIssue ?? 'Record the two alerts as a transfer.');
      return;
    }
    if (!amount) return;
    if (selectedAssetId == null) { showAlert('Choose an account', 'Select the account for this transaction.'); return; }

    const transAmount = calculateAmount(amount);
    if (!Number.isSafeInteger(Math.round(transAmount * 100)) || transAmount <= 0) {
      showAlert('Invalid amount', 'Enter a positive amount in ringgit and sen.');
      return;
    }
    const date = new Date(pair?.outgoing.postedAt ?? capturedAt ?? `${transactionDate}T${transactionTime}:00`);
    if (!Number.isFinite(date.valueOf())) {
      showAlert('Invalid date or time', 'Enter a time in HH:MM format.');
      return;
    }
    const selectedAsset = entryAccounts.find(asset => asset.id === selectedAssetId);
    if (!selectedAsset) return;

    const oldTransaction = editingId == null ? null : transactions.find(t => t.id === editingId);
    if (editingId != null && !oldTransaction) return;

    const isTransfer = type === 'transfer';
    const goalId = fundingGoalId ?? (oldTransaction?.subType === 'goal_deposit' ? oldTransaction.goalId : null);
    const fundingGoal = goals.find(goal => goal.id === goalId);
    const destination = isTransfer && goalId == null ? entryAccounts.find(asset => asset.id === toAssetId) : null;
    if (isTransfer && goalId == null && (!destination || destination.id === selectedAssetId)) {
      showAlert('Choose a destination', 'Select a different account to receive the transfer.');
      return;
    }
    const categoryList = categories[type] ?? DEFAULT_CATEGORIES[type];
    const receivedRepayment = incomingReceipt && receivedMoneySource === 'repayment';
    if (draftId && !isTransfer && !receivedRepayment && !categoryList.some(item => item.id === selectedCategory?.id)) {
      showAlert('Choose a category', 'Select the category for this payment.');
      return;
    }
    const category = !isTransfer ? (categoryList.find(item => item.id === selectedCategory?.id)
      ?? categoryList[0] ?? DEFAULT_CATEGORIES[type][0]) : null;
    const transaction = {
      ...oldTransaction,
      id: oldTransaction?.id ?? Date.now(),
      title: note.trim() || (fundingGoal ? 'Deposit to ' + fundingGoal.title : isTransfer ? 'Transfer' : categoryLabel(category)),
      note: note.trim() || undefined,
      merchant: draftId ? drafts.find(item => item.id === draftId)?.merchant ?? oldTransaction?.merchant : oldTransaction?.merchant,
      date: date.toISOString(),
      amount: type === 'expense' ? -transAmount : transAmount,
      ...categoryAppearance(category, { type, subType: goalId != null ? 'goal_deposit' : undefined }),
      type,
      assetName: selectedAsset.name,
      assetId: selectedAsset.id,
      categoryId: isTransfer ? 'transfer' : category.id,
      subType: goalId != null ? 'goal_deposit' : destination ? 'internal' : undefined,
      goalId: goalId ?? undefined,
      goalName: fundingGoal?.title ?? oldTransaction?.goalName,
      source: draftId ? drafts.find(item => item.id === draftId)?.source ?? 'tng' : oldTransaction?.source,
      paymentDraftId: draftId ?? oldTransaction?.paymentDraftId,
      toAssetId: destination?.id,
      toAssetName: destination?.name,
      reimbursable: type === 'expense' && reimbursable ? true : undefined,
      reimbursementFor: type === 'income' && reimbursementFor != null ? reimbursementFor : undefined,
    };
    if (ruleDraft) {
      await saveSchedule(ruleDraft, transaction, transactionDate, transactionTime);
      return;
    }
    const issue = reimbursementIssue(transaction, transactions);
    if (issue) { showAlert('Check the reimbursement', issue); return; }
    const ledger = applyLedgerChange(assets, goals, oldTransaction, transaction);
    const updatedTransactions = oldTransaction
      ? transactions.map(t => t.id === editingId ? transaction : t)
      : [transaction, ...transactions];
    const rememberAccount = editingId == null && draftId == null && fundingGoalId == null;
    const learn = oldTransaction?.helperConcept && oldTransaction.type === type && category &&
      oldTransaction.categoryId !== category.id;
    const learnedCategories = learn && { ...categories, [type]: categories[type].map(c => {
      const words = (Array.isArray(c.helperConcepts) ? c.helperConcepts : []).filter(word => word !== oldTransaction.helperConcept);
      if (c.id === category.id) words.push(oldTransaction.helperConcept);
      return { ...c, helperConcepts: words };
    }) };

    savingTransaction.current = true;
    try {
      const saved = await persist({
        ...ledger,
        transactions: updatedTransactions,
        ...(learn && { categories: learnedCategories }),
        ...(rememberAccount ? { lastAsset: selectedAssetId } : {}),
      }, draftId, pair ? { outgoingId: pair.outgoing.id, incomingId: pair.incoming.id, transactionId: transaction.id } : null);
      if (saved === false && draftId) {
        setTransferMatches([]);
        setDrafts(await budgetStore.pendingDrafts());
        if (!quickPayment) {
          setModalVisible(false);
          setDraftId(null);
          setPaymentInboxVisible(true);
        }
        showAlert('Payment review changed', 'Check your inbox for the latest payment reviews.');
        return;
      }
      if (!saved) return;
      if (learn) setCategories(learnedCategories);
      if (rememberAccount) lastUsedAssetId.current = selectedAssetId;
      if (draftId) setDrafts(current => current.filter(draft => draft.id !== draftId && draft.id !== pair?.incoming.id));
      setAssets(ledger.assets);
      setTransactions(typeof saved === 'object' ? updatedTransactions.map(item => item.id === saved.id ? saved : item) : updatedTransactions);
      setGoals(ledger.goals);
    } finally {
      savingTransaction.current = false;
    }

    if (quickPayment) return;
    if (shouldClose) {
      setAmount(''); setNote(''); closeTransaction();
    } else {
      // Save & Continue: Clear specific fields, keep Date/Time/Category/Asset
      setAmount('');
      setNote('');
      clearEntryExtras();
      setEditingId(null); // Switch to 'add' mode for next one if we were editing (though typically this button is for adding)
      showAlert('Transaction saved', 'You can add another entry.');
    }
  };

  const openEditTransactionModal = (transaction) => {
    clearEntryExtras();
    setReimbursable(Boolean(transaction.reimbursable));
    setReimbursementFor(transaction.reimbursementFor ?? null);
    setDraftId(null);
    setFundingGoalId(null);
    setAmount(Math.abs(transaction.amount).toString());
    setNote(transaction.title ?? '');
    setType(transaction.type);
    setSelectedAssetId(transaction.assetId ?? null);
    setToAssetId(transaction.toAssetId ?? null);
    if (transaction.categoryId) {
      const catGroup = transaction.type === 'expense' ? categories.expense : categories.income;
      const foundCat = catGroup.find(c => c.id === transaction.categoryId);
      if (foundCat) setSelectedCategory(foundCat);
    }

    // Populate Date/Time
    const tDate = new Date(transaction.date);
    setTransactionDate(transactionDay(transaction.date));
    setTransactionTime(transaction.date.includes('T') ? tDate.toTimeString().slice(0, 5) : '12:00');

    setEditingId(transaction.id);
    setModalVisible(true);
  };

  const saveSchedule = async (draft, entry, day, time) => {
    const nextDate = new Date(day + 'T' + time + ':00');
    const previous = recurringRules.find(rule => rule.id === draft.id);
    // A schedule still waiting for an overdue payment can be edited without moving its date.
    const waiting = draft.autoRecord === false && previous?.nextDay === day;
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isFinite(nextDate.valueOf()) ||
      localDay(nextDate) !== day || (day < localDay(new Date()) && !waiting)) {
      showAlert('Choose the next due date', 'Use today or a future date and enter the time in HH:MM format.');
      return;
    }
    const rule = {
      id: previous?.id ?? Date.now(), type: entry.type, title: entry.title, amount: Math.abs(entry.amount),
      assetId: entry.assetId, toAssetId: entry.toAssetId, categoryId: entry.categoryId,
      frequency: draft.frequency, reminderDays: draft.reminderDays, nextDay: day, time,
      // Keep the original day of the month (the 31st) when the date came from the schedule or suggestion.
      startDay: draft.nextDay === day && draft.suggestedFrequency === draft.frequency && draft.startDay ? draft.startDay : day,
      ...(draft.merchant && { merchant: draft.merchant }),
      ...(draft.autoRecord === false && entry.type !== 'transfer' && { autoRecord: false }),
    };
    const updated = previous ? recurringRules.map(item => item.id === rule.id ? rule : item) : [...recurringRules, rule];
    savingTransaction.current = true;
    let saved = false;
    try {
      if (rule.reminderDays != null) await requestReminderPermission().catch(() => false);
      saved = await persist({ recurringRules: updated });
      if (saved) setRecurringRules(updated);
    } finally {
      savingTransaction.current = false;
    }
    if (saved) closeTransaction();
  };

  const removeSchedule = rule => showAlert('Delete this schedule?', 'Entries already recorded will stay in your ledger.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete schedule', style: 'destructive', onPress: async () => {
      if (savingTransaction.current) return;
      savingTransaction.current = true;
      try {
        const remaining = recurringRules.filter(item => item.id !== rule.id);
        if (await persist({ recurringRules: remaining })) setRecurringRules(remaining);
      } finally {
        savingTransaction.current = false;
      }
    } },
  ]);

  const remainingForRepayment = entry => repaymentBalance(entry, postedRepayments, reimbursements, editedEntry).available;
  const reimbursementExpenses = type === 'income' && modalVisible && !ruleDraft ? transactions
    .filter(entry => entry.type === 'expense' && entry.reimbursable &&
      entry.id !== editingId && (entry.id === reimbursementFor || remainingForRepayment(entry) > 0) &&
      (receivedMoneySource !== 'repayment' || (transactionDay(entry.date) <= transactionDate &&
        remainingForRepayment(entry) >= (calculateAmount(amount) || 0))))
    .sort((first, second) => new Date(second.date) - new Date(first.date)) : [];
  const selectedReimbursement = reimbursementExpenses.find(entry => entry.id === reimbursementFor);

  const accountMenu = account => showAlert(account.name, 'Manage this account', [
    { text: 'Edit account', onPress: () => openEditAsset(account) },
    ...(!account.archived ? [{ text: 'Adjust balance', onPress: () => openEditAsset(account, true) }] : []),
    {
      text: account.archived ? 'Unarchive account' : 'Archive account',
      onPress: async () => {
        if (savingTransaction.current) return;
        savingTransaction.current = true;
        try {
          const updated = assets.map(asset => asset.id === account.id ? { ...asset, archived: !account.archived } : asset);
          if (!await saveAssets(updated)) return;
          setAssets(updated);
          if (lastUsedAssetId.current === account.id && !account.archived) {
            lastUsedAssetId.current = updated.find(asset => !asset.archived)?.id ?? null;
          }
        } finally {
          savingTransaction.current = false;
        }
      },
    },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const openNewGoal = () => {
    setEditingGoalId(null);
    setNewGoalTitle('');
    setNewGoalTarget('');
    setNewGoalAppearance(goalAppearance({}));
    setNewGoalImage(null);
    setNewGoalDate(null);
    setNewGoalStartingBalance('');
    setGoalModalVisible(true);
  };

  const toggleGoalPin = async goal => {
    if (savingTransaction.current) return;
    savingTransaction.current = true;
    try {
      const updated = goals.map(item => item.id === goal.id ? { ...item, pinned: !item.pinned } : item);
      if (await saveGoals(updated)) setGoals(updated);
    } finally {
      savingTransaction.current = false;
    }
  };

  const goalMenu = goal => showAlert(goal.title, 'Manage this savings goal', [
    { text: 'Edit goal', onPress: () => openEditGoal(goal) },
    { text: goal.pinned ? 'Unpin goal' : 'Pin goal', onPress: () => toggleGoalPin(goal) },
    ...((goal.savedAmount ?? goal.saved_amount) === 0 ? [{
      text: 'Delete goal', style: 'destructive', onPress: () => showAlert('Delete this goal?', goal.title, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete goal', style: 'destructive', onPress: async () => {
          if (savingTransaction.current) return;
          savingTransaction.current = true;
          try {
            const updated = goals.filter(item => item.id !== goal.id);
            if (!await saveGoals(updated)) return;
            setGoals(updated);
            setCurrentPage('goals');
          } finally { savingTransaction.current = false; }
        } },
      ]),
    }] : []),
    { text: 'Cancel', style: 'cancel' },
  ]);

  const confirmDeleteTransaction = entry => showAlert('Delete this transaction?', 'The balances will be updated to remove this entry.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete transaction', style: 'destructive', onPress: () => handleDeleteTransaction(entry) },
  ]);

  const receiptMenu = entry => showAlert('Receipt options', '', [
    ...(canCopyTransaction(entry) ? [{ text: 'Copy transaction', onPress: () => openNewTransaction(entry) }] : []),
    { text: 'Delete transaction', style: 'destructive', onPress: () => confirmDeleteTransaction(entry) },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const exportToCSV = async () => {
    if (!transactions.length) {
      showAlert('No transactions to export', 'Your activity will appear in this export after you record an entry.');
      return;
    }
    try {
      const headers = ['Date', 'Time', 'Type', 'Category', 'Amount', 'From or account', 'To', 'Note'];
      const rows = transactions.map(entry => {
        const category = categories[entry.type]?.find(item => item.id === entry.categoryId);
        const typeLabel = { opening: 'Opening balance', adjustment: 'Balance adjustment', goal_deposit: 'Goal deposit' }[entry.subType] ?? entry.type;
        const time = entry.date.includes('T') ? new Date(entry.date).toTimeString().slice(0, 5) : '';
        return [transactionDay(entry.date), time, typeLabel, categoryLabel(category, entry.categoryId), entry.amount,
          entry.assetName, entry.toAssetName ?? entry.goalName, entry.title];
      });
      const uri = FileSystem.cacheDirectory + 'mybudget-transactions.csv';
      const csv = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
      await FileSystem.writeAsStringAsync(uri, csv, { encoding: 'utf8' });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Share transactions' });
      } else {
        showAlert('Sharing unavailable', 'This device cannot open the share sheet.');
      }
    } catch (error) {
      showAlert('Could not export transactions', error.message);
    }
  };

  const openInbox = () => {
    refreshCapture();
    setPaymentInboxVisible(true);
  };

  const recordActions = { openSwipe: openRecordSwipe, reduced, canCopy: canCopyTransaction,
    onCopy: openNewTransaction, onDelete: confirmDeleteTransaction };

  const renderSettingsScreen = () => (
    <BudgetSettings
      capture={captureStatus}
      captureError={captureError}
      aiCaptureError={aiCaptureError}
      onAiToggle={enabled => captureAction(() => tngCapture.setAiEnabled(enabled))}
      drafts={drafts}
      onToggle={(source, enabled) => captureAction(() => tngCapture.setEnabled(source, enabled))}
      onSettings={() => captureAction(() => tngCapture.openSettings())}
      onReplay={__DEV__ && captureStatus?.canReplay ? () => captureAction(() => tngCapture.replaySamples()) : undefined}
      onRefresh={refreshCapture}
      onScreenshots={tngCapture?.setScreenshotsEnabled ? toggleScreenshots : undefined}
      onReconnect={tngCapture?.reconnect ? () => { lastReconnect.current = 0; return captureAction(() => tngCapture.reconnect()); } : undefined}
      onBatterySettings={tngCapture?.openBatterySettings ? () => captureAction(() => tngCapture.openBatterySettings()) : undefined}
      onAppInfo={tngCapture?.openAppInfo ? () => captureAction(() => tngCapture.openAppInfo()) : undefined}
      onAutostart={tngCapture?.openAutostartSettings ? () => captureAction(() => tngCapture.openAutostartSettings()) : undefined}
      onNotifications={tngCapture?.openNotificationSettings ? () => captureAction(async () => {
        // Ask once in the app; if Android will not ask again, open this app's notification settings.
        if (await requestReminderPermission().catch(() => false)) await scheduleMonthlyReview().catch(() => {});
        else await tngCapture.openNotificationSettings();
      }) : undefined}
      helper={{ mode: aiMode, onMode: chooseAiMode, keySaved: aiKey.saved, keyEnding: aiKey.ending,
        onSaveKey: saveIlmuKey, onRemoveKey: removeIlmuKey,
        address: helperAddress, health: helperHealth, onTest: () => testHelper(), onSave: saveHelperAddress }}
      onInbox={openInbox}
      ownNames={ownNames} onOwnNames={saveOwnNames}
      onBackup={async () => {
        try {
          const stored = await budgetStore.read();
          const missingImages = await exportBudgetBackup({
            transactions: [], assets: [], goals: [], categories: DEFAULT_CATEGORIES,
            monthlyBudgets: {}, categoryBudgets: {}, recurringRules: [], lastAsset: null, ...stored,
          });
          if (missingImages) showAlert('Some goal pictures were unavailable', 'The backup file includes the goal records and any available pictures.');
        } catch (error) {
          showAlert('Could not export backup', error.message);
        }
      }}
      onRestore={restoreBackup}
      recoveryDate={recoveryDate} onRecover={recoverLedger}
      onExportCsv={exportToCSV}
      onImport={() => setImportPageVisible(true)}
      onSchedules={() => setCurrentPage('recurring')} scheduleNote={scheduleNote}
      update={{ version: appVersion, supported: updatesSupported, enabled: appUpdate.enabled, latest: appUpdate.latest,
        checking: appUpdate.checking, message: appUpdate.message, onToggle: toggleUpdateChecks,
        onCheck: () => runUpdateCheck(true), onDownload: downloadUpdate }}
    />
  );

  if (storageStatus !== 'ready') {
    return (
      <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: colors.paper }}>
        <Text style={{ color: colors.ink, fontSize: 18 }}>
          {storageStatus === 'loading' ? 'Opening your budget…' : storageStatus}
        </Text>
        {storageStatus !== 'loading' && (
          <>
            <TouchableOpacity onPress={() => { setStorageStatus('loading'); loadData(); }}>
              <Text style={[styles.linkText, { paddingVertical: 16 }]}>Try again</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={restoreBackup}>
              <Text style={[styles.linkText, { paddingVertical: 16 }]}>Restore from backup</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={{ flex: 1, paddingTop: androidTopInset }}
        edges={Platform.OS === 'android' ? ['left', 'right'] : ['top', 'left', 'right']}>
        {importPageVisible ? (
          <ImportTransactions assets={assets} categories={categories} transactions={transactions}
            defaultAccountId={defaultAccount?.id} initialFile={importPendingFile?.file} initialMessage={importPendingFile?.message}
            onImport={async entries => { const saved = await importBatch(entries); if (importPendingFile?.file) { setImportPageVisible(false); setImportPendingFile(null); } return saved; }}
            onBack={() => { setImportPageVisible(false); setImportPendingFile(null); }} />
        ) : <>
        <View style={{ flex: 1 }}>
          {(tabPage === 'home' || tabPage === 'budget' || tabPage === 'goals' || tabPage === 'goal_detail' || (tabPage === 'activity' && activityBack === 'home')) && (
            <View style={[styles.route, currentPage !== 'home' && styles.hiddenRoute]}>
              <BudgetHome
                month={currentMonth} spending={homeSpending} budget={monthlyBudget} allowance={allowance[0]} hasAccounts={hasAccounts}
                income={homeTotals.income} cashFlow={homeTotals.cashFlow}
                drafts={drafts.length} groups={homeGroups} categories={categories}
                reviews={reviews.filter(r => r.available && helperSession[r.period] !== r.stamp)} onReport={openReport}
                onMonth={() => setMonthModalVisible(true)}
                onBudget={() => setCurrentPage('budget')}
                onActivity={() => openActivity()}
                cards={cardNotices} onCard={account => { setActiveAssetId(account.id); setCurrentPage('asset_detail'); }}
                onInbox={openInbox} onRecord={() => openNewTransaction()}
                onTransaction={openReceipt} recordActions={recordActions}
                onGoals={() => setCurrentPage('goals')}
                onAddAccount={openNewAccount} onRestore={restoreBackup}
                update={appUpdate.enabled ? appUpdate.latest : null} onUpdate={downloadUpdate}
              />
            </View>
          )}
          {(tabPage === 'budget' || (tabPage === 'activity' && activityBack === 'budget')) && (
            <View style={[styles.route, currentPage !== 'budget' && styles.hiddenRoute]}>
              <BudgetPlan limits={categoryBudgets[monthKey] ?? {}} month={currentMonth} budget={monthlyBudget} allowance={allowance} transactions={homeTransactions} categories={categories}
                reimbursements={postedRepayments}
                onMonth={() => setMonthModalVisible(true)} onEdit={setBudgetEditor} onBack={() => setCurrentPage('home')}
                onCategory={category => openActivity({ from: 'budget', type: 'expense', category })}
                onOpen={openReceipt} recordActions={recordActions} />
            </View>
          )}
          {(tabPage === 'goals' || tabPage === 'goal_detail') && (
            <View style={[styles.route, currentPage !== 'goals' && styles.hiddenRoute]}>
              <SavingsGoals goals={posted.goals} onBack={() => setCurrentPage('home')}
                onGoal={goal => { setActiveGoalId(goal.id); setCurrentPage('goal_detail'); }}
                onNewGoal={openNewGoal} onPinGoal={toggleGoalPin} />
            </View>
          )}
          {(currentPage === 'stats' || (currentPage === 'activity' && activityBack === 'stats') ||
            (currentPage === 'transaction_detail' && receiptBack === 'activity' && activityBack === 'stats')) && (
            <View style={[styles.route, currentPage !== 'stats' && styles.hiddenRoute]}>
              <BudgetStats transactions={posted.transactions} categories={categories}
                onReport={openReport}
                period={statsRange} date={statsDate}
                onPeriod={setStatsRange} onDate={setStatsDate}
                onCategory={(type, category) => openActivity({ from: 'stats', period: statsRange, date: statsDate, type, category })}
                onPickPeriod={() => {
                  if (statsRange === 'monthly') setMonthModalVisible(true);
                  else { setCalendarCursor(new Date(statsDate)); setCalendarVisible(true); }
                }}
              />
            </View>
          )}
          {(currentPage === 'activity' || (currentPage === 'transaction_detail' && receiptBack === 'activity')) && (
            <View style={[styles.route, currentPage !== 'activity' && styles.hiddenRoute]}>
              <BudgetActivity transactions={transactions} accounts={assets} categories={categories}
                filters={activity} onChange={changes => setActivity(previous => ({ ...previous, ...changes }))}
                onMonth={() => setMonthModalVisible(true)} onBack={() => setCurrentPage(activityBack)}
                onAdd={activityBack === 'home' && hasAccounts ? () => openNewTransaction() : undefined}
                onOpen={openReceipt} recordActions={recordActions} />
            </View>
          )}
          {(tabPage === 'assets' || tabPage === 'asset_detail') && (
            <View style={[styles.route, currentPage !== 'assets' && styles.hiddenRoute]}>
              <BudgetAssets accounts={posted.assets} goals={posted.goals} transactions={posted.transactions} onAdd={openNewAccount}
                defaultAccountId={defaultAccount?.id} onDefault={changeDefault}
                onAddLiability={() => openNewAccount('liability')}
                onOpen={item => { setActiveAssetId(item.id); setCurrentPage('asset_detail'); }} />
            </View>
          )}
          {activeAsset && (currentPage === 'asset_detail' || (currentPage === 'transaction_detail' && receiptBack === 'asset_detail')) && (
            <View style={[styles.route, currentPage !== 'asset_detail' && styles.hiddenRoute]}>
              <AccountDetail account={posted.assets.find(asset => asset.id === activeAsset.id)} transactions={posted.transactions} categories={categories}
                onBack={() => setCurrentPage('assets')} onMenu={() => accountMenu(activeAsset)}
                onRecord={() => openNewTransaction(null, activeAsset.id)} onAdjust={() => openEditAsset(activeAsset, true)}
                onReceipt={openReceipt} recordActions={recordActions}>
                {!activeAsset.archived && (activeAsset.card || activeAsset.accountType === 'liability' || activeAsset.balance < 0) && (
                  <CardPaymentPanel account={activeAsset} payment={activeCardPayment} reminderIssue={reminderIssue}
                    onRecord={() => recordCardPayment(activeAsset, activeCardPayment.remaining)} onEdit={() => setCardEditorId(activeAsset.id)}
                    onReminderSettings={Platform.OS !== 'web' ? () => Linking.openSettings() : undefined} />
                )}
              </AccountDetail>
            </View>
          )}
          {activeGoal && (currentPage === 'goal_detail' || (currentPage === 'transaction_detail' && receiptBack === 'goal_detail')) && (
            <View style={[styles.route, currentPage !== 'goal_detail' && styles.hiddenRoute]}>
              <GoalDetail goal={posted.goals.find(goal => goal.id === activeGoal.id)} transactions={posted.transactions} categories={categories}
                onBack={() => setCurrentPage('goals')} onMenu={() => goalMenu(activeGoal)}
                onDeposit={() => openNewTransaction(null, null, activeGoal.id)} onReceipt={openReceipt} recordActions={recordActions} />
            </View>
          )}
          {currentPage === 'transaction_detail' && activeTransaction && (
            <Receipt key={activeTransaction.id} entry={activeTransaction} categories={categories}
              goalName={goals.find(goal => goal.id === activeTransaction.goalId)?.title ?? activeTransaction.goalName}
              originalExpense={originalExpense} repayments={linkedRepayments} reviewDay={reviewDay}
              netCost={netExpense(activeTransaction, postedRepayments.repaid)}
              onOpenRelated={entry => openReceipt(entry, receiptBack)}
              onAddRepayment={hasAccounts && activeTransaction.reimbursable && transactionDay(activeTransaction.date) <= reviewDay &&
                netExpense(activeTransaction, postedRepayments.repaid) > 0
                ? () => openRepayment(activeTransaction) : undefined}
              backLabel={{ activity: 'Records', budget: 'Budget', asset_detail: activeAsset?.name, goal_detail: activeGoal?.title }[receiptBack] ?? 'Home'}
              onBack={() => setCurrentPage(receiptBack)} onMenu={() => receiptMenu(activeTransaction)}
              onEdit={activeTransaction.subType !== 'adjustment' ? () => openEditTransactionModal(activeTransaction) : undefined} />
          )}
          {currentPage === 'settings' && renderSettingsScreen()}
          {viewingRecurring && (
            <ScheduledTransactions rules={recurringRules} assets={assets} reminderIssue={reminderIssue}
              suggestions={subscriptions} onSuggestion={openSchedule} onIgnore={ignoreSubscription}
              onRecord={rule => openNewTransaction(rule)} onSkip={skipSchedule}
              onBack={() => setCurrentPage('settings')} onAdd={() => openSchedule()} onEdit={openSchedule}
              onDelete={removeSchedule} onReminderSettings={Platform.OS !== 'web' ? () => Linking.openSettings() : undefined} />
          )}
        </View>

        {/* Footer Navigation */}
        <BudgetNavigation
          page={tabPage === 'activity' ? activityBack : tabPage}
          onNavigate={page => { Keyboard.dismiss(); if (page === 'helper') setHelper('compose'); else setCurrentPage(page); }}
          inset={insets.bottom}
        />

        {/* --- Modals --- */}
        {helper && !importPageVisible && <FinanceHelper assets={assets} categories={categories} transactions={transactions}
          monthlyBudgets={monthlyBudgets} categoryBudgets={categoryBudgets} defaultAccountId={defaultAccount?.id} categoryRules={categoryRules}
          initialLanguage={helperSession.language} onLanguage={language => rememberHelper({ language })}
          initialReport={helper === 'compose' ? undefined : helper} onClose={() => setHelper(null)}
          onInterpret={(message, history) => interpretMessage(message, history, assets, categories)}
          onExtract={extractTransactions}
          onImportFile={({ name, uri, mimeType, size, message }) => { setImportPendingFile({ file: { name, uri, mimeType, size }, message }); setImportPageVisible(true); }}
          onSave={rows => helperBatch(rows.map(r => ({ ...r })), null)} onUndo={ids => helperBatch(null, ids)}
          onSaveImport={importBatch}
          onEdit={entry => { setHelper(null); openEditTransactionModal(entry); }} />}
        {editedCard && (
          <CardPaymentSheet account={editedCard} transactions={transactions} today={reviewDay} onClose={() => setCardEditorId(null)}
            onSave={card => saveCard(editedCard.id, card)} onRemove={() => saveCard(editedCard.id, null)} />
        )}
        {assetModalVisible && (
          <PocketSheet compact title={adjustingAsset ? 'Adjust balance' : editingAssetId != null ? 'Edit account' : 'New account'}
            onClose={closeAccountSheet}
            footer={() => (
              <View style={styles.modalButtons}>
                <TouchableOpacity accessibilityRole="button" style={[styles.modalButton, styles.cancelButton]} onPress={closeAccountSheet}>
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" style={[styles.modalButton, styles.saveButton]} onPress={handleAddAsset}>
                  <Text style={styles.saveButtonText}>Save</Text>
                </TouchableOpacity>
              </View>
            )}>
            <ScrollView style={styles.scrollingForm} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              {editingAssetId == null && (
                <View style={styles.accountTypes}>
                  {[['asset', 'Asset'], ['liability', 'Liability']].map(([id, label]) => (
                    <TouchableOpacity key={id} accessibilityRole="button" accessibilityState={{ selected: id === newAccountType }}
                      onPress={() => setNewAccountType(id)}
                      style={[styles.accountType, id === newAccountType && styles.accountTypeSelected]}>
                      <Text style={[styles.accountTypeLabel, id === newAccountType && styles.accountTypeLabelSelected]}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              {!adjustingAsset && (
                <>
                  <Text style={styles.inputLabel}>Account name</Text>
                  <TextInput accessibilityLabel="Account name" style={styles.input} value={newAssetName}
                    onChangeText={setNewAssetName} returnKeyType="done" />
                </>
              )}
              {(editingAssetId == null || adjustingAsset) && (
                <>
                  <Text style={styles.inputLabel}>{adjustingAsset ? 'New recorded balance (RM)' :
                    newAccountType === 'liability' ? 'Amount owed (RM, optional)' : 'Opening balance (RM, optional)'}</Text>
                  <TextInput accessibilityLabel={adjustingAsset ? 'New recorded balance' : newAccountType === 'liability' ? 'Amount owed' : 'Opening balance'}
                    style={[styles.input, pocketLayout.figures]}
                    placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="numeric"
                    value={newAssetBalance} onChangeText={setNewAssetBalance} returnKeyType="done" />
                  {adjustingAsset && newAccountType === 'liability' && (
                    <Text style={styles.inputLabel}>Use a negative balance for money owed.</Text>
                  )}
                </>
              )}
              {!adjustingAsset && (
                <>
                  <Text style={styles.inputLabel}>Account icon and color</Text>
                  <IconPicker appearance={selectedAccountAppearance} suggestedIcons={accountIconKeys}
                    onChange={choice => setAccountOverrides(previous => ({ ...previous, ...choice }))} />
                </>
              )}
              {adjustingAsset && (
                <>
                  <Text style={styles.inputLabel}>Adjustment date</Text>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Choose adjustment date, ' + transactionDate} style={styles.input}
                    onPress={() => { Keyboard.dismiss(); setCalendarCursor(new Date(transactionDate + 'T12:00:00')); setCalendarVisible(true); }}>
                    <Text style={styles.linkText}>{transactionDate}</Text>
                  </TouchableOpacity>
                </>
              )}

            </ScrollView>
          </PocketSheet>
        )}

        <Modal animationType={reduced ? 'none' : 'slide'} transparent visible={goalModalVisible} onRequestClose={closeGoal}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalContainerCenter}>
            <View style={styles.modalContentCenter}>
              <Text accessibilityRole="header" style={styles.modalTitle}>{editingGoalId != null ? 'Edit savings goal' : 'New savings goal'}</Text>
              <ScrollView ref={goalFormScroll} style={styles.scrollingForm} contentContainerStyle={styles.form}
                keyboardShouldPersistTaps="handled" onContentSizeChange={() => {
                  if (!revealGoalCover.current) return;
                  revealGoalCover.current = false;
                  goalFormScroll.current?.scrollToEnd({ animated: !reduced });
                }}>
                <Text style={styles.inputLabel}>Goal name</Text>
                <TextInput accessibilityLabel="Goal name" style={styles.input} placeholder="e.g. New laptop" placeholderTextColor={colors.muted} value={newGoalTitle} onChangeText={setNewGoalTitle} />
                <Text style={styles.inputLabel}>Target amount (RM)</Text>
                <TextInput accessibilityLabel="Target amount" style={[styles.input, pocketLayout.figures]} placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="numeric" value={newGoalTarget} onChangeText={setNewGoalTarget} />

                <Text style={styles.inputLabel}>Target date (optional)</Text>
                <View style={styles.goalDateRow}>
                  <TextAction icon="calendar" label={newGoalDate
                    ? new Date(newGoalDate + 'T12:00:00').toLocaleDateString('en-MY', { dateStyle: 'medium' })
                    : 'Choose a date'} onPress={() => {
                      Keyboard.dismiss();
                      setCalendarCursor(newGoalDate ? new Date(newGoalDate + 'T12:00:00') : new Date());
                      setGoalDateVisible(true);
                    }} />
                  {newGoalDate && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear target date"
                    onPress={() => setNewGoalDate(null)} style={styles.clearGoalOption}><PocketIcon name="close" size={18} /></TouchableOpacity>}
                </View>
                {editingGoalId == null && (
                  <>
                    <Text style={styles.inputLabel}>Starting balance (RM, optional)</Text>
                    <TextInput accessibilityLabel="Starting balance" style={[styles.input, pocketLayout.figures]}
                      placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="decimal-pad"
                      value={newGoalStartingBalance} onChangeText={setNewGoalStartingBalance} />
                  </>
                )}

                <Text style={styles.inputLabel}>Goal icon</Text>
                <View style={[styles.goalChoices, styles.goalIconGrid]}>
                  {[...new Set([...goalIconKeys, newGoalAppearance.iconKey])].map(iconKey => {
                    const active = newGoalAppearance.iconKey === iconKey;
                    return (
                      <TouchableOpacity key={iconKey} accessibilityRole="button" accessibilityLabel={iconCatalog[iconKey][0]}
                        accessibilityState={{ selected: active }}
                        onPress={() => setNewGoalAppearance(previous => ({ ...previous, iconKey }))}
                        style={[styles.goalIconTile, { backgroundColor: goalSwatch.fill }, active && styles.goalChoiceSelected]}>
                        <IdentityIcon iconKey={iconKey} color={goalSwatch.ink} />
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.inputLabel}>Goal colour</Text>
                <View style={styles.goalChoices}>
                  {goalColors.map(([name, colorKey]) => (
                    <TouchableOpacity key={name} accessibilityRole="button" accessibilityLabel={name}
                      accessibilityState={{ selected: newGoalAppearance.colorKey === colorKey }}
                      onPress={() => setNewGoalAppearance(previous => ({ ...previous, colorKey }))}
                      style={[styles.swatch, { backgroundColor: colors.swatches[colorKey].fill },
                        newGoalAppearance.colorKey === colorKey && styles.goalChoiceSelected]}>
                      <Text style={styles.swatchLabel}>{name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.inputLabel}>Cover photo (optional)</Text>
                <Text style={styles.goalHelper}>A cover photo replaces the icon on your goal card.</Text>
                {newGoalImage ? (
                  <View style={styles.goalCoverRow}>
                    <Image accessibilityLabel="Cover photo preview" source={{ uri: newGoalImage.uri }} style={styles.goalCover} resizeMode="cover" />
                    <View style={styles.goalCoverActions}>
                      <TextAction icon="edit" label="Re-crop / Change" onPress={pickImage} />
                      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remove cover photo"
                        onPress={() => setNewGoalImage(null)} style={styles.clearGoalOption}><PocketIcon name="close" size={18} /></TouchableOpacity>
                    </View>
                  </View>
                ) : <TextAction label="Choose a square cover" onPress={pickImage} />}
              </ScrollView>
              <View style={styles.modalButtons}>
                <TouchableOpacity accessibilityRole="button" style={[styles.modalButton, styles.cancelButton]} onPress={closeGoal}><Text style={styles.cancelButtonText}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" style={[styles.modalButton, styles.saveButton]} onPress={handleAddGoal}><Text style={styles.saveButtonText}>Save goal</Text></TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
        {goalDateVisible && (
          <DatePicker title="Choose target date" date={newGoalDate} cursor={calendarCursor} onMonth={setCalendarCursor}
            onSelect={date => { setNewGoalDate(date); setGoalDateVisible(false); }} onClose={() => setGoalDateVisible(false)} />
        )}

        {paymentInboxVisible && (
          <PaymentInbox drafts={inboxDrafts} busy={draftBusy} suggest={draftSuggestion} duplicateOf={draftDuplicate}
            onSame={linkDuplicate} matches={transferMatches} onMatch={reviewTransferMatch}
            onReview={reviewDraft} onDecline={draft => resolveDraft(draft, false)} onAccept={draft => resolveDraft(draft, true)}
            onSentMoneyUse={(draft, use) => setDraftUses(current => ({ ...current, [draft.id]: use }))}
            onClose={() => { if (!resolvingDraft.current) setPaymentInboxVisible(false); }} />
        )}

        {modalVisible && !assetModalVisible && (
          <TransactionEntry
            amount={amount} setAmount={setAmount} note={note} setNote={setNote} type={type} onType={setType}
            assets={entryAccounts} onAddAccount={openNewAccount} selectedAssetId={selectedAssetId} onAsset={setSelectedAssetId}
            onAddDestinationAccount={() => openNewAccount('asset', true)}
            toAssetId={toAssetId} onDestination={setToAssetId}
            categories={categories[type] ?? []} category={selectedCategory} onCategory={setSelectedCategory}
            onNewCategory={() => { Keyboard.dismiss(); setCategoryModalVisible(true); }}
            date={transactionDate} time={transactionTime} onTime={setTransactionTime}
            onDate={() => {
              Keyboard.dismiss();
              const date = new Date(transactionDate + 'T12:00:00');
              setCalendarCursor(Number.isNaN(date.valueOf()) ? new Date() : date);
              setCalendarVisible(true);
            }}
            editing={editingId != null} draft={draftId != null ? paymentSources[activePaymentDraft?.source ?? 'tng'] : null}
            draftType={activePaymentDraft?.type}
            receivedMoneySource={receivedMoneySource} onReceivedMoneySource={chooseReceivedMoneySource}
            sentMoneyUse={sentMoneyUse} onSentMoneyUse={chooseSentMoneyUse}
            pairedTransfer={Boolean(pairedTransfer)} matchIssue={matchIssue}
            goalDeposit={editingGoalDeposit} goalName={goals.find(goal => goal.id === (fundingGoalId ?? editedEntry?.goalId))?.title}
            split={reimbursable} onSplit={setReimbursable}
            linkedExpense={selectedReimbursement && (selectedReimbursement.title || 'Expense')}
            onLinkExpense={reimbursementExpenses.length ? () => { Keyboard.dismiss(); setReimbursementPicker(true); } : undefined}
            schedule={ruleDraft} onScheduleChange={setRuleDraft}
            onSave={handleSaveTransaction} onClose={closeTransaction}
          />
        )}
        {reimbursementPicker && (
          <FilterPicker title="Link repayment to expense" selected={reimbursementFor}
            options={[...(receivedMoneySource === 'repayment' ? [] : [{ id: null, label: 'No linked expense' }]), ...reimbursementExpenses.map(entry => ({
              id: entry.id,
              label: (entry.title || 'Expense') + ' · ' + dateLabel(transactionDay(entry.date)) + ' · ' + money(remainingForRepayment(entry)) + ' left',
            }))]} onClose={() => setReimbursementPicker(false)}
            onSelect={id => { setReimbursementFor(id); setReimbursementPicker(false); }} />
        )}
        {categoryModalVisible && (
          <NewCategory name={newCatName} appearance={newCatAppearance} onName={setNewCatName}
            onAppearance={choice => setNewCatAppearance(previous => ({ ...previous, ...choice }))}
            onSave={handleAddCategory} onClose={() => setCategoryModalVisible(false)} />
        )}
        {calendarVisible && (
          <DatePicker date={!modalVisible && !assetModalVisible && currentPage === 'stats' ? localDay(statsDate) : transactionDate}
            cursor={calendarCursor} onMonth={setCalendarCursor}
            onSelect={date => {
              if (!modalVisible && !assetModalVisible && currentPage === 'stats') setStatsDate(new Date(date + 'T12:00:00'));
              else {
                const account = assetModalVisible && adjustingAsset && assets.find(asset => asset.id === editingAssetId);
                if (account && newAssetBalance === String(accountClosingBalance(account, transactions, transactionDate))) {
                  setNewAssetBalance(String(accountClosingBalance(account, transactions, date)));
                }
                setTransactionDate(date);
              }
              setCalendarVisible(false);
            }}
            onClose={() => setCalendarVisible(false)} />
        )}
        {monthModalVisible && (
          <MonthPicker month={currentPage === 'stats' ? statsDate : currentPage === 'activity' ? activity.date : currentMonth} onClose={() => setMonthModalVisible(false)}
            onSelect={month => {
              if (currentPage === 'stats') setStatsDate(month);
              else if (currentPage === 'activity') setActivity(previous => ({ ...previous, date: month, day: 'all', period: 'monthly' }));
              else setCurrentMonth(month);
              setMonthModalVisible(false);
            }} />
        )}
        {budgetEditor && (
          <BudgetLimit categories={categories.expense} limits={categoryBudgets[monthKey] ?? {}} editor={budgetEditor} budget={monthlyBudget}
            onClose={() => setBudgetEditor(null)} onSave={async (amount, limits) => {
              if (savingTransaction.current) return;
              savingTransaction.current = true;
              try {
                const budgets = { ...monthlyBudgets, [monthKey]: cents(amount) };
                if (budgets[monthKey] <= 0) delete budgets[monthKey];
                const allocations = { ...categoryBudgets, [monthKey]: limits };
                if (!Object.keys(limits).length) delete allocations[monthKey];
                if (!await persist({ monthlyBudgets: budgets, categoryBudgets: allocations })) return;
                setCategoryBudgets(allocations);
                setMonthlyBudgets(budgets);
                setBudgetEditor(null);
                // Budget alerts and the monthly review need notifications; ask when a budget is first set.
                if (Object.keys(limits).length || budgets[monthKey] > 0) {
                  requestReminderPermission().then(granted => granted && scheduleMonthlyReview()).catch(() => {});
                }
              } finally {
                savingTransaction.current = false;
              }
            }} />
        )}

        <CustomAlert reduced={reduced} visible={alertVisible} title={alertConfig.title} message={alertConfig.message}
          buttons={alertConfig.buttons} onClose={() => setAlertVisible(false)} />
        </>}
      </SafeAreaView>
    </View>
  );
}

const useStyles = themedStyles(colors => ({
  route: { flex: 1 },
  hiddenRoute: { display: 'none' },
  container: { flex: 1, backgroundColor: colors.paper },

  linkText: { color: colors.action, fontSize: 14 },
  inputLabel: { color: colors.muted, fontSize: 14, marginBottom: 4, marginTop: 5 },
  input: { backgroundColor: colors.field, color: colors.ink, borderRadius: 12, padding: 16, fontSize: 18, borderWidth: 1, borderColor: colors.line },
  scrollingForm: { flexGrow: 0, flexShrink: 1 },
  accountTypes: { flexDirection: 'row', gap: 4, padding: 4, marginBottom: 6, borderRadius: 14, backgroundColor: colors.segment },
  accountType: { flex: 1, minHeight: 44, paddingHorizontal: 5, justifyContent: 'center', alignItems: 'center', borderRadius: 10 },
  accountTypeSelected: { backgroundColor: colors.raised },
  accountTypeLabel: { color: colors.muted, fontWeight: '700', fontSize: 14 },
  accountTypeLabelSelected: { color: colors.action },

  modalContainerCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.overlay },
  form: { paddingBottom: 8 },
  goalChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  goalIconGrid: { justifyContent: 'space-between' },
  goalDateRow: { flexDirection: 'row', alignItems: 'center', columnGap: 12 },
  goalIconTile: { width: '22%', minWidth: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
    borderColor: 'transparent', borderRadius: 12 },
  goalChoiceSelected: { borderColor: colors.action },
  goalHelper: { color: colors.muted, fontSize: 13, marginBottom: 6 },
  goalCoverRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  goalCover: { width: 80, aspectRatio: 1, borderRadius: 10 },
  goalCoverActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flexShrink: 1 },
  clearGoalOption: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: 10, backgroundColor: colors.field },
  swatch: { minWidth: 48, minHeight: 48, paddingHorizontal: 8, justifyContent: 'center', borderWidth: 2,
    borderColor: 'transparent', borderRadius: 8 },
  swatchLabel: { color: colors.ink, fontSize: 14 },
  modalContentCenter: { width: '92%', maxWidth: 420, maxHeight: '92%', backgroundColor: colors.surface, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: colors.line },
  modalTitle: { color: colors.ink, fontSize: 23, fontWeight: 'bold', marginBottom: 8 },
  modalButtons: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  modalButton: { flex: 1, minHeight: 48, paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  cancelButton: { backgroundColor: colors.blush, marginRight: 10 },
  saveButton: { backgroundColor: colors.action, marginLeft: 10 },
  cancelButtonText: { color: colors.ink, fontWeight: '600', fontSize: 16 },
  saveButtonText: { color: colors.onFill, fontWeight: 'bold', fontSize: 16 },
}));
