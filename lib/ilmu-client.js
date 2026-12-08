import { localDay } from './budget-store';

export async function classifyNotice(evidence) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 65000);
  try {
    const response = await fetch('http://127.0.0.1:4319/classify-notice', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ evidence }),
    });
    if (!response.ok) throw new Error('Bank alert classification unavailable');
    return await response.json();
  } finally { clearTimeout(timer); }
}

export async function extractTransactions({ imageBase64, mimeType, userMessage }) {
  let response;
  if (typeof imageBase64 !== 'string' || imageBase64.length > 6_000_000) {
    throw new Error('This image is too large. Choose a smaller image.');
  }
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 65000);
  try {
    response = await fetch('http://127.0.0.1:4319/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
      body: JSON.stringify({ imageBase64, mimeType, userMessage }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read the transactions in this image.');
    return result;
  } catch (error) {
    if (!response && error?.name === 'AbortError') throw new Error('Image review timed out. Try again.');
    if (!response) throw new Error('AI connection unavailable. Connect the phone to the computer running the helper and try again.');
    throw error;
  } finally { clearTimeout(timeout); }
}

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
