// lib/storage presignedGet: a query-signed GET that expires, straight from the bucket endpoint (never
// the public media host), so a clip video's link stops working minutes after the viewer's check.
// Run: npx tsx --test tests/storage-presign.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';

test('presigned clip GET is short-lived, signed in the query, on the bucket endpoint', async () => {
  process.env.S3_ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
  process.env.S3_BUCKET = 'b';
  process.env.S3_ACCESS_KEY_ID = 'k';
  process.env.S3_SECRET_ACCESS_KEY = 's';
  process.env.S3_PUBLIC_BASE_URL = 'https://media.example';
  const { presignedGet } = await import('../src/lib/storage');
  const u = new URL(await presignedGet('clips/1/abc.mp4', 600));
  assert.equal(u.origin, 'https://acct.r2.cloudflarestorage.com');
  assert.equal(u.pathname, '/b/clips/1/abc.mp4');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '600');
  assert.ok(u.searchParams.get('X-Amz-Signature'));
  assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'host', 'Range is not signed, so seeking works');
});
