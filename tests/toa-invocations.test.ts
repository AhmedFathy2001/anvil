// Pure tests for ToA invocation rules (lib/toaInvocations): the table, confirming a read, judging a
// run, the tile-save checks, the facts parse and the match (raid, drop, kill, timed). No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INVOCATIONS,
  invocationConfirmation,
  invocationRuleError,
  invocationsLevel,
  judgeInvocations,
  normalizeInvocationRule,
  parseInvocationRead,
} from '@/lib/toaInvocations';
import { conditionedForPlugin, conditionsKindError, validateConditions } from '@/lib/tileConditionsCheck';
import { normalizeConditions } from '@/lib/raidQuery';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { matchFacts, type DropTile, type KillTile, type PlainTile, type RaidTile } from '@/lib/pluginFacts/match';
import type { TileConditions } from '@/lib/tileConditions';

test('the table has every invocation once, with the wiki levels', () => {
  assert.equal(INVOCATIONS.length, 44);
  assert.equal(new Set(INVOCATIONS.map((i) => i.name)).size, INVOCATIONS.length);
  assert.equal(invocationsLevel(['Walk the Path', 'Insanity', 'Overclocked', 'Overclocked 2']), 120);
  assert.equal(invocationsLevel(['Blazing Tombs I']), null);
});

test('rules keep only known names, in the game spelling', () => {
  assert.deepEqual(normalizeInvocationRule({ need: ['walk for it', 'Nope'], avoid: ['MEDIC!', 'Walk for It'] }), { need: ['Walk for It'], avoid: ['Medic!'] });
  assert.equal(normalizeInvocationRule({ need: [], avoid: [] }), null);
  assert.deepEqual(normalizeInvocationRule({ need: ['Insanity'], unconfirmed: 'allow' }), { need: ['Insanity'], unconfirmed: 'allow' });
  assert.match(invocationRuleError({ need: ['Walk for It', 'Run for It'] })!, /only one time limit/);
  assert.equal(invocationRuleError({ need: ['Walk for It', 'Insanity'] }), null);
});

test('a read is confirmed only when the board adds up to the level entered', () => {
  assert.deepEqual(invocationConfirmation({ i: ['Walk the Path'], il: 50, l0: 50 }), { ok: true });
  assert.equal((invocationConfirmation({ i: ['Try Again', 'Walk for It'], il: 25, l0: 265 }) as { why: string }).why, 'the last set seen adds up to 25, the raid started at 265');
  assert.equal(invocationConfirmation(null).ok, false);
  assert.equal(invocationConfirmation({ i: ['Walk the Path'], il: 50 }).ok, false);
  // The names seen don't add up to the board's own number.
  assert.equal(invocationConfirmation({ i: ['Walk the Path'], il: 60, l0: 60 }).ok, false);
});

test('judging: must have, must avoid, unconfirmed and the timer', () => {
  const read = { i: ['Walk for It', 'Walk the Path'], il: 60, l0: 60 };
  assert.deepEqual(judgeInvocations({ need: ['Walk the Path'] }, read, 60), { ok: true });
  assert.equal((judgeInvocations({ need: ['Insanity'] }, read, 60) as { why: string }).why, 'Insanity was not on');
  assert.equal((judgeInvocations({ avoid: ['Walk the Path'] }, read, 60) as { why: string }).why, 'Walk the Path was on');
  assert.equal(
    (judgeInvocations({ need: ['Walk the Path'] }, { ...read, il: 25, l0: 265 }, 265) as { why: string }).why,
    'Invocations not confirmed: the last set seen adds up to 25, the raid started at 265',
  );
  assert.deepEqual(judgeInvocations({ need: ['Walk the Path'], unconfirmed: 'allow' }, { ...read, il: 25 }, 60), { ok: true });
  assert.deepEqual(judgeInvocations({ need: ['Walk the Path'], unconfirmed: 'allow' }, null, 60), { ok: true });
  // A timer: met when the level held, failed when it dropped, unknown when the end level wasn't seen.
  assert.deepEqual(judgeInvocations({ need: ['Walk for It'] }, read, 60), { ok: true });
  assert.equal((judgeInvocations({ need: ['Walk for It'] }, read, 50) as { why: string }).why, 'the timer failed: the raid ended at 50 instead of 60');
  assert.equal(judgeInvocations({ need: ['Walk for It'] }, read, null).ok, false);
  assert.deepEqual(judgeInvocations({ need: ['Walk for It'], unconfirmed: 'allow' }, read, null), { ok: true });
  assert.deepEqual(judgeInvocations(null, null, null), { ok: true });
});

test('tile saves: the rule is kept, checked and only on the kinds that take it', () => {
  const v = validateConditions({ v: 1, toaInvos: { need: ['Insanity'], avoid: ['Medic!'] } });
  assert.ok(v.ok);
  const c = v.ok ? v.value! : null;
  assert.deepEqual(c?.toaInvos, { need: ['Insanity'], avoid: ['Medic!'] });
  assert.equal(validateConditions({ v: 1, toaInvos: { need: ['Walk for It', 'Jog for It'] } }).ok, false);
  assert.equal(conditionsKindError('drop', c, false), null);
  assert.equal(conditionsKindError('kill', c, false), null);
  assert.equal(conditionsKindError('timed', c, false), null);
  assert.match(conditionsKindError('kill', c, true)!, /plugin/);
  assert.match(conditionsKindError('clog', c, false)!, /raid, kill, drop and timed/);
  assert.match(conditionsKindError('raid', { ...c!, raids: [{ raid: 'cox', modes: ['normal'] }] }, false)!, /ToA/);
  assert.equal(conditionsKindError('raid', { ...c!, raids: [{ raid: 'toa', toa: { min: 300, entry: false } }] }, false), null);
  assert.equal(conditionedForPlugin({ tileType: 'drop', conditions: JSON.stringify(c) }), true);
  assert.deepEqual(normalizeConditions({ v: 1, toaInvos: { need: ['insanity'] } }).toaInvos, { need: ['Insanity'] });
});

test('parse: the read rides every fact kind, a kill keeps its level', () => {
  const enc = { i: ['Walk the Path'], il: 50, l0: 50 };
  const facts = parseFacts([
    { k: 'loot', src: 'Tombs of Amascut', kind: 'event', items: [[100, 1]], lvl: 50, enc },
    { k: 'kill', n: { 'Tumeken\'s Warden': 1 }, lvl: 50, enc: { ...enc, g: [] } },
    { k: 'raid', key: 'tombs of amascut', lvl: 50, enc },
  ]);
  assert.equal(facts.length, 3);
  for (const f of facts) assert.deepEqual(f.inv, enc);
  assert.equal((facts[1] as { lvl?: number }).lvl, 50);
  assert.equal(parseInvocationRead({ g: [] }), null);
});

const invos = (rule: object): TileConditions => ({ v: 1, toaInvos: rule });

test('match: a ToA raid tile judges the invocations and marks the credit judged', () => {
  const raid = (): RaidTile => ({ tileId: 1, label: 'Path raid', requiredAmount: 1, currentAmount: 0, keys: ['tombs of amascut', 'chambers of xeric'], conditions: { ...invos({ need: ['Walk the Path'] }), raids: [{ raid: 'toa', toa: { min: 0, entry: true } }, { raid: 'cox', modes: ['normal'] }] } });
  const ok = matchFacts([{ k: 'raid', key: 'tombs of amascut', lvl: 50, inv: { i: ['Walk the Path'], il: 50, l0: 50 } }], { trackedRaids: [raid()] });
  assert.equal(ok.credits.length, 1);
  assert.equal(ok.credits[0].judged, true);
  const off = matchFacts([{ k: 'raid', key: 'tombs of amascut', lvl: 50, inv: { i: ['Try Again'], il: 5, l0: 50 } }], { trackedRaids: [raid()] });
  assert.equal(off.credits.length, 0);
  assert.deepEqual(off.notes, ['Not counted: Path raid: Invocations not confirmed: the last set seen adds up to 5, the raid started at 50.']);
  // The tile's CoX clears have no invocations to judge.
  const cox = matchFacts([{ k: 'raid', key: 'chambers of xeric' }], { trackedRaids: [raid()] });
  assert.equal(cox.credits.length, 1);
});

test('match: drops, kills and timed clears refuse a failed timer in words', () => {
  const inv = { i: ['Walk for It', 'Walk the Path'], il: 60, l0: 60 };
  const drop: DropTile = { tileId: 2, label: 'Fang', requiredAmount: 1, currentAmount: 0, itemIds: [100], conditions: invos({ need: ['Walk for It'] }) };
  const failed = matchFacts([{ k: 'loot', src: 'Tombs of Amascut', kind: 'event', items: [[100, 1]], lvl: 50, inv }], { trackedDrops: [drop] });
  assert.deepEqual(failed.notes, ['Not counted: Fang: the timer failed: the raid ended at 50 instead of 60.']);
  const met = matchFacts([{ k: 'loot', src: 'Tombs of Amascut', kind: 'event', items: [[100, 1]], lvl: 60, inv }], { trackedDrops: [{ ...drop, currentAmount: 0 }] });
  assert.equal(met.credits[0]?.judged, true);

  const kill: KillTile = { tileId: 3, label: 'Wardens', requiredAmount: 5, currentAmount: 0, targetNpcs: ["Tumeken's Warden"], conditions: invos({ avoid: ['Walk the Path'] }) };
  const k = matchFacts([{ k: 'kill', n: { "tumeken's warden": 1 }, lvl: 60, inv }], { trackedKills: [kill] });
  assert.deepEqual(k.notes, ['Not counted: Wardens: Walk the Path was on.']);

  const timed: PlainTile = { tileId: 4, label: 'Fast ToA', conditions: invos({ need: ['Walk the Path'] }) };
  const t = matchFacts([{ k: 'tile', t: 4, n: 1, sec: 1200, lvl: 60, inv }], { trackedTimed: [timed] });
  assert.equal(t.credits.length, 1);
  assert.equal(t.credits[0].judged, true);
});
