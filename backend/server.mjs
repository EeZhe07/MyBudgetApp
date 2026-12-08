import { createServer } from 'node:http';
import { AI_KINDS, maxBodySize, runAiRequest, tooLargeError } from '../lib/ai-core.js';

const key = process.env.ILMU_API_KEY?.trim();
const model = process.env.ILMU_MODEL || undefined;
const visionModel = process.env.ILMU_VISION_MODEL || undefined;
const port = Number(process.env.ILMU_PORT) || 4319;
if (!key) throw new Error('Set ILMU_API_KEY in backend/.env');

let active = 0;
const handleRequest = async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return send(403, {});
  if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true });
  const kind = req.url?.slice(1);
  if (req.method !== 'POST' || !AI_KINDS.includes(kind)) return send(404, {});
  if (req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/json') return send(403, {});
  if (active >= 3) return send(429, { error: 'The helper is busy. Try again in a moment.' });
  active++;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBodySize(kind)) return send(413, { error: tooLargeError(kind) });
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(400, {}); }
    const result = await runAiRequest(kind, body, { apiKey: key, model, visionModel, signal: AbortSignal.timeout(60000) });
    send(result.status, result.body);
  } catch {
    send(502, { error: 'Could not interpret that message. Please try again.' });
  } finally { active--; }
};
const server = createServer(handleRequest);
server.requestTimeout = 65000;
if (process.env.ILMU_NO_LISTEN !== '1') server.listen(port, '127.0.0.1', () => console.log(`Finance helper listening on 127.0.0.1:${server.address().port}`));

export { handleRequest, server };
