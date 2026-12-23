import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

import { type Board, type BoardContext, type BoardState, TILE_PROGRESS_VIEW, boardRowsUi, boardUi } from '../src/lib/pluginUi/boardUi';
import type { Node } from '../src/lib/pluginUi/nodes';
import { compactStandings, racePageUi, raceTileProgressUi, type RacePageOpts } from '../src/lib/pluginUi/raceUi';
import { ROADS_OPEN_NOTE, raceGraph, raceRouteOpts, rankRaceTeams, teamRoute } from '../src/lib/raceRoutes';

// A tile race's page on the plugin's Clan tab (lib/pluginUi/raceUi): where am I, up next, the
// road as a track, compact standings, and each tile's detail as a nav pane.

// Three roads A/B/C over four steps; road B's step-2 tile splits to B and C, A's to A and B.
const TILES4: [number, number, string, number[]][] = [
  [1, 0, 'Kill 5 bosses', [4]],
  [2, 0, 'One haul worth 1m+', [5]],
  [3, 0, 'Vorkath under 2:00', [6]],
  [4, 1, 'Barrows chest x10', [7, 8]],
  [5, 1, 'Raid or Zulrah unique x3', [8, 9]],
  [6, 1, 'Wintertodt crate', [9]],
  [7, 2, 'Kill a Revenant', [10]],
  [8, 2, 'PK Some Pker', [10]],
  [9, 2, "3 Seers' laps", [10]],
  [10, 3, 'Hard Ardougne diary', []],
];
// Five roads A–E over six steps: one start tile forks five ways, each road runs on, every step-3 tile
// reaches all five step-4 tiles, then each road runs on to one finish (ids: 10·step + road + 1, start 1, finish 50).
export const FIVE: [number, number, string, number[]][] = [
  [1, 0, 'Wintertodt crate', [11, 12, 13, 14, 15]],
  ...[1, 2, 3, 4].flatMap((step) => [0, 1, 2, 3, 4].map((r): [number, number, string, number[]] => {
    const id = 10 * step + r + 1;
    const next = step === 1 ? [21 + r] : step === 2 ? [31, 32, 33, 34, 35] : step === 3 ? [41 + r] : [50];
    return [id, step, ['2 Araxxor kills', 'Tanzanite fang', 'Vorkath head', 'Zulrah unique', 'Barrows set'][r] + (step > 1 ? ` ${step}` : ''), next];
  })),
  [50, 5, 'Chambers of Xeric', []],
];
const COLORS = ['#b38cff', '#7fd1ff', '#ff8f8f', '#9fe07f', '#ffd27a'];

/** 201 solo entrants; `mine` = what the viewer's team (189) has done; the field is spread out behind a finisher. */
export function raceBoard(mine: number[], TILES: [number, number, string, number[]][] = TILES4, mode: 'achieve' | 'open' = 'achieve'): Board {
  const graph = raceGraph(TILES.map(([id, step, , next]) => ({ id, position: id, raceStep: step, raceNext: next })));
  const teams = Array.from({ length: 201 }, (_, i) => i + 1).map((id) => {
    let done: number[] = id === 189 ? mine : id === 146 ? [3, 6, 9, 10] : id < 40 ? [2, 5, 8] : id < 110 ? [1 + (id % 3)] : [];
    if (id >= 40 && id < 60) done = [2, 5];
    if (TILES !== TILES4) done = id === 189 ? mine : id < 60 ? [1, 11 + (id % 5)] : id < 120 ? [1] : [];
    return { teamId: id, name: `Lab~Field${id}`, color: COLORS[id % COLORS.length], completedTileIds: done };
  });
  const completions = teams.flatMap((t) => t.completedTileIds.map((tileId, k) => ({ teamId: t.teamId, tileId, completedAt: new Date(Date.UTC(2026, 10, 8, 10, t.teamId % 60, k)).toISOString() })));
  const ranked = rankRaceTeams(graph, teams.map((t) => ({ id: t.teamId, name: t.name })), completions);
  const route = teamRoute(graph, mine, null, raceRouteOpts(mode));
  const me = ranked.find((r) => r.teamId === 189)!;
  return {
    yourTeamId: 189,
    readOnly: false,
    race: {
      steps: graph.lastStep + 1, mode, path: route.path, open: route.open, pickFrom: route.pickFrom, finished: route.finished,
      rank: me.rank, entrants: ranked.length, leaderSteps: ranked[0].stepsDone, field: [],
      standings: ranked.map((r) => ({ teamId: r.teamId, rank: r.rank, stepsDone: r.stepsDone, finished: r.finished })),
    },
    teams,
    tiles: TILES.map(([id, step, label, next]) => ({
      tileId: id, label, position: id, raceStep: step, raceNext: next, raceState: route.state.get(id) ?? null,
      description: id === 5 ? 'Any unique from Chambers of Xeric, Theatre of Blood, Tombs of Amascut or Zulrah. Screenshot is taken for you.' : null,
      tier: id === 5 ? 'Troll' : null, tileType: 'drop', complete: mine.includes(id), points: 1, autoTrackDisabled: true,
    })),
  } as unknown as Board;
}

const ctx = (progress: [number, number, number][] = []): BoardContext => ({
  eventId: 77, claimBlock: null, pins: [], boardPath: '/events/77',
  progress: new Map(progress.map(([id, current, goal]) => [id, { current, goal }])),
});
const opts = (c: BoardContext): RacePageOpts => ({
  title: 'Lab session', back: { a: 'load', v: 'home', args: {} }, rest: [], ctx: c,
  teams: { a: 'load', v: 'teams', args: {} }, reload: { a: 'load', v: 'home', args: { open: 'board' } }, pick: { event: '0', home: 'board' },
});

function walk(n: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) n.forEach((x) => walk(x, out));
  else {
    out.push(n as Record<string, unknown>);
    Object.values(n).forEach((v) => walk(v, out));
  }
  return out;
}
const texts = (n: unknown) => walk(n).filter((x) => x.t === 'text').map((x) => x.s as string);
type Slot = Extract<Node, { t: 'slot' }>;

test('at the start fork: Not started, every road open, the road ahead unknown, you after the top three', () => {
  const page = racePageUi(raceBoard([]), opts(ctx())) as Slot;
  assert.equal(page.t, 'slot');
  assert.equal(page.nav, true);
  assert.equal(page.open, 'main');
  const main = page.panes!.main;
  const s = texts(main);
  assert.ok(s.includes('Not started'));
  // 110 teams have started; everyone still at the start shares the place after them.
  assert.ok(s.includes('111th of 201'));
  assert.ok(s.some((x) => x.includes('Lab~Field146 already finished')));
  assert.ok(s.includes('Get any one of these. The first you finish picks your road.'));
  for (const name of ['Kill 5 bosses', 'One haul worth 1m+', 'Vorkath under 2:00']) assert.ok(s.includes(name), name);
  // The gold card's three, then the track's open fork (its head, and every road behind the chip).
  assert.deepEqual(walk(main).filter((x) => x.chip && (x as { w?: number }).w === 18).map((x) => x.s), ['A', 'B', 'C', 'A', 'A', 'B', 'C']);
  assert.ok(s.includes('Your road'));
  assert.ok(s.includes('Depends on your road'));
  assert.ok(s.includes('Roads cross here: you can switch'));
  assert.ok(s.includes('Hard Ardougne diary, same for everyone'));
  const segs = walk(main).find((x) => x.t === 'segs') as { c: string[] };
  assert.deepEqual(segs.c, ['#4a4a4a', '#4a4a4a', '#4a4a4a', '#4a4a4a']);
  assert.deepEqual(walk(main).filter((x) => x.t === 'step').map((x) => x.dot), ['now', 'lock', 'lock', 'end']);
  // Exactly one way back on the page.
  assert.equal(s.filter((x) => /all events|back/i.test(x)).length, 1);
});

test('mid-race on road B: one tile, its count, the road with names and the switch', () => {
  const page = racePageUi(raceBoard([2]), opts(ctx([[5, 1, 3]]))) as Slot;
  const main = page.panes!.main;
  const s = texts(main);
  assert.ok(s.includes('Step 2 of 4'));
  assert.ok(s.includes('Road B'));
  assert.ok(s.includes('1/3'));
  assert.ok(s.some((x) => x.startsWith('Only this one counts now')));
  assert.ok(s.includes('Your road'));
  assert.deepEqual(walk(main).filter((x) => x.t === 'step').map((x) => x.dot), ['done', 'now', 'lock', 'end']);
  assert.ok(s.includes('Step 2, you are here'));
  assert.ok(s.includes('PK Some Pker'));
  assert.ok(s.includes("C: 3 Seers' laps"));
  const segs = walk(main).find((x) => x.t === 'segs') as { c: string[] };
  assert.deepEqual(segs.c, ['#6fdc6f', '#ff981f', '#4a4a4a', '#4a4a4a']);
  assert.ok(s.includes('· · ·'));
  assert.ok(s.some((x) => /^\d+ {2}You$/.test(x)));
});

test('a tile opens in place: one Back, what counts, where it goes, who, proofs', () => {
  const page = racePageUi(raceBoard([2]), opts(ctx([[5, 1, 3]]))) as Slot;
  const detail = page.panes!['t:5'];
  const s = texts(detail);
  // One way back, offered twice: at the head and again at the foot, under the proofs.
  assert.deepEqual(s.filter((x) => /back|all events/i.test(x)), ['Back to the race', 'Back to the race']);
  assert.equal(s[0], 'Back to the race');
  assert.ok(s.includes('Step 2, Road B'));
  assert.ok(s.includes('Up next'));
  assert.ok(s.includes('1 of 3'));
  assert.ok(s.includes('What counts'));
  assert.ok(s.includes('One haul worth 1m+ ✓'));
  assert.ok(s.includes('PK Some Pker'));
  assert.ok(s.includes('Or switch at step 3:'));
  assert.ok(s.includes('Done it'));
  assert.ok(s.some((x) => /^\+\d+ more$/.test(x)));
  assert.ok(walk(detail).some((x) => x.t === 'slot' && x.id === 'proofs'));
  const back = walk(detail).find((x) => (x.on as { a?: string })?.a === 'pane' && (x.on as { pane?: string }).pane === 'main');
  assert.ok(back, 'Back goes to the main pane');
  // Every route tile has its pane.
  assert.equal(Object.keys(page.panes!).filter((k) => k.startsWith('t:')).length, 10);
});

test('a race tile keeps its header and what counts in a self-loading progress slot (plugin 1.17.3 refreshes those)', () => {
  const board = raceBoard([2]);
  const c = ctx([[5, 1, 3]]);
  const page = racePageUi(board, opts(c)) as Slot;
  const detail = page.panes!['t:5'];
  const slot = walk(detail).find((x) => x.t === 'slot' && x.id === 'progress') as { c: Node; load: unknown } | undefined;
  assert.ok(slot, 'the tile page carries slot progress');
  assert.deepEqual(slot.load, { a: 'load', v: TILE_PROGRESS_VIEW, args: { event: '77', tile: '5', race: '1' } });
  // The placeholder is the block (no "Loading"), and the view answers that same block.
  assert.deepEqual(slot.c, raceTileProgressUi(board, c, 5));
  const inside = texts(slot.c);
  assert.ok(inside.includes('1 of 3') && inside.includes('What counts') && inside.includes('Step 2, Road B'));
  assert.deepEqual((walk(slot.c).find((x) => x.live) as { live: unknown }).live, { tile: 5, cur: 1, goal: 3, fmt: 'raw' });
  assert.ok(!walk(slot.c).some((x) => x.t === 'slot'), 'the proofs stay their own slot');
  // Not a route tile, or not a race: nothing to answer.
  assert.equal(raceTileProgressUi(board, c, 999), null);
});

test('compact standings: top three, you, then the rest on click', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ rank: i + 1, you: i === 11 }));
  const line = (r: { rank: number }): Node => ({ t: 'text', s: String(r.rank) });
  const out = compactStandings(rows, (r) => r.you, line, null, 'k');
  const tog = out[0] as Extract<Node, { t: 'toggle' }>;
  assert.equal(tog.t, 'toggle');
  assert.deepEqual(texts(tog.off), ['1', '2', '3', '· · ·', '12', 'View all 20']);
  assert.equal(texts(tog.lit).length, 21);
  // A big field pages through the Teams view instead.
  const big = compactStandings(rows, (r) => r.you, line, { a: 'load', v: 'teams' }, 'k', 500);
  assert.deepEqual(texts(big), ['1', '2', '3', '· · ·', '12', 'View all 500']);
  // Nothing to hide: no link.
  assert.deepEqual(texts(compactStandings(rows.slice(0, 3), () => false, line, null, 'k')), ['1', '2', '3']);
});

// RACE_FIXTURES=<dir> writes the three states as views for the plugin's offscreen render test.
if (process.env.RACE_FIXTURES) {
  const dir = process.env.RACE_FIXTURES;
  const start = racePageUi(raceBoard([]), opts(ctx())) as Slot;
  const mid = racePageUi(raceBoard([2]), opts(ctx([[5, 1, 3]]))) as Slot;
  writeFileSync(`${dir}/race-start.json`, JSON.stringify({ ui: start }));
  writeFileSync(`${dir}/race-mid.json`, JSON.stringify({ ui: mid }));
  writeFileSync(`${dir}/race-detail.json`, JSON.stringify({ ui: { ...mid, open: 't:5' } }));
}

// ---- Five roads ----------------------------------------------------------------------------------

const boardState: BoardState = { event: 0, pre: false, q: '', status: 'all', page: 0 };
const boardPage = (b: Board, open?: number) => {
  const tile = open != null ? (b.tiles as { tileId: number }[]).find((t) => t.tileId === open) : undefined;
  return boardUi(b, boardState, ctx(), boardRowsUi(b, boardState, ctx(), tile as never));
};
/** Every toggle shown lit (its "+N more" opened), for a render of the expanded face. */
const lit = (n: unknown): unknown => (!n || typeof n !== 'object' ? n : Array.isArray(n) ? n.map(lit) : (n as { t?: string }).t === 'toggle' ? lit((n as { lit: unknown }).lit) : Object.fromEntries(Object.entries(n).map(([k, v]) => [k, lit(v)])));

test('five roads: the fork lists all five, the track folds the other roads behind one chip', () => {
  const fork = racePageUi(raceBoard([1], FIVE), opts(ctx())) as Slot;
  const main = texts(fork.panes!.main);
  for (const n of ['2 Araxxor kills', 'Tanzanite fang', 'Vorkath head', 'Zulrah unique', 'Barrows set']) assert.ok(main.includes(n), n);
  const onB = racePageUi(raceBoard([1, 12], FIVE), opts(ctx())) as Slot;
  const tog = walk(onB.panes!.main).find((x) => x.t === 'toggle' && String(x.key).startsWith('race-alts:'))!;
  assert.ok(tog, 'a step with five roads folds');
  assert.ok(texts(tog.off).includes('+3 other roads'));
  assert.equal(walk(tog.lit).filter((x) => x.t === 'text' && /^[A-E]$/.test(String(x.s))).length, 5, 'one badged row per road');
  // The detail lists each switch as its own badged row, three then "+1 more".
  const detail = texts(onB.panes!['t:22']);
  assert.ok(detail.includes('Or switch at step 4:'));
  assert.ok(detail.includes('+1 more'));
});

test('start tile done: Step 2 of 6, and the track names step 2\'s open tiles with the now dot', () => {
  const page = racePageUi(raceBoard([1], FIVE), opts(ctx())) as Slot;
  const main = page.panes!.main;
  const s = texts(main);
  assert.ok(s.includes('Step 2 of 6'));
  assert.ok(!s.includes('Not started'));
  assert.ok(s.includes('Up next'));
  const steps = walk(main).filter((x) => x.t === 'step');
  assert.deepEqual(steps.map((x) => x.dot), ['done', 'now', 'lock', 'lock', 'lock', 'end']);
  const two = texts(steps[1]);
  assert.ok(two.includes('2 Araxxor kills'), 'road A by name');
  assert.ok(two.includes('B: Tanzanite fang'), 'road B inline');
  assert.ok(two.includes('Step 2, open now'));
  assert.ok(!two.includes('Depends on your road'));
  assert.ok(texts(walk(steps[1]).find((x) => x.t === 'toggle')!.off).includes('+3 other roads'));
  assert.deepEqual(walk(steps[1]).filter((x) => x.chip && (x as { w?: number }).w === 18).map((x) => x.s).slice(0, 1), ['A']);
  // Only the steps past the fork still depend on the road.
  assert.ok(texts(steps[2]).includes('Depends on your road') || texts(steps[2]).some((t) => t.startsWith('Roads cross')));
});

test('a two-way fork after the start: both open tiles on the track, no chip', () => {
  const TWO: [number, number, string, number[]][] = [
    [1, 0, 'Wintertodt crate', [2, 3]],
    [2, 1, '2 Araxxor kills', [4]],
    [3, 1, 'Tanzanite fang', [4]],
    [4, 2, 'Chambers of Xeric', []],
  ];
  const page = racePageUi(raceBoard([1], TWO), opts(ctx())) as Slot;
  const steps = walk(page.panes!.main).filter((x) => x.t === 'step');
  assert.deepEqual(steps.map((x) => x.dot), ['done', 'now', 'end']);
  const two = texts(steps[1]);
  assert.ok(two.includes('2 Araxxor kills') && two.includes('B: Tanzanite fang'));
  assert.ok(!walk(steps[1]).some((x) => x.t === 'toggle'));
});

test('board list: no road over the list (the race page has it); a locked tile offers no claim, note or tracking', () => {
  const b = raceBoard([1, 12], FIVE);
  const page = boardPage(b);
  const slot = walk(page).find((x) => x.t === 'slot' && x.id === 'tile') as unknown as Slot;
  assert.ok(!texts(slot.panes!.p0).includes('Your road'), 'the race page above already shows the road');
  assert.ok(!texts(slot.panes!['t:32']).includes('Your road'), 'the detail starts at the top');
  const locked = texts(slot.panes!['t:32']);
  assert.ok(locked.includes('Locked'));
  assert.ok(locked.includes('Where it goes'));
  const lockedJson = JSON.stringify(slot.panes!['t:32']);
  for (const gone of ['Claim tile', 'Add note…', 'Track on screen', 'Stop tracking']) assert.ok(!lockedJson.includes(`"${gone}"`), gone);
  const open = texts(slot.panes!['t:22']);
  assert.ok(open.includes('Up next'));
  const openJson = JSON.stringify(slot.panes!['t:22']);
  assert.ok(openJson.includes('"Claim tile"') && openJson.includes('"Track on screen"'));
  // 120 teams did the start tile: six names, the rest folded.
  const start = walk(slot.panes!['t:1']).find((x) => x.t === 'toggle' && x.key === 'race-done:1')!;
  assert.ok(texts(slot.panes!['t:1']).includes('Teams done'));
  assert.ok(texts(start.off).includes('+114 more'));
});

if (process.env.RACE_FIXTURES) {
  const dir = process.env.RACE_FIXTURES;
  mkdirSync(dir, { recursive: true });
  const fork = racePageUi(raceBoard([1], FIVE), opts(ctx())) as Slot;
  const onB = racePageUi(raceBoard([1, 12], FIVE), opts(ctx())) as Slot;
  const b = raceBoard([1, 12], FIVE);
  const tilePane = (open: number) => (walk(boardPage(b, open)).find((x) => x.t === 'slot' && x.id === 'tile') as unknown as Slot).c;
  const files: Record<string, unknown> = {
    'race5-start': fork,
    'race5-mid': onB,
    'race5-mid-lit': lit(onB),
    'race5-detail': { ...onB, open: 't:22' },
    'board5-list': boardPage(b),
    'board5-locked': tilePane(32),
    'board5-done': tilePane(1),
    'board5-done-lit': lit(tilePane(1)),
  };
  for (const [k, v] of Object.entries(files)) writeFileSync(`${dir}/${k}.json`, JSON.stringify({ ui: v }));
}

test('roads stay open: the note, the next step up front, earlier forks listed as open', () => {
  const board = raceBoard([1, 4, 7], TILES4, 'open');
  const main = (racePageUi(board, opts(ctx())) as Slot).panes!.main;
  const s = texts(main);
  assert.ok(s.includes(ROADS_OPEN_NOTE));
  assert.ok(s.includes('Also open at earlier forks:'));
  // The finish is the one step ahead; the other starts and road B at step 3 stay open.
  assert.ok(s.some((x) => x.includes('Finish, you are here')));
  for (const name of ['One haul worth 1m+', 'Vorkath under 2:00', 'PK Some Pker']) assert.ok(s.includes(name), name);
  // Earlier-fork tiles read as open in the tile list, never "Off your road".
  const tiles = (board.tiles as { tileId: number; raceState: string | null }[]);
  assert.equal(tiles.find((t) => t.tileId === 8)!.raceState, 'open');
  assert.equal(tiles.find((t) => t.tileId === 2)!.raceState, 'open');
  // By achievement the same finishes leave them closed and say nothing about open roads.
  const plain = texts((racePageUi(raceBoard([1, 4, 7]), opts(ctx())) as Slot).panes!.main);
  assert.ok(!plain.includes(ROADS_OPEN_NOTE));
  assert.ok(!plain.includes('Also open at earlier forks:'));
});

test('easier options: a live one reads on the tile, and a lifeline asks before it is spent', () => {
  const life = (state: 'ready' | 'spent' | 'nothing') => ({ state, left: 2, total: 3, readyAt: null });
  const ease = (tiles: BoardContext['ease'] extends infer E ? (E extends { tiles: infer T } ? T : never) : never, canSpend = true): BoardContext['ease'] => ({ tiles, lifelines: { left: 2, total: 3 }, canSpend, now: Date.UTC(2026, 10, 8, 12) });
  // Team 189 has done tile 2; tile 5 is open for it.
  const ready = racePageUi(raceBoard([2]), opts({ ...ctx(), ease: ease({ '5': { live: [], locked: 1, nextTimedAt: Date.UTC(2026, 10, 8, 20), lifeline: life('ready') } }) })) as Slot;
  const buttons = (n: unknown) => walk(n).filter((x) => x.t === 'button').map((x) => x.label as string);
  const tile = texts(ready.panes!['t:5']);
  assert.ok(buttons(ready.panes!['t:5']).includes('Use a lifeline'));
  assert.ok(tile.some((x) => /opens for everyone in 8h/.test(x)));
  assert.ok(tile.some((x) => /2 lifelines of 3 left/.test(x)));
  // The button leads to a page that asks; only that page posts.
  const confirm = ready.panes!['life:5'];
  assert.ok(confirm, 'the confirm page exists');
  assert.ok(texts(confirm).some((x) => /can’t be taken back/.test(x)));
  const posts = (walk(confirm) as { on?: { a?: string; act?: string; args?: Record<string, string> } }[]).filter((n) => n.on?.a === 'post');
  assert.deepEqual(posts.map((n) => [n.on!.act, n.on!.args!.tile]), [['race-lifeline', '5']]);
  assert.ok(!(walk(ready.panes!['t:5']) as { on?: { a?: string } }[]).some((n) => n.on?.a === 'post' && (n as { on: { act?: string } }).on.act === 'race-lifeline'));
  assert.ok(texts(ready.panes!.main).some((x) => /Lifelines: 2 of 3 left/.test(x)));

  // Not the captain: the line says who can, and there is no button or confirm page.
  const member = racePageUi(raceBoard([2]), opts({ ...ctx(), ease: ease({ '5': { live: [], locked: 1, nextTimedAt: null, lifeline: life('ready') } }, false) })) as Slot;
  assert.ok(!buttons(member.panes!['t:5']).includes('Use a lifeline'));
  assert.ok(texts(member.panes!['t:5']).some((x) => /Your captain can use a lifeline/.test(x)));
  assert.equal(member.panes!['life:5'], undefined);

  // Spent: the option is named on the tile.
  const spent = racePageUi(raceBoard([2]), opts({ ...ctx(), ease: ease({ '5': { live: [{ id: 99, label: 'Any Zulrah unique', rank: 1 }], locked: 0, nextTimedAt: null, lifeline: life('spent') } }) })) as Slot;
  const open = texts(spent.panes!['t:5']);
  assert.ok(open.includes('Easier option open'));
  assert.ok(open.includes('Any Zulrah unique'));
  assert.equal(spent.panes!['life:5'], undefined);

  // No easier options on the race: the page is as it was.
  const plain = racePageUi(raceBoard([2]), opts(ctx())) as Slot;
  assert.ok(!texts(plain.panes!['t:5']).some((x) => /lifeline|Easier option/i.test(x)));
});
