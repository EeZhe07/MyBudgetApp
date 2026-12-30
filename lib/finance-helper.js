import { categoryAppearance } from './budget-icons.js';
import { periodBounds } from './budget-insights.js';
import { cents, formatMoney, localDay, netExpense, reimbursementTotals, transactionDay } from './budget-store.js';

export function helperText(language, en, ms, zh) {
  return language === 'zh' ? zh : language === 'ms' ? ms : en;
}

const shortDate = (day, language, options) => new Date(day + 'T12:00:00')
  .toLocaleDateString(helperText(language, 'en-MY', 'ms-MY', 'zh-CN'), options);

export function helperDay(day, language, now = new Date()) {
  if (day === localDay(now)) return helperText(language, 'Today', 'Hari ini', '今天');
  if (day === localDay(shiftDay(now, -1))) return helperText(language, 'Yesterday', 'Semalam', '昨天');
  return shortDate(day, language, { weekday: 'short', day: 'numeric', month: 'short' });
}

// A report's range, '2026-11-01 – 2026-11-18', the way a person writes it: 1 – 18 Nov.
export function helperRange(range, language) {
  const [from, until] = range.split(' – ');
  const date = { day: 'numeric', month: 'short' };
  if (from === until) return shortDate(from, language, date);
  const sameMonth = language !== 'zh' && from.slice(0, 7) === until.slice(0, 7);
  return (sameMonth ? String(Number(from.slice(8))) : shortDate(from, language, date)) + ' – ' + shortDate(until, language, date);
}

const normalize = value => String(value ?? '').trim().toLowerCase();
const cleanName = value => normalize(value).replace(/['’\s.-]/g, '');
const conceptAliases = new Map([
  ...['kopi', 'coffee', '咖啡'].map(word => [word, 'coffee']),
  ...['breakfast', 'sarapan', '早餐'].map(word => [word, 'breakfast']),
  ...['lunch', '午餐', 'makan tengah hari'].map(word => [word, 'lunch']),
  ...['dinner', '晚餐', 'makan malam'].map(word => [word, 'dinner']),
]);

// A strict single-item grammar keeps common entries available without the relay.
export function shorthandIntent(input, { categories, now = new Date() }) {
  const match = input.trim().match(/^(breakfast|sarapan|早餐|lunch|午餐|makan tengah hari|dinner|晚餐|makan malam|coffee|kopi|咖啡)\s*(?:rm\s*)?(\d+(?:\.\d{1,2})?)\s*(?:块|元|ringgit)?\s*(?:(?:[,，]\s*|\s+(?:guna\s+|pakai\s+)?)([^,，;；\d]{1,45}))?\s*[,，]?$/iu);
  if (!match) return null;
  const [, title, amount, account] = match;
  // "and parking" is the start of a second entry, not a wallet.
  if (/^(?:(?:and|dan|plus)\b|[&+和跟])/i.test(account ?? '')) return null;
  const concept = conceptAliases.get(normalize(title));
  const language = /[\u3400-\u9fff]/.test(title) ? 'zh' : ['kopi', 'sarapan', 'makan tengah hari', 'makan malam'].includes(normalize(title)) ? 'ms' : 'en';
  const category = categories.expense.find(cat => [normalize(cat.name), normalize(cat.id)].includes(concept)) ??
    categories.expense.find(cat => cat.id === 'food');
  return { kind: 'record', language, entries: [{ type: 'expense', title, amount: Number(amount), concept,
    accountId: account?.trim() || null, categoryId: category?.id, date: localDay(now) }] };
}

function resolveAccount(id, assets) {
  if (id == null) return null;
  const exact = assets.find(account => String(account.id) === String(id));
  if (exact) return exact;
  const sameName = assets.filter(account => cleanName(account.name) === cleanName(id));
  if (sameName.length === 1) return sameName[0];
  const tng = /^(tng|touchngo|touchandgo)(ewallet|wallet)?$/;
  const wallets = assets.filter(account => tng.test(cleanName(account.name)));
  return tng.test(cleanName(id)) && wallets.length === 1 ? wallets[0] : null;
}

// Prepare the entire message before the ledger writes any of its entries.
export function prepareHelperEntries(intent, { assets, categories, defaultAccountId, categoryRules = {}, now = new Date() }) {
  const tr = (...words) => helperText(intent?.language, ...words);
  const invalid = () => { throw new Error(tr('Please include a description and a positive RM amount.',
    'Sertakan keterangan dan jumlah RM yang positif.', '请输入说明和正数金额（RM）。')); };
  if (!Array.isArray(intent?.entries) || !intent.entries.length || intent.entries.length > 25) invalid();
  const active = assets.filter(account => !account.archived);
  const rows = [];
  for (const [index, item] of intent.entries.entries()) {
    if (!item || !['expense', 'income', 'transfer'].includes(item.type) || typeof item.title !== 'string' ||
        !item.title.trim() || typeof item.amount !== 'number' || !(item.amount > 0) ||
        !Number.isSafeInteger(Math.round(item.amount * 100)) || Math.abs(cents(item.amount) - item.amount) > 0.0000001 ||
        cents(item.amount) <= 0) invalid();
    const day = item.date ?? localDay(now);
    const date = new Date(day + 'T12:00:00');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || localDay(date) !== day) {
      throw new Error(tr('Please specify a valid date.', 'Sila berikan tarikh yang sah.', '请输入有效日期。'));
    }
    const transfer = item.type === 'transfer';
    // Expenses and income may use the configured default. A transfer must have
    // a source explicitly identified by the user or the model.
    const sourceId = transfer && item.accountId == null ? null : item.accountId ?? defaultAccountId;
    const source = resolveAccount(sourceId, active);
    const dest = transfer ? resolveAccount(item.toAccountId, active) : null;
    const name = normalize(item.concept || item.title).slice(0, 100);
    const concept = conceptAliases.get(name) ?? name;
    const choices = categories[item.type] ?? [];
    const findCategory = id => choices.find(cat => String(cat.id) === String(id));
    const category = findCategory(item.chosenCategoryId) ?? findCategory(categoryRules[item.type + ':' + concept]) ??
      findCategory(item.categoryId) ?? choices.find(cat => normalize(cat.name) === normalize(item.categoryId));
    const known = {
      type: item.type, amount: item.type === 'expense' ? -item.amount : item.amount, title: item.title.trim(),
      date: day === localDay(now) ? now.toISOString() : date.toISOString(),
      ...categoryAppearance(category, { type: item.type }), categoryId: transfer ? 'transfer' : category?.id,
    };
    // Along with the question, what is already known, so the entry can be shown with its gap.
    const ask = (field, question, options) => ({ index, field, question, choices: options, draft: { ...known,
      ...(field !== 'accountId' && { assetName: source?.name }), ...(dest && field !== 'toAccountId' && { toAssetName: dest.name }) } });
    if (!source || (transfer && dest && source.id === dest.id)) {
      const options = active.filter(account => !dest || account.id !== dest.id);
      if (!options.length) throw new Error(tr('Add an eligible account in Assets first.', 'Tambah akaun di Aset dahulu.', '请先在资产中添加可用账户。'));
      return ask('accountId', item.type === 'income' ? tr('Into which account?', 'Masuk akaun mana?', '存入哪个账户？')
        : tr('From which account?', 'Dari akaun mana?', '从哪个账户扣款？'), options);
    }
    if (transfer && !dest) {
      const options = active.filter(account => account.id !== source.id);
      if (!options.length) throw new Error(tr('A transfer needs two active accounts.', 'Pindahan memerlukan dua akaun aktif.', '转账需要两个可用账户。'));
      return ask('toAccountId', tr('To which account?', 'Ke akaun mana?', '转到哪个账户？'), options);
    }
    if (!transfer && !category) {
      if (!choices.length) throw new Error(tr('Add a category first.', 'Tambah kategori dahulu.', '请先添加类别。'));
      return ask('chosenCategoryId', tr('Which category?', 'Kategori mana?', '属于哪个类别？'), choices);
    }
    rows.push({
      ...known, note: known.title, assetId: source.id, assetName: source.name,
      ...(transfer ? { subType: 'internal', toAssetId: dest.id, toAssetName: dest.name } : { helperConcept: concept }),
    });
  }
  return { rows };
}

// What a short message will record, to show while it is being typed. Null when the AI has to read it.
export function draftEntry(input, context) {
  const intent = shorthandIntent(input, context);
  if (!intent) return null;
  try {
    const { rows, draft } = prepareHelperEntries(intent, context);
    return { language: intent.language, row: rows?.[0] ?? draft };
  } catch { return null; }
}

// The two periods in a comparison, and how a sentence calls the earlier one.
const periodWords = {
  month: [['This month so far', 'Bulan ini setakat ini', '本月至今'], ['Same days last month', 'Hari yang sama bulan lepas', '上月同期'],
    ['the same days last month', 'hari yang sama bulan lepas', '上月同期']],
  week: [['This week so far', 'Minggu ini setakat ini', '本周至今'], ['Same days last week', 'Hari yang sama minggu lepas', '上周同期'],
    ['the same days last week', 'hari yang sama minggu lepas', '上周同期']],
  last_month: [['Last month', 'Bulan lepas', '上个月'], ['The month before', 'Bulan sebelumnya', '再前一个月'],
    ['the month before', 'bulan sebelumnya', '再前一个月']],
  last_week: [['Last week', 'Minggu lepas', '上周'], ['The week before', 'Minggu sebelumnya', '再前一周'],
    ['the week before', 'minggu sebelumnya', '再前一周']],
};

function shiftDay(day, offset) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset);
}

function reportBounds(period, now) {
  const monthly = period.endsWith('month');
  const kind = monthly ? 'monthly' : 'weekly';
  const finished = period.startsWith('last_');
  const [currentStart] = periodBounds(kind, now);
  const [start, next] = periodBounds(kind, finished ? shiftDay(currentStart, -1) : now);
  const [previous] = periodBounds(kind, shiftDay(start, -1));
  const end = finished ? next : shiftDay(now, 1);
  const days = Math.round((Date.parse(localDay(end)) - Date.parse(localDay(start))) / 86400000);
  const previousEnd = finished ? start : new Date(Math.min(start, shiftDay(previous, days)));
  return { monthly, finished, start, next, end, previous, previousEnd, days };
}

const diningCategory = /\b(food(?:\s*(?:&|and)\s*drinks?)?|dining|restaurants?|eating out|meals?|coffee|cafe|makan(?:an)?|sarapan|minuman|kopi|delivery|takeaway)\b|餐饮|餐飲|外食|外卖|外賣|咖啡|早餐|午餐|晚餐/i;
const groceries = /grocer|supermarket|barang dapur|runcit|杂货|雜貨|超市/i;

export function spendingReview({ transactions, categories, monthlyBudgets = {}, categoryBudgets = {}, period = 'month', topic = 'overview', language = 'en', now = new Date() }) {
  const tr = (...words) => helperText(language, ...words);
  const safePeriod = ['month', 'week', 'last_month', 'last_week'].includes(period) ? period : 'month';
  const bounds = reportBounds(safePeriod, now);
  const { monthly, finished, start, end, next, previous, previousEnd, days } = bounds;
  const title = monthly ? tr('Monthly spending', 'Perbelanjaan bulanan', '每月支出') : tr('Weekly spending', 'Perbelanjaan mingguan', '每周支出');
  const names = new Map(categories.expense.map(category => [category.id, category.name]));
  // Match periodTotals: linked repayments through today reduce their original
  // expenses, even when the repayment happened after the report period ended.
  // Future entries must not affect a report generated today.
  const today = localDay(now);
  const recorded = transactions.filter(entry => transactionDay(entry.date) <= today);
  const { repaid } = reimbursementTotals(recorded);
  const lastDay = localDay(shiftDay(end, -1));
  const range = (from, until) => {
    const a = localDay(from), b = localDay(until);
    const byCategory = new Map(), byId = new Map(), records = [];
    let total = 0;
    for (const item of recorded) {
      if (item.type !== 'expense') continue;
      const day = transactionDay(item.date);
      if (day < a || day >= b) continue;
      const category = names.get(item.categoryId) || String(item.categoryId ?? '');
      if (topic === 'dining' && (groceries.test(category) || !diningCategory.test(category))) continue;
      const amount = netExpense(item, repaid);
      if (!amount) continue;
      records.push(item);
      total = cents(total + amount);
      byCategory.set(category, cents((byCategory.get(category) ?? 0) + amount));
      byId.set(item.categoryId, cents((byId.get(item.categoryId) ?? 0) + amount));
    }
    return { records, total, byCategory, byId };
  };
  const current = range(start, end), before = range(previous, previousEnd);
  const label = topic === 'dining' ? tr('Eating out', 'Makan di luar', '外食') : title;
  // How each category did against its budget, the furthest over first. Spending is matched by
  // category id, so two categories with the same name keep their own totals.
  const limits = monthly && topic !== 'dining' ? categoryBudgets[localDay(start).slice(0, 7)] ?? {} : {};
  const budgets = categories.expense.filter(category => limits[category.id] > 0).map(category => {
    const spent = current.byId.get(category.id) ?? 0;
    return { id: category.id, name: names.get(category.id) || category.id, limit: limits[category.id], spent, left: cents(limits[category.id] - spent) };
  }).sort((a, b) => b.spent / b.limit - a.spent / a.limit);
  const result = { title: label, range: localDay(start) + ' – ' + lastDay, records: current.records };
  if (!current.records.length && !before.records.length) {
    const headline = tr('No matching expenses in either period.', 'Tiada perbelanjaan sepadan dalam kedua-dua tempoh.', '两个时段都没有符合条件的支出。');
    return { ...result, headline, compared: [], rises: [], notes: [], summary: headline, suggestion: '', budgets };
  }
  const change = cents(current.total - before.total);
  const currentMoney = formatMoney(current.total), previousMoney = formatMoney(before.total);
  const lines = [tr(`${currentMoney} across ${current.records.length} payments. The comparable prior period was ${previousMoney}.`,
    `${currentMoney} dalam ${current.records.length} bayaran. Tempoh perbandingan sebelumnya berjumlah ${previousMoney}.`,
    `共 ${current.records.length} 笔，合计 ${currentMoney}；上个可比时段为 ${previousMoney}。`)];
  const ranked = [...current.byCategory].sort((a,b) => b[1] - a[1]);
  const increases = ranked.map(([name, value]) => [name, cents(value - (before.byCategory.get(name) ?? 0))]).sort((a,b) => b[1] - a[1]);
  const [driver, rise] = increases[0] ?? [];
  // The same findings in pieces, for a reply that shows them instead of reading them out.
  const [currentName, beforeName, beforeWords] = periodWords[safePeriod].map(words => tr(...words));
  const gap = formatMoney(Math.abs(change)), count = current.records.length;
  const headline = !before.total ? tr(`You spent ${currentMoney} in ${count} ${count === 1 ? 'payment' : 'payments'}. There is nothing earlier to compare it with.`,
    `Anda belanja ${currentMoney} dalam ${count} bayaran. Tiada rekod terdahulu untuk dibandingkan.`,
    `共 ${count} 笔，合计 ${currentMoney}。之前没有可比较的记录。`)
    : change > 0 ? tr(`You spent ${gap} more than ${beforeWords}.`, `Belanja anda ${gap} lebih daripada ${beforeWords}.`, `比${beforeWords}多花了 ${gap}。`)
      : change < 0 ? tr(`You spent ${gap} less than ${beforeWords}.`, `Belanja anda ${gap} kurang daripada ${beforeWords}.`, `比${beforeWords}少花了 ${gap}。`)
        : tr(`You spent the same as ${beforeWords}.`, `Belanja anda sama dengan ${beforeWords}.`, `与${beforeWords}一样。`);
  const compared = before.total ? [{ label: currentName, amount: current.total }, { label: beforeName, amount: before.total }] : [];
  // Eating out is one subject already, so naming its categories again adds nothing.
  const rises = change > 0 && before.total && topic !== 'dining'
    ? increases.filter(([, amount]) => amount > 0).slice(0, 3).map(([name, amount]) => ({ name, amount })) : [];
  const notes = [];
  const note = text => { lines.push(text); notes.push(text); };
  if (change > 0 && rise > 0) lines.push(tr(`Spending rose ${formatMoney(change)}. The largest increase was ${driver}, up ${formatMoney(rise)}.`,
    `Belanja naik ${formatMoney(change)}. Kenaikan terbesar ialah ${driver}, sebanyak ${formatMoney(rise)}.`,
    `支出增加 ${formatMoney(change)}，增幅最大的是「${driver}」，增加 ${formatMoney(rise)}。`));
  if (change < 0) lines.push(tr(`You spent ${formatMoney(-change)} less.`, `Belanja berkurang ${formatMoney(-change)}.`, `支出减少 ${formatMoney(-change)}。`));
  let suggestion = '';
  if (monthly && topic !== 'dining') {
    const over = budgets.filter(item => item.left < 0);
    if (budgets.length) {
      lines.push(over.length
        ? tr(`${over.length} of ${budgets.length} category budgets went over, most of all ${over[0].name} (${formatMoney(-over[0].left)} over).`,
          `${over.length} daripada ${budgets.length} bajet kategori terlebih, paling banyak ${over[0].name} (lebih ${formatMoney(-over[0].left)}).`,
          `${budgets.length} 个分类预算中有 ${over.length} 个超支，最多的是「${over[0].name}」（超出 ${formatMoney(-over[0].left)}）。`)
        : tr(`All ${budgets.length} category budgets ${finished ? 'stayed' : 'are'} within their limits.`,
          `Semua ${budgets.length} bajet kategori dalam had.`,
          `全部 ${budgets.length} 个分类预算都在限额内。`));
    }
    const budget = monthlyBudgets[localDay(start).slice(0, 7)];
    if (budget > 0) {
      const left = cents(budget - current.total);
      note(left < 0 ? tr(`${formatMoney(-left)} over your ${formatMoney(budget)} budget.`, `Melebihi bajet ${formatMoney(budget)} sebanyak ${formatMoney(-left)}.`, `超出 ${formatMoney(budget)} 的预算 ${formatMoney(-left)}。`)
        : tr(`${formatMoney(left)} of the monthly budget ${finished ? 'was unused' : 'remains'}.`, `Baki bajet bulan ini ialah ${formatMoney(left)}.`, `本月预算余额为 ${formatMoney(left)}。`));
      const monthDays = shiftDay(next, -1).getDate(), remainingDays = monthDays - days;
      if (!finished && remainingDays > 0 && left > 0) {
        if (current.total / days * monthDays > budget) note(tr('At this pace you may exceed your budget.', 'Pada kadar ini anda mungkin melebihi bajet.', '按当前速度，月底可能会超出预算。'));
        const daily = formatMoney(Math.floor(left * 100 / remainingDays) / 100);
        suggestion = tr(`From tomorrow, aim for up to ${daily} per day to finish within budget.`, `Mulai esok, hadkan kepada ${daily} sehari supaya kekal dalam bajet.`, `从明天起，每天控制在 ${daily} 以内即可守住预算。`);
      }
    }
  }
  if (!suggestion && ranked.length) {
    const [name, value] = ranked[0];
    const payments = current.records.filter(row => (names.get(row.categoryId) || String(row.categoryId ?? '')) === name).length;
    const average = formatMoney(value / payments);
    suggestion = payments === 1 ? tr(`${name} was one payment of ${average}. Decide whether you need it again next time.`,
      `${name} ialah satu bayaran sebanyak ${average}. Fikirkan sama ada anda memerlukannya lagi.`,
      `「${name}」只有一笔 ${average} 的支出。想想下次是否还需要。`) : tr(`Review the ${payments} payments in ${name}, averaging ${average} each. Start with any optional purchase you could reduce next time.`,
      `Semak ${payments} bayaran dalam ${name}, purata ${average} setiap satu. Mulakan dengan pembelian pilihan yang boleh dikurangkan.`,
      `回顾「${name}」的 ${payments} 笔支出，平均每笔 ${average}。可以先找出下次能够减少的非必要消费。`);
  }
  return { ...result, headline, compared, rises, notes, summary: lines.join(' '), suggestion, budgets };
}
