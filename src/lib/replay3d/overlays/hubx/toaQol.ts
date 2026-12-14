/**
 * Tombs of Amascut (LlemonDuck): of its many features, the two the Path of Het puzzle shows by default.
 *
 * - Het solver: the puzzle's mirrors and walls (objects spawned into a 21x21 grid around the shielded
 *   statue) are matched against the plugin's nine known beam paths; the closest path still possible
 *   (fewest mirrors to move, then walls to break, then mirrors to turn or clean) is kept. Each tile
 *   of it not yet right is drawn: an object in the beam's way gets a red outline, a tile needing a
 *   mirror a red square with a red triangle for the mirror's facing, and a green arrow on the tile to
 *   push it from.
 * - Beam timer: a pie on the beam's source statue filling over the 9 ticks between beams.
 *
 * The solutions table and the scoring are ported from the plugin (BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md). Everything else it draws (Apmeken, Scabaras puzzles, Kephri swarmers,
 * Akkha's shadow, the points panel, the splits) is left out for now; their state is plugin-held.
 */
import { areaPoly, convexHull, fillPoly, groundPoint, strokePoly } from './ground';
import { ticksBefore } from './reminderTape';
import type { HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, oneOf, reader } from './util';

const GROUP = 'tombsofamascut';
const TILE = 128;

export type PremoveMode = 'OFF' | 'ARROW' | 'COMPACT';

export interface ToaSettings {
  hetSolver: boolean;
  premove: PremoveMode;
  beamTimer: boolean;
}

/** HetTileState's states. */
export const EMPTY = 0;
export const MIRROR_MOVABLE = 1;
export const MIRROR = 2;
export const MIRROR_DIRTY = 3;
export const WALL_BROKEN = 4;
export const WALL_REMOVED = 5;
export const WALL_STATIC = 6;

/** Orientations (the object's config bits 6-7). */
export const NE = 0;
export const SE = 1;
export const SW = 2;
export const NW = 3;

/** The puzzle's objects, by id. 29733 is placed to clear a tile (a mirror picked up, a wall gone). */
export const OBJECT_STATE: ReadonlyMap<number, number> = new Map([
  [45455, MIRROR_MOVABLE],
  [45456, MIRROR],
  [45457, MIRROR_DIRTY],
  [45458, WALL_STATIC],
  [45460, WALL_STATIC],
  [45462, WALL_BROKEN],
  [45464, WALL_BROKEN],
  [45466, WALL_REMOVED],
  [29733, EMPTY],
]);
const CLEARING = 29733;
/** The shielded statue (3x3; its recorded tile is its centre): the grid's (0, 0) is 12 west and 9 south of its south-west corner. */
const STATUE = 45485;
/** The beam's source statue (TOA_HET_SOURCE). */
const SOURCE = 45486;
/** The seal's NPC: TOA_HET_GOAL, and TOA_HET_GOAL_VULNERABLE once the beam has opened it. */
const GOAL = 11706;
const GOAL_VULNERABLE = 11707;
const BEAM_TICKS = 9;
/** The beam's graphics: horizontal, vertical, crashing into an object (one of them shows every beam). */
const BEAM_GFX = new Set([2114, 2064, 2120]);
const SIZE = 21;

export interface Tile {
  x: number;
  y: number;
  state: number;
  orientation: number;
}

const t = (x: number, y: number, state = EMPTY, orientation = NE): Tile => ({ x, y, state, orientation });
const M = MIRROR_MOVABLE;
/** A run of empty tiles from (x0, y0) to (x1, y1) inclusive, along a row or column. */
const run = (x0: number, y0: number, x1: number, y1: number): Tile[] => {
  const out: Tile[] = [];
  const dx = Math.sign(x1 - x0);
  const dy = Math.sign(y1 - y0);
  for (let x = x0, y = y0; ; x += dx, y += dy) {
    out.push(t(x, y));
    if (x === x1 && y === y1) return out;
  }
};

/** HetSolution: the beam's path for each of the puzzle's layouts, tile by tile from the source. */
export const SOLUTIONS: readonly (readonly Tile[])[] = [
  [t(5, 10, M, NE), ...run(5, 11, 5, 17), t(5, 18, M, SE), ...run(6, 18, 13, 18), t(14, 18, M, SW), ...run(14, 17, 14, 12)],
  [t(5, 10, M, SE), ...run(5, 9, 5, 7), t(5, 6, M, NE), ...run(6, 6, 17, 6), t(18, 6, M, NW), ...run(18, 7, 18, 9), t(18, 10, M, SW), ...run(17, 10, 15, 10)],
  [t(5, 10), t(4, 10, M, SE), ...run(4, 9, 4, 3), t(4, 2, M, NE), ...run(5, 2, 12, 2), t(13, 2, M, NW), ...run(13, 3, 13, 8)],
  [t(5, 10), t(4, 10), t(3, 10, M, SE), ...run(3, 9, 3, 3), t(3, 2, M, NE), ...run(4, 2, 16, 2), t(17, 2, M, NW), ...run(17, 3, 17, 10), t(17, 11, M, SW), ...run(16, 11, 15, 11)],
  [...run(5, 10, 3, 10), t(2, 10, M, NE), ...run(2, 11, 2, 16), t(2, 17, M, SE), ...run(3, 17, 12, 17), t(13, 17, M, SW), ...run(13, 16, 13, 12)],
  [t(5, 10), t(4, 10), t(3, 10, M, NE), ...run(3, 11, 3, 16), t(3, 17, M, SE), ...run(4, 17, 13, 17), t(14, 17, M, SW), ...run(14, 16, 14, 12)],
  [t(5, 10, M, NE), ...run(5, 11, 5, 12), t(5, 13, M, SE), ...run(6, 13, 11, 13), t(12, 13, M, SW), t(12, 12)],
  [t(5, 10), t(4, 10, M, SE), ...run(4, 9, 4, 4), t(4, 3, M, NE), ...run(5, 3, 12, 3), t(13, 3, M, NW), ...run(13, 4, 13, 8)],
  [t(5, 10, M, SE), ...run(5, 9, 5, 4), t(5, 3, M, NE), ...run(6, 3, 12, 3), t(13, 3, M, NW), ...run(13, 4, 13, 8)],
];

/** HetSolutionResult: whether the path can still be made, what it takes, and the tiles not yet right. */
export interface Score {
  completable: boolean;
  move: number;
  alter: number;
  walls: number;
  wrong: Tile[];
}

const MAX_MIRRORS = 3;

/** HetTileState.conversionScoreTo: what turning `room` into `want` takes. */
function convert(room: Tile, want: Tile): Score {
  const ok = (move: number, alter: number, walls: number, wrong: Tile | null): Score => ({ completable: true, move, alter, walls, wrong: wrong ? [wrong] : [] });
  const fail: Score = { completable: false, move: 0, alter: 0, walls: 0, wrong: [want] };
  if (room.state === want.state) return room.orientation === want.orientation ? ok(0, 0, 0, null) : ok(0, 1, 0, want);
  switch (room.state) {
    case WALL_STATIC:
      return fail;
    case MIRROR_DIRTY:
    case MIRROR:
      // A fixed mirror stands in for a movable one facing the same way (a dirty one needs cleaning).
      if (want.state === MIRROR_MOVABLE && room.orientation === want.orientation) return room.state === MIRROR_DIRTY ? ok(0, 1, 0, want) : ok(0, 0, 0, null);
      return fail;
    case EMPTY:
    case WALL_REMOVED:
    case WALL_BROKEN: {
      const wall = room.state === WALL_BROKEN;
      if (want.state === EMPTY) return ok(0, 0, wall ? 1 : 0, wall ? want : null);
      if (want.state === MIRROR_MOVABLE) return ok(1, 0, wall ? 1 : 0, want);
      // The plugin falls through to the movable mirror's case here.
      return ok(0, 0, 0, want);
    }
    case MIRROR_MOVABLE:
      return ok(0, 0, 0, want);
    default:
      return fail;
  }
}

/** HetSolution.getScore over the room's tiles (`room[x][y]`, null where no object came). */
export function score(sol: readonly Tile[], room: readonly (readonly (Tile | null)[])[]): Score {
  const acc: Score = { completable: true, move: 0, alter: 0, walls: 0, wrong: [] };
  for (const want of sol) {
    const have = room[want.x]?.[want.y] ?? t(want.x, want.y);
    const s = convert(have, want);
    // As the plugin reports a dead end: the tile's x and y where its counts go.
    if (!s.completable) return { completable: false, move: want.x, alter: want.y, walls: 0, wrong: [have] };
    acc.move += s.move;
    acc.alter += s.alter;
    acc.walls += s.walls;
    acc.completable = acc.completable && acc.move <= MAX_MIRRORS;
    acc.wrong.push(...s.wrong);
  }
  return acc;
}

/** HetSolutionResult's order: completable first, then fewer mirrors to move, walls to break, mirrors to alter. */
export function compareScores(a: Score, b: Score): number {
  return (a.completable ? 0 : 1) - (b.completable ? 0 : 1) || a.move - b.move || a.walls - b.walls || a.alter - b.alter;
}

/** What the plugin holds on one tick in the Path of Het. */
export interface ToaTick {
  het: {
    /** The grid's (0, 0) as a world tile, and its plane. */
    base: [number, number, number];
    /** The solution kept (an index into SOLUTIONS), and the tiles of it not yet right, with the object id on each (null none). */
    solution: number;
    wrong: { tile: Tile; object: number | null }[];
  } | null;
  /** The beam source's centre (world 1/128 tile) and plane, and the timer's progress ((next beam - now) / 9). */
  beam: { x: number; y: number; plane: number; progress: number } | null;
}

export function toaSettings(m: ReadonlyMap<string, string>): ToaSettings {
  const g = reader(m, GROUP);
  return {
    hetSolver: bool(g('hetSolverEnable'), true),
    premove: oneOf(g('hetSolverPremoveMode'), ['OFF', 'ARROW', 'COMPACT'] as const, 'ARROW'),
    beamTimer: bool(g('hetBeamTimerEnable'), true),
  };
}

type Loc = readonly [id: number, x: number, y: number, plane: number, config: number];

function locsOf(dl: unknown): Loc[] {
  if (!Array.isArray(dl)) return [];
  const out: Loc[] = [];
  for (let i = 0; i + 4 < dl.length; i += 5) out.push([dl[i] | 0, dl[i + 1] | 0, dl[i + 2] | 0, dl[i + 3] | 0, dl[i + 4] | 0]);
  return out;
}

const ui = (f: TapeFrame) => {
  const u = f[5];
  return u && typeof u === 'object' && !Array.isArray(u) ? (u as Record<string, unknown>) : null;
};

/**
 * The solver and the beam timer, tick by tick. The room's objects come from `dl` (the objects that
 * came after the map loaded, sent whole on a change): each one newly there is a spawn, taken in the
 * order they came, as the plugin takes its GameObjectSpawned events.
 */
export function toaTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => ToaSettings | null): ToaTick[] {
  const out: ToaTick[] = [];
  let seen = new Set<string>();
  let base: [number, number, number] | null = null;
  let room: (Tile | null)[][] = [];
  let objects: (number | null)[][] = [];
  let sol = -1;
  let best: Score | null = null;
  let solverOn = false;
  let source: Loc | null = null;
  let nextFire = -1;
  let goalWas = new Map<string, number>();
  const clear = () => {
    room = Array.from({ length: SIZE }, () => new Array<Tile | null>(SIZE).fill(null));
    objects = Array.from({ length: SIZE }, () => new Array<number | null>(SIZE).fill(null));
    sol = -1;
    best = null;
  };
  clear();
  let locs: Loc[] = [];
  for (let i = 0; i < frames.length; i++) {
    // The plugin's events come while the client reads the tick's packets, before its tick count moves on
    // to this frame's: they see the tick before (a capture right after frame 2110 showed the pie green).
    const eventTick = i - 1;
    const f = frames[i];
    const u = ui(f);
    const s = settingsAt(i);
    if (u && 'dl' in u) locs = locsOf(u.dl);
    // In the Het room while its objects stand (RaidState's room).
    const statue = locs.find((l) => l[0] === STATUE) ?? null;
    const inHet = statue != null || locs.some((l) => l[0] === SOURCE);
    if (!inHet || !s) {
      solverOn = false;
      base = null;
      source = null;
      nextFire = -1;
      seen = new Set(locs.map((l) => l.join(',')));
      clear();
      out.push({ het: null, beam: null });
      continue;
    }
    if (!solverOn && s.hetSolver) {
      solverOn = true;
      clear();
      base = null;
    }
    if (!s.hetSolver) solverOn = false;
    // Chat: a failed or finished puzzle wipes the board; "Challenge complete" switches the solver off.
    const chat = Array.isArray(u?.chat) ? (u!.chat as unknown[]) : [];
    for (const line of chat) {
      if (!Array.isArray(line)) continue;
      const msg = String(line[2] ?? '');
      const type = line[0] | 0;
      if (msg.startsWith('Your party failed to complete the challenge') || msg.endsWith('violently!')) clear();
      else if (msg.startsWith('Challenge complete')) {
        solverOn = false;
        clear();
      }
      // A line from before the first frame (a window's or live viewer's buffer cut) started that many ticks earlier.
      if (type === 0 && msg === 'Challenge started: Path of Het.') nextFire = eventTick + BEAM_TICKS + 1 - (i === 0 ? ticksBefore(frames, line, true) : 0);
      else if (type === 0 && msg === 'Challenge complete: Path of Het.') nextFire = -1;
    }
    // Spawns this tick.
    const now = new Set<string>();
    let churned = false;
    let changed = false;
    // The statue first (the plugin waits a tick for it when a mirror's event comes before it).
    for (const l of locs) if (l[0] === STATUE && !seen.has(l.join(','))) base = [l[1] - 1 - 12, l[2] - 1 - 9, l[3]];
    for (const l of locs) {
      const k = l.join(',');
      now.add(k);
      if (seen.has(k)) continue;
      if (l[0] === SOURCE) source = l;
      if (l[0] === STATUE) continue;
      if (!solverOn || !base) continue;
      const state = OBJECT_STATE.get(l[0]);
      if (state == null || (sol < 0 && l[0] === CLEARING)) continue;
      const px = l[1] - base[0];
      const py = l[2] - base[1];
      if (px < 0 || py < 0 || px >= SIZE || py >= SIZE) continue;
      room[px][py] = t(px, py, state, (l[4] & 0b11000000) >> 6);
      objects[px][py] = l[0];
      if (state === WALL_STATIC || state === WALL_BROKEN) churned = true;
      changed = true;
    }
    if (!source) source = locs.find((l) => l[0] === SOURCE) ?? null;
    seen = now;
    if (changed) {
      if (churned) {
        sol = -1;
        best = null;
      }
      // Keep the solution held unless another is strictly closer.
      let min: Score = best ?? { completable: false, move: 0, alter: 0, walls: 0, wrong: [] };
      let minSol = sol;
      SOLUTIONS.forEach((path, k) => {
        const sc = score(path, room);
        if (compareScores(sc, min) < 0) {
          min = sc;
          minSol = k;
        }
      });
      if (!min.completable) clear();
      else {
        best = min;
        sol = minSol;
      }
    }
    // The beam: each time it shows, the next comes 9 ticks on; the seal opening stops it, closing restarts it.
    const gfx = Array.isArray(u?.gfx) ? (u!.gfx as unknown[]) : [];
    if (gfx.some((g) => Array.isArray(g) && BEAM_GFX.has(g[0] | 0))) nextFire = eventTick + BEAM_TICKS;
    const goals = new Map<string, number>();
    for (const a of (Array.isArray(f[2]) ? f[2] : []) as unknown[]) {
      if (!Array.isArray(a) || (a[1] !== GOAL && a[1] !== GOAL_VULNERABLE)) continue;
      const key = String(a[0]);
      goals.set(key, a[1]);
      const was = goalWas.get(key);
      if (was === GOAL_VULNERABLE && a[1] === GOAL) nextFire = eventTick + BEAM_TICKS + 1;
      else if (was === GOAL && a[1] === GOAL_VULNERABLE) nextFire = -1;
    }
    goalWas = goals;
    // The overlay scores the kept solution again each frame (the room may have moved on since).
    const het =
      solverOn && s.hetSolver && base && sol >= 0
        ? { base, solution: sol, wrong: score(SOLUTIONS[sol], room).wrong.map((tile) => ({ tile, object: objects[tile.x]?.[tile.y] ?? null })) }
        : null;
    const beam = s.beamTimer && source && nextFire >= 0 ? { x: source[1] * TILE + TILE / 2, y: source[2] * TILE + TILE / 2, plane: source[3], progress: (nextFire - i) / BEAM_TICKS } : null;
    out.push({ het, beam: beam && beam.progress >= 0 ? beam : null });
  }
  return out;
}

const RED = 0xffff0000;
const DIM = 0x32000000;
const ARROW_GREEN = 0xff2ca82c;
/** Stands in for an object's model in its outline: its tile, this tall (local units). */
const OBJECT_HEIGHT = 200;

/** PREMOVE_ARROW and PREMOVE_COMPACT (local units about the tile's centre, north up). */
const ARROW: [number, number][] = [
  [TILE / 8, 0],
  [TILE / 8, -TILE / 4],
  [-TILE / 8, -TILE / 4],
  [-TILE / 8, 0],
  [(-5 * TILE) / 16, 0],
  [0, (5 * TILE) / 16],
  [(5 * TILE) / 16, 0],
];
const COMPACT: [number, number][] = [
  [TILE / 2, TILE / 2],
  [-TILE / 2, TILE / 2],
  [0, (3 * TILE) / 4],
];

const ground = (x: HubxScene, wx: number, wy: number, plane: number, up = 0) => groundPoint(x.world, x.cam, x.w, x.h, wx, wy, plane, up);

/** An object's outline as OverlayUtil.renderPolygon draws a hull: its tile raised to a box, the box's hull. */
function objectBox(x: HubxScene, tx: number, ty: number, plane: number): [number, number][] | null {
  const pts: [number, number][] = [];
  for (const [cx, cy] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ])
    for (const up of [0, OBJECT_HEIGHT]) {
      const p = ground(x, Math.min(tx * TILE + cx * TILE, tx * TILE + TILE - 1), Math.min(ty * TILE + cy * TILE, ty * TILE + TILE - 1), plane, up);
      if (!p) return null;
      pts.push(p);
    }
  return convexHull(pts);
}

/** The tiles not yet right, as HetSolverOverlay draws them. */
function drawHet(x: HubxScene, s: ToaSettings, het: NonNullable<ToaTick['het']>): void {
  const { c } = x;
  const [bx, by, plane] = het.base;
  const width = 2 * x.scale;
  for (const { tile, object } of het.wrong) {
    const tx = bx + tile.x;
    const ty = by + tile.y;
    if (tile.state === EMPTY) {
      // Whatever stands in the beam's way (a clearing marker has no model, so nothing).
      if (object == null || object === CLEARING || object === 45466) continue;
      const hull = objectBox(x, tx, ty, plane);
      if (hull) strokePoly(c, hull, RED, DIM, width);
      continue;
    }
    if (tile.state !== MIRROR_MOVABLE) continue;
    const poly = areaPoly(x.world, x.cam, x.w, x.h, tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE, plane);
    if (poly) {
      strokePoly(c, poly, RED, DIM, width);
      const [sw, se, ne, nw] = poly;
      const tri = tile.orientation === NE ? [nw, ne, se] : tile.orientation === SE ? [sw, se, ne] : tile.orientation === SW ? [nw, sw, se] : [sw, nw, ne];
      fillPoly(c, tri, RED);
    }
    if (s.premove !== 'OFF') drawPremove(x, s.premove, tx, ty, plane, tile.orientation);
  }
}

/** The green arrow on the tile a mirror is pushed from (the plugin dims it orange when the way is blocked; the tape has no collision map). */
function drawPremove(x: HubxScene, mode: PremoveMode, mx: number, my: number, plane: number, orientation: number): void {
  const [dx, dy, angle] = orientation === NE ? [0, -1, 0] : orientation === SE ? [-1, 0, 270] : orientation === SW ? [0, 1, 180] : [1, 0, 90];
  const cx = (mx + dx) * TILE + TILE / 2;
  const cy = (my + dy) * TILE + TILE / 2;
  const rad = (angle * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const pts: [number, number][] = [];
  for (const [px, py] of mode === 'ARROW' ? ARROW : COMPACT) {
    const p = ground(x, cx + Math.round(px * cos - py * sin), cy + Math.round(px * sin + py * cos), plane);
    if (!p) return;
    pts.push(p);
  }
  fillPoly(x.c, pts, ARROW_GREEN);
}

/** ProgressPieComponent on the source statue: 25 px across, filled from 12 o'clock anticlockwise, cyan (green at 0). */
function drawBeam(x: HubxScene, beam: NonNullable<ToaTick['beam']>): void {
  const at = ground(x, beam.x, beam.y, beam.plane);
  if (!at) return;
  const { c } = x;
  const colour = beam.progress === 0 ? '#00ff00' : '#00ffff';
  const d = 25;
  // Java's Arc2D frame and drawOval sit at the integer corner (position - diameter / 2).
  const r = (d / 2) * x.scale;
  const cx = Math.round(at[0]) - Math.trunc(d / 2) * x.scale + r;
  const cy = Math.round(at[1]) - Math.trunc(d / 2) * x.scale + r;
  const extent = (1 - beam.progress) * 2 * Math.PI;
  c.save();
  c.fillStyle = colour;
  c.beginPath();
  c.moveTo(cx, cy);
  c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 - extent, extent > 0);
  c.closePath();
  if (extent !== 0) c.fill();
  c.strokeStyle = colour;
  c.lineWidth = x.scale;
  c.beginPath();
  c.arc(cx, cy, r, 0, 2 * Math.PI);
  c.stroke();
  c.restore();
}

export const toaQol: HubxPlugin<ToaSettings, ToaTick> = {
  id: 'toaQol',
  label: 'Tombs of Amascut',
  hubName: 'tombs-of-amascut',
  enableKey: 'tombsofamascutplugin',
  settings: toaSettings,
  timeline: toaTimeline,
  scene(x, s, tick) {
    if (!tick) return;
    if (tick.het && tick.het.base[2] === x.plane) drawHet(x, s, tick.het);
    if (tick.beam && tick.beam.plane === x.plane) drawBeam(x, tick.beam);
  },
};
