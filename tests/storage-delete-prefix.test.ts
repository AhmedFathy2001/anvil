// lib/storage del: a test site on copied data (S3_DELETE_OWN_PREFIX_ONLY) deletes only its own files.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

test('S3_DELETE_OWN_PREFIX_ONLY keeps deletes inside the site’s own folder', async () => {
  const gone: string[] = [];
  const server = http.createServer((req, res) => {
    gone.push(`${req.method} ${req.url}`);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.S3_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.S3_BUCKET = 'b';
  process.env.S3_ACCESS_KEY_ID = 'k';
  process.env.S3_SECRET_ACCESS_KEY = 's';
  process.env.S3_PUBLIC_BASE_URL = 'https://media.example';
  process.env.S3_KEY_PREFIX = 'beta';
  const { del } = await import('../src/lib/storage');
  const urls = ['https://media.example/live/c/x/a.webp', 'https://media.example/betamax/a.webp', 'https://media.example/beta/c/x/b.webp'];

  process.env.S3_DELETE_OWN_PREFIX_ONLY = '1';
  await del(urls);
  assert.deepEqual(gone, ['DELETE /b/beta/c/x/b.webp']);

  gone.length = 0;
  await del(['https://media.example/beta/.\t./live/a.webp', 'https://media.example/beta/%2e%2e/live/a.webp', 'https://media.example/beta/.%09./live/a.webp']);
  assert.deepEqual(gone, [], 'no climbing out, tabs and encoding included');

  delete process.env.S3_DELETE_OWN_PREFIX_ONLY;
  await del(urls);
  assert.equal(gone.length, 3, 'without the switch every file of ours can go');
  await del(['https://media.example/.\t./other-bucket/a.webp']);
  assert.equal(gone.length, 3, 'never another bucket');
  server.close();
});
