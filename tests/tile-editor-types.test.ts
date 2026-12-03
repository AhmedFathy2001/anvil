// The tile editor's eight types (lib/tileEditorTypes): the 18 stored kinds grouped for people, the
// sub-choice that picks the stored kind, "How it's won" options per kind, where a tile counts from,
// and the raids-and-waves picker's mapping onto raid and run tiles. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, deriveFields, fieldsFromTile, type TileKind } from '../src/lib/tileEditorFields';
import {
  LIMIT_GROUPS,
  PLUGIN_AUTO,
  TILE_TYPES,
  clearLimitGroup,
  competeKindOf,
  countsFrom,
  firstKindOf,
  kindForPick,
  limitGroupOn,
  limitGroupRules,
  subKindOf,
  togglePick,
  typeOfKind,
  winChoicesFor,
  withoutRaidRooms,
} from '../src/lib/tileEditorTypes';
import { conditionsKindError, validateConditions } from '../src/lib/tileConditionsCheck';
import type { TileConfig } from '../src/lib/types';

test('eight types, and every stored kind sits under exactly one of them', () => {
  assert.equal(TILE_TYPES.length, 8);
  const expected: Record<TileKind, string> = {
    raid: 'raids', run: 'raids', deathless: 'raids', timed: 'kills',
    kills: 'kills', pvp: 'kills',
    drop: 'items', collection: 'items', gain: 'items', value: 'items',
    clog: 'clog', skill: 'skills', lap: 'skills',
    diary: 'achievements', ca: 'achievements', lms: 'achievements',
    combo: 'combo', standard: 'screenshot',
  };
  for (const k of TILE_KINDS) assert.equal(typeOfKind(k), expected[k], k);
  // Each kind is reachable from its type's sub-choices (a run through "Clears").
  for (const k of TILE_KINDS) {
    const t = TILE_TYPES.find((x) => x.id === typeOfKind(k))!;
    assert.ok(t.subs.some((s) => s.kind === subKindOf(k)), k);
  }
  assert.equal(firstKindOf('raids'), 'raid');
  assert.equal(firstKindOf('items'), 'drop');
});

test('a timed clear is a raid or wave tile, or a timed kill, by its activity', () => {
  assert.equal(typeOfKind('timed', 'Theatre of Blood: Hard Mode'), 'raids');
  assert.equal(typeOfKind('timed', 'Inferno'), 'raids');
  assert.equal(typeOfKind('timed', 'Fortis Colosseum'), 'raids');
  assert.equal(typeOfKind('timed', 'Vorkath'), 'kills');
  assert.equal(typeOfKind('timed', null), 'kills');
  // Both types offer the timed kind.
  assert.ok(TILE_TYPES.find((t) => t.id === 'raids')!.subs.some((s) => s.kind === 'timed'));
  assert.ok(TILE_TYPES.find((t) => t.id === 'kills')!.subs.some((s) => s.kind === 'timed'));
});

test('"How it\'s won" offers only what the server takes for the kind', () => {
  const words = (k: Parameters<typeof winChoicesFor>[0], c = false) => winChoicesFor(k, c).map((x) => x.label);
  assert.deepEqual(words('raid'), ['Just do it', 'Fastest', 'Cheapest gear', 'Fewest supplies', 'Most']);
  assert.deepEqual(words('timed'), ['Just do it', 'Fastest', 'Cheapest gear', 'Fewest supplies', 'Most']);
  assert.deepEqual(words('kill'), ['Just do it', 'Cheapest gear', 'Fewest supplies', 'Most', 'Longest survived']);
  // A challenge event: every fight tile is a contest.
  assert.ok(!words('raid', true).includes('Just do it'));
  // Items, skills, the log, achievements, screenshots: no section.
  assert.deepEqual(winChoicesFor(null), []);
  const kind = (k: TileKind) => competeKindOf({ kind: k }, { listActive: false });
  for (const k of ['drop', 'collection', 'gain', 'value', 'skill', 'lap', 'clog', 'diary', 'ca', 'lms', 'standard', 'combo', 'pvp', 'deathless'] as TileKind[]) assert.equal(kind(k), null, k);
  assert.equal(kind('run'), 'raid');
  // A kills tile frozen on the hiscores (a live board) can't compete.
  assert.equal(competeKindOf({ kind: 'kills' }, { listActive: false }, true), null);
});

test('counts from: the hiscores until a rule is on, then the plugin, with the reason', () => {
  const base = { label: 'Z', description: null, tileType: 'standard', statType: 'boss', trackedStat: 'zulrah', statGoal: 25, trackingMode: 'team', points: 1 } as unknown as TileConfig;
  const { fields } = fieldsFromTile(base);
  assert.equal(countsFrom(fields, deriveFields(fields)).label, 'Hiscores');
  const streak = { ...fields, conditions: { v: 1 as const, streak: {} } };
  const c = countsFrom(streak, deriveFields(streak));
  assert.equal(c.label, PLUGIN_AUTO);
  assert.match(c.reason, /kills in a row/);
  const skill = { ...fields, kind: 'skill' as const };
  assert.equal(countsFrom(skill, deriveFields(skill)).label, 'Hiscores');
  const shot = { ...fields, kind: 'standard' as const };
  assert.equal(countsFrom(shot, deriveFields(shot)).label, 'Screenshot');
  const raid = { ...fields, kind: 'raid' as const };
  assert.equal(countsFrom(raid, deriveFields(raid)).label, 'Plugin or screenshot');
});

test('raids and waves: a pick from the other row switches the stored kind; the server agrees', () => {
  assert.equal(kindForPick('cox'), 'raid');
  assert.equal(kindForPick('tfa'), 'raid');
  assert.equal(kindForPick('doom'), 'run');
  assert.equal(kindForPick('caves'), 'run');
  // Raids together on one raid tile, runs together on one run tile: both valid.
  let raids = togglePick({ v: 1, raids: [] }, {}, 'cox').conditions;
  raids = togglePick(raids, {}, 'toa').conditions;
  assert.deepEqual(raids.raids!.map((p) => p.raid), ['cox', 'toa']);
  const vr = validateConditions(raids);
  assert.ok(vr.ok && conditionsKindError('raid', vr.value, false) === null);
  let runs = togglePick({ v: 1, raids: [] }, {}, 'doom').conditions;
  runs = togglePick(runs, {}, 'inferno').conditions;
  assert.deepEqual(runs.raids!.map((p) => [p.raid, p.depth]), [['doom', 8], ['inferno', 69]]);
  const vn = validateConditions(runs);
  assert.ok(vn.ok && conditionsKindError('raid', vn.value, false) === null);
  // A mix is what the server refuses, and what the picker never builds.
  const mixed = validateConditions({ v: 1, raids: [...raids.raids!, ...runs.raids!].slice(0, 4) });
  assert.ok(mixed.ok && conditionsKindError('raid', mixed.value, false) !== null);
});

test('dropping a raid drops its own room rules, not the other raid\'s', () => {
  const gear = { rooms: { need: ['cox:tekton'], avoid: ['tfa:moia'] }, unsure: true, noFood: true };
  const picked = togglePick({ v: 1, raids: [{ raid: 'cox', modes: ['normal'] }, { raid: 'tfa', modes: ['normal'] }] }, gear as never, 'cox');
  assert.deepEqual(picked.conditions.raids!.map((p) => p.raid), ['tfa']);
  assert.equal(picked.gear.noFood, true);
  assert.equal(picked.gear.unsure, undefined);
  assert.deepEqual(picked.gear.rooms, { need: [], avoid: ['tfa:moia'] });
  // Keys from the real ROOMS list decide; an unknown key is left alone.
  const left = withoutRaidRooms({ rooms: { need: ['not-a-room'] } }, 'cox');
  assert.deepEqual(left.rooms, { need: ['not-a-room'], avoid: [] });
});

test('limits: four groups over the tile-wide gear rules', () => {
  assert.deepEqual(LIMIT_GROUPS.map((g) => g.label), ['Gear', 'Food and potions', 'Spells and specials', 'Team']);
  const gear = { maxGp: 50_000_000, noFood: true, noSpec: true, team: { op: 'eq' as const, n: 2 } };
  assert.deepEqual(limitGroupRules(gear, 'gear'), { maxGp: 50_000_000 });
  assert.ok(limitGroupOn(gear, 'food'));
  assert.ok(!limitGroupOn({ spellsUnsure: true }, 'spells'), 'an unsure flag alone is not a rule');
  assert.deepEqual(clearLimitGroup(gear, 'food'), { maxGp: 50_000_000, noSpec: true, team: { op: 'eq', n: 2 } });
});
