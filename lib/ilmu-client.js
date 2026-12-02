import { localDay } from './budget-store';

export async function interpretMessage(message, history, assets, categories) {
  const list = rows => rows.map(({ id, name }) => ({ id, name }));
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 65000);
  let response;
  try {
    response = await fetch('http://127.0.0.1:4319/interpret', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
      body: JSON.stringify({ message, history: (history ?? []).slice(-4), today: localDay(new Date()),
        accounts: list(assets.filter(a => !a.archived)),
        categories: { expense: list(categories.expense), income: list(categories.income) } }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The helper could not understand this message.');
    return result;
  } catch (error) {
    if (!response) throw new Error('AI connection unavailable. Connect the phone to the computer running the helper and try again.');
    throw error;
  } finally { clearTimeout(timeout); }
}
