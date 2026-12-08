import caData from '@/data/combatAchievements.json';
import caVarps from '@/data/combatAchievementVarps.json';
import type { ProgressItem } from '@/lib/memberProgressItems';

// The combat-achievement task list as the site draws it: every task the game has, joined with the
// ones this member has completed.
//
// The plugin sends only what's DONE — a few hundred names — and the catalogue of what exists comes
// from the wiki dataset we already ship for the tile picker (src/data/combatAchievements.json). So
// the wire stays small and the "which am I missing" half, which is the whole point of the screen,
// is answered from data that's already here.

export interface CombatTask {
  name: string;
  tier: string;
  type: string | null;
  monster: string | null;
  description: string | null;
  done: boolean;
}

interface RawTask {
  id: number;
  name: string;
  tier: string;
  type?: string | null;
  monster?: string | null;
  description?: string | null;
}

const RAW = (caData as { tasks?: RawTask[] }).tasks ?? [];
export const CA_TIERS: string[] = (caData as { tiers?: string[] }).tiers ?? [];

/** Points a tier is worth, matching the game's own scoring. */
export const TIER_POINTS: Record<string, number> = {
  Easy: 1, Medium: 2, Hard: 3, Elite: 4, Master: 5, Grandmaster: 6,
};

/** Names arrive from the game via the plugin and from the wiki via the dataset; normalise both. */
function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The full task list, marked with what this member has done.
 *
 * Matching is by NAME, not id: the plugin reads the game's own struct list, the dataset is the
 * wiki's transcription of it, and the one field both are certain to agree on is what the task is
 * called.
 */
export function combatTasks(completed: ProgressItem[] | null | undefined): CombatTask[] {
  const done = new Set((completed ?? []).filter((i) => i.state === 2).map((i) => norm(i.name)));
  return RAW.map((task) => ({
    name: task.name,
    tier: task.tier,
    type: task.type ?? null,
    monster: task.monster ?? null,
    description: task.description ?? null,
    done: done.has(norm(task.name)),
  }));
}

/** Every monster with at least one task, alphabetically — the "Monster" filter's options. */
export function taskMonsters(tasks: CombatTask[]): string[] {
  const set = new Set<string>();
  for (const t of tasks) {
    if (t.monster) set.add(t.monster);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Every task type ("Kill Count", "Perfection", …) — the "Type" filter's options. */
export function taskTypes(tasks: CombatTask[]): string[] {
  const set = new Set<string>();
  for (const t of tasks) {
    if (t.type) set.add(t.type);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export interface TaskFilters {
  search?: string;
  tier?: string | null;
  type?: string | null;
  monster?: string | null;
  completed?: 'all' | 'done' | 'todo';
}

/** The list the screen shows, in the game's own order: by tier, then by name. */
export function filterTasks(tasks: CombatTask[], f: TaskFilters = {}): CombatTask[] {
  const needle = (f.search ?? '').trim().toLowerCase();
  return tasks
    .filter((t) => {
      if (f.tier && t.tier !== f.tier) return false;
      if (f.type && t.type !== f.type) return false;
      // CONTAINS, not equals: the monster box is a typeahead, and half-typing "phosani" should
      // narrow the list rather than empty it while you finish the word.
      if (f.monster && !(t.monster ?? '').toLowerCase().includes(f.monster.toLowerCase())) return false;
      if (f.completed === 'done' && !t.done) return false;
      if (f.completed === 'todo' && t.done) return false;
      if (needle) {
        const haystack = `${t.name} ${t.monster ?? ''} ${t.description ?? ''}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const tierDiff = (TIER_POINTS[a.tier] ?? 0) - (TIER_POINTS[b.tier] ?? 0);
      return tierDiff !== 0 ? tierDiff : a.name.localeCompare(b.name);
    });
}

/**
 * Points earned and what the next tier costs, for the bar across the top of the screen.
 *
 * Thresholds are derived from the catalogue rather than stored: a tier unlocks at the point total of
 * every task up to and including it, which is what the game itself is counting.
 */
export function taskPoints(tasks: CombatTask[]): {
  earned: number;
  total: number;
  nextTier: string | null;
  nextAt: number | null;
} {
  let earned = 0;
  let total = 0;
  const perTier = new Map<string, number>();
  for (const t of tasks) {
    const worth = TIER_POINTS[t.tier] ?? 0;
    total += worth;
    if (t.done) earned += worth;
    perTier.set(t.tier, (perTier.get(t.tier) ?? 0) + worth);
  }
  // A tier's unlock threshold is every point up to the end of it.
  let running = 0;
  for (const tier of CA_TIERS) {
    running += perTier.get(tier) ?? 0;
    if (earned < running) {
      return { earned, total, nextTier: tier, nextAt: running };
    }
  }
  return { earned, total, nextTier: null, nextAt: null };
}

// ── Reading completion out of the game's own bits ───────────────────────────────────────────────
//
// The game stores task completion bit-packed across a handful of player varps: task `i` is bit
// `i % 32` of varp number `i / 32` in the published order. So the plugin doesn't need to know
// anything about tasks at all — it reads twenty-one integers and sends them, and the meaning is
// applied here, where the catalogue already lives. A game update that adds a varp is then a data
// change in this repo rather than a plugin release.

const VARP_ORDER: number[] = (caVarps as { varps?: number[] }).varps ?? [];
const BITS_PER_VARP: number = (caVarps as { bitsPerVarp?: number }).bitsPerVarp ?? 32;

/** The varp ids the plugin should read, in the order the bits are laid out. */
export function combatTaskVarps(): number[] {
  return VARP_ORDER;
}

/** Task ids the bits say are complete. Unknown varps are ignored rather than shifting the order. */
export function decodeCompletedTaskIds(varps: Record<string, number> | null | undefined): Set<number> {
  const done = new Set<number>();
  if (!varps) return done;
  VARP_ORDER.forEach((varpId, index) => {
    const raw = varps[String(varpId)];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return;
    // Varps are signed 32-bit; >>> makes the top bit readable as a bit rather than a sign.
    const value = raw >>> 0;
    for (let bit = 0; bit < BITS_PER_VARP; bit++) {
      if (value & (1 << bit)) done.add(index * BITS_PER_VARP + bit);
    }
  });
  return done;
}

/**
 * Turn decoded ids into the stored item list — but only if they reconcile.
 *
 * The points a decode implies are compared against the game's own total, which the plugin reads
 * from a varbit and sends alongside. Hundreds of tasks summing to exactly the right number is not
 * something a misaligned decode achieves by accident, so a mismatch means the bit layout moved and
 * we store nothing rather than marking tasks wrong. Null = "we don't know", never "none done".
 */
export interface DecodeResult {
  items: ProgressItem[] | null;
  /** Points from tasks we hold in the catalogue. */
  knownPoints: number;
  /** Bits set for tasks the catalogue doesn't have yet — the wiki dump always lags the game. */
  unknownTasks: number;
  claimedPoints: number;
}

/**
 * Turn decoded bits into the stored list — but only if they reconcile with the game's own total.
 *
 * Exactness would be the ideal check, and it IS the check whenever our catalogue is complete. But
 * the catalogue is a wiki dump and the game ships new tasks between dumps, so a player who has done
 * one of those carries points we cannot price — and demanding an exact match would then reject a
 * perfectly good decode forever, which is precisely what happened the first time this ran.
 *
 * So: every bit we can't name is worth somewhere between 1 and 6 points, and the claimed total has
 * to land inside that window. With nothing unknown the window collapses to a single number and the
 * old guarantee is unchanged; with a handful unknown it stays far too narrow for a misaligned
 * layout to slip through, because a shifted decode misses by hundreds.
 */
export function decodeCombatTasks(
  varps: Record<string, number> | null | undefined,
  caPoints: number | null | undefined,
): DecodeResult {
  const claimed = caPoints ?? 0;
  const empty: DecodeResult = { items: null, knownPoints: 0, unknownTasks: 0, claimedPoints: claimed };
  if (!varps || claimed <= 0) return empty;

  const ids = decodeCompletedTaskIds(varps);
  if (ids.size === 0) return empty;

  const byId = new Map(RAW.map((t) => [t.id, t]));
  let knownPoints = 0;
  let unknownTasks = 0;
  const items: ProgressItem[] = [];
  for (const id of ids) {
    const task = byId.get(id);
    if (!task) {
      unknownTasks += 1;
      continue;
    }
    knownPoints += TIER_POINTS[task.tier] ?? 0;
    items.push({ id: task.id, name: task.name, state: 2, group: task.monster ?? null });
  }

  const low = knownPoints + unknownTasks * 1;
  const high = knownPoints + unknownTasks * 6;
  const reconciles = claimed >= low && claimed <= high;
  return { items: reconciles ? items : null, knownPoints, unknownTasks, claimedPoints: claimed };
}

/** The list alone, for callers that don't care why it's missing. */
export function completedTasksFromVarps(
  varps: Record<string, number> | null | undefined,
  caPoints: number | null | undefined,
): ProgressItem[] | null {
  return decodeCombatTasks(varps, caPoints).items;
}

// ── The plugin's Lookup "CAs" tab ────────────────────────────────────────────────────────────────

export interface CaLookupTask {
  /** Name. */
  n: string;
  /** Tier index into CA_TIERS (0 = Easy). */
  t: number;
  /** Type ("Kill Count", "Mechanical", …), or null. */
  y: string | null;
  /** Done. */
  d: boolean;
  /** Description, or null. */
  x: string | null;
}

export interface CaLookup {
  tiers: string[];
  earned: number;
  nextTier: string | null;
  nextAt: number | null;
  perTier: { done: number; total: number }[];
  /** One row per boss, unfinished first (most left to do at the top), finished ones after by name. */
  monsters: { name: string; done: number; total: number; tasks: CaLookupTask[] }[];
}

/**
 * Everything the Lookup tab draws, in one compact shape: short keys because ~650 tasks ride in it.
 * Tasks without a monster file under "Other".
 */
export function caLookup(tasks: CombatTask[]): CaLookup {
  const points = taskPoints(tasks);
  const perTier = CA_TIERS.map(() => ({ done: 0, total: 0 }));
  const byMonster = new Map<string, CaLookupTask[]>();
  for (const task of tasks) {
    const t = CA_TIERS.indexOf(task.tier);
    if (t >= 0) {
      perTier[t].total++;
      if (task.done) perTier[t].done++;
    }
    const name = task.monster || 'Other';
    const list = byMonster.get(name) ?? [];
    list.push({ n: task.name, t: Math.max(0, t), y: task.type, d: task.done, x: task.description });
    byMonster.set(name, list);
  }
  const monsters = [...byMonster.entries()].map(([name, list]) => ({
    name,
    done: list.filter((x) => x.d).length,
    total: list.length,
    // Missing first, easiest first, so the next thing to go and do is at the top.
    tasks: list.sort((a, b) => Number(a.d) - Number(b.d) || a.t - b.t || a.n.localeCompare(b.n)),
  }));
  monsters.sort((a, b) => {
    const leftA = a.total - a.done;
    const leftB = b.total - b.done;
    if ((leftA === 0) !== (leftB === 0)) return leftA === 0 ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
  return { tiers: CA_TIERS, earned: points.earned, nextTier: points.nextTier, nextAt: points.nextAt, perTier, monsters };
}

// ── One boss's tasks, for the profile's boss panel ──────────────────────────────────────────────

/** Hiscores keys whose label is not what the task list calls the monster. */
const BOSS_TASK_MONSTER: Record<string, string> = {
  artio: 'Callisto',
  calvarion: "Vet'ion",
  spindel: 'Venenatis',
  corruptedGauntlet: 'Corrupted Hunllef',
  gauntlet: 'Crystalline Hunllef',
  chambersOfXericChallengeMode: 'Chambers of Xeric: Challenge Mode',
  lunarChests: 'Moons of Peril',
  solHeredit: 'Fortis Colosseum',
  thermonuclearSmokeDevil: 'Thermonuclear Smoke Devil',
  tombsOfAmascutExpertMode: 'Tombs of Amascut: Expert Mode',
  theatreOfBloodHardMode: 'Theatre of Blood: Hard Mode',
};

const monsterKey = (s: string) => s.toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');

export interface BossTask {
  name: string;
  tier: string;
  description: string | null;
  done: boolean;
}

/**
 * Each listed boss's combat tasks, easiest tier first, keyed by hiscores key. A boss with no tasks
 * in the game (or one the list names differently and nobody mapped) is simply absent.
 */
export function bossTasksByKey(tasks: CombatTask[], bosses: { key: string; label: string }[]): Record<string, BossTask[]> {
  const byMonster = new Map<string, CombatTask[]>();
  for (const t of tasks) {
    if (!t.monster) continue;
    const k = monsterKey(t.monster);
    byMonster.set(k, [...(byMonster.get(k) ?? []), t]);
  }
  const out: Record<string, BossTask[]> = {};
  for (const b of bosses) {
    const list = byMonster.get(monsterKey(BOSS_TASK_MONSTER[b.key] ?? b.label));
    if (!list?.length) continue;
    out[b.key] = list
      .map((t) => ({ name: t.name, tier: t.tier, description: t.description, done: t.done }))
      .sort((a, b) => (TIER_POINTS[a.tier] ?? 0) - (TIER_POINTS[b.tier] ?? 0) || a.name.localeCompare(b.name));
  }
  return out;
}
