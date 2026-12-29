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
import { conditionsKindError, raidKeys, validateConditions } from '../src/lib/tileConditionsCheck';
import { judgeRaidRun, type RaidRun, type TileConditions } from '../src/lib/tileConditions';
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
  const words = (k: Parameters<typeof winChoicesFor>[0], o: Parameters<typeof winChoicesFor>[1] = {}) => winChoicesFor(k, o).map((x) => x.label);
  assert.deepEqual(words('raid'), ['Just do it', 'First to finish', 'Fastest', 'Cheapest gear', 'Cheapest team gear', 'Fewest supplies', 'Most']);
  assert.deepEqual(words('timed'), ['Just do it', 'First to finish', 'Fastest', 'Cheapest gear', 'Fewest supplies', 'Most']);
  assert.deepEqual(words('kill'), ['Just do it', 'First to finish', 'Cheapest gear', 'Fewest supplies', 'Most', 'Longest survived']);
  // Items, XP and hiscores kill counts: Most alone.
  for (const k of ['drop', 'gain', 'stat'] as const) assert.deepEqual(words(k), ['Just do it', 'First to finish', 'Most'], k);
  // Everything else: pass or fail, or first to finish.
  assert.deepEqual(words(null), ['Just do it', 'First to finish']);
  // A challenge event: every tile is a contest. A mission has its own lockout.
  assert.deepEqual(words('raid', { challenge: true }), ['Fastest', 'Cheapest gear', 'Cheapest team gear', 'Fewest supplies', 'Most']);
  assert.deepEqual(words(null, { mission: true }), ['Just do it']);
  // A task library entry doesn't keep first to finish.
  assert.deepEqual(words('stat', { noFirst: true }), ['Just do it', 'Most']);
  const kindOf = (k: TileKind, base?: Partial<TileConfig>) => {
    const t = { label: 'x', description: null, tileType: 'standard', trackingMode: 'team', points: 1, ...base } as unknown as TileConfig;
    const f = { ...fieldsFromTile(t).fields, kind: k };
    return competeKindOf(deriveFields(f));
  };
  for (const k of ['clog', 'diary', 'ca', 'lms', 'standard', 'combo', 'pvp', 'deathless', 'lap', 'value'] as TileKind[]) assert.equal(kindOf(k), null, k);
  assert.equal(kindOf('run'), 'raid');
  assert.equal(kindOf('drop'), 'drop');
  assert.equal(kindOf('collection'), 'drop');
  assert.equal(kindOf('gain'), 'gain');
  assert.equal(kindOf('skill'), 'stat');
  assert.equal(kindOf('kills', { statType: 'boss', trackedStat: 'zulrah', statGoal: 25 }), 'stat');
  assert.equal(kindOf('kills', { tileType: 'kill', targetNpcs: ['Chicken'], requiredAmount: 5 }), 'kill');
  // A kills tile frozen on the hiscores (a live board) can't change how it is won.
  assert.equal(competeKindOf({ competeKind: 'stat' }, true), null);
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

test('raids and waves share one tile: the server takes the mix, the plugin is asked for both', () => {
  assert.equal(kindForPick('cox'), 'raid');
  assert.equal(kindForPick('doom'), 'run');
  let c = togglePick({ v: 1, raids: [] }, {}, 'toa').conditions;
  c = togglePick(c, {}, 'doom').conditions;
  c = { ...c, raids: c.raids!.map((p) => (p.raid === 'doom' ? { ...p, depth: 16 } : p)) };
  const v = validateConditions(c);
  assert.ok(v.ok, 'a raid pick and a delve pick validate together');
  assert.equal(conditionsKindError('raid', v.ok ? v.value : null, false), null);
  // Every raid and run once: eight picks.
  let all: TileConditions = { v: 1, raids: [] };
  for (const id of ['cox', 'tob', 'toa', 'tfa', 'doom', 'colo', 'inferno', 'caves'] as const) all = togglePick(all, {}, id).conditions;
  assert.ok(validateConditions(all).ok);
  // The plugin watches both the raid's clear lines and the run's.
  const keys = raidKeys(c);
  assert.ok(keys.some((k) => k.startsWith('tombs of amascut')));
  assert.ok(keys.includes('doom of mokhaiotl'));
});

test('a mixed tile: a ToA clear credits it, Doom delve 16 credits it, Doom delve 8 does not', () => {
  const c: TileConditions = { v: 1, raids: [{ raid: 'toa', toa: { min: 300, entry: false } }, { raid: 'doom', modes: ['normal'], depth: 16 }], noDeaths: true, mates: { min: 2 } };
  const toa = judgeRaidRun(c, { raid: 'toa', mode: 'expert', lvl: 350, deaths: 0, mates: 3, sec: 1700 } as RaidRun);
  assert.ok(toa.ok, 'a ToA 350 clear with nobody dying and 3 teammates');
  assert.ok(!judgeRaidRun(c, { raid: 'toa', mode: 'expert', lvl: 350, deaths: 0, mates: 1 } as RaidRun).ok, 'the raid keeps its teammates rule');
  const deep = judgeRaidRun(c, { raid: 'doom', mode: 'normal', dl: 16, sp: [], deaths: 1 } as RaidRun);
  assert.ok(deep.ok, 'delve 16 reached: a solo run, judged at its depth');
  const shallow = judgeRaidRun(c, { raid: 'doom', mode: 'normal', dl: 8, deaths: 0 } as RaidRun);
  assert.ok(!shallow.ok);
  assert.match(shallow.ok ? '' : shallow.why, /delve 8, needs 16/);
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
