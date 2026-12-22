import { accountClosingBalance, cents, formatMoney, localDay, transactionDay } from './budget-store.js';

// Credit-card due dates. An account can carry
//   card: { statementDay, dueDay, reminderDays, statement?: { day, amount } }
// where `statement` is the amount from the bank's statement, typed in when the records differ.
// Everything else is worked out from the ledger, so nothing here can go out of date.

export const HOME_NOTICE_DAYS = 7;

const pad = value => String(value).padStart(2, '0');
// Day 31 means the last day of a shorter month. `month` can run past 11 or below 0.
function dayOfMonth(year, month, day) {
  const last = new Date(year, month + 1, 0);
  return `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(Math.min(day, last.getDate()))}`;
}
const parts = day => [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1];
const daysUntil = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / 86400000);

// The last statement day that has ended. On the day itself there may still be purchases to come.
export function lastStatementDay(statementDay, today) {
  const [year, month] = parts(today);
  const day = dayOfMonth(year, month, statementDay);
  return day < today ? day : dayOfMonth(year, month - 1, statementDay);
}

// The first due day after the statement. In a short month both can land on its last day (statement 30,
// due 31 in February), and then the payment is due a month later.
export function paymentDay(card, statement) {
  const [year, month] = parts(statement);
  const due = dayOfMonth(year, month, card.dueDay);
  return card.dueDay > card.statementDay && due > statement ? due : dayOfMonth(year, month + 1, card.dueDay);
}

const nextStatement = (card, statement) => {
  const [year, month] = parts(statement);
  return dayOfMonth(year, month + 1, card.statementDay);
};

export const tracksPayment = account => Boolean(account?.card) && !account.archived;

// What is left to pay on the latest statement. `amount` and `remaining` are null when the account was
// added after that statement and its amount has not been entered.
export function cardPayment(account, transactions, today) {
  const { card } = account;
  const statement = lastStatementDay(card.statementDay, today);
  const due = paymentDay(card, statement);
  const calculated = account.openingDate && account.openingDate > statement ? null
    : Math.max(0, cents(-accountClosingBalance(account, transactions, statement)));
  const corrected = card.statement?.day === statement;
  const amount = corrected ? card.statement.amount : calculated;
  let paid = 0;
  for (const entry of transactions) {
    // Only money moved to the card counts. A refund lowers the balance but may not count as a payment.
    if (entry.subType !== 'internal' || entry.toAssetId !== account.id) continue;
    const day = transactionDay(entry.date);
    if (day > statement && day <= today) paid = cents(paid + Math.abs(entry.amount));
  }
  return { statement, due, calculated, corrected, amount, paid,
    remaining: amount == null ? null : Math.max(0, cents(amount - paid)),
    daysLeft: daysUntil(due, today), nextStatement: nextStatement(card, statement) };
}

const shortDay = day => new Date(day + 'T12:00:00').toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });

export function dueText({ due, daysLeft }) {
  if (daysLeft < 0) return 'was due ' + shortDay(due);
  return daysLeft === 0 ? 'due today' : daysLeft === 1 ? 'due tomorrow' : 'due ' + shortDay(due);
}

// Cards to show on Home: something is left to pay, and it is due within a week or late.
export function cardsDue(accounts, transactions, today) {
  return accounts.filter(tracksPayment).map(account => ({ account, ...cardPayment(account, transactions, today) }))
    .filter(item => item.remaining !== 0 && item.daysLeft <= Math.max(HOME_NOTICE_DAYS, item.account.card.reminderDays ?? 0) &&
      // Without an amount we only know the date, so any payment since the statement ends the notice.
      (item.remaining != null || !item.paid))
    .sort((a, b) => a.due.localeCompare(b.due));
}

// The account a card was last paid from, so "Record payment" starts with the right one.
export function lastPaidFrom(cardId, transactions, accounts) {
  const usable = new Set(accounts.filter(account => !account.archived && account.id !== cardId).map(account => account.id));
  let latest = null;
  for (const entry of transactions) {
    if (entry.subType !== 'internal' || entry.toAssetId !== cardId || !usable.has(entry.assetId)) continue;
    if (!latest || transactionDay(entry.date) > transactionDay(latest.date)) latest = entry;
  }
  return latest?.assetId ?? null;
}

// Reminders at 9:00 for the current statement and the next two. The later ones have no amount yet:
// they are replaced once the app is opened after that statement.
export function cardReminders(accounts, transactions, now = new Date()) {
  const today = localDay(now);
  const reminders = [];
  for (const account of accounts) {
    if (!tracksPayment(account) || account.card.reminderDays == null) continue;
    const { card } = account;
    const current = cardPayment(account, transactions, today);
    let statement = current.statement;
    let planned = null;
    for (let index = 0; index < 3; index++) {
      const due = paymentDay(card, statement);
      const date = new Date(due + 'T09:00:00');
      date.setDate(date.getDate() - card.reminderDays);
      const settled = index === 0 && (current.remaining === 0 || (current.remaining == null && current.paid > 0));
      // After a short month two statements can share a due date. One reminder is enough, and the first
      // is the one that knows the amount.
      if (date > now && !settled && due !== planned) {
        planned = due;
        const amount = index === 0 && current.remaining != null ? formatMoney(current.remaining) + ' is' : 'Your payment is';
        reminders.push({ identifier: 'budget-card:' + account.id + ':' + due + ':' + card.reminderDays, date,
          title: account.name, body: amount + ' due ' + new Date(due + 'T12:00:00').toLocaleDateString('en-MY', { dateStyle: 'medium' }) + '.',
          route: 'account:' + account.id });
      }
      statement = nextStatement(card, statement);
    }
  }
  return reminders.sort((a, b) => a.date - b.date);
}
