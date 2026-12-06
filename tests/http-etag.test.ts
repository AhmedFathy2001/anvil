import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ifNoneMatch, jsonWithEtag } from '../src/lib/httpEtag.ts';

const req = (h: Record<string, string>) => new Request('https://anvilosrs.com/api/plugin/config', { headers: h });

test('a 304 comes back for the ETag in If-None-Match or in X-Anvil-Inm (Bunny strips the first)', () => {
  const etag = jsonWithEtag(req({}), { a: 1 }).headers.get('ETag')!;
  assert.equal(jsonWithEtag(req({ 'If-None-Match': etag }), { a: 1 }).status, 304);
  assert.equal(jsonWithEtag(req({ 'X-Anvil-Inm': etag }), { a: 1 }).status, 304);
  assert.equal(jsonWithEtag(req({ 'X-Anvil-Inm': etag }), { a: 2 }).status, 200);
});

test('If-None-Match wins over X-Anvil-Inm when both are sent', () => {
  assert.equal(ifNoneMatch(req({ 'If-None-Match': 'a', 'X-Anvil-Inm': 'b' })), 'a');
  assert.equal(ifNoneMatch(req({})), null);
});

test('neither the 200 nor the 304 can be stored by a shared cache', () => {
  const ok = jsonWithEtag(req({}), { a: 1 });
  const etag = ok.headers.get('ETag')!;
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-cache');
  assert.equal(jsonWithEtag(req({ 'X-Anvil-Inm': etag }), { a: 1 }).headers.get('Cache-Control'), 'private, no-cache');
});
