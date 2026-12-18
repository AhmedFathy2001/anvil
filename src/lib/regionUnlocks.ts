// Point Hunt region unlocks (events.rules.regionUnlocks). Every tile belongs to a region of Gielinor
// (the eleven territory regions, lib/gameModes/territoryMap) or to Anywhere. A team starts with one
// region and opens more as it scores: one more at each threshold, up to `max`, the captain picking
// which. Only tiles in the team's regions, and Anywhere tiles, can be completed.
//
// THE LOCK RULE: a tile in a region the team hasn't opened can't be completed (lib/completionGate
// refuses it with "Unlock <Region> to score this"), and the plugin doesn't watch it
// (lib/pluginConfigEnrolled). Evidence a member submits for it stays pending, like any refused
// credit, and counts once the region is opened. Nothing is ever taken away: a pick is permanent, and
// a completion that landed stays.
//
// Pure: no db, so the settings card, the board, the gate and the tests read the same maths.

import { BOSSES } from '@/lib/constants';
import { REGION_KEYS, type RegionKey, isRegionKey, regionName } from '@/lib/gameModes/territoryMap';
import { REGION_SHAPES } from '@/lib/gameModes/territoryShapes';

export const ANYWHERE = 'anywhere' as const;
export type TileRegion = RegionKey | typeof ANYWHERE;

/** Every tag a tile can carry, regions first in map order, Anywhere last. */
export const TILE_REGIONS: readonly TileRegion[] = [...REGION_KEYS, ANYWHERE];

export type RegionStart = 'pick' | 'misthalin';

export interface RegionUnlockRules {
  /** Most regions a team can hold, the starting one included (1..11). */
  max: number;
  /** Even steps: a new region every this many points. */
  every: number;
  /** Set by hand: the points for regions 2..max, ascending. Null = even steps of `every`. */
  thresholds: number[] | null;
  /** 'pick': each captain picks a starting region before the start. 'misthalin': everyone starts there. */
  start: RegionStart;
}

export const REGION_MAX = REGION_KEYS.length;
export const REGION_EVERY_MIN = 50;
export const REGION_EVERY_MAX = 1000;
export const REGION_EVERY_STEP = 50;
export const REGION_THRESHOLD_MAX = 1_000_000;

export const DEFAULT_REGION_UNLOCKS: RegionUnlockRules = { max: 4, every: 200, thresholds: null, start: 'pick' };

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** The stored key read back; null = region unlocks off. Lenient: bad parts fall back to the defaults. */
export function parseRegionUnlocks(raw: unknown): RegionUnlockRules | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const max = isInt(o.max) ? Math.min(REGION_MAX, Math.max(1, o.max)) : DEFAULT_REGION_UNLOCKS.max;
  const every = isInt(o.every) ? Math.min(REGION_THRESHOLD_MAX, Math.max(1, o.every)) : DEFAULT_REGION_UNLOCKS.every;
  let thresholds: number[] | null = null;
  if (Array.isArray(o.thresholds) && o.thresholds.length && o.thresholds.every((t) => isInt(t) && t > 0)) {
    thresholds = (o.thresholds as number[]).slice(0, max - 1).map((t) => Math.min(REGION_THRESHOLD_MAX, t));
  }
  return { max, every, thresholds: thresholds && thresholds.length ? thresholds : null, start: o.start === 'misthalin' ? 'misthalin' : 'pick' };
}

/** What's wrong with an API-supplied `rules.regionUnlocks`, or null when it's fine (null itself = off). */
export function regionUnlocksError(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'rules.regionUnlocks must be an object or null';
  const o = raw as Record<string, unknown>;
  if (o.max !== undefined && (!isInt(o.max) || o.max < 1 || o.max > REGION_MAX)) return `rules.regionUnlocks.max must be a whole number from 1 to ${REGION_MAX}`;
  if (o.every !== undefined && (!isInt(o.every) || o.every < 1 || o.every > REGION_THRESHOLD_MAX)) return `rules.regionUnlocks.every must be a whole number of points from 1 to ${REGION_THRESHOLD_MAX}`;
  if (o.start !== undefined && o.start !== 'pick' && o.start !== 'misthalin') return "rules.regionUnlocks.start must be 'pick' or 'misthalin'";
  if (o.thresholds !== undefined && o.thresholds !== null) {
    if (!Array.isArray(o.thresholds)) return 'rules.regionUnlocks.thresholds must be a list of points';
    let prev = 0;
    for (const t of o.thresholds) {
      if (!isInt(t) || t < 1 || t > REGION_THRESHOLD_MAX) return `each unlock must be a whole number of points from 1 to ${REGION_THRESHOLD_MAX}`;
      if (t <= prev) return 'each unlock must need more points than the one before';
      prev = t;
    }
  }
  return null;
}

/**
 * The points each unlock needs: regions 2..max, ascending (empty at max 1). Custom thresholds win
 * where set; a list shorter than the regions carries on in even steps from its last value, so raising
 * `max` never leaves a region with no threshold.
 */
export function unlockThresholds(r: RegionUnlockRules): number[] {
  const out: number[] = [];
  for (let k = 1; k < r.max; k++) {
    const custom = r.thresholds?.[k - 1];
    const prev = out[k - 2] ?? 0;
    const v = custom != null ? custom : (r.thresholds ? prev + r.every : r.every * k);
    out.push(Math.max(prev + 1, v));
  }
  return out;
}

/** "a, b and c". */
export function joinAnd(items: readonly string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The settings card's live line: "Start with 1, unlock at 200, 400 and 600 points." */
export function regionPlanLine(r: RegionUnlockRules): string {
  const t = unlockThresholds(r);
  if (!t.length) return 'Every team keeps its starting region. No unlocks.';
  return `Start with 1, unlock at ${joinAnd(t.map(String))} points.`;
}

/** How many regions a team with `points` may hold: its start plus one per threshold reached. */
export function regionsAllowed(r: RegionUnlockRules, points: number): number {
  return 1 + unlockThresholds(r).filter((t) => points >= t).length;
}

export interface RegionProgress {
  /** Regions the team may hold now. */
  allowed: number;
  /** Regions it holds (the implied Misthalin start included). */
  held: number;
  /** Picks it is owed and hasn't made (0 when none). */
  pending: number;
  /** The threshold it passed for the oldest pick it owes; null when nothing is owed or the owed pick is the start. */
  reached: number | null;
  /** The next threshold ahead, or null when every region is earned. */
  next: number | null;
  /** Points to the next threshold. */
  toGo: number | null;
  /** Holds `max` regions. */
  full: boolean;
}

/** Where a team stands on the ladder. `held` counts every region it holds, the implied start included. */
export function regionProgress(r: RegionUnlockRules, points: number, held: number): RegionProgress {
  const t = unlockThresholds(r);
  const allowed = regionsAllowed(r, points);
  const pending = Math.max(0, allowed - held);
  // The pick owed is for region `held + 1`; region 1 is the start (no threshold).
  const reached = pending > 0 && held >= 1 ? t[held - 1] ?? null : null;
  const next = t.find((x) => x > points) ?? null;
  return { allowed, held, pending, reached, next, toGo: next != null ? next - points : null, full: held >= r.max };
}

/** Whether a tile tagged `region` can score for a team holding `unlocked`. */
export function regionOpen(region: TileRegion, unlocked: ReadonlySet<string>): boolean {
  return region === ANYWHERE || unlocked.has(region);
}

/** The refusal a locked tile gets everywhere: the gate, the board, the plugin. */
export function lockedReason(region: TileRegion): string {
  return `Unlock ${tileRegionName(region)} to score this.`;
}

export function tileRegionName(region: TileRegion | string): string {
  return region === ANYWHERE ? 'Anywhere' : regionName(region);
}

export function isTileRegion(v: unknown): v is TileRegion {
  return v === ANYWHERE || isRegionKey(v);
}

/** The regions a team holds, from its stored rows plus the implied start. */
export function heldRegions(r: RegionUnlockRules, picked: readonly string[]): Set<string> {
  const s = new Set(picked.filter(isRegionKey));
  if (r.start === 'misthalin') s.add('misthalin');
  return s;
}

/**
 * May the team pick `region` now? Null = yes, else the reason. `started`/`ended` are the event's
 * clock; the starting pick (teams pick, nothing held yet) may be made before the start.
 */
export function pickRefusal(args: {
  rules: RegionUnlockRules;
  region: string;
  held: ReadonlySet<string>;
  points: number;
  started: boolean;
  ended: boolean;
}): string | null {
  const { rules, region, held, points, started, ended } = args;
  if (!isRegionKey(region)) return 'Pick one of the regions.';
  if (held.has(region)) return `${regionName(region)} is already yours.`;
  if (ended) return 'The event is over.';
  if (held.size >= rules.max) return `Your team holds all ${rules.max} regions.`;
  const startPick = held.size === 0;
  if (!startPick && !started) return 'Picks open once the event starts.';
  if (!startPick && regionsAllowed(rules, points) <= held.size) {
    const next = regionProgress(rules, points, held.size).next;
    return next != null ? `Your next pick opens at ${next} points.` : 'No picks left.';
  }
  return null;
}

// ---- Auto-tagging: which region a tile's content lives in. ----

/** Boss / raid / minigame keys (lib/constants BOSSES, hiscores activities) → region. Unknown → Anywhere. */
export const CONTENT_REGION: Readonly<Record<string, RegionKey>> = {
  // Kourend and Kebos
  alchemicalHydra: 'kourend', sarachnis: 'kourend', chambersOfXeric: 'kourend', chambersOfXericChallengeMode: 'kourend',
  wintertodt: 'kourend', skotizo: 'kourend', hespori: 'kourend', vardorvis: 'kourend',
  // Varlamore
  amoxliatl: 'varlamore', hueycoatl: 'varlamore', solHeredit: 'varlamore', lunarChests: 'varlamore', doomOfMokhaiotl: 'varlamore', colosseumGlory: 'varlamore',
  // Fremennik
  vorkath: 'fremennik', dagannothPrime: 'fremennik', dagannothRex: 'fremennik', dagannothSupreme: 'fremennik',
  phantomMuspah: 'fremennik', dukeSucellus: 'fremennik',
  // Tirannwn
  zulrah: 'tirannwn', gauntlet: 'tirannwn', corruptedGauntlet: 'tirannwn', zalcano: 'tirannwn',
  // Kandarin
  kraken: 'kandarin', thermonuclearSmokeDevil: 'kandarin',
  // Asgarnia
  giantMole: 'asgarnia', cerberus: 'asgarnia', commanderZilyana: 'asgarnia', generalGraardor: 'asgarnia',
  kreeArra: 'asgarnia', krilTsutsaroth: 'asgarnia', nex: 'asgarnia', royalTitans: 'asgarnia', whisperer: 'asgarnia',
  // Wilderness
  callisto: 'wilderness', artio: 'wilderness', venenatis: 'wilderness', spindel: 'wilderness', vetion: 'wilderness',
  calvarion: 'wilderness', scorpia: 'wilderness', chaosElemental: 'wilderness', chaosFanatic: 'wilderness',
  crazyArchaeologist: 'wilderness', kingBlackDragon: 'wilderness', corporealBeast: 'wilderness',
  // Misthalin
  scurrius: 'misthalin', obor: 'misthalin', bryophyta: 'misthalin', abyssalSire: 'misthalin', brutus: 'misthalin',
  // Morytania
  barrows: 'morytania', theatreOfBlood: 'morytania', theatreOfBloodHardMode: 'morytania', nightmare: 'morytania',
  phosanisNightmare: 'morytania', grotesqueGuardians: 'morytania', araxxor: 'morytania',
  // Karamja
  tzTokJad: 'karamja', tzKalZuk: 'karamja',
  // Kharidian Desert
  kalphiteQueen: 'desert', tombsOfAmascut: 'desert', tombsOfAmascutExpertMode: 'desert', tempoross: 'desert', leviathan: 'desert',
};

/** Names players and the plugin use that aren't a boss label or alias: activities, places, chests. */
const EXTRA_NAMES: Readonly<Record<string, RegionKey>> = {
  'fight caves': 'karamja', 'inferno': 'karamja', 'tzhaar-ket-rak': 'karamja', 'fire cape': 'karamja', 'infernal cape': 'karamja',
  'fortis colosseum': 'varlamore', 'colosseum': 'varlamore', 'lunar chest': 'varlamore', 'perilous moons': 'varlamore',
  'barbarian assault': 'kandarin', 'hallowed sepulchre': 'morytania', 'revenants': 'wilderness', 'revenant': 'wilderness',
  'crystalline hunllef': 'tirannwn', 'corrupted hunllef': 'tirannwn', 'unsired': 'misthalin', 'dusk': 'morytania',
  'god wars dungeon': 'asgarnia', 'godsword': 'asgarnia', 'dagannoth kings': 'fremennik', 'kalphite': 'desert',
  'chambers of xeric': 'kourend', 'theatre of blood': 'morytania', 'tombs of amascut': 'desert',
};

/** Achievement diary areas (lib/constants DIARY_AREAS) → region. */
const DIARY_REGION: Readonly<Record<string, RegionKey>> = {
  ardougne: 'kandarin', desert: 'desert', falador: 'asgarnia', fremennik: 'fremennik', kandarin: 'kandarin',
  karamja: 'karamja', 'kourend & kebos': 'kourend', 'lumbridge & draynor': 'misthalin', morytania: 'morytania',
  varrock: 'misthalin', 'western provinces': 'tirannwn', wilderness: 'wilderness',
};

// Possessives go ("Vorkath's head" reads as Vorkath), then other apostrophes (Kree'Arra).
const norm = (s: string) => s.toLowerCase().replace(/[’']s\b/g, '').replace(/[’']/g, '').replace(/[^a-z0-9&-]+/g, ' ').trim();

/** Every name we recognise (boss labels, aliases, extra names) → its region and the name to show. Ambiguous names left out. */
const NAME_INDEX: ReadonlyMap<string, { region: RegionKey; shown: string }> = (() => {
  const seen = new Map<string, { region: RegionKey; shown: string } | null>();
  const add = (name: string, region: RegionKey, shown: string) => {
    const k = norm(name);
    if (k.length < 3) return;
    const had = seen.get(k);
    if (had === undefined) seen.set(k, { region, shown });
    else if (had && had.region !== region) seen.set(k, null);
  };
  for (const b of BOSSES) {
    const region = CONTENT_REGION[b.key];
    if (!region) continue;
    add(b.label, region, b.label);
    for (const a of b.aliases ?? []) add(a, region, b.label);
  }
  for (const [name, region] of Object.entries(EXTRA_NAMES)) add(name, region, name.replace(/\b\w/g, (c) => c.toUpperCase()));
  const out = new Map<string, { region: RegionKey; shown: string }>();
  for (const [k, v] of seen) if (v) out.set(k, v);
  return out;
})();

const BOSS_LABEL = new Map(BOSSES.map((b) => [b.key, b.label]));

function listOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string' && v.trim()) {
    try {
      const p = JSON.parse(v);
      if (Array.isArray(p)) return p.filter((x): x is string => typeof x === 'string');
    } catch {
      return [v];
    }
  }
  return [];
}

function byName(name: string): { region: RegionKey; shown: string } | null {
  return NAME_INDEX.get(norm(name)) ?? null;
}

/** Names all agreeing on one region → it; none or a split → null. */
function agree(found: ({ region: RegionKey; shown: string } | null)[]): { region: RegionKey; shown: string } | null {
  const hits = found.filter((f): f is { region: RegionKey; shown: string } => !!f);
  if (!hits.length || hits.length !== found.length) return null;
  return hits.every((h) => h.region === hits[0].region) ? hits[0] : null;
}

/** Scan free text ("Any Chambers of Xeric purple", "Fire cape") for a name we know, longest first. */
function scanText(text: string): { region: RegionKey; shown: string } | null {
  const hay = ` ${norm(text)} `;
  const hits = new Map<RegionKey, { region: RegionKey; shown: string; len: number }>();
  for (const [k, v] of NAME_INDEX) {
    if (hay.includes(` ${k} `)) {
      const had = hits.get(v.region);
      if (!had || k.length > had.len) hits.set(v.region, { ...v, len: k.length });
    }
  }
  if (hits.size !== 1) return null;
  const [only] = hits.values();
  return { region: only.region, shown: only.shown };
}

export interface RegionTagSource {
  tileType?: string | null;
  trackedStat?: string | null;
  statType?: string | null;
  targetNpcs?: unknown;
  sourceNpcs?: unknown;
  timedActivity?: string | null;
  label?: string | null;
  region?: string | null;
}

/**
 * The region a tile's own content says, and what said it ("Alchemical Hydra"), for the drawer's
 * "Set from the boss" line. In order: the tracked boss, the timed activity, a diary area, the kill
 * targets, the drop sources, then the tile's name. Anything we can't place, or that spans regions,
 * is Anywhere.
 */
export function autoRegion(tile: RegionTagSource): { region: TileRegion; from: string | null } {
  const stat = tile.trackedStat?.trim();
  if (stat) {
    const keys = stat.split(/[,|]/).map((k) => k.trim()).filter(Boolean);
    const found = keys.map((k) => (CONTENT_REGION[k] ? { region: CONTENT_REGION[k], shown: BOSS_LABEL.get(k) ?? k } : null));
    const a = agree(found);
    if (a) return { region: a.region, from: a.shown };
  }
  if (tile.timedActivity) {
    const a = byName(tile.timedActivity) ?? scanText(tile.timedActivity);
    if (a) return { region: a.region, from: a.shown };
  }
  const targets = listOf(tile.targetNpcs);
  if (tile.tileType === 'diary' && targets.length) {
    const areas = targets.map((s) => DIARY_REGION[norm(s.replace(/\s+(easy|medium|hard|elite|any)$/i, '')).replace(/ & /g, ' & ')] ?? null);
    if (areas.length && areas.every((r) => r && r === areas[0])) {
      const area = targets[0].replace(/\s+(Easy|Medium|Hard|Elite|Any)$/i, '');
      return { region: areas[0]!, from: `the ${area} diary` };
    }
  } else if (targets.length && tile.tileType !== 'pvp' && tile.tileType !== 'ca' && tile.tileType !== 'clog' && tile.tileType !== 'lap') {
    const a = agree(targets.map(byName));
    if (a) return { region: a.region, from: a.shown };
  }
  const sources = listOf(tile.sourceNpcs);
  if (sources.length) {
    const a = agree(sources.map(byName));
    if (a) return { region: a.region, from: a.shown };
  }
  if (tile.label) {
    const a = scanText(tile.label);
    if (a) return { region: a.region, from: a.shown };
  }
  return { region: ANYWHERE, from: null };
}

/** The tile's region: the one set by hand, else the auto tag. */
export function tileRegion(tile: RegionTagSource): TileRegion {
  return isTileRegion(tile.region) ? tile.region : autoRegion(tile).region;
}

/** The drawer's line under the Region field. */
export function regionAutoLine(tile: RegionTagSource): string {
  const auto = autoRegion(tile);
  const set = isTileRegion(tile.region) ? tile.region : null;
  if (set && set !== auto.region) {
    return auto.from ? `Changed by hand. ${auto.from} is normally in ${tileRegionName(auto.region)}.` : 'Changed by hand.';
  }
  if (auto.from) return `Set from ${auto.from.startsWith('the ') ? auto.from : `the boss: ${auto.from} lives in ${tileRegionName(auto.region)}`}. Change it if your board needs to.`;
  return 'Nothing on this tile ties it to one place, so it counts Anywhere. Change it if your board needs to.';
}

// ---- Region art: our own drawing of each region's land, cropped to fit a badge. ----

/** The region's outline (territory map frame) and the box around it, for an SVG viewBox. */
export function regionArt(key: RegionKey): { path: string; viewBox: string } {
  const path = REGION_SHAPES[key];
  const nums = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]); maxX = Math.max(maxX, nums[i]);
    minY = Math.min(minY, nums[i + 1]); maxY = Math.max(maxY, nums[i + 1]);
  }
  if (!Number.isFinite(minX)) return { path, viewBox: '0 0 1152 816' };
  const w = maxX - minX, h = maxY - minY, side = Math.max(w, h) * 1.08;
  const x = minX + w / 2 - side / 2, y = minY + h / 2 - side / 2;
  return { path, viewBox: `${x.toFixed(1)} ${y.toFixed(1)} ${side.toFixed(1)} ${side.toFixed(1)}` };
}
