import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_MODEL, ILMU_CHAT_URL, noticeInstructions, parseIlmuResponse } from '../lib/ai-core.js';
import { DAILY_AI_LIMIT, classifyNotice, configureAi } from '../lib/ilmu-client.js';

const kotlin = name => readFileSync(new URL(`../modules/tng-capture/android/src/main/java/expo/modules/tngcapture/${name}`, import.meta.url), 'utf8');
const classifier = kotlin('AiClassifier.kt');
const constant = name => new RegExp(`const val ${name} = (?:"""([\\s\\S]*?)"""|"([^"]*)"|(\\d+))`).exec(classifier + kotlin('AiBackground.kt'))?.slice(1).find(v => v !== undefined);

test('the background reader asks ILMU exactly what the app asks', () => {
  assert.equal(constant('INSTRUCTIONS'), noticeInstructions);
  assert.equal(constant('MODEL'), DEFAULT_MODEL);
  assert.equal(constant('CHAT_URL'), ILMU_CHAT_URL);
  assert.equal(Number(constant('DAILY_LIMIT')), DAILY_AI_LIMIT);
  // The amount check: the same pattern, written for Kotlin's raw string.
  const jsPattern = /amounts = \[\.\.\.request\.evidence\.matchAll\(\/(.+?)\/gi\)\]/.exec(readFileSync(new URL('../lib/ai-core.js', import.meta.url), 'utf8'))[1];
  assert.equal(/Regex\("""(.+?)""", RegexOption\.IGNORE_CASE\)/.exec(classifier)[1], jsPattern);
});

// The same rows run through AiClassifier.decide in test/TngParserCheck.java.
export const replyRows = () => readFileSync(new URL('./fixtures/notice-replies.tsv', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => line.split('\t'));

test('the app reads each example reply as the shared fixture says', () => {
  const rows = replyRows();
  assert.ok(rows.length >= 15);
  for (const [name, evidence, type, amount, expected] of rows) {
    const reply = {};
    if (type !== '-') reply.type = type;
    if (amount !== '-') reply.amountSen = JSON.parse(amount);
    let got;
    try {
      const result = parseIlmuResponse('classify-notice', { evidence }, { choices: [{ message: { content: JSON.stringify(reply) } }] });
      got = result.status !== 200 ? 'unusable' : result.body.type === 'ignore' ? 'ignore' : `${result.body.type} ${result.body.amountSen}`;
    } catch {
      got = 'unusable';
    }
    assert.equal(got, expected, name);
  }
});

test('with the Android counter, the app spends the shared daily limit and stops when it is used up', async t => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response(JSON.stringify({ choices: [{ message: { content: '{"type":"ignore"}' } }] }), { status: 200 }); };
  t.after(() => { globalThis.fetch = real; configureAi({ mode: 'helper' }); });
  let left = 1;
  const asked = [];
  const writes = [];
  configureAi({
    mode: 'direct', getKey: async () => 'synthetic-ilmu-key-0000',
    usage: { read: async () => null, write: async value => { writes.push(value); },
      consume: async limit => { asked.push(limit); if (left <= 0) return false; left -= 1; return true; } },
  });
  assert.deepEqual(await classifyNotice('balance RM 5.00'), { type: 'ignore' });
  await assert.rejects(classifyNotice('balance RM 5.00'), /Daily AI limit reached \(200 requests\)/);
  assert.equal(calls, 1, 'nothing is sent once the limit is used up');
  assert.deepEqual(asked, [DAILY_AI_LIMIT, DAILY_AI_LIMIT]);
  assert.deepEqual(writes, [], 'the Android counter is the only count');
});
