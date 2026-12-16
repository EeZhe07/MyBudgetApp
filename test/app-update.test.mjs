import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECK_EVERY, RELEASES_URL, checkForUpdate, isNewer, parseVersion, releaseApk } from '../lib/app-update.js';

const download = 'https://github.com/EeZhe07/MyBudgetApp/releases/download/v1.2.0/MyBudget-v1.2.0.apk';
const release = (patch = {}) => ({
  tag_name: 'v1.2.0', draft: false, prerelease: false, published_at: '2026-12-20T10:00:00Z',
  assets: [
    { name: 'MyBudget-v1.2.0.apk.sha256', browser_download_url: download + '.sha256', size: 90 },
    { name: 'MyBudget-v1.2.0.apk', browser_download_url: download, size: 80_000_000 },
  ],
  ...patch,
});
const memory = (value = null) => ({ value, read: async function () { return this.value; }, write: async function (v) { this.value = v; } });
const reply = (status, body) => async (url, options) => {
  reply.calls.push({ url, options });
  return { status, ok: status >= 200 && status < 300, json: async () => body };
};
reply.calls = [];

test('versions compare part by part, with or without a v', () => {
  assert.deepEqual(parseVersion('v1.10.0'), [1, 10, 0]);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion('1.2.0-beta'), null);
  assert.ok(isNewer('1.10.0', '1.9.9'));
  assert.ok(isNewer('v2.0.0', '1.99.99'));
  assert.ok(!isNewer('1.2.0', '1.2.0'));
  assert.ok(!isNewer('1.1.9', '1.2.0'));
  assert.ok(!isNewer('nonsense', '1.0.0'));
});

test('a release offers its APK, not the checksum, and only from this repository', () => {
  assert.deepEqual(releaseApk(release()), { version: '1.2.0', url: download, size: 80_000_000, publishedAt: '2026-12-20T10:00:00Z' });
  assert.equal(releaseApk(release({ draft: true })), null);
  assert.equal(releaseApk(release({ prerelease: true })), null);
  assert.equal(releaseApk(release({ tag_name: 'nightly' })), null);
  assert.equal(releaseApk(release({ assets: [] })), null);
  assert.equal(releaseApk(release({ assets: [{ name: 'x.apk', browser_download_url: 'https://example.com/x.apk' }] })), null);
});

test('a newer release is offered and the answer is kept for a day', async () => {
  reply.calls = [];
  const storage = memory();
  const now = Date.UTC(2026, 11, 21);
  const first = await checkForUpdate({ currentVersion: '1.1.0', storage, fetchImpl: reply(200, release()), now });
  assert.equal(first.latest.version, '1.2.0');
  assert.equal(first.latest.url, download);
  assert.equal(reply.calls.length, 1);
  assert.equal(reply.calls[0].url, RELEASES_URL);

  const later = await checkForUpdate({ currentVersion: '1.1.0', storage, fetchImpl: reply(500), now: now + CHECK_EVERY - 1 });
  assert.equal(later.latest.url, download);
  assert.equal(later.checkedAt, now);
  assert.equal(reply.calls.length, 1, 'no network within the day');

  // After installing the update, the same saved answer is no longer offered.
  const updated = await checkForUpdate({ currentVersion: '1.2.0', storage, fetchImpl: reply(500), now: now + 1000 });
  assert.equal(updated.latest, null);
});

test('after a day, or when asked, GitHub is asked again', async () => {
  reply.calls = [];
  const now = Date.UTC(2026, 11, 21);
  const storage = memory({ checkedAt: now - CHECK_EVERY, latest: null });
  await checkForUpdate({ currentVersion: '1.1.0', storage, fetchImpl: reply(200, release()), now });
  assert.equal(reply.calls.length, 1);
  await checkForUpdate({ currentVersion: '1.1.0', storage, fetchImpl: reply(200, release()), now: now + 5, force: true });
  assert.equal(reply.calls.length, 2);
  // A saved time in the future (clock changed) does not suppress checks.
  await checkForUpdate({ currentVersion: '1.1.0', storage: memory({ checkedAt: now + CHECK_EVERY, latest: null }), fetchImpl: reply(200, release()), now });
  assert.equal(reply.calls.length, 3);
});

test('no release yet, the same version, and GitHub errors', async () => {
  const now = Date.UTC(2026, 11, 21);
  assert.equal((await checkForUpdate({ currentVersion: '1.1.0', storage: memory(), fetchImpl: reply(404), now })).latest, null);
  assert.equal((await checkForUpdate({ currentVersion: '1.2.0', storage: memory(), fetchImpl: reply(200, release()), now })).latest, null);
  const storage = memory();
  await assert.rejects(checkForUpdate({ currentVersion: '1.1.0', storage, fetchImpl: reply(403), now }), /GitHub answered 403/);
  assert.equal(storage.value, null, 'a failed check is not remembered');
  await assert.rejects(checkForUpdate({ currentVersion: 'unknown', storage, fetchImpl: reply(200, release()), now }), /Unknown app version/);
});

test('a tampered saved answer cannot point the download elsewhere', async () => {
  const now = Date.UTC(2026, 11, 21);
  const storage = memory({ checkedAt: now, latest: { release: release({ assets: [{ name: 'a.apk', browser_download_url: 'https://evil.example/a.apk' }] }) } });
  const result = await checkForUpdate({ currentVersion: '1.0.0', storage, fetchImpl: reply(500), now: now + 1 });
  assert.equal(result.latest, null);
});
