import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

test('image endpoint accepts blank captions and payloads larger than 80 KiB', async t => {
  const realFetch = globalThis.fetch;
  const previousKey = process.env.ILMU_API_KEY;
  const previousListen = process.env.ILMU_NO_LISTEN;
  process.env.ILMU_API_KEY = 'synthetic-test-key';
  process.env.ILMU_NO_LISTEN = '1';
  let forwarded;
  globalThis.fetch = async (url, options) => {
    if (url !== 'https://api.ilmu.ai/v1/chat/completions') return realFetch(url, options);
    forwarded = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      kind: 'extract', items: [
        { type: 'expense', amountSen: 1250, title: 'Coffee', date: null },
        { type: null, amountSen: 123, title: 'Foreign purchase', date: null, currency: 'USD', sourceCurrencyAmount: '1.23', directionNeedsReview: true },
      ],
    }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const { handleRequest } = await import('../backend/server.mjs?image-upload-test');
    let status, responseBody;
    const response = {
      writeHead(code) { status = code; },
      end(body) { responseBody = JSON.parse(body); },
    };
    const imageBase64 = Buffer.alloc(80 * 1024).toString('base64');
    const json = JSON.stringify({ imageBase64, mimeType: 'image/jpeg', userMessage: '' });
    assert.ok(Buffer.byteLength(json) > 98_304);
    const request = Readable.from([Buffer.from(json)]);
    Object.assign(request, { method: 'POST', url: '/extract', headers: {
      host: '127.0.0.1:4319', 'content-type': 'application/json',
    } });
    await handleRequest(request, response);
    assert.equal(status, 200);
    assert.equal(responseBody.items.length, 2);
    assert.equal(responseBody.items[1].type, null);
    assert.equal(responseBody.items[1].directionNeedsReview, true);
    assert.equal(responseBody.items[1].currency, 'USD');
    assert.equal(responseBody.items[1].needsReview, true);
    assert.equal(forwarded.model, 'ilmu-vision-v1.3');
    assert.equal(forwarded.messages[1].content[0].text, 'Extract the transactions in this document.');
  } finally {
    globalThis.fetch = realFetch;
    if (previousKey === undefined) delete process.env.ILMU_API_KEY; else process.env.ILMU_API_KEY = previousKey;
    if (previousListen === undefined) delete process.env.ILMU_NO_LISTEN; else process.env.ILMU_NO_LISTEN = previousListen;
  }
});
