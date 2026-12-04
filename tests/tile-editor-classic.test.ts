// The docked side panel's classic tile form (components/TileTrackingConfig layout 'classic'): it saves
// through the same fields and payload builder as the large editor (lib/tileEditorFields), and the
// settings it has no control for ride through a save untouched. lib/tileEditorClassic names those
// settings for the panel's note. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTilePayload, fieldsFromTile, type EditorFields } from '../src/lib/tileEditorFields';
import { classicHiddenNote, classicHiddenSettings } from '../src/lib/tileEditorClassic';
import type { TileConfig } from '../src/lib/types';

const base = {
  label: 'ToA or Doom',
  description: null,
  tileType: 'raid',
  requiredAmount: 2,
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

// Raid AND wave/delve picks on one tile, ToA invocations, gear limits (banned gear among them) and CoX room rules.
const mixedConditions = {
  v: 1,
  raids: [
    { raid: 'toa', toa: { min: 300, entry: false } },
    { raid: 'doom', modes: ['normal'], depth: 16, under: 1200 },
  ],
  gear: { maxGp: 50_000_000, noFood: true, banned: [4151, 12773] },
  toaInvos: { need: ['Walk the Path'], avoid: ['Deadly Prayers'] },
};

const mostTile = { ...base, conditions: mixedConditions, compete: 'most', places: [5, 3, 1] } as unknown as TileConfig;
const firstTile = { ...base, conditions: mixedConditions, firstOnly: 1 } as unknown as TileConfig;

/** What the classic form's own controls change: the name, description, points, tags and the amount. */
function classicEdits(f: EditorFields): EditorFields {
  return { ...f, label: 'ToA 300 or Doom 16', description: 'Either one', points: '7', category: 'PvM, Raids', requiredAmount: '3' };
}

const CLASSIC_KEYS = new Set(['label', 'description', 'points', 'category', 'requiredAmount']);

for (const [name, stored] of [['Most with points by place', mostTile], ['First to finish', firstTile]] as const) {
  test(`classic save keeps what it doesn't show: ${name}, invocations, limits, raid and delve picks`, () => {
    const { fields } = fieldsFromTile(stored);
    const untouched = buildTilePayload(fields);
    const saved = buildTilePayload(classicEdits(fields));

    // The edits land.
    assert.equal(saved.label, 'ToA 300 or Doom 16');
    assert.equal(saved.points, 7);
    assert.equal(saved.requiredAmount, 3);
    // Everything else is exactly what an untouched save sends.
    for (const k of Object.keys(untouched)) {
      if (CLASSIC_KEYS.has(k)) continue;
      assert.deepEqual(saved[k], untouched[k], k);
    }
    assert.deepEqual(Object.keys(saved).sort(), Object.keys(untouched).sort());

    // And those are the tile's own settings, whole.
    assert.equal(saved.tileType, 'raid');
    const c = saved.conditions as typeof mixedConditions;
    assert.deepEqual(c.raids, mixedConditions.raids);
    assert.deepEqual(c.gear, mixedConditions.gear);
    assert.deepEqual(c.toaInvos, mixedConditions.toaInvos);
    if (stored === mostTile) {
      assert.equal(saved.compete, 'most');
      assert.deepEqual(saved.places, [5, 3, 1]);
      assert.equal(saved.firstOnly, false);
    } else {
      assert.equal(saved.firstOnly, true);
      assert.equal(saved.compete, null);
    }
  });
}

test('the panel names the settings only the large editor shows', () => {
  const most = buildTilePayload(fieldsFromTile(mostTile).fields);
  assert.deepEqual(classicHiddenSettings(most), ['Most', 'Points by place', 'Limits']);
  const first = buildTilePayload(fieldsFromTile(firstTile).fields);
  assert.deepEqual(classicHiddenSettings(first), ['First to finish', 'Limits']);
  assert.equal(
    classicHiddenNote(classicHiddenSettings(first), true),
    'This tile uses settings only the large editor shows: First to finish, Limits. They are kept as they are when you save here. Open large to change them.',
  );

  // Room rules and invocations have their own controls on the classic form: not listed.
  const rooms = { ...base, conditions: { v: 1, raids: [{ raid: 'cox', modes: ['normal'] }], gear: { rooms: { need: ['cox:tekton'] } } } } as unknown as TileConfig;
  const roomsSaved = buildTilePayload(fieldsFromTile(rooms).fields);
  assert.deepEqual((roomsSaved.conditions as { gear: unknown }).gear, { rooms: { need: ['cox:tekton'] } });
  assert.deepEqual(classicHiddenSettings(roomsSaved), []);
  // A plain tile: nothing to say.
  const plain = { ...base, tileType: 'diary', targetNpcs: ['Any Elite'], requiredAmount: 1, conditions: null } as unknown as TileConfig;
  const plainHidden = classicHiddenSettings(buildTilePayload(fieldsFromTile(plain).fields));
  assert.deepEqual(plainHidden, []);
  assert.equal(classicHiddenNote(plainHidden, true), null);
  // The stored row (conditions as JSON text) reads the same.
  assert.deepEqual(classicHiddenSettings({ tileType: 'kill', compete: null, firstOnly: false, conditions: JSON.stringify({ v: 1, gear: { survive: 60 } }) }), ['Limits']);
});

test("classic save keeps a combat task tile's limits, and the panel names them", () => {
  const ca = { ...base, label: 'Zulrah task, no food', tileType: 'ca', targetNpcs: ['Snake Rebound', 'Any Elite'], requiredAmount: 1, conditions: { v: 1, gear: { noFood: true, maxGp: 50_000_000, banned: [4151] } } } as unknown as TileConfig;
  const { fields } = fieldsFromTile(ca);
  const untouched = buildTilePayload(fields);
  const saved = buildTilePayload(classicEdits(fields));
  assert.equal(saved.tileType, 'ca');
  assert.deepEqual(saved.targetNpcs, ['Snake Rebound', 'Any Elite']);
  assert.deepEqual((saved.conditions as { gear: unknown }).gear, { noFood: true, maxGp: 50_000_000, banned: [4151] });
  for (const k of Object.keys(untouched)) {
    if (CLASSIC_KEYS.has(k)) continue;
    assert.deepEqual(saved[k], untouched[k], k);
  }
  assert.deepEqual(classicHiddenSettings(saved), ['Limits']);
});
