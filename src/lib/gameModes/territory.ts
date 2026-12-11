// Territory war (rules.territory): the pure rules. Which tile decides which region, who may attack
// what, who holds a region after a tick, how homes are dealt, and the points a team's holds earn.
// No database: the tick (lib/gameModes/territoryDb), the board and the tests share every answer.
//
// How it plays: every region of the map is a competitive tile (lib/competeRules). The best result
// on it holds the region, but only a team ALLOWED to attack it counts: one that already holds it,
// or (attack 'adjacent', the default) one that holds a bordering region. Homes count as held from
// the start, and can be lost like anything else. A team that holds nothing at all (it lost every
// region, or joined after the homes were dealt) may strike anywhere, so nobody is ever out of it.
// Each region held earns its worth an hour (`regionWorth`, else `pointsPerHour`); holding a whole area
// adds `areaBonus` an hour.

import type { TerritoryRules } from '@/lib/gameModes/rules';
import { AREAS, DISTANCES, REGION_KEYS, type RegionKey, isRegionKey, neighbours } from '@/lib/gameModes/territoryMap';

export const TERRITORY_HOW_TO_PLAY = 'Beat the results on your gold bar to take or keep regions. Every region you hold earns points each hour.';

type WorthRules = Pick<TerritoryRules, 'pointsPerHour' | 'areaBonus'> & { regionWorth?: Record<string, number> };

/** What one region earns its holder an hour. */
export function regionWorth(region: string, rules: Pick<WorthRules, 'pointsPerHour' | 'regionWorth'>): number {
  const w = rules.regionWorth?.[region];
  return typeof w === 'number' && Number.isFinite(w) ? w : rules.pointsPerHour;
}

export const HOUR_MS = 3_600_000;

// ─── Which tile decides which region ───────────────────────────────────────────────────────

/**
 * Region → the tile that decides it. A region the rules map to a tile still on the board keeps it;
 * the rest take the board's tiles in position order (region i ↔ the i-th tile), skipping any tile
 * already mapped. A region left without a tile (a board with fewer than 11) maps to null.
 */
export function regionTiles(rules: Pick<TerritoryRules, 'regions'>, tiles: readonly { id: number; position: number }[]): Record<RegionKey, number | null> {
  const sorted = [...tiles].sort((a, b) => a.position - b.position || a.id - b.id);
  const onBoard = new Set(sorted.map((t) => t.id));
  const out = {} as Record<RegionKey, number | null>;
  const used = new Set<number>();
  for (const key of REGION_KEYS) {
    const id = rules.regions?.[key];
    if (id != null && onBoard.has(id) && !used.has(id)) {
      out[key] = id;
      used.add(id);
    }
  }
  REGION_KEYS.forEach((key, i) => {
    if (out[key] != null) return;
    const byPos = sorted[i];
    const pick = byPos && !used.has(byPos.id) ? byPos : sorted.find((t) => !used.has(t.id));
    out[key] = pick ? pick.id : null;
    if (pick) used.add(pick.id);
  });
  return out;
}

// ─── Who may attack what ───────────────────────────────────────────────────────────────────

/**
 * May a team that holds `held` take `region`? It may always keep what it holds. With 'adjacent' it
 * may take a region bordering one it holds; a team holding nothing may strike anywhere.
 */
export function canAttack(region: string, held: ReadonlySet<string>, attack: TerritoryRules['attack']): boolean {
  if (attack === 'any' || held.has(region) || held.size === 0) return true;
  return neighbours(region).some((n) => held.has(n));
}

/** Region → holder team, from the open holds. */
export type Holdings = Record<string, number | null>;

/** Team → the regions it holds. */
export function heldByTeam(holdings: Holdings): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const [region, team] of Object.entries(holdings)) {
    if (team == null) continue;
    if (!out.has(team)) out.set(team, new Set());
    out.get(team)!.add(region);
  }
  return out;
}

/**
 * The regions a team can still win or keep right now: the ones it holds, plus (attack 'adjacent')
 * the ones bordering them. With attack 'any', or holding nothing at all, that is every region.
 * Same answer canAttack gives the tick, so the plugin watches exactly what could count.
 */
export function reachableRegions(teamId: number, holdings: Holdings, attack: TerritoryRules['attack']): Set<RegionKey> {
  const held = heldByTeam(holdings).get(teamId) ?? new Set<string>();
  return new Set(REGION_KEYS.filter((key) => canAttack(key, held, attack)));
}

/**
 * The board tiles a team's plugin should watch (lib/pluginConfigEnrolled): every tile that decides a
 * region the team can reach, plus any tile that decides no region at all (a board with more tiles
 * than regions keeps its extras as plain tiles). `tiles` are the board cells (no combo parts).
 */
export function territoryWatchTiles(
  rules: Pick<TerritoryRules, 'regions' | 'attack'>,
  tiles: readonly { id: number; position: number }[],
  holdings: Holdings,
  teamId: number,
): Set<number> {
  const byRegion = regionTiles(rules, tiles);
  const reach = reachableRegions(teamId, holdings, rules.attack);
  const regionTileIds = new Set<number>();
  const out = new Set<number>();
  for (const key of REGION_KEYS) {
    const id = byRegion[key];
    if (id == null) continue;
    regionTileIds.add(id);
    if (reach.has(key)) out.add(id);
  }
  for (const t of tiles) if (!regionTileIds.has(t.id)) out.add(t.id);
  return out;
}

/**
 * Who holds a region after this tick: the best-ranked team allowed to attack it (the holder always
 * is). `ranked` is the tile's standings, best first (lib/competeRules rankCompete). No eligible result
 * leaves the region as it was: held stays held, unclaimed stays unclaimed.
 */
export function resolveHolder(
  region: string,
  current: number | null,
  ranked: readonly number[],
  held: ReadonlyMap<number, ReadonlySet<string>>,
  attack: TerritoryRules['attack'],
  teamIds?: ReadonlySet<number>,
): number | null {
  for (const team of ranked) {
    if (teamIds && !teamIds.has(team)) continue;
    if (team === current || canAttack(region, held.get(team) ?? new Set(), attack)) return team;
  }
  return current;
}

export interface Capture {
  region: RegionKey;
  from: number | null;
  to: number;
}

/**
 * Every region's holder after one tick, from the holdings as the tick found them (so one tick moves
 * a front by one region at most: a region taken this tick opens its neighbours on the next one).
 */
export function resolveCaptures(
  holdings: Holdings,
  rankedByRegion: Record<string, readonly number[]>,
  attack: TerritoryRules['attack'],
  teamIds?: ReadonlySet<number>,
): Capture[] {
  const held = heldByTeam(holdings);
  const out: Capture[] = [];
  for (const region of REGION_KEYS) {
    const now = holdings[region] ?? null;
    const next = resolveHolder(region, now, rankedByRegion[region] ?? [], held, attack, teamIds);
    if (next != null && next !== now) out.push({ region, from: now, to: next });
  }
  return out;
}

/**
 * Hourly flips happen on the first tick at or after each hour boundary. `lastMs` = the last tick that
 * evaluated (null = none known since the process started: evaluate only in the hour's first ten
 * minutes, so a restart mid-hour waits for the next boundary rather than flipping off the clock).
 */
export function flipDue(flip: TerritoryRules['flip'], nowMs: number, lastMs: number | null): boolean {
  if (flip === 'instant') return true;
  const hour = Math.floor(nowMs / HOUR_MS);
  if (lastMs != null) return hour > Math.floor(lastMs / HOUR_MS);
  return nowMs - hour * HOUR_MS < 10 * 60_000;
}

/** The next hour boundary after `nowMs` (for "changes hands at 14:00"). */
export function nextHourMs(nowMs: number): number {
  return (Math.floor(nowMs / HOUR_MS) + 1) * HOUR_MS;
}

// ─── Homes ─────────────────────────────────────────────────────────────────────────────────

/** A small seeded generator (mulberry32): the same seed deals the same homes. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from numbers (an event id and its team ids). */
export function seedOf(...parts: number[]): number {
  let h = 2166136261;
  for (const p of parts) {
    h ^= p & 0xffffffff;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function spread(regions: readonly string[]): [number, number] {
  let min = Infinity;
  let sum = 0;
  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      const d = DISTANCES[regions[i]]?.[regions[j]] ?? 0;
      min = Math.min(min, d);
      sum += d;
    }
  }
  return [min === Infinity ? 0 : min, sum];
}

/**
 * Deal a home to every team without one, spread as far apart as the map allows: the dealt homes and
 * the fixed ones (picked or assigned) together maximise the smallest distance between any two, then
 * the total. Seeded, so a re-run deals the same. More teams than free regions: the rest get none.
 */
export function dealHomes(teamIds: readonly number[], fixed: ReadonlyMap<number, string>, seed: number): Map<number, RegionKey> {
  const rand = seededRandom(seed);
  const out = new Map<number, RegionKey>();
  for (const [team, region] of fixed) if (teamIds.includes(team) && isRegionKey(region)) out.set(team, region);
  const taken = new Set<string>(out.values());
  const need = teamIds.filter((t) => !out.has(t));
  const free = REGION_KEYS.filter((k) => !taken.has(k));
  const n = Math.min(need.length, free.length);
  if (n === 0) return out;
  let best: string[] = [];
  let bestScore: [number, number] = [-1, -1];
  // Greedy farthest-point from many seeded starts; keep the best spread found.
  for (let trial = 0; trial < 64; trial++) {
    const chosen: string[] = [];
    const pool = [...free];
    while (chosen.length < n) {
      const all = [...taken, ...chosen];
      let top: string[] = [];
      let topScore: [number, number] = [-1, -1];
      for (const r of pool) {
        const s = all.length ? spread([...all, r]) : [0, 0] as [number, number];
        if (s[0] > topScore[0] || (s[0] === topScore[0] && s[1] > topScore[1])) {
          topScore = s;
          top = [r];
        } else if (s[0] === topScore[0] && s[1] === topScore[1]) top.push(r);
      }
      const pick = top[Math.floor(rand() * top.length)];
      chosen.push(pick);
      pool.splice(pool.indexOf(pick as RegionKey), 1);
    }
    const score = spread([...taken, ...chosen]);
    if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) {
      bestScore = score;
      best = chosen;
    }
  }
  // Which team gets which of the chosen regions: shuffled with the same seed.
  const order = [...need];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  order.slice(0, n).forEach((team, i) => out.set(team, best[i] as RegionKey));
  return out;
}

// ─── Points ────────────────────────────────────────────────────────────────────────────────

export interface HoldInterval {
  region: string;
  teamId: number;
  fromMs: number;
  /** Null = still held. */
  toMs: number | null;
}

type Span = [number, number];

function merge(spans: Span[]): Span[] {
  const s = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const sp of s) {
    const last = out[out.length - 1];
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]);
    else out.push([sp[0], sp[1]]);
  }
  return out;
}

function intersect(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) out.push([lo, hi]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

const total = (spans: Span[]) => spans.reduce((n, [a, b]) => n + (b - a), 0);

export interface TerritoryScore {
  /** Whole points: region-hours × each region's worth + area-hours × areaBonus, floored once at the end. */
  points: number;
  /** Hours of region holding (fractional). */
  regionHours: number;
  /** Hours of whole-area holding (fractional), all areas together. */
  areaHours: number;
}

/**
 * Each team's points from its hold history, clamped to the event window and to now. Fractions are
 * kept through the sum and floored once, so twelve 5-minute holds make an hour, not nothing.
 */
export function territoryPoints(
  holds: readonly HoldInterval[],
  window: { startMs: number; endMs: number | null },
  nowMs: number,
  rules: WorthRules,
): Map<number, TerritoryScore> {
  const stop = Math.min(nowMs, window.endMs ?? Infinity);
  const byTeam = new Map<number, Map<string, Span[]>>();
  for (const h of holds) {
    const a = Math.max(h.fromMs, window.startMs);
    const b = Math.min(h.toMs ?? stop, stop);
    if (!(b > a)) continue;
    if (!byTeam.has(h.teamId)) byTeam.set(h.teamId, new Map());
    const regions = byTeam.get(h.teamId)!;
    if (!regions.has(h.region)) regions.set(h.region, []);
    regions.get(h.region)!.push([a, b]);
  }
  const out = new Map<number, TerritoryScore>();
  for (const [team, regions] of byTeam) {
    const merged = new Map([...regions].map(([r, s]) => [r, merge(s)]));
    let regionMs = 0;
    let earnedMs = 0;
    for (const [r, s] of merged) {
      const t = total(s);
      regionMs += t;
      earnedMs += t * regionWorth(r, rules);
    }
    let areaMs = 0;
    for (const area of AREAS) {
      let spans: Span[] | null = null;
      for (const r of area.regions) {
        const s: Span[] = merged.get(r) ?? [];
        spans = spans == null ? s : intersect(spans, s);
        if (!spans.length) break;
      }
      areaMs += total(spans ?? []);
    }
    const regionHours = regionMs / HOUR_MS;
    const areaHours = areaMs / HOUR_MS;
    out.set(team, { points: Math.floor(earnedMs / HOUR_MS + areaHours * rules.areaBonus + 1e-9), regionHours, areaHours });
  }
  return out;
}

/** What a team earns an hour right now: each held region's worth + whole areas × areaBonus. */
export function incomePerHour(held: ReadonlySet<string>, rules: WorthRules): number {
  let n = 0;
  for (const r of held) n += regionWorth(r, rules);
  return n + areasHeld(held).length * rules.areaBonus;
}

/** The areas a team holds whole. */
export function areasHeld(held: ReadonlySet<string>): string[] {
  return AREAS.filter((a) => a.regions.every((r) => held.has(r))).map((a) => a.key);
}

/** "+3 an hour" words. */
export function perHourWords(n: number): string {
  return `+${n} an hour`;
}

// ─── The recap ─────────────────────────────────────────────────────────────────────────────

export interface TerritoryAwards {
  /** The longest single hold of one region. */
  longestHold: { teamId: number; region: RegionKey; hours: number } | null;
  /** The team that took the most regions (homes don't count). */
  mostCaptures: { teamId: number; count: number } | null;
  /** The last region taken in the final hour. */
  lastSteal: { teamId: number; region: RegionKey; minutesLeft: number } | null;
}

/** The recap's awards from a war's hold history, clamped to the window. Pure. */
export function territoryAwards(
  holds: readonly { regionKey: string; teamId: number; fromMs: number; toMs: number | null }[],
  window: { startMs: number; endMs: number },
  visible: (teamId: number) => boolean = () => true,
): TerritoryAwards {
  let longestHold: TerritoryAwards['longestHold'] = null;
  const captures = new Map<number, number>();
  let lastSteal: TerritoryAwards['lastSteal'] = null;
  for (const h of holds) {
    if (!visible(h.teamId)) continue;
    const a = Math.max(h.fromMs, window.startMs);
    const b = Math.min(h.toMs ?? window.endMs, window.endMs);
    const hours = (b - a) / HOUR_MS;
    if (hours > 0 && (!longestHold || hours > longestHold.hours)) longestHold = { teamId: h.teamId, region: h.regionKey as RegionKey, hours };
    // A hold opened after the start was taken, not dealt (homes open at the start itself).
    if (h.fromMs > window.startMs + 60_000 && h.fromMs < window.endMs) {
      captures.set(h.teamId, (captures.get(h.teamId) ?? 0) + 1);
      const left = window.endMs - h.fromMs;
      if (left <= HOUR_MS && (!lastSteal || left / 60_000 < lastSteal.minutesLeft)) {
        lastSteal = { teamId: h.teamId, region: h.regionKey as RegionKey, minutesLeft: Math.max(0, Math.round(left / 60_000)) };
      }
    }
  }
  let mostCaptures: TerritoryAwards['mostCaptures'] = null;
  for (const [teamId, count] of captures) if (!mostCaptures || count > mostCaptures.count) mostCaptures = { teamId, count };
  return { longestHold, mostCaptures, lastSteal };
}
