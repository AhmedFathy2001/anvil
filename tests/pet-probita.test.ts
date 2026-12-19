// A "would have been followed" pet whose collection-log slot was new went to Probita: not a duplicate.
//
// Run: npx tsx --test tests/pet-probita.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { settlePetDuplicate, duplicatePetLookupName } from '../src/lib/petName.ts';
import { buildPluginEmbed } from '../src/lib/pluginEmbeds.ts';

const dup = { rsn: 'John Bad RNG', name: 'Pet Kraken', itemId: 12655, duplicate: true, source: 'Kraken', kc: 95 };

test('a duplicate with a new log slot becomes Probita, not duplicate', () => {
  const out = settlePetDuplicate(dup, true) as Record<string, unknown>;
  assert.equal(out.duplicate, false);
  assert.equal(out.probita, true);
});

test('a duplicate with no new slot stays a duplicate', () => {
  assert.deepEqual(settlePetDuplicate(dup, false), dup);
});

test('a client cannot set probita itself', () => {
  const out = settlePetDuplicate({ ...dup, duplicate: false, probita: true }, false) as Record<string, unknown>;
  assert.equal(out.probita, undefined);
});

test('lookup name: only a named duplicate', () => {
  assert.equal(duplicatePetLookupName(dup), 'Pet Kraken');
  assert.equal(duplicatePetLookupName({ ...dup, duplicate: false }), null);
  assert.equal(duplicatePetLookupName({ ...dup, name: null }), null);
});

function statusOf(facts: unknown) {
  const r = buildPluginEmbed('pet', facts);
  assert.ok(r.ok);
  const e = r.embed;
  return { desc: e.description ?? '', status: e.fields?.find((f) => f.name === 'Status')?.value };
}

test('embed text', () => {
  const p = statusOf(settlePetDuplicate(dup, true));
  assert.equal(p.status, '`New! (sent to Probita)`');
  assert.match(p.desc, /so it went to Probita/);
  assert.equal(statusOf(dup).status, '`Duplicate`');
});
