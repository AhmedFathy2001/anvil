// The public generator's links, example play, and the board it hands to New event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPool } from '../src/lib/boardGen/pool';
import { decodeBoard, encodeBoard, taskCode, type SharedBoard } from '../src/lib/boardGen/code';
import { browserPool, presetOfBoard, publicPool } from '../src/lib/boardGen/publicPool';
import { dealBoard, DEFAULT_SETTINGS, type Slot } from '../src/lib/boardGen/board';
import { pointsOf, titleOf } from '../src/lib/boardGen/deal';
import { BOARD_KINDS, drawnGrid, KINDS, listGroups, MAX_LIST } from '../src/lib/boardGen/kinds';
import { EVENT_MODES } from '../src/lib/eventModes';
import { FORMAT_CARDS } from '../src/lib/formatCatalog';
import { demoFeed, demoPlay, demoStandings } from '../src/lib/boardGen/demo';
import { validateComboRule } from '../src/lib/combo';

const make = (side: number, difficulty: 'easy' | 'mid' | 'hard', seed: number): SharedBoard => {
  const grid = { rows: side, cols: side };
  const slots = dealBoard({ slots: Array.from({ length: side * side }, (): Slot => ({ kind: 'empty' })), pool: publicPool(), settings: { ...DEFAULT_SETTINGS, difficulty }, shape: 'grid', grid, seed });
  return { kind: 'classic', grid, days: 7, difficulty, much: 'steady', pace: 'regular', team: 10, slots };
};
const titles = (b: SharedBoard) => b.slots.map((s) => (s.kind === 'dealt' ? titleOf(s.tile) : null));

test('no two tasks share a code', () => {
  const pool = buildPool();
  assert.equal(new Set(pool.map((t) => taskCode(t.id))).size, pool.length);
});

test('a link opens the very same board, in the browser and on the server', () => {
  for (const side of [3, 4, 5, 6, 7]) {
    for (const d of ['easy', 'mid', 'hard'] as const) {
      const board = make(side, d, side * 31 + 7);
      const code = encodeBoard(board);
      assert.ok(code.length < 620, `${side}: ${code.length}`);
      for (const pool of [publicPool(), browserPool()]) {
        const back = decodeBoard(code, pool);
        assert.ok(back);
        assert.deepEqual(titles(back), titles(board));
        assert.deepEqual([back.grid, back.days, back.difficulty], [board.grid, 7, d]);
      }
    }
  }
});

test('a broken link is no board, and a missing task is a blank square', () => {
  const pool = publicPool();
  for (const bad of [null, '', '5x5', '9x9.7m.0', '5x5.7m.', '5x5.7m.0-0-0', '5x5.7m.<b>', `5x5.7m.${'a'.repeat(700)}`]) assert.equal(decodeBoard(bad, pool), null, String(bad));
  const code = encodeBoard(make(3, 'mid', 4));
  const [head, tiles] = [code.slice(0, code.lastIndexOf('.') + 1), code.slice(code.lastIndexOf('.') + 1).split('-')];
  const back = decodeBoard(head + ['zzzz1', `${tiles[1].slice(0, 4)}zzzzzzz`, ...tiles.slice(2)].join('-'), pool)!;
  assert.deepEqual(back.slots.slice(0, 3).map((s) => s.kind), ['empty', 'empty', 'dealt']);
});

test('how much and the team travel in the link, an amount somebody typed too, and older links still open', () => {
  const pool = publicPool();
  const board: SharedBoard = { ...make(3, 'hard', 4), much: 'massive', pace: 'sweaty', team: 25 };
  const each = pool.find((t) => t.id === 'idea:each-raid')!;
  board.slots[0] = { kind: 'dealt', tile: { task: each, n: 137, hours: each.strong * 137 }, lock: false };
  const code = encodeBoard(board);
  assert.match(code, /^3x3\.7hx25\./);
  const back = decodeBoard(code, pool)!;
  assert.deepEqual([back.much, back.team, titles(back)[0]], ['massive', 25, '137 clears of every raid (Chambers, Theatre, Tombs, Archive)']);
  const old = decodeBoard(`3x3.7m.${taskCode('kc:zulrah')}${(50).toString(36)}-0-0-0-0-0-0-0-0`, pool)!;
  assert.deepEqual([old.much, old.team, titles(old)[0]], ['steady', 10, '50 Zulrah kills']);
});

test('New event gets every tile set up, one row per square', () => {
  const board = make(5, 'hard', 12);
  const preset = presetOfBoard(board);
  assert.equal(preset.size, 5);
  assert.equal(preset.csv!.rows.length, 25);
  board.slots.forEach((s, i) => {
    const row = preset.csv!.rows[i];
    if (s.kind !== 'dealt') return assert.equal(row.label, `Tile ${i + 1}`);
    assert.equal(row.label, titleOf(s.tile));
    assert.ok(row.tileType || row.statType || row.trackedStat, row.label ?? '');
    if (row.comboRule) assert.ok(validateComboRule(row.comboRule));
  });
});

test('the example play is steady, ranked, and never shows a square twice', () => {
  const { slots } = make(5, 'mid', 99);
  const s = demoStandings(slots, 5);
  assert.deepEqual(s, demoStandings(slots, 5));
  assert.ok(s.every((x, i) => i === 0 || s[i - 1].tiles >= x.tiles));
  assert.equal(demoPlay(slots, s[0].team, 5).filter((x) => x.done).length, s[0].tiles);
  const feed = demoFeed(slots, 5);
  assert.equal(new Set(feed.map((f) => f.square)).size, feed.length);
});

const list = (kind: 'leagues' | 'race' | 'luckydraw', count: number, seed = 3): SharedBoard => ({
  kind, grid: null, days: 7, difficulty: 'mid', much: 'steady', pace: 'regular', team: 10,
  slots: dealBoard({ slots: Array.from({ length: count }, (): Slot => ({ kind: 'empty' })), pool: publicPool(), settings: DEFAULT_SETTINGS, shape: KINDS[kind].shape, grid: null, seed }),
});

test('a Point Hunt, a race and a draw travel in the link and open as the event they are', () => {
  for (const kind of ['leagues', 'race', 'luckydraw'] as const) {
    for (const count of KINDS[kind].counts) {
      const board = list(kind, count);
      const code = encodeBoard(board);
      assert.ok(code.startsWith(`${KINDS[kind].letter}${count}.`) && code.length <= 640, code);
      const back = decodeBoard(code, publicPool())!;
      assert.deepEqual([back.kind, back.grid, titles(back)], [kind, null, titles(board)]);
      const g = drawnGrid(back);
      assert.ok(g.rows * g.cols >= count && g.rows * g.cols - count < g.cols);
      const preset = presetOfBoard(back);
      const mode = EVENT_MODES.find((m) => m.key === preset.mode)!;
      assert.ok(preset.size === count && count >= mode.min && count <= mode.max, kind);
      back.slots.forEach((s, i) => { if (s.kind === 'dealt') assert.equal(preset.csv!.rows[i].points ?? null, KINDS[kind].points ? pointsOf(s.tile) : null); });
    }
  }
  for (const bad of ['h2.7m.0-0', `h${MAX_LIST + 1}.7m.0`, 'x20.7m.0', 'h.7m.0']) assert.equal(decodeBoard(bad, publicPool()), null, bad);
  // New event opens on ?format=<kind>, so each must be a format there.
  for (const kind of BOARD_KINDS) assert.equal(FORMAT_CARDS.find((f) => f.key === kind)?.choice.mode, kind);
});

test('a race runs short to long, and a Point Hunt shows every tile once', () => {
  const race = list('race', 15).slots.map((s) => (s.kind === 'dealt' ? s.tile.hours : 0));
  assert.deepEqual(race, [...race].sort((a, b) => a - b));
  const at = listGroups(list('leagues', 40).slots).flatMap((g) => g.at);
  assert.deepEqual([...at].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i));
});

test('example play follows the kind: a race in order, a draw with tiles still shut, points where they pay', () => {
  const race = list('race', 15).slots;
  const done = demoPlay(race, 0, 5, 'race').map((p) => p.done);
  assert.deepEqual(done, [...done].sort((a, b) => Number(b) - Number(a)));
  const draw = demoPlay(list('luckydraw', 12).slots, 0, 5, 'luckydraw');
  assert.ok(draw.some((p) => p.hidden) && draw.every((p) => !p.hidden || (!p.done && !p.part)));
  const s = demoStandings(list('leagues', 20).slots, 5, 'leagues');
  assert.ok(s.every((x, i) => i === 0 || s[i - 1].score >= x.score) && s[0].score > s[0].tiles);
});

test('the pace and a two-month event travel in the link, and an old Hard link keeps its times', () => {
  const pool = publicPool();
  for (const pace of ['casual', 'regular', 'sweaty'] as const) for (const difficulty of ['mid', 'hard'] as const) {
    const back = decodeBoard(encodeBoard({ ...make(3, difficulty, 6), pace, days: 60, team: 40 }), pool)!;
    assert.deepEqual([back.pace, back.difficulty, back.days, back.team], [pace, difficulty, 60, 40]);
  }
  const tile = `${taskCode('kc:zulrah')}${(50).toString(36)}-0-0-0-0-0-0-0-0`;
  assert.equal(decodeBoard(`3x3.7h.${tile}`, pool)!.pace, 'sweaty');
  assert.equal(decodeBoard(`3x3.7m.${tile}`, pool)!.pace, 'regular');
});
