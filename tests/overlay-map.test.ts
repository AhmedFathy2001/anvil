// The overlay map (lib/replay3d/overlays/overlayMap): which recorded RuneLite overlays (`ov`) the site redraws,
// and the not-drawn list a recording's note and the staff counts come from. Pure.
// Run: npx tsx --test tests/overlay-map.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DRAWN_OUTSIDE_CATALOG, OVERLAY_RENDERERS, overlayNoteLine, overlayRenderer, overlaysNotDrawn, pluginsNotDrawn, readOverlayIds } from '../src/lib/replay3d/overlays/overlayMap.ts';
import { pluginCatalog } from '../src/lib/replay3d/overlays/catalog.ts';

test('every renderer the map names is a real catalog entry (or drawn outside the menu)', () => {
  const ids = new Set([...pluginCatalog().map((p) => p.id), ...DRAWN_OUTSIDE_CATALOG]);
  for (const [overlay, r] of Object.entries(OVERLAY_RENDERERS)) {
    assert.match(overlay, /^[^/]+\/[^/]+$/, overlay);
    if (r != null) assert.ok(ids.has(r), `${overlay} -> ${r}`);
  }
});

test('exact ids win over a plugin-wide line; unknown is undefined, deliberately skipped is null', () => {
  assert.equal(overlayRenderer('Ground Items/GroundItemsOverlay'), 'grounditems');
  assert.equal(overlayRenderer('Chat Fade/AnyOverlay'), 'chatFade');
  assert.equal(overlayRenderer('Anvil Reel/RecordingOverlay'), null);
  assert.equal(overlayRenderer('Ground Items/SomethingNew'), undefined);
  assert.equal(overlayRenderer('Quest Helper/QuestHelperOverlay'), undefined);
});

test('the tape is untrusted: only well-formed ids, each once, at most 60', () => {
  assert.deepEqual(readOverlayIds(['A/B', 'A/B', 'noslash', 5, '<script>/x', `${'x'.repeat(70)}/y`]), ['A/B']);
  assert.deepEqual(readOverlayIds('A/B'), []);
  assert.equal(readOverlayIds(Array.from({ length: 200 }, (_, i) => `P${i}/O`)).length, 60);
});

test('not drawn: from the frames, sorted, drawn ones left out; the note names plugins once', () => {
  const frames = [
    [1, 0, [], [], [], { ov: ['Quest Helper/QuestHelperOverlay', 'Ground Items/GroundItemsOverlay', 'Anvil Reel/X'] }],
    [2, 0, [], [], [], null],
    [3, 0, [], [], [], { ov: ['Quest Helper/QuestHelperWorldOverlay', 'Tick Counter/TickCounterOverlay'] }],
    [4, 0, [], [], [], { ov: 'junk' }],
  ];
  const gaps = overlaysNotDrawn(frames);
  assert.deepEqual(gaps, ['Quest Helper/QuestHelperOverlay', 'Quest Helper/QuestHelperWorldOverlay', 'Tick Counter/TickCounterOverlay']);
  assert.deepEqual(pluginsNotDrawn(gaps), ['Quest Helper', 'Tick Counter']);
  assert.equal(overlayNoteLine(pluginsNotDrawn(gaps)), '2 plugins on screen aren’t shown here yet');
  assert.equal(overlayNoteLine(['Quest Helper']), '1 plugin on screen isn’t shown here yet');
  assert.equal(overlayNoteLine([]), null);
  assert.deepEqual(overlaysNotDrawn([[1, 0, [], [], [], { eq: [] }]]), [], 'older tapes without ov: nothing');
  assert.deepEqual(overlaysNotDrawn('x'), []);
});
