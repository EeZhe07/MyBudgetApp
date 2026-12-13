import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withHelperWriteLock } from '../lib/helper-write.js';

test('receipt import releases the close lock after a successful save', async () => {
  const lock = { current: false };
  const result = await withHelperWriteLock(lock, async () => {
    assert.equal(lock.current, true);
    return ['saved'];
  });
  assert.deepEqual(result, ['saved']);
  assert.equal(lock.current, false);
});

test('receipt import releases the close lock when saving fails', async () => {
  const lock = { current: false };
  await assert.rejects(withHelperWriteLock(lock, async () => {
    assert.equal(lock.current, true);
    throw new Error('storage failed');
  }), /storage failed/);
  assert.equal(lock.current, false);
});
