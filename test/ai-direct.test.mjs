import test from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_AI_LIMIT, checkAi, classifyNotice, configureAi, interpretMessage, remainingToday } from '../lib/ilmu-client.js';
import { ILMU_CHAT_URL, ILMU_MODELS_URL } from '../lib/ai-core.js';
import { aiImageSize } from '../lib/ai-image.js';
import { localDay } from '../lib/budget-store.js';

const memoryUsage = (initial = null) => {
  let saved = initial;
  return { read: async () => saved, write: async value => { saved = value; }, get: () => saved };
};
const ilmuReply = content => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
const catalog = { expense: [{ id: 'food', name: 'Food' }], income: [{ id: 'salary', name: 'Salary' }] };
const accounts = [{ id: 1, name: 'Cash' }];

function withFetch(t, impl) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => { calls.push({ url, options }); return impl(url, options); };
  t.after(() => { globalThis.fetch = real; configureAi({ mode: 'helper' }); });
  return calls;
}

test('Direct mode calls ILMU with the stored key and never the helper', async t => {
  const usage = memoryUsage();
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage });
  const calls = withFetch(t, () => ilmuReply({ kind: 'clarify', language: 'en', question: 'Which wallet?' }));
  const result = await interpretMessage('kopi 5', [], accounts, catalog);
  assert.deepEqual(result, { kind: 'clarify', language: 'en', question: 'Which wallet?' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ILMU_CHAT_URL);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer synthetic-ilmu-key-0000');
  const sent = JSON.parse(calls[0].options.body);
  assert.equal(sent.messages[0].role, 'system');
  assert.equal(JSON.parse(sent.messages[1].content).message, 'kopi 5');
  assert.equal(usage.get().count, 1);
});

test('Direct mode without a key explains where to add one and sends nothing', async t => {
  configureAi({ mode: 'direct', getKey: async () => null, usage: memoryUsage() });
  const calls = withFetch(t, () => { throw new Error('should not be called'); });
  await assert.rejects(interpretMessage('kopi 5', [], accounts, catalog), /Add your ILMU key in Settings/);
  assert.equal(calls.length, 0);
  assert.equal((await checkAi()).ok, false);
});

test('the daily cap stops requests once reached and resets on a new day', async t => {
  const usage = memoryUsage({ day: localDay(new Date()), count: DAILY_AI_LIMIT });
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage });
  const calls = withFetch(t, () => ilmuReply({ type: 'ignore' }));
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), /Daily AI limit reached/);
  assert.equal(calls.length, 0);
  assert.equal(await remainingToday(), 0);

  await usage.write({ day: '2000-01-01', count: DAILY_AI_LIMIT });
  assert.equal(await remainingToday(), DAILY_AI_LIMIT);
  assert.deepEqual(await classifyNotice('Paid RM8.00 to cafe'), { type: 'ignore' });
  assert.equal(usage.get().count, 1);
});

test('Direct mode keeps the server-side safety checks', async t => {
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage: memoryUsage() });
  // An amount that is not in the alert must be ignored, exactly as the helper does.
  withFetch(t, () => ilmuReply({ type: 'expense', amountSen: 99900 }));
  assert.deepEqual(await classifyNotice('Paid RM8.00 to cafe'), { type: 'ignore' });
});

test('ILMU errors and network failures become clear messages', async t => {
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage: memoryUsage() });
  let reply = () => new Response('{}', { status: 402 });
  withFetch(t, (...args) => reply(...args));
  await assert.rejects(interpretMessage('kopi 5', [], accounts, catalog), /insufficient credit/);
  reply = () => { throw new TypeError('Network request failed'); };
  await assert.rejects(interpretMessage('kopi 5', [], accounts, catalog), /Could not reach ILMU/);
});

test('testing the connection checks the key without spending credit', async t => {
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage: memoryUsage() });
  let status = 200;
  const calls = withFetch(t, () => new Response('{"data":[]}', { status }));
  const ok = await checkAi();
  assert.equal(ok.ok, true);
  assert.match(ok.message, new RegExp(`${DAILY_AI_LIMIT} of ${DAILY_AI_LIMIT}`));
  assert.equal(calls[0].url, ILMU_MODELS_URL);
  status = 401;
  assert.match((await checkAi()).message, /rejected this key/);
});

test('large photos are scaled to 2000 px on the longest side', () => {
  assert.deepEqual(aiImageSize(3000, 4000), { width: 1500, height: 2000 });
  assert.deepEqual(aiImageSize(4032, 1816), { width: 2000, height: 901 });
  assert.equal(aiImageSize(1080, 2000), null);
  assert.equal(aiImageSize(800, 600), null);
  assert.equal(aiImageSize(undefined, 600), null);
});

test('an unusable answer for one alert is told apart from ILMU being unreachable', async t => {
  configureAi({ mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000', usage: memoryUsage() });
  let reply = () => ilmuReply({ type: 'maybe', amountSen: 800 });
  withFetch(t, (...args) => reply(...args));
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), error => error.unusable === true);
  reply = () => new Response('not json', { status: 200 });
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), error => error.unusable === true);
  reply = () => new Response('{}', { status: 402 });
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), error => !error.unusable && /insufficient credit/.test(error.message));
  reply = () => { throw new TypeError('Network request failed'); };
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), error => !error.unusable && /Could not reach ILMU/.test(error.message));
  configureAi({ mode: 'direct', getKey: async () => null });
  await assert.rejects(classifyNotice('Paid RM8.00 to cafe'), error => !error.unusable && /Add your ILMU key/.test(error.message));
});
