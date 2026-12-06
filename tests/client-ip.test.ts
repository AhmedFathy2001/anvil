// Client-IP resolution for per-IP rate limiting.
//
// Run: node --experimental-strip-types --test tests/client-ip.test.ts
// (lib/clientIp imports nothing from `@/`, so Node's native TS type-stripping runs it directly with
//  no bundler, DB, or Next runtime.)

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getClientIp } from '../src/lib/clientIp.ts';

// ── getClientIp trusts Cloudflare's header, then the proxy-appended XFF hop, never a client value ──
// Each test sets the flag itself; the default is off.
const withCf = <T>(on: boolean, fn: () => T): T => {
  const prev = process.env.TRUST_CF_CONNECTING_IP;
  if (on) process.env.TRUST_CF_CONNECTING_IP = '1';
  else delete process.env.TRUST_CF_CONNECTING_IP;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TRUST_CF_CONNECTING_IP;
    else process.env.TRUST_CF_CONNECTING_IP = prev;
  }
};

test('getClientIp ignores CF-Connecting-IP unless TRUST_CF_CONNECTING_IP=1 (a direct Caddy self-host)', () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  withCf(false, () => {
    assert.equal(getClientIp(req({ 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.2.3.4, 172.18.0.5' })), '172.18.0.5');
    assert.equal(getClientIp(req({ 'cf-connecting-ip': '9.9.9.9' })), 'unknown');
  });
});

test('getClientIp prefers CF-Connecting-IP, which Cloudflare overwrites', () => withCf(true, () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  assert.equal(getClientIp(req({ 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.2.3.4, 172.18.0.5' })), '9.9.9.9');
  // Whitespace-only falls through rather than becoming the bucket key.
  assert.equal(getClientIp(req({ 'cf-connecting-ip': '  ', 'x-forwarded-for': '7.7.7.7' })), '7.7.7.7');
}));

test('getClientIp ignores a client-sent X-Real-IP (nothing in front of us sets it)', () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  assert.equal(getClientIp(req({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '8.8.8.8' })), '8.8.8.8');
  assert.equal(getClientIp(req({ 'x-real-ip': '6.6.6.6' })), 'unknown');
});

test('getClientIp falls back to the appended XFF hop, never the spoofable leftmost entry', () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  assert.equal(getClientIp(req({ 'x-forwarded-for': '1.2.3.4, 9.9.9.9' })), '9.9.9.9');
  assert.equal(getClientIp(req({ 'x-forwarded-for': '5.5.5.5' })), '5.5.5.5');
  assert.equal(getClientIp(req({ 'x-forwarded-for': 'aa , bb , cc ' })), 'cc');
  assert.equal(getClientIp(req({})), 'unknown');
});

test('IPv6 is throttled by its /64, so rotating the interface half buys nothing', async () => {
  const { bucketOf } = await import('../src/lib/clientIp.ts');
  assert.equal(bucketOf('2001:db8:1234:5678:aaaa:bbbb:cccc:dddd'), '2001:db8:1234:5678::/64');
  assert.equal(bucketOf('2001:db8:1234:5678::1'), '2001:db8:1234:5678::/64');
  assert.equal(bucketOf('2001:0db8:0000:0001::ff'), '2001:db8:0:1::/64');
  assert.equal(bucketOf('2001:db8::5'), '2001:db8:0:0::/64');
  assert.equal(bucketOf('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(bucketOf('203.0.113.9'), '203.0.113.9');
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  withCf(true, () => assert.equal(getClientIp(req({ 'cf-connecting-ip': '2001:db8:1:2:3:4:5:6' })), '2001:db8:1:2::/64'));
});

// ── Bunny in front: its edge rule's signed header names the visitor ──
const withEdge = <T>(secret: string | undefined, fn: () => T): T => {
  const prev = process.env.BUNNY_EDGE_SECRET;
  if (secret === undefined) delete process.env.BUNNY_EDGE_SECRET;
  else process.env.BUNNY_EDGE_SECRET = secret;
  try {
    return withCf(true, fn);
  } finally {
    if (prev === undefined) delete process.env.BUNNY_EDGE_SECRET;
    else process.env.BUNNY_EDGE_SECRET = prev;
  }
};
const SECRET = 'a'.repeat(8) + 'b'.repeat(8) + 'c'.repeat(16);

test('through Bunny, the signed X-Anvil-Edge-Ip beats Cloudflare\'s header (which names a Bunny server)', () => withEdge(SECRET, () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  assert.equal(getClientIp(req({ 'x-anvil-edge': SECRET, 'x-anvil-edge-ip': '41.47.1.2', 'cf-connecting-ip': '185.152.64.17' })), '41.47.1.2');
  assert.equal(getClientIp(req({ 'x-anvil-edge': SECRET, 'x-anvil-edge-ip': '2001:db8:1:2:3:4:5:6', 'cf-connecting-ip': '185.152.64.17' })), '2001:db8:1:2::/64');
}));

test('X-Anvil-Edge-Ip without the right secret is a client\'s own words and is ignored', () => withEdge(SECRET, () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  assert.equal(getClientIp(req({ 'x-anvil-edge-ip': '6.6.6.6', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9');
  assert.equal(getClientIp(req({ 'x-anvil-edge': SECRET.slice(0, -1) + 'x', 'x-anvil-edge-ip': '6.6.6.6', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9');
  assert.equal(getClientIp(req({ 'x-anvil-edge': SECRET + 'x', 'x-anvil-edge-ip': '6.6.6.6', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9');
  // A signed header that is not an address falls through too.
  assert.equal(getClientIp(req({ 'x-anvil-edge': SECRET, 'x-anvil-edge-ip': '%{User.IP}', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9');
}));

test('no BUNNY_EDGE_SECRET (or a short one): the edge headers are never trusted', () => {
  const req = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
  withEdge(undefined, () => assert.equal(getClientIp(req({ 'x-anvil-edge': '', 'x-anvil-edge-ip': '6.6.6.6', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9'));
  withEdge('short', () => assert.equal(getClientIp(req({ 'x-anvil-edge': 'short', 'x-anvil-edge-ip': '6.6.6.6', 'cf-connecting-ip': '9.9.9.9' })), '9.9.9.9'));
});
