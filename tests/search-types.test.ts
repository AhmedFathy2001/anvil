// The account type picker on player search (lib/searchTypes) and the one hiscores table a type asks.
//
// Run: npx tsx --test tests/search-types.test.ts

import { before, test } from 'node:test';
import assert from 'node:assert/strict';

import { hiscoresHitNote } from '../src/components/useHiscoresLookup.ts';
import { ACCOUNT_TYPES } from '../src/lib/accountType.ts';
import { mayListBoard } from '../src/lib/goalBoardRules.ts';
import { isSearchType, noPlayerLine, SEARCH_ACCOUNT_TYPES, SEARCH_TYPES, SEARCH_TYPE_TABLE } from '../src/lib/searchTypes.ts';

process.env.DATABASE_URL ??= 'postgres://none:none@127.0.0.1:1/none';
let tableHiscoresCard: typeof import('../src/lib/publicHiscoresCard.ts')['tableHiscoresCard'];
before(async () => {
  ({ tableHiscoresCard } = await import('../src/lib/publicHiscoresCard.ts'));
});

test('every account type is found by exactly one pick', () => {
  const covered = SEARCH_TYPES.flatMap((t) => [...SEARCH_ACCOUNT_TYPES[t]]);
  assert.deepEqual([...covered].sort(), [...ACCOUNT_TYPES].sort());
  assert.ok(isSearchType('hardcore_worlds'));
  assert.ok(!isSearchType('everything'));
});

test('group ironmen have no table of their own, and the miss says so', () => {
  assert.equal(SEARCH_TYPE_TABLE.group, undefined);
  assert.equal(SEARCH_TYPE_TABLE.main, null);
  assert.match(noPlayerLine('group'), /rank them as groups/);
  assert.match(noPlayerLine('ironman'), /Ironman/);
});

test('a Hardcore Worlds card says where its numbers are from; an ironman one needs no label', async () => {
  const asked: (string | undefined)[] = [];
  const card = { rsn: 'Some One', accountType: 'normal', totalLevel: 1076, combatLevel: 90, overallXp: 5 };
  const read = (async (_: string, deps?: { table?: string }) => {
    asked.push(deps?.table);
    return { kind: 'card', card };
  }) as unknown as Parameters<typeof tableHiscoresCard>[2];
  const hcw = await tableHiscoresCard('Some One', 'hardcore_mains', read);
  assert.ok(hcw.kind === 'card');
  assert.equal(hcw.card.statsFrom?.label, 'Hardcore Worlds');
  const iron = await tableHiscoresCard('Some One', 'ironman', read);
  assert.ok(iron.kind === 'card' && !iron.card.statsFrom);
  assert.deepEqual(asked, ['hardcore_mains', 'ironman']);
});

test('a hit says whether they are on Anvil', () => {
  const hit = { rsn: 'A', totalLevel: 1, combatLevel: null, overallXp: null, on: null, type: 'main' as const };
  assert.equal(hiscoresHitNote(hit), 'Not on Anvil, found on the hiscores');
  assert.equal(hiscoresHitNote({ ...hit, onAnvil: true, anvilType: 'Ironman' }), 'On Anvil as Ironman, found on the hiscores');
  assert.equal(hiscoresHitNote({ ...hit, onAnvil: true, anvilType: null, on: 'Hardcore Worlds' }), 'On Anvil, found on the Hardcore Worlds hiscores');
});

test('who may show a goal board on Anvil', () => {
  const owner = { playerId: 1, isPlatformStaff: false };
  const staff = { playerId: 2, isPlatformStaff: true };
  const claimed = { accountPlayerId: 1, claimedAt: 'yes' };
  const unclaimed = { accountPlayerId: 9, claimedAt: null };
  assert.ok(mayListBoard(true, owner, claimed));
  assert.ok(!mayListBoard(true, staff, claimed));
  assert.ok(mayListBoard(false, staff, claimed));
  assert.ok(mayListBoard(true, staff, unclaimed));
  assert.ok(!mayListBoard(true, owner, unclaimed));
  assert.ok(!mayListBoard(false, null, claimed));
});
