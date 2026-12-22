import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { cardReminders, tracksPayment } from './budget-cards';
import { upcomingReminders } from './budget-recurring';

const channel = 'recurring-budget';
const scheduleTitle = 'Scheduled transaction';
const prefixes = ['budget-recurring:', 'budget-card:'];
let loading;
let scheduled = Promise.resolve();

async function notifications() {
  if (!['android', 'ios'].includes(Platform.OS) || !requireOptionalNativeModule('ExpoNotificationScheduler')) {
    return null;
  }
  loading ??= import('expo-notifications').then(async api => {
    if (Platform.OS === 'android') {
      await api.setNotificationChannelAsync(channel, { name: 'Scheduled transactions and card payments', importance: api.AndroidImportance.DEFAULT });
    }
    api.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
      }),
    });
    return api;
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}

export async function requestReminderPermission() {
  const api = await notifications();
  if (!api) return false;
  const existing = await api.getPermissionsAsync();
  if (existing.granted) return true;
  return existing.canAskAgain && (await api.requestPermissionsAsync()).granted;
}

export function syncBudgetReminders(rules, assets, transactions) {
  const wanted = rules.some(rule => rule.reminderDays != null) ||
    assets.some(asset => tracksPayment(asset) && asset.card.reminderDays != null);
  const result = scheduled.then(async () => {
    const api = await notifications();
    if (!api) return wanted ? 'unavailable' : true;
    const planned = new Map([...upcomingReminders(rules, assets), ...cardReminders(assets, transactions)].map(reminder => [reminder.identifier, reminder]));
    for (const request of await api.getAllScheduledNotificationsAsync()) {
      if (!prefixes.some(prefix => request.identifier.startsWith(prefix))) continue;
      const reminder = planned.get(request.identifier);
      if (reminder && reminder.body === request.content.body && (reminder.title ?? scheduleTitle) === request.content.title && reminder.date.getTime() === request.content.data?.timestamp) {
        planned.delete(request.identifier);
      } else {
        await api.cancelScheduledNotificationAsync(request.identifier);
      }
    }
    if (!(await api.getPermissionsAsync()).granted) return !wanted;
    for (const { identifier, title = scheduleTitle, body, date, route } of planned.values()) {
      if (date <= new Date()) continue;
      await api.scheduleNotificationAsync({
        identifier,
        content: { title, body, data: { timestamp: date.getTime(), ...(route && { route }) } },
        trigger: { type: api.SchedulableTriggerInputTypes.DATE, date, channelId: channel },
      });
    }
    return true;
  });
  scheduled = result.catch(() => {});
  return result;
}

const alertChannel = 'budget-alerts';
const reviewChannel = 'monthly-review';
const reviewId = 'monthly-review';

// Shows a budget alert now. Does nothing if notifications are off. Alerts with the same `id`
// replace each other, so a category shows one alert at a time.
export async function notifyBudget({ id, title, body }) {
  const api = await notifications();
  if (!api || !(await api.getPermissionsAsync()).granted) return false;
  if (Platform.OS === 'android') {
    await api.setNotificationChannelAsync(alertChannel, { name: 'Budget alerts', importance: api.AndroidImportance.DEFAULT });
  }
  await api.scheduleNotificationAsync({ identifier: id, content: { title, body, data: { route: 'budget' } },
    trigger: Platform.OS === 'android' ? { channelId: alertChannel } : null });
  return true;
}

// On the 1st of each month at 9:00, a notification says last month's review is ready.
export async function scheduleMonthlyReview() {
  const api = await notifications();
  if (!api || !(await api.getPermissionsAsync()).granted) return false;
  const existing = await api.getAllScheduledNotificationsAsync();
  if (existing.some(request => request.identifier === reviewId)) return true;
  if (Platform.OS === 'android') {
    await api.setNotificationChannelAsync(reviewChannel, { name: 'Monthly review', importance: api.AndroidImportance.DEFAULT });
  }
  await api.scheduleNotificationAsync({
    identifier: reviewId,
    content: { title: 'Your monthly review is ready', body: 'See where last month’s money went and how each budget did.', data: { route: 'review-monthly' } },
    trigger: { type: api.SchedulableTriggerInputTypes.MONTHLY, day: 1, hour: 9, minute: 0, channelId: reviewChannel },
  });
  return true;
}

// Calls `open(route)` when a budget alert or the monthly review notification is tapped,
// including the tap that started the app. Returns a function that stops listening.
export function onNotificationRoute(open) {
  let subscription = null;
  let active = true;
  notifications().then(api => {
    if (!api || !active) return;
    const handle = response => {
      const route = response?.notification?.request?.content?.data?.route;
      if (typeof route === 'string') open(route);
    };
    const last = api.getLastNotificationResponse?.();
    if (last) { handle(last); api.clearLastNotificationResponse?.(); }
    subscription = api.addNotificationResponseReceivedListener(handle);
  }).catch(() => {});
  return () => { active = false; subscription?.remove(); };
}
