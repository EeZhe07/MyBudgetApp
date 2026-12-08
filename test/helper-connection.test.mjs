import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { DEFAULT_HELPER_URL, checkAi, configureAi, interpretMessage, normalizeHelperUrl, offlineMessage, setHelperUrl, getHelperUrl }
  from '../lib/ilmu-client.js';

test('helper address accepts https and the USB loopback, rejects plain http elsewhere', () => {
  assert.equal(normalizeHelperUrl(''), DEFAULT_HELPER_URL);
  assert.equal(normalizeHelperUrl('  http://127.0.0.1:4319/ '), 'http://127.0.0.1:4319');
  assert.equal(normalizeHelperUrl('http://localhost:5000'), 'http://localhost:5000');
  assert.equal(normalizeHelperUrl('https://helper.example.com/api/'), 'https://helper.example.com/api');
  assert.equal(normalizeHelperUrl('http://192.168.1.5:4319'), null);
  assert.equal(normalizeHelperUrl('ftp://example.com'), null);
  assert.equal(normalizeHelperUrl('example.com'), null);
  assert.equal(normalizeHelperUrl('https://exa mple.com'), null);
});

test('an invalid saved address falls back to the USB helper', () => {
  setHelperUrl('http://10.0.0.2');
  assert.equal(getHelperUrl(), DEFAULT_HELPER_URL);
  setHelperUrl(DEFAULT_HELPER_URL);
});

test('offline messages explain how to start the USB helper', () => {
  assert.match(offlineMessage(DEFAULT_HELPER_URL), /npm run helper/);
  assert.match(offlineMessage(DEFAULT_HELPER_URL), /adb reverse tcp:4319 tcp:4319/);
  assert.match(offlineMessage('https://helper.example.com'), /helper\.example\.com/);
});

test('requests go to the configured address and report offline clearly', async t => {
  const realFetch = globalThis.fetch;
  configureAi({ mode: 'helper' });
  t.after(() => { globalThis.fetch = realFetch; setHelperUrl(DEFAULT_HELPER_URL); });
  const urls = [];
  globalThis.fetch = async url => { urls.push(url); throw new TypeError('Network request failed'); };
  setHelperUrl('https://helper.example.com');
  await assert.rejects(interpretMessage('kopi 5', [], [], { expense: [], income: [] }), /could not reach https:\/\/helper\.example\.com/i);
  const health = await checkAi();
  assert.equal(health.ok, false);
  assert.deepEqual(urls, ['https://helper.example.com/interpret', 'https://helper.example.com/health']);

  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  assert.deepEqual(await checkAi(), { ok: true, message: 'Connected to the AI helper.' });
});

test('backend answers the health check without calling ILMU', async t => {
  const previous = { key: process.env.ILMU_API_KEY, listen: process.env.ILMU_NO_LISTEN };
  process.env.ILMU_API_KEY = 'synthetic-test-key';
  process.env.ILMU_NO_LISTEN = '1';
  t.after(() => { process.env.ILMU_API_KEY = previous.key; process.env.ILMU_NO_LISTEN = previous.listen; });
  const { handleRequest } = await import('../backend/server.mjs?health');
  const call = (method, host) => new Promise(resolve => {
    const req = Object.assign(Readable.from([]), { method, url: '/health', headers: { host } });
    const res = { writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } };
    handleRequest(req, res);
  });
  assert.deepEqual(await call('GET', '127.0.0.1:4319'), { status: 200, body: { ok: true } });
  assert.equal((await call('GET', 'evil.example:4319')).status, 403);
  assert.equal((await call('POST', '127.0.0.1:4319')).status, 404);
});
