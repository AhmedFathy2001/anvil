// lib/storage s3Put: a hung or 5xx PUT is tried once more; a 4xx is not. Against a local HTTP server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

async function serve(answers: number[]): Promise<{ url: string; hits: () => number; close: () => void }> {
  let n = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const code = answers[Math.min(n, answers.length - 1)];
      n++;
      res.statusCode = code;
      res.end(code === 200 ? '' : '<Error/>');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => n, close: () => server.close() };
}

test('an R2 PUT that 500s is tried once more and succeeds', async () => {
  const s = await serve([500, 200]);
  process.env.S3_ENDPOINT = s.url;
  process.env.S3_BUCKET = 'b';
  process.env.S3_ACCESS_KEY_ID = 'k';
  process.env.S3_SECRET_ACCESS_KEY = 's';
  process.env.S3_PUBLIC_BASE_URL = 'https://media.example';
  const { put } = await import('../src/lib/storage');
  const r = await put('x/a.webp', Buffer.from('hi'));
  assert.equal(r.url, 'https://media.example/x/a.webp');
  assert.equal(s.hits(), 2, 'one retry');
  s.close();
});
