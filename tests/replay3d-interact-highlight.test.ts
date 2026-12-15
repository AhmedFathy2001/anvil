import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickColour, hoveredEntry, hoveredNpc, interactTimeline, npcEntry } from '../src/lib/replay3d/overlays/interactHighlight';

const NPC = '<col=ffff00>Eldric the Ice King<col=ff0000>  (level-350)';
const npcs = (id: number) => (id === 1 ? { name: 'Eldric the Ice King', combatLevel: 350 } : id === 2 ? { name: 'Banker', combatLevel: 0 } : null);
/** A frame at `t`: actors (me interacting `me16`), ui. */
const frame = (t: number, me16: string | null, ui: Record<string, unknown> | null = null) => [
  t,
  0,
  [
    ['me', -1, 0, 0, 0, -1, -1, -1, -1, -1, null, 0, 0, null, null, null, me16],
    ['n10', 1],
    ['n11', 2],
  ],
  null,
  null,
  ui,
];

test('Interact Highlight: reads the NPC a menu entry names, attack for Attack and spells', () => {
  assert.deepEqual(npcEntry(['Attack', NPC]), {
    name: 'Eldric the Ice King',
    attack: true,
  });
  assert.deepEqual(npcEntry(['Talk-to', '<col=ffff00>Banker']), {
    name: 'Banker',
    attack: false,
  });
  assert.equal(npcEntry(['Cast', '<col=00ff00>Fire Wave</col><col=ffffff> -> ' + NPC])?.attack, true);
  assert.equal(npcEntry(['Walk here', '']), null);
  assert.equal(npcEntry(['Mine', '<col=00ffff>Rocks']), null);
});

test('Interact Highlight: picks the open menu row under the mouse, as the overlay does', () => {
  const ix = {
    menu: {
      x: 100,
      y: 100,
      entries: [
        ['Attack', NPC],
        ['Walk here', ''],
        ['Examine', NPC],
      ] as [string, string][],
    },
    count: 3,
    top: null,
    selected: null,
    dragged: null,
  };
  assert.equal(hoveredEntry(ix, { x: 120, y: 119 + 15 + 2 })?.[0], 'Walk here');
  assert.equal(hoveredEntry(ix, { x: 50, y: 150 })?.[0], 'Attack');
  assert.equal(hoveredEntry({ ...ix, menu: null, top: ['Attack', NPC] }, null)?.[0], 'Attack');
});

test('Interact Highlight: fades from the hover colour through white to the interact colour over 10 cycles', () => {
  assert.equal(clickColour(0x90ffff00, 0x90ff0000, 0), 0x90ffff00);
  assert.equal(clickColour(0x90ffff00, 0x90ff0000, 5), 0x90ffffff);
  assert.equal(clickColour(0x90ffff00, 0x90ff0000, 10), 0x90ff0000);
});

test('Interact Highlight: holds a clicked NPC until the player has no destination, then follows interacting', () => {
  const ix = [[0, [0, 2, ['Attack', NPC, 'Walk here', ''], 0, 0]]];
  const frames = [frame(0, null), frame(600, null, { ix }), frame(1200, null), frame(1800, null), frame(2400, 'n10')];
  const times = [0, 600, 1200, 1800, 2400];
  const dest = [false, true, true, false, false];
  const tlm = interactTimeline(frames, times, [{ t: 700, x: 10, y: 10, red: true }], (k) => dest[k], npcs);
  assert.equal(tlm.at(500).target, null);
  assert.deepEqual(tlm.at(800), {
    target: 'n10',
    attacked: true,
    clickMs: 700,
  });
  assert.equal(tlm.at(1300).target, 'n10');
  // Destination reached on tick 3 with nobody interacted: cleared.
  assert.equal(tlm.at(1900).target, null);
  // Interacting with it again on tick 4: the plugin's target is whom we interact with.
  assert.equal(tlm.at(2500).target, 'n10');
});

test('Interact Highlight: clears on a walk click', () => {
  const ix = [[0, [0, 1, ['Walk here', ''], 0, 0]]];
  const frames = [frame(0, null), frame(600, null, { ix }), frame(1200, null)];
  const tlm = interactTimeline(
    frames,
    [0, 600, 1200],
    [
      { t: 100, x: 1, y: 1, red: true },
      { t: 800, x: 1, y: 1, red: false },
    ],
    () => true,
    npcs,
  );
  assert.equal(tlm.at(900).target, null);
});

test('Interact Highlight: hovers the target among NPCs sharing a name, else the one under the mouse', () => {
  const a = { k: 'a', name: 'X', tris: new Float32Array([0, 0, 10, 0, 0, 10]) };
  const b = {
    k: 'b',
    name: 'X',
    tris: new Float32Array([100, 100, 110, 100, 100, 110]),
  };
  const pick = (mouse: [number, number], target?: string) =>
    hoveredNpc(
      [a, b],
      'X',
      mouse,
      (n) => n.name,
      (n) => n.tris,
      (n) => n.k === target,
    )?.k;
  assert.equal(pick([102, 102]), 'b');
  assert.equal(pick([2, 2]), 'a');
  assert.equal(pick([2, 2], 'b'), 'b');
});
