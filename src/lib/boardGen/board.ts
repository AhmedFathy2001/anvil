// Dealing a board: a bingo grid, a race track or a plain list. Fills the blank squares and leaves
// everything else alone.
//
// It works from a budget: players who turn up x days x how much of it they want to play. The interesting
// one-off tiles (sets, clean runs, speed, drops) come first at whatever they take, then the tiles that
// can ask for any amount share out the hours that are left. How hard and how much are separate: a Hard
// board can be light, and a Relaxed one can be a month of work.
//
// Three promises: no two tiles ask for the same thing while there is anything else, nothing takes longer
// than the team has time for, and on a grid every row and column is about the same amount of work.

import type { ContentLevel } from '@/lib/contentLevels';
import { amountsOf, deal, seeded, shuffled, timeOf, type Difficulty } from './deal';
import { middleOf } from './kinds';
import { MIXES, type BoardSquare, type DealtTile, type Mix, type Pace, type PoolTask } from './types';

/** Lengths a host can pick from, short to long. */
export const BANDS: readonly [number, number][] = [[0.4, 2], [2, 6], [6, 16], [16, 75]];

/** The levels each difficulty deals from. */
export const LEVEL_RANGE: Record<Difficulty, readonly [ContentLevel, ContentLevel]> = { easy: [1, 2], mid: [1, 4], hard: [3, 6] };
/** Kinds with little at the top. Hard starts a level lower there, once the host asks for lots of them. */
const LOWER_TOP: readonly Mix[] = ['skilling', 'clues', 'wild', 'other'];
/** XP is open to anybody, so on a Hard board only a long grind of it counts as hard. */
const HARD_XP_HOURS = 12;

/** How much of it: hours a day for each player, and how many of the tiles ask for an amount. */
export const MUCH = {
  light: { name: 'Light', hoursADay: 0.75, share: 0.16, code: 'l' },
  steady: { name: 'Steady', hoursADay: 1.5, share: 0.32, code: 's' },
  grindy: { name: 'Grindy', hoursADay: 3, share: 0.5, code: 'g' },
  massive: { name: 'Massive', hoursADay: 5, share: 0.68, code: 'x' },
} as const;
export type Much = keyof typeof MUCH;
export const MUCHES = Object.keys(MUCH) as Much[];
export const DEFAULT_TEAM = 10;
export const MAX_TEAM = 200;
export const MAX_DAYS = 90;
/** Lengths a host can pick, for an event with no dates yet. */
export const LENGTHS: readonly (readonly [number, string])[] = [[2, 'Weekend'], [7, 'A week'], [14, '2 weeks'], [30, 'A month'], [60, '2 months']];

/** Read a line through these points at x, flat past both ends. */
function along(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points[points.length - 1][1];
}

/** Longest tile worth asking for, by the event's length. */
export function maxHours(days: number): number {
  return along([[1, 4], [2, 7], [7, 18], [14, 40], [30, 75], [60, 120], [90, 150]], days);
}

/** The longest a set, drop or feat is fun at. A two-month event has room for a real hunt. */
const oneOffHours = (days: number) => along([[14, 9], [30, 14], [60, 24]], days);

/**
 * How many of a team keep playing, on average over the event. Everybody turns up in a team of five; in
 * one of forty a third barely log in, and any event loses people after the first two weeks. A sweaty clan
 * loses fewer, a casual one more. Our estimate.
 */
export function activePlayers(s: Pick<BoardSettings, 'days' | 'team'> & { pace?: Pace }): number {
  const share = along([[5, 1], [10, 0.9], [20, 0.75], [40, 0.6], [100, 0.5]], s.team) * along([[14, 1], [30, 0.85], [60, 0.7]], s.days);
  return Math.max(1, Math.round(s.team * share ** (s.pace === 'sweaty' ? 0.5 : s.pace === 'casual' ? 1.25 : 1)));
}

export interface BoardSettings {
  days: number;
  difficulty: Difficulty;
  much: Much;
  /** How sweaty the clan is. */
  pace: Pace;
  /** Players on a team. */
  team: number;
  /** 0 none, 1 some, 2 lots. */
  mix: Record<Mix, 0 | 1 | 2>;
  /** Draw from the clan's own library tasks too. */
  own: boolean;
  /** Deal player kills too. Off unless the host asks: they are easy to fake. */
  pvp?: boolean;
  /** Leave out XP in the skills any fighting trains. Slayer stays. */
  noCombatXp?: boolean;
  /** Families the host asked to leave out. */
  out: string[];
}

export const DEFAULT_MIX: BoardSettings['mix'] = { bosses: 2, slayer: 1, raids: 1, skilling: 1, clues: 1, wild: 1, other: 1 };
export const DEFAULT_SETTINGS: BoardSettings = { days: 7, difficulty: 'mid', much: 'steady', pace: 'regular', team: DEFAULT_TEAM, mix: DEFAULT_MIX, own: false, out: [] };

/** Hours the whole team has for the board. */
export const budgetHours = (s: Pick<BoardSettings, 'days' | 'much' | 'team'> & { pace?: Pace }) => activePlayers(s) * MUCH[s.much].hoursADay * s.days;

/** The longest tile this team should be dealt. A host can still ask for more by name. */
export function capHours(s: Pick<BoardSettings, 'days' | 'much' | 'team'> & { pace?: Pace }): number {
  const budget = budgetHours(s);
  return s.much === 'light' ? Math.min(maxHours(s.days), Math.max(3, budget / 5)) : Math.max(Math.min(maxHours(s.days), Math.max(4, budget / 3)), budget / 8);
}

export type Slot =
  | { kind: 'kept'; square: BoardSquare }
  /** `pick`: the host asked for it by name, so it is locked and listed under "Must be on it". */
  | { kind: 'dealt'; tile: DealtTile; lock: boolean; pick?: boolean }
  | { kind: 'empty' };

const slotHours = (s: Slot) => (s.kind === 'dealt' ? s.tile.hours : s.kind === 'kept' ? (s.square.hours ?? 0) : 0);
export const slotFamilies = (s: Slot): string[] => (s.kind === 'dealt' ? [s.tile.task.family] : s.kind === 'kept' ? s.square.families : []);

/** The switch that lets a task on: its own, or the other one it belongs to. */
const kindOn = (task: PoolTask, mix: BoardSettings['mix']): Mix => (!mix[task.mix] && task.also && mix[task.also] ? task.also : task.mix);

/** The fewest worth a square. One raid clear is a warm-up, not a tile. */
export function leastOf(task: PoolTask): number {
  if (task.kind !== 'count') return 1;
  if (task.mix === 'raids') return task.level >= 5 || task.hours >= 1.5 ? 2 : task.level === 4 || task.style !== 'kills' ? 3 : 5;
  return task.hours >= 0.15 && task.hours < 2 ? 2 : 1;
}

/** Whether a tile suits the settings, whatever else is on the board. `loose` drops the lowest level and the smallest
 * amount, for a board that would have holes; `above` lets in content that many levels harder. */
export function fits(t: DealtTile, s: BoardSettings, loose = false, above = 0): boolean {
  const { task } = t;
  // A tile for five at once needs a team that can spare five.
  if (s.out.includes(task.family) || t.hours > capHours(s) || (task.crew ?? 0) * 1.6 > activePlayers(s)) return false;
  const [low, high] = LEVEL_RANGE[s.difficulty];
  if (task.level > high + above) return false;
  if (!loose && t.n < leastOf(task)) return false;
  if (!loose && s.difficulty === 'hard') {
    if (task.kind === 'xp' ? t.hours < HARD_XP_HOURS : task.level < (LOWER_TOP.includes(task.mix) && s.mix[task.mix] === 2 ? low - 1 : low)) return false;
  }
  if (task.kind === 'own') return s.own;
  return task.star && (!task.pvp || !!s.pvp) && !(task.combatXp && s.noCombatXp) && s.mix[kindOn(task, s.mix)] > 0;
}

/** A task at an amount, timed for the clan this board is for. */
export const dealFor = (task: PoolTask, n: number, s: Pick<BoardSettings, 'pace'>) => deal(task, n, s.pace);

/** Every task at every amount. */
export function candidates(pool: readonly PoolTask[], pace: Pace = 'regular'): DealtTile[] {
  return pool.flatMap((task) => amountsOf(task).map((n) => deal(task, n, pace)));
}

/** The round amount of a task closest to this many hours. */
function amountNear(task: PoolTask, hours: number, s: BoardSettings): DealtTile {
  return amountsOf(task).map((n) => dealFor(task, n, s)).reduce((a, t) => (Math.abs(Math.log(t.hours / hours)) < Math.abs(Math.log(a.hours / hours)) ? t : a));
}

/** Plain "N of it" tiles. A count with a catch (nobody dies, inside the time) is as good as a one-off. */
const isAmount = (t: PoolTask) => t.kind === 'xp' || (t.kind === 'count' && ['kills', 'clues', 'each', 'laps'].includes(t.style));

const oneOf = <T,>(list: readonly T[], rand: () => number) => list[Math.floor(rand() * list.length)];

/** How many times longer or shorter than wanted a tile may be, tried in turn. */
const CLOSE = [1.5, 2.5] as const;
const FAR = [5, Infinity] as const;

/** One tile about `want` hours long, from the closest lengths that have anything. */
function pick(cands: readonly DealtTile[], want: number, used: Map<string, number>, most: number, reaches: readonly number[], s: BoardSettings, rand: () => number, deep?: ReadonlyMap<Mix, number>): DealtTile | null {
  // A second tile about the same boss is still a different tile, until nothing else is left.
  // The very same tile never comes up twice, however full the board is of one kind, and nor does a build
  // beside a tile for one of its pieces.
  const free = cands.filter((c) => !used.has(`${c.task.id}@${c.n}`) && !used.has(`covered:${c.task.id}`) && !(c.task.oneOf && used.has(`oneOf:${c.task.oneOf}`)) && !(c.task.covers ?? []).some((id) => used.has(id)) && (used.get(c.task.family) ?? 0) < Math.max(most, deep?.get(kindOn(c.task, s.mix)) ?? 0) && (most > 2 || !used.has(c.task.id)));
  for (const reach of reaches) {
    const near = free.filter((c) => c.hours >= want / reach && c.hours <= want * reach);
    if (!near.length) continue;
    // Kind of content first, then the kind of tile, then the boss or skill: otherwise whatever has the
    // most entries in the pool would own the board.
    const kindOf = (c: DealtTile) => (c.task.kind === 'own' ? 'own' : kindOn(c.task, s.mix));
    const kinds = [...new Set(near.map(kindOf))];
    const weights = kinds.map((m) => (m === 'own' ? 2 : s.mix[m] === 2 ? 3 : 1));
    let r = rand() * weights.reduce((a, x) => a + x, 0);
    const kind = kinds[weights.findIndex((w) => (r -= w) <= 0)] ?? kinds[0];
    const ofKind = near.filter((c) => kindOf(c) === kind);
    const style = oneOf([...new Set(ofKind.map((c) => c.task.style))], rand);
    const ofStyle = ofKind.filter((c) => c.task.style === style);
    const family = oneOf([...new Set(ofStyle.map((c) => c.task.family))], rand);
    const task = oneOf([...new Set(ofStyle.filter((c) => c.task.family === family).map((c) => c.task))], rand);
    const sizes = ofStyle.filter((c) => c.task === task);
    return sizes.reduce((a, c) => (Math.abs(Math.log(c.hours / want)) < Math.abs(Math.log(a.hours / want)) ? c : a));
  }
  return null;
}

/** Row and column index lists of a grid. */
export function gridLines(grid: { rows: number; cols: number }): { rows: number[][]; cols: number[][] } {
  const span = (n: number) => Array.from({ length: n }, (_, i) => i);
  return {
    rows: span(grid.rows).map((r) => span(grid.cols).map((c) => r * grid.cols + c)),
    cols: span(grid.cols).map((c) => span(grid.rows).map((r) => r * grid.cols + c)),
  };
}

export const lineHours = (slots: readonly Slot[], line: number[]) => line.reduce((a, i) => a + (slots[i] ? slotHours(slots[i]) : 0), 0);

/** How uneven a set of lines is: 0 = every line the same work. */
const spread = (sums: number[]) => {
  const mean = sums.reduce((a, x) => a + x, 0) / sums.length;
  return sums.reduce((a, x) => a + (x - mean) ** 2, 0);
};

/** Fill every slot that is not the host's own tile and not locked. */
export function dealBoard(input: {
  slots: readonly Slot[];
  pool: readonly PoolTask[];
  settings: BoardSettings;
  shape: 'grid' | 'track' | 'list';
  grid: { rows: number; cols: number } | null;
  seed: number;
}): Slot[] {
  const { pool, settings, shape, grid } = input;
  const rand = seeded(input.seed);
  // A locked tile stays, at this clan's pace.
  const slots: Slot[] = input.slots.map((s) => {
    if (s.kind === 'kept') return s;
    if (s.kind !== 'dealt' || !s.lock) return { kind: 'empty' };
    const tile = dealFor(s.tile.task, s.tile.n, settings);
    return tile.hours === s.tile.hours ? s : { ...s, tile };
  });
  const used = new Map<string, number>();
  for (const s of slots) for (const f of slotFamilies(s)) used.set(f, (used.get(f) ?? 0) + 1);
  for (const s of slots) if (s.kind === 'dealt' && (s.tile.task.kind === 'drop' || s.tile.task.pieces)) {
    used.set(s.tile.task.id, 1);
    for (const id of s.tile.task.covers ?? []) used.set(`covered:${id}`, 1);
    if (s.tile.task.oneOf) used.set(`oneOf:${s.tile.task.oneOf}`, 1);
  }

  let free = slots.flatMap((s, i) => (s.kind === 'empty' ? [i] : []));
  const cap = capHours(settings);
  const everything = candidates(pool, settings.pace);
  const cands = everything.filter((c) => fits(c, settings));
  const amounts = cands.filter((c) => isAmount(c.task));
  const oneOffs = cands.filter((c) => !isAmount(c.task));
  // A board that is mostly raids wants more of them than there are raids: those may come up again, as
  // another tile.
  const deep = new Map<Mix, number>();
  const weight = (m: Mix) => (settings.mix[m] === 2 ? 3 : settings.mix[m]);
  const weights = MIXES.reduce((a, m) => a + weight(m), 0);
  for (const m of MIXES) {
    const families = new Set(cands.filter((c) => kindOn(c.task, settings.mix) === m && c.task.kind !== 'xp').map((c) => c.task.family)).size;
    const share = (weight(m) / Math.max(1, weights)) * slots.length;
    if (settings.mix[m] === 2 && families && share > families) deep.set(m, Math.min(5, Math.ceil(share / families)));
  }
  // Only worked out when a square would stay blank.
  let loose: DealtTile[][] | null = null;

  const budget = budgetHours(settings);
  let left = budget - slots.reduce((a, s) => a + slotHours(s), 0);
  const mean = Math.max(0.5, left / Math.max(1, free.length), (budget / slots.length) * 0.35);
  let dealt: Slot[] = [];
  const take = (want: number, first: readonly DealtTile[], second: readonly DealtTile[]) => {
    let tile: DealtTile | null = null;
    // The right length from the other kind, or a second tile about the same boss, beats the wrong length.
    for (const [most, reaches] of [[1, CLOSE], [2, CLOSE], [1, FAR], [2, FAR], [3, FAR]] as const) for (const from of [first, second]) tile ??= pick(from, want, used, most, reaches, settings, rand, deep);
    if (!tile) {
      // One kind on its own can run short: smaller amounts, then other amounts of what is already on,
      // then harder content than asked for. A blank square is the worst of them.
      loose ??= [0, 1, 2, 3].map((above) => everything.filter((c) => fits(c, settings, true, above)));
      for (const from of loose) for (const most of [3, Infinity]) tile ??= pick(from, want, used, most, FAR, settings, rand);
    }
    if (!tile) return void dealt.push({ kind: 'empty' });
    left -= tile.hours;
    used.set(tile.task.family, (used.get(tile.task.family) ?? 0) + 1);
    used.set(tile.task.id, 1);
    for (const id of tile.task.covers ?? []) used.set(`covered:${id}`, 1);
    if (tile.task.oneOf) used.set(`oneOf:${tile.task.oneOf}`, 1);
    used.set(`${tile.task.id}@${tile.n}`, 1);
    dealt.push({ kind: 'dealt', tile, lock: false });
  };
  /** Short to long around the middle, so a board has quick wins and big ones. */
  const stretch = (i: number, n: number, low: number, high: number) => low * (high / low) ** (n < 2 ? 0.5 : i / (n - 1));
  // The middle of an odd grid is the one people talk about: a set, a rare drop or a feat, and a long one.
  // The rest is balanced around it, so its row and column hold shorter tiles.
  const middle = shape === 'grid' && free.length > 4 ? middleOf(grid) : null;
  if (middle != null && free.includes(middle)) {
    const grand = oneOffs.filter((c) => c.hours <= mean * 4 && ['set', 'drop', 'feat', 'pet', 'each', 'clean'].includes(c.task.style));
    const top = Math.min(4, Math.max(...grand.map((c) => c.task.level), 1));
    const lots = grand.filter((c) => settings.mix[kindOn(c.task, settings.mix)] === 2);
    const hard = lots.filter((c) => c.task.level >= top - 1);
    take(Math.min(cap, mean * 2.4), hard.length ? hard : lots, grand);
    slots[middle] = dealt[0];
    dealt = [];
    free = free.filter((i) => i !== middle);
  }
  const many = Math.round(free.length * MUCH[settings.much].share);
  const few = free.length - many;
  // One-offs stay the length they are fun at, however big the event is.
  for (let i = few - 1; i >= 0; i--) take(Math.min(cap, Math.min(mean, oneOffHours(settings.days)) * stretch(i, few, 0.35, 2.4)), oneOffs, amounts);
  for (let i = many - 1; i >= 0; i--) take(Math.min(cap, Math.max(mean * 0.5, left / (i + 1)) * stretch(i, many, 0.7, 1.4)), amounts, oneOffs);

  if (shape === 'track') dealt.sort((a, b) => (a.kind === 'empty' ? 1 : b.kind === 'empty' ? -1 : slotHours(a) - slotHours(b)));
  const placed = shape === 'track' ? dealt : shuffled(dealt, rand);
  free.forEach((i, j) => (slots[i] = placed[j] ?? { kind: 'empty' }));

  if (shape === 'grid' && grid && free.length > 1) {
    const lines = gridLines(grid);
    const score = () => spread(lines.rows.map((l) => lineHours(slots, l))) + spread(lines.cols.map((l) => lineHours(slots, l)));
    let best = score();
    for (let q = 0; q < 1500; q++) {
      const i = free[Math.floor(rand() * free.length)];
      const j = free[Math.floor(rand() * free.length)];
      if (i === j) continue;
      [slots[i], slots[j]] = [slots[j], slots[i]];
      const now = score();
      if (now <= best) best = now;
      else [slots[i], slots[j]] = [slots[j], slots[i]];
    }
  }
  return slots;
}

/** A task the host asked for, at an amount that suits the event, locked onto a square that isn't. Null when every square is taken. */
export function withPick(slots: readonly Slot[], task: PoolTask, settings: BoardSettings, seed: number): Slot[] | null {
  const open = (kind: Slot['kind']) => slots.flatMap((s, i) => (s.kind === kind && !(s.kind === 'dealt' && s.lock) ? [i] : []));
  const free = open('empty').length ? open('empty') : open('dealt');
  if (!free.length) return null;
  const at = oneOf(free, seeded(seed));
  const tile = amountNear(task, Math.max(0.5, (budgetHours(settings) / slots.length) * 1.5), settings);
  return slots.map((s, i) => (i === at ? { kind: 'dealt', tile, lock: true, pick: true } : s));
}

/** What clans call things, for the search. "|" separates the names one stands for. */
const SHORT: Record<string, string> = {
  each: 'every', cox: 'chambers|every raid', tob: 'theatre|every raid', toa: 'tombs|every raid', tfa: 'fractured archive|clears of every raid|raids of any kind', cm: 'challenge mode', hmt: 'hard mode theatre|theatre of blood: hard', cg: 'corrupted gauntlet', gotr: 'rift',
  lms: 'last man standing', ca: 'combat task', cas: 'combat task', rc: 'runecraft', gwd: 'god wars', dt2: 'desert treasure', dks: 'dagannoth', dk: 'dagannoth', clog: 'collection log', pk: 'player kill',
  pvp: 'player', wildy: 'wilderness|callisto', jad: 'jad|tzhaar', jads: 'tzhaar', zuk: 'zuk|inferno', tbow: 'twisted bow', corp: 'corporeal', kbd: 'king black', kq: 'kalphite', bandos: 'graardor', arma: 'armadyl|kreearra',
  sara: 'saradomin|zilyana', zammy: 'zamorak|tsutsaroth', wt: 'wintertodt', dwh: 'dragon warhammer', bcp: 'bandos chestplate', skilling: 'skill', colo: 'colosseum|sol heredit', bludgeon: 'bludgeon', whip: 'abyssal whip',
  sra: 'soulreaper', nox: 'noxious', hally: 'halberd', dhl: 'dragon hunter lance', zcb: 'zaryte crossbow', tsotd: 'toxic staff', gs: 'godsword',
};
/** Whether a word is short for something in this text (lower case, no apostrophes): "tfa", "tbow". */
export const shortFor = (word: string, text: string) => Object.hasOwn(SHORT, word) && SHORT[word].split('|').some((x) => text.includes(x));
/** Tasks matching what somebody typed: every word has to be there, the closest names first. */
export function searchTasks(pool: readonly PoolTask[], query: string, limit = 8): PoolTask[] {
  const plain = (x: string) => x.toLowerCase().replace(/['’]/g, '');
  const words = plain(query).split(/[^a-z0-9]+/).filter((w) => w && !/^\d+$/.test(w));
  if (!words.length) return [];
  const hits: { t: PoolTask; score: number }[] = [];
  for (const t of pool) {
    const text = ` ${plain(`${t.label} ${t.groupName} ${t.kind === 'xp' ? 'xp skill' : ''}`)}`;
    const found = (w: string) => text.includes(` ${w}`) || (w.length > 3 && text.includes(w));
    if (!words.every((w) => found(w) || shortFor(w, text))) continue;
    const name = plain(t.label);
    hits.push({ t, score: (words.some((w) => name.startsWith(w)) ? 0 : 2) + (t.kind === 'count' || t.kind === 'xp' ? 0 : 1) + (t.star ? 0 : 1) + name.split('(')[0].length / 200 });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit).map((h) => h.t);
}

/**
 * Up to `limit` tiles to swap this one for, best match first: as hard, as long at this
 * clan's pace and at the other end of the scale, and the same kind of thing where there is one. `page` moves on to the next few.
 */
export function swapsFor(tile: DealtTile, slots: readonly Slot[], pool: readonly PoolTask[], settings: BoardSettings, page = 0, limit = 4): DealtTile[] {
  const taken = new Set(slots.flatMap(slotFamilies));
  const others = slots.flatMap((s) => (s.kind === 'dealt' && s.tile.task.id !== tile.task.id ? [s.tile.task] : []));
  const ids = new Set(others.map((t) => t.id));
  const covered = new Set(others.flatMap((t) => t.covers ?? []));
  const time = (t: DealtTile) => timeOf(t.task, settings.pace === 'sweaty' ? 'regular' : settings.pace) * t.n;
  const fast = (t: DealtTile) => t.task.strong * t.n;
  const off = (a: number, b: number) => Math.abs(Math.log(a / b));
  const best = new Map<string, { t: DealtTile; score: number }>();
  for (const task of pool) {
    if (taken.has(task.family) || covered.has(task.id) || (task.oneOf && others.some((t) => t.oneOf === task.oneOf)) || (task.covers ?? []).some((id) => ids.has(id)) || Math.abs(task.level - tile.task.level) > 1) continue;
    const t = amountNear(task, tile.hours, settings);
    const apart = Math.max(off(time(t), time(tile)), off(fast(t), fast(tile)));
    if (apart > Math.log(1.6) || !fits(t, settings, true)) continue;
    const score = Math.abs(task.level - tile.task.level) * 1.2 + apart * 1.5 + (task.mix === tile.task.mix ? 0 : 0.8) + (task.style === tile.task.style ? 0 : 0.3);
    const held = best.get(task.family);
    if (!held || score < held.score) best.set(task.family, { t, score });
  }
  const list = [...best.values()].sort((a, b) => a.score - b.score || (a.t.task.id < b.t.task.id ? -1 : 1)).map((x) => x.t);
  const from = list.length > limit ? (page * limit) % list.length : 0;
  return [...list, ...list].slice(from, from + Math.min(limit, list.length));
}
