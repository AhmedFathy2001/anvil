// A name off the main hiscores, else off a game-mode table: what the profile page and the plugin's Lookup show.
//
// Run: npx tsx --test tests/any-hiscores-card.test.ts

import { before, test } from 'node:test';
import assert from 'node:assert/strict';

import type { PlayerCard } from '../src/lib/playerCardShape.ts';

process.env.DATABASE_URL ??= 'postgres://none:none@127.0.0.1:1/none';
let anyHiscoresCard: typeof import('../src/lib/publicHiscoresCard.ts')['anyHiscoresCard'];
before(async () => {
  ({ anyHiscoresCard } = await import('../src/lib/publicHiscoresCard.ts'));
});

const card = (over: Partial<PlayerCard>): PlayerCard => ({
  rsn: 'Some HCM', accountType: 'normal', clan: null, totalLevel: 33, combatLevel: 3, overallXp: 1154,
  ehp: null, ehb: null, statsAt: null, clog: null, latest: [], topBosses: [], skills: [], bosses: [], activities: [], clogPages: [], times: [],
  ...over,
});
type Read = Parameters<typeof anyHiscoresCard>[1];
const reader = (main: unknown, mode: unknown) => {
  const tables: (string | undefined)[] = [];
  const read = (async (_rsn: string, deps?: { table?: string }) => {
    tables.push(deps?.table);
    return deps?.table ? mode : main;
  }) as Read;
  return { read, tables };
};
const played = { kind: 'card', card: card({ totalLevel: 1076, overallXp: 14_794_467 }) };

test('a fresh main save shows its Hardcore Worlds numbers, labelled', async () => {
  const { read } = reader({ kind: 'card', card: card({}) }, played);
  const got = await anyHiscoresCard('Some HCM', read);
  assert.ok(got.kind === 'card');
  assert.equal(got.card.totalLevel, 1076);
  assert.equal(got.card.statsFrom?.label, 'Hardcore Worlds');
});

test('a name only on the mode table still gets a card', async () => {
  const got = await anyHiscoresCard('Some HCM', reader({ kind: 'unranked' }, played).read);
  assert.ok(got.kind === 'card' && got.card.statsFrom?.label === 'Hardcore Worlds');
});

test('a played main save never costs a second read', async () => {
  const { read, tables } = reader(played, played);
  const got = await anyHiscoresCard('Main', read);
  assert.ok(got.kind === 'card' && !got.card.statsFrom);
  assert.deepEqual(tables, [undefined]);
});

test('nothing on either table is unranked, and a busy main table says busy', async () => {
  assert.equal((await anyHiscoresCard('Nobody', reader({ kind: 'unranked' }, { kind: 'unranked' }).read)).kind, 'unranked');
  assert.equal((await anyHiscoresCard('Busy', reader({ kind: 'busy', retryAfterSec: 2 }, played).read)).kind, 'busy');
});
