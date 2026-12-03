// The tile editor's form (lib/tileEditorFields): every one of the 18 kinds loads from a stored tile
// and saves back unchanged, a kind switch starts clean, and the rules that move a kills tile to the
// plugin. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TILE_KINDS,
  buildTilePayload,
  deriveFields,
  deriveKind,
  fieldsFromTile,
  switchKindFields,
  timedCapNeeded,
  type TileKind,
} from '../src/lib/tileEditorFields';
import type { TileConfig } from '../src/lib/types';

const base = {
  label: 'A tile',
  description: null,
  tileType: 'standard',
  requiredAmount: null,
  trackedStat: null,
  statType: null,
  statGoal: null,
  statBasis: 'gain',
  trackingMode: 'team',
  optional: false,
  lottery: false,
  autoTrackDisabled: false,
  trackedItemIds: null,
  itemRequirements: null,
  points: 3,
  category: 'PvM',
  sourceNpcs: null,
  targetNpcs: null,
  timedActivity: null,
  timeThresholdSeconds: null,
} as unknown as TileConfig;

const tile = (over: Partial<TileConfig>): TileConfig => ({ ...base, ...over }) as TileConfig;

/** One stored tile per kind (two for the shapes a kind can take). */
const STORED: { kind: TileKind; tile: TileConfig }[] = [
  { kind: 'standard', tile: tile({}) },
  { kind: 'skill', tile: tile({ statType: 'skill', trackedStat: 'fishing', statGoal: 5_000_000 }) },
  { kind: 'kills', tile: tile({ statType: 'boss', trackedStat: 'zulrah', statGoal: 25 }) },
  { kind: 'kills', tile: tile({ tileType: 'kill', targetNpcs: ['Chicken'], requiredAmount: 100, coopCredit: 'per-kill' }) },
  { kind: 'kills', tile: tile({ tileType: 'kill', targetNpcs: ['Zulrah'], requiredAmount: 10, trackingMode: 'individual', compete: 'most', conditions: { v: 1, gear: { noFood: true, survive: 90 } } }) },
  { kind: 'drop', tile: tile({ tileType: 'drop', trackedItemIds: [11802, 11804], requiredAmount: 2, sourceNpcs: ['General Graardor'], countMode: 'distinct' }) },
  {
    kind: 'collection',
    tile: tile({ tileType: 'drop', itemRequirements: [{ itemId: 4708, name: "Ahrim's hood", requiredAmount: 1, group: "Ahrim's", groupRequire: null }, { itemId: 4710, name: "Ahrim's staff", requiredAmount: 1, group: "Ahrim's", groupRequire: null }], groupMode: 'any' }),
  },
  { kind: 'lap', tile: tile({ tileType: 'lap', targetNpcs: ['Draynor Village Rooftop'], requiredAmount: 50 }) },
  { kind: 'pvp', tile: tile({ tileType: 'pvp', targetNpcs: ['team:other'], requiredAmount: 3, pvpMinLootValue: 500_000 }) },
  { kind: 'gain', tile: tile({ tileType: 'gain', trackedItemIds: [3142], requiredAmount: 100 }) },
  { kind: 'timed', tile: tile({ tileType: 'timed', timedActivity: 'Vorkath', timeThresholdSeconds: 120 }) },
  { kind: 'timed', tile: tile({ tileType: 'timed', timedActivity: 'Theatre of Blood', timeThresholdSeconds: 1800, partySize: 4, compete: 'fastest' }) },
  { kind: 'deathless', tile: tile({ tileType: 'deathless', timedActivity: 'Theatre of Blood', requiredAmount: 2, timeThresholdSeconds: 4, partyTeamOnly: true }) },
  {
    kind: 'raid',
    tile: tile({
      tileType: 'raid',
      requiredAmount: 5,
      conditions: { v: 1, raids: [{ raid: 'cox', modes: ['cm'], challenge: true }, { raid: 'toa', toa: { min: 300, entry: false } }], noDeaths: true, gear: { maxGp: 50_000_000, rooms: { need: [], avoid: [] } }, toaInvos: { need: ['Walk the Path'] } },
      compete: 'cheapest',
    }),
  },
  { kind: 'run', tile: tile({ tileType: 'raid', requiredAmount: 1, conditions: { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16, under: 1200 }] } }) },
  { kind: 'lms', tile: tile({ tileType: 'lms', timeThresholdSeconds: 3, requiredAmount: 2 }) },
  { kind: 'value', tile: tile({ tileType: 'value', requiredAmount: 5_000_000, sourceNpcs: ['PvP'] }) },
  { kind: 'value', tile: tile({ tileType: 'valuetotal', requiredAmount: 20_000_000 }) },
  { kind: 'diary', tile: tile({ tileType: 'diary', targetNpcs: ['Any Elite'], requiredAmount: 1 }) },
  { kind: 'ca', tile: tile({ tileType: 'ca', targetNpcs: ['Any Master'], requiredAmount: 2 }) },
  { kind: 'clog', tile: tile({ tileType: 'clog', countMode: 'slots', targetNpcs: ['Chambers of Xeric'], trackedItemIds: [20997, 21000, 21003], requiredAmount: 2 }) },
  {
    kind: 'combo',
    tile: tile({
      tileType: 'combo',
      comboRule: { mode: 'any' },
      parts: [
        { ...base, id: 11, label: '25 Zulrah', tileType: 'standard', statType: 'boss', trackedStat: 'zulrah', statGoal: 25, points: 0 },
        { ...base, id: 12, label: 'Fire cape', tileType: 'drop', trackedItemIds: [6570], requiredAmount: 1, points: 0 },
      ] as unknown as TileConfig['parts'],
    }),
  },
];

/** A saved payload read back as a stored tile (the PUT echoes the same columns). */
function asStored(before: TileConfig, payload: Record<string, unknown>): TileConfig {
  return { ...before, ...payload, parts: (payload.parts as TileConfig['parts']) ?? before.parts } as TileConfig;
}

test('the 18 kinds are all covered', () => {
  assert.equal(TILE_KINDS.length, 18);
  assert.deepEqual(new Set(STORED.map((s) => s.kind)), new Set(TILE_KINDS));
});

for (const { kind, tile: stored } of STORED) {
  test(`${kind} (${stored.tileType}): loads as its kind and saves back unchanged`, () => {
    assert.equal(deriveKind(stored), kind);
    const { fields } = fieldsFromTile(stored);
    assert.equal(fields.kind, kind);
    const first = buildTilePayload(fields);
    // The stored columns come back as they were.
    for (const k of ['tileType', 'requiredAmount', 'statType', 'trackedStat', 'statGoal', 'targetNpcs', 'trackedItemIds', 'sourceNpcs', 'timedActivity', 'timeThresholdSeconds', 'partySize', 'countMode', 'groupMode', 'pvpMinLootValue', 'coopCredit', 'trackingMode', 'compete'] as const) {
      const want = (stored as unknown as Record<string, unknown>)[k];
      if (want === undefined) continue;
      assert.deepEqual(first[k], want, `${k} on a ${kind} tile`);
    }
    assert.equal(first.points, 3);
    assert.equal(first.category, 'PvM');
    // Open the saved tile again and save it untouched: the same payload.
    const again = buildTilePayload(fieldsFromTile(asStored(stored, first)).fields);
    assert.deepEqual(again, first);
  });
}

test('stored conditions come back whole: raids, gear, invocations', () => {
  const raid = STORED.find((s) => s.kind === 'raid')!.tile;
  const p = buildTilePayload(fieldsFromTile(raid).fields);
  assert.deepEqual(p.conditions, {
    v: 1,
    raids: [{ raid: 'cox', modes: ['cm'], challenge: true }, { raid: 'toa', toa: { min: 300, entry: false } }],
    noDeaths: true,
    gear: { maxGp: 50_000_000 },
    toaInvos: { need: ['Walk the Path'] },
  });
  const run = STORED.find((s) => s.kind === 'run')!.tile;
  assert.deepEqual(buildTilePayload(fieldsFromTile(run).fields).conditions, { v: 1, raids: [{ raid: 'doom', modes: ['normal'], under: 1200, depth: 16 }] });
});

test('combo parts keep their ids', () => {
  const combo = STORED.find((s) => s.kind === 'combo')!.tile;
  const parts = buildTilePayload(fieldsFromTile(combo).fields).parts as { id: number; label: string }[];
  assert.deepEqual(parts.map((p) => [p.id, p.label]), [[11, '25 Zulrah'], [12, 'Fire cape']]);
});

test('switching kind starts clean: the old picks, limits, contest and invocations go', () => {
  const raid = STORED.find((s) => s.kind === 'raid')!.tile;
  const { fields } = fieldsFromTile(raid);
  const run = switchKindFields(fields, 'run', raid);
  assert.equal(run.kind, 'run');
  assert.deepEqual(run.conditions, { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 8 }] });
  assert.deepEqual(run.gearRules, {});
  assert.deepEqual(run.toaInvos, {});
  assert.equal(run.compete, null);
  // What the tile is called and scored stays.
  assert.equal(run.label, 'A tile');
  assert.equal(run.points, '3');
  assert.equal(run.category, 'PvM');
  const p = buildTilePayload(run);
  assert.equal(p.compete, null);
  assert.deepEqual(p.conditions, { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 8 }] });
});

test('a new raid tile starts with nothing picked', () => {
  const { fields } = fieldsFromTile(base);
  const raid = switchKindFields(fields, 'raid', base);
  assert.deepEqual(raid.conditions, { v: 1, raids: [] });
});

test('switching away from kills drops the monsters and the amount', () => {
  const kills = STORED[3].tile;
  const { fields } = fieldsFromTile(kills);
  const drop = switchKindFields(fields, 'drop', kills);
  assert.deepEqual(drop.killPicks, []);
  assert.equal(drop.killAmount, '');
  assert.equal(drop.coopPerKill, false);
  const p = buildTilePayload(drop);
  assert.equal(p.tileType, 'drop');
  assert.equal(p.targetNpcs, null);
  assert.equal(p.coopCredit, null);
  // The same kind is no switch at all.
  assert.equal(switchKindFields(fields, 'kills', kills), fields);
});

test('any play rule or contest moves a hiscores kills tile to the plugin, on any board', () => {
  const hiscores = STORED[2].tile;
  const { fields } = fieldsFromTile(hiscores);
  assert.equal(deriveFields(fields).killSource, 'hiscores');
  const cases: [string, Partial<typeof fields>][] = [
    ['a contest', { compete: 'cheapest' }],
    ['kills in a row', { conditions: { v: 1, streak: {} }, trackingMode: 'individual' }],
    ['a count at the start', { conditions: { v: 1, startCount: { op: 'lt', n: 1 } } }],
    ['limits', { gearRules: { survive: 120 } }],
    ['ToA invocations', { toaInvos: { need: ['Walk the Path'] } }],
  ];
  for (const [why, patch] of cases) {
    const f = { ...fields, ...patch };
    const d = deriveFields(f);
    assert.equal(d.killSource, 'plugin', why);
    assert.ok(d.pluginReasons.includes(why), why);
    const p = buildTilePayload(f, { teamPlay: false });
    assert.equal(p.tileType, 'kill', why);
    assert.equal(p.statType, null, why);
  }
  // Most ranks the kill count gained, which the hiscores can do: the tile stays there.
  const most = buildTilePayload({ ...fields, compete: 'most' });
  assert.equal(most.statType, 'boss');
  assert.equal(most.trackedStat, 'zulrah');
  assert.equal(most.compete, 'most');
  // Survive is saved with the tile it moved.
  const survive = buildTilePayload({ ...fields, gearRules: { survive: 120 } });
  assert.deepEqual(survive.conditions, { v: 1, gear: { survive: 120 } });
});

test('a timed clear needs a time cap only when pass or fail', () => {
  const timed = fieldsFromTile(STORED.find((s) => s.tile.timedActivity === 'Vorkath')!.tile).fields;
  assert.equal(timedCapNeeded(timed), true);
  for (const m of ['fastest', 'supplies', 'cheapest', 'most'] as const) assert.equal(timedCapNeeded({ ...timed, compete: m }), false, m);
  // A contest saves with no cap at all.
  const p = buildTilePayload({ ...timed, compete: 'supplies', timeThresholdClock: '' });
  assert.equal(p.timeThresholdSeconds, null);
  assert.equal(p.compete, 'supplies');
  assert.equal(timedCapNeeded({ ...timed, timedActivity: 'Gwenith Glide — Marlin' }), false);
});

test('Most on items and XP saves; nothing else does', () => {
  const drop = fieldsFromTile(STORED.find((x) => x.kind === 'drop')!.tile).fields;
  assert.equal(buildTilePayload({ ...drop, compete: 'most' }).compete, 'most');
  // A measure items can't take falls back to Most, as a fight's does.
  assert.equal(buildTilePayload({ ...drop, compete: 'cheapest' }).compete, 'most');
  const skill = fieldsFromTile(STORED.find((x) => x.kind === 'skill')!.tile).fields;
  const p = buildTilePayload({ ...skill, compete: 'most', places: '5, 3, 1' });
  assert.equal(p.compete, 'most');
  assert.deepEqual(p.places, [5, 3, 1]);
  // Never gear rules: items have no fight.
  assert.equal(buildTilePayload({ ...drop, compete: 'most', gearRules: { noFood: true } }).conditions, null);
  const diary = fieldsFromTile(STORED.find((x) => x.kind === 'diary')!.tile).fields;
  assert.equal(buildTilePayload({ ...diary, compete: 'most' }).compete, null);
});

test('first to finish saves on a pass or fail tile, never with a contest or on a mission', () => {
  const diary = fieldsFromTile(STORED.find((x) => x.kind === 'diary')!.tile).fields;
  assert.equal(buildTilePayload(diary).firstOnly, false);
  assert.equal(buildTilePayload({ ...diary, firstOnly: true }).firstOnly, true);
  const kills = fieldsFromTile(STORED[3].tile).fields;
  assert.equal(buildTilePayload({ ...kills, firstOnly: true, compete: 'most' }).firstOnly, false);
  assert.equal(buildTilePayload({ ...diary, firstOnly: true, mission: true }).firstOnly, false);
  // A combo's part is its combo's.
  assert.equal('firstOnly' in buildTilePayload({ ...diary, firstOnly: true }, { asPart: true }), false);
  // Loads back as it was saved.
  const stored = { ...STORED.find((x) => x.kind === 'diary')!.tile, firstOnly: 1 } as TileConfig;
  assert.equal(fieldsFromTile(stored).fields.firstOnly, true);
  assert.equal(buildTilePayload(fieldsFromTile(stored).fields).firstOnly, true);
});

test('a combo part keeps its own raids and waves (its conditions)', async () => {
  const { partPayload } = await import('../src/lib/comboParts');
  const raids = { v: 1 as const, raids: [{ raid: 'toa' as const, toa: { min: 300, entry: false } }, { raid: 'doom' as const, modes: ['normal' as const], depth: 16 }] };
  const part = { ...base, key: 'p1', id: 5, label: 'ToA or Doom', tileType: 'raid', requiredAmount: 1, conditions: raids };
  assert.deepEqual(partPayload(part as never, 'any').conditions, raids);
});
