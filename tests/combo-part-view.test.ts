// A combo's parts, each with its own progress wherever the combo shows (lib/comboPartView): the tile
// dialog's per-part bars, the board cell's segments and hover list, and the plugin panel's part rows.
// Pure.
//
// Run: npx tsx --test tests/combo-part-view.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comboCellLine, comboPartLines, comboSegments, mixPartShare, partFigures, partPercent, partUnit } from '../src/lib/comboPartView';
import { comboView, type ProgressPart } from '../src/lib/comboProgress';
import { tileHoverView } from '../src/lib/tileHover';
import { panelTiles } from '../src/lib/pluginPanel';
import { comboPartNodes, comboPartRight, type BoardContext, type BoardTile } from '../src/lib/pluginUi/boardUi';
import type { Node } from '../src/lib/pluginUi/nodes';

const thieving: ProgressPart = { id: 11, label: '100k Thieving XP', tileType: 'standard', trackedStat: 'thieving', statType: 'skill', statGoal: 100_000, statBasis: 'gain' };
const zulrah: ProgressPart = { id: 12, label: '25 Zulrah kills', tileType: 'kill', requiredAmount: 25 };

function view(rule: string, opts: { thievingGain?: number; zulrahKills?: number; zulrahDone?: boolean; weights?: [number, number] } = {}) {
  const parts = [
    { ...thieving, comboWeight: opts.weights?.[0] ?? null },
    { ...zulrah, comboWeight: opts.weights?.[1] ?? null },
  ];
  return comboView({ comboRule: rule, trackingMode: 'team' }, parts, (id) =>
    id === 11
      ? { done: false, stat: [{ playerId: 1, gained: opts.thievingGain ?? 0 }] }
      : { done: !!opts.zulrahDone, subs: opts.zulrahKills ? [{ tileId: 12, playerId: 1, amount: opts.zulrahKills, goal: null }] as never : [] },
  );
}

test('each part says what its count is in', () => {
  assert.equal(partUnit(thieving), 'Thieving XP');
  assert.equal(partUnit(thieving, true), 'XP');
  assert.equal(partUnit(zulrah), 'kills');
  assert.equal(partUnit({ tileType: 'kill', requiredAmount: 1 }), 'kill');
  assert.match(partUnit({ trackedStat: 'zulrah', statType: 'boss', statGoal: 25 }), /KC$/);
  assert.equal(partUnit({ trackedStat: 'zulrah', statType: 'boss', statGoal: 25 }, true), 'KC');
  assert.equal(partUnit({ tileType: 'drop', requiredAmount: 3, itemRequirements: '[{"itemId":1,"requiredAmount":3}]' }), '', 'an item set says its count alone');
  assert.equal(partUnit({ tileType: 'timed' }), 'run');
  assert.equal(partUnit({ tileType: 'standard' }), '');
});

test('a part reads like its own tile: figures, percent, done', () => {
  assert.equal(partFigures({ done: false, current: 45_210, required: 100_000 }, 'Thieving XP'), '45,210 of 100,000 Thieving XP, 45%');
  assert.equal(partFigures({ done: false, current: 12, required: 25 }, 'kills'), '12 of 25 kills, 48%');
  assert.equal(partFigures({ done: false, current: 130, required: 25 }, 'kills'), '25 of 25 kills, 100%', 'an overshoot is capped');
  assert.equal(partFigures({ done: true }), 'Done');
  assert.equal(partFigures({ done: false }), 'Not done yet', 'a timed clear or manual part has no count');
  assert.equal(partPercent({ done: false, current: 99_999, required: 100_000 }), 99, 'floored, never done early');
});

test('the example combo: 100k Thieving XP + 25 Zulrah kills, all of', () => {
  const v = view('{"mode":"all"}', { thievingGain: 45_210, zulrahKills: 12 });
  assert.deepEqual(comboPartLines(v), [
    { label: '100k Thieving XP', text: '45,210 of 100,000 Thieving XP, 45%', done: false },
    { label: '25 Zulrah kills', text: '12 of 25 kills, 48%', done: false },
  ]);
  assert.deepEqual(comboSegments(v).map((s) => [s.pct, s.done, s.grow]), [[45, false, 1], [48, false, 1]]);
  assert.equal(comboCellLine(v), '0 of 2 parts');

  const half = view('{"mode":"all"}', { thievingGain: 45_210, zulrahDone: true });
  assert.equal(comboCellLine(half), '1 of 2 parts');
  assert.deepEqual(comboSegments(half).map((s) => s.done), [false, true]);
});

test('an any / N-of combo says how many it needs', () => {
  assert.equal(comboCellLine(view('{"mode":"any"}', { thievingGain: 10 })), '0 of 2 parts, needs 1');
});

test('a mix: segments as wide as each weight, each part its worth and share', () => {
  const v = view('{"mode":"mix"}', { thievingGain: 50_000, zulrahKills: 5, weights: [0.6, 0.4] });
  assert.deepEqual(comboSegments(v).map((s) => s.grow), [0.6, 0.4]);
  assert.equal(comboCellLine(v), `${v.summary} done`);
  assert.equal(mixPartShare({ comboWeight: 0.6 }, v.parts[0].state), 'Worth 60%, 30% so far');
  assert.equal(mixPartShare({ weight: 0.4 }, v.parts[1].state), 'Worth 40%, 8% so far');
  assert.equal(mixPartShare({ comboWeight: 0.5 }, { done: true }), 'Worth 50%, 50% so far');
});

test('the hover card lists the parts while the tile is open, not once it is done', () => {
  const parts = comboPartLines(view('{"mode":"all"}', { thievingGain: 45_210 }));
  assert.equal(tileHoverView({ label: 'Combo', parts }).parts?.length, 2);
  assert.equal(tileHoverView({ label: 'Combo', parts, doneBy: [{ name: 'Red' }] }).parts, null);
  assert.equal(tileHoverView({ label: 'Plain' }).parts, null);
});

// ── Plugin panel ───────────────────────────────────────────────────────────────────────────────────

test('a panel part row: short count with its unit, done, or not done', () => {
  assert.equal(comboPartRight({ current: 45_210, goal: 100_000 }, 'XP'), '45K/100K XP');
  assert.equal(comboPartRight({ current: 12, goal: 25 }, 'kills'), '12/25 kills');
  assert.equal(comboPartRight({ current: 25, goal: 25 }, 'kills'), 'Done');
  assert.equal(comboPartRight({ current: 0, goal: 1, done: true }), 'Done');
  assert.equal(comboPartRight({ current: 0, goal: 1 }), 'Not done');
  assert.equal(comboPartRight(undefined), 'Not done');
});

const texts = (n: Node): string[] => {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    if (o.t === 'text' && typeof o.s === 'string') out.push(o.s);
    for (const v of Object.values(o)) {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(n);
  return out;
};
const bars = (n: Node): number => JSON.stringify(n).split('"t":"bar"').length - 1;

test('panel: each part of a combo gets its own row, with a bar while under way', () => {
  const t = {
    tileId: 10, label: 'Thieve and Zulrah', complete: false, tileType: 'combo', comboRule: 'all', comboLead: 'all of',
    parts: [{ tileId: 11, label: '100k Thieving XP', unit: 'XP' }, { tileId: 12, label: '25 Zulrah kills', unit: 'kills' }],
  } as unknown as BoardTile;
  const ctx = { eventId: 1, claimBlock: null, pins: null, boardPath: null, progress: new Map([[11, { current: 45_210, goal: 100_000 }], [12, { current: 25, goal: 25 }]]) } as BoardContext;
  const [a, b] = comboPartNodes(t, ctx);
  assert.deepEqual(texts(a), ['100k Thieving XP', '45K/100K XP']);
  assert.equal(bars(a), 1);
  assert.deepEqual(texts(b), ['25 Zulrah kills', 'Done']);
  assert.equal(bars(b), 0, 'a done part needs no bar');
});

test('panel rows: a combo keeps every part, the site’s done marks included', () => {
  const rows = panelTiles({
    trackedStats: [{ tileId: 11, label: '100k Thieving XP', points: 0, position: 0, description: null, currentAmount: 45_210, goalAmount: 100_000 }],
    trackedCombos: [{
      tileId: 10, label: 'Combo', points: 1, position: 3, description: null, needed: 3, done: 1, rule: 'all',
      parts: [{ tileId: 11, label: '100k Thieving XP' }, { tileId: 13, label: 'Hand in a pet', completed: true }, { tileId: 14, label: 'Screenshot a rare' }],
    }],
  });
  assert.equal(rows.length, 1);
  const parts = rows[0].parts!;
  assert.deepEqual(parts.map((p) => [p.tileId, p.current, p.goal, p.complete]), [[11, 45_210, 100_000, false], [13, 1, 1, true], [14, 0, 1, false]]);
  assert.equal(rows[0].sets, '1 of 3, 100k Thieving XP 45210/100000, Screenshot a rare');
  assert.doesNotMatch(rows[0].sets ?? '', / · /);
});
