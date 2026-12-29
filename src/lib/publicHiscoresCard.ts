// A player card for a name Anvil has never heard of, straight off the OSRS hiscores.
//
// The plugin's Lookup tab used to dead-end on anyone without an Anvil account — which is most of the
// game. This looks them up on demand, caches the answer (lib/publicHiscoresPolicy has the TTLs), and
// shapes it with the same code as a tracked account's card, minus everything only tracking produces:
// no clan, no collection log, no recent drops, no milestones, no personal bests.
//
// It is the ONE place a public request makes us call Jagex, so it is fenced three ways: the route caps
// each IP, a single global budget caps us (two lookups a second across the whole app, shared with
// nothing else), and the cache means a popular name costs one request per half hour however many
// people look it up.
//
// A name found is also read daily from then on (lib/trackedNames), whatever the viewer is told.
//
// PRIVACY: a hidden Anvil account (a platform-banned owner's) must stay indistinguishable from a
// name Anvil has never seen. So this does NOT ask whether an account holds the name: every name the
// viewer can't see — hidden or missing — gets the same hiscores card, built only from what Jagex
// publishes to anyone. The answer never reads an account, so there is nothing of one to leak.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { publicHiscoresCache } from '@/db/schema';
import { isPlausibleRsn, normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { sharedWork } from '@/lib/crossProcess';
import { FALLBACK_TABLES, lacksMainStats, withModeStats } from '@/lib/modeStatsCard';
import { fetchModeSnapshot, fetchSnapshotWithRetry, type HiscoresSnapshot, type SnapshotFetch } from '@/lib/hiscores';
import { profileFromSnapshot } from '@/lib/memberProfile';
import { shapePlayerCard, type PlayerCard } from '@/lib/playerCardShape';
import { isPublicHiscoresFresh, type PublicHiscoresOutcome } from '@/lib/publicHiscoresPolicy';
import { rateLimitByKey } from '@/lib/rate-limit';
import { trackName } from '@/lib/trackedNames';

export type PublicHiscoresCardResult =
  | { kind: 'card'; card: PlayerCard }
  /** Not on the hiscores (or not a name the hiscores would accept). The route's ordinary 404. */
  | { kind: 'unranked' }
  /** No usable cache and we may not (budget) or could not (Jagex blip) fetch right now. */
  | { kind: 'busy'; retryAfterSec: number };

export interface PublicHiscoresDeps {
  /** The hiscores read. Injectable so tests never call Jagex. */
  fetch?: (rsn: string) => Promise<SnapshotFetch>;
  /** Take one unit of the global lookup budget; false = over budget. */
  acquire?: () => Promise<boolean>;
  now?: () => number;
  /**
   * Read a game-mode table instead of the main one (lib/modeHiscores, e.g. 'hardcore_mains'). The
   * answer is cached beside the main one under its own key, with the same budget and the same TTLs.
   */
  table?: string;
  /** Keep reading the name from now on (lib/trackedNames). Main-table lookups only. */
  track?: (rsn: string) => Promise<unknown>;
}

/** Two lookups a second across the whole app — well under what the sweep itself spends. */
const GLOBAL_BUDGET = { limit: 2, windowMs: 1000 };

async function acquireGlobal(): Promise<boolean> {
  return (await rateLimitByKey('hiscores-ondemand', 'global', GLOBAL_BUDGET)).ok;
}

// Two people opening the same stranger at once cost one fetch, not two: this map inside one process,
// sharedWork across all of them. The cache covers everything after the first answer lands.
const inflight = new Map<string, Promise<PublicHiscoresCardResult>>();

export async function publicHiscoresCard(rsn: string, deps: PublicHiscoresDeps = {}): Promise<PublicHiscoresCardResult> {
  const clean = sanitizeRsn(rsn);
  const key = normalizeRsn(clean);
  if (!key || !isPlausibleRsn(clean)) return { kind: 'unranked' };

  // A mode table's answer lives under "<table>:<name>": ':' is in no name, so it can never be one.
  const cacheKey = deps.table ? `${deps.table}:${key}` : key;
  const pending = inflight.get(cacheKey);
  if (pending) return pending;
  const run = lookup(clean, cacheKey, deps)
    .then(async (r) => {
      // Somebody wanted this player: read them daily from now on. Tests pass their own `fetch` and are left alone.
      const track = deps.track ?? (deps.fetch ? null : trackName);
      if (r.kind === 'card' && !deps.table && track) await track(clean);
      return r;
    })
    .finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, run);
  return run;
}

/** `card` with a game-mode table's numbers over it, when the name is on one; else `card` unchanged. */
export async function modeStatsOver(card: PlayerCard, read: typeof publicHiscoresCard = publicHiscoresCard): Promise<PlayerCard> {
  for (const from of FALLBACK_TABLES) {
    const mode = await read(card.rsn, { table: from.table }).catch(() => null);
    if (mode?.kind === 'card' && !lacksMainStats(mode.card)) return withModeStats(card, mode.card, from);
  }
  return card;
}

/** A name off the main table, else off a game-mode one (a Hardcore Worlds save has nothing on the main table). */
export async function anyHiscoresCard(rsn: string, read: typeof publicHiscoresCard = publicHiscoresCard): Promise<PublicHiscoresCardResult> {
  const main = await read(rsn);
  if (main.kind === 'busy') return main;
  if (main.kind === 'card') return { kind: 'card', card: lacksMainStats(main.card) ? await modeStatsOver(main.card, read) : main.card };
  for (const from of FALLBACK_TABLES) {
    const mode = await read(rsn, { table: from.table }).catch(() => null);
    if (mode?.kind === 'card') return { kind: 'card', card: withModeStats(mode.card, mode.card, from) };
  }
  return main;
}

/**
 * A name off the one table a search asked for (lib/searchTypes). A game-mode save is another save under
 * the same name, so its card says where the numbers are from; the ironman tables rank the main one.
 */
export async function tableHiscoresCard(rsn: string, table: string, read: typeof publicHiscoresCard = publicHiscoresCard): Promise<PublicHiscoresCardResult> {
  const r = await read(rsn, { table });
  const from = FALLBACK_TABLES.find((t) => t.table === table);
  return r.kind === 'card' && from ? { kind: 'card', card: withModeStats(r.card, r.card, from) } : r;
}

/** Longer than a read with its retries takes. */
const FETCH_HOLD_MS = 45_000;

async function lookup(rsn: string, key: string, deps: PublicHiscoresDeps): Promise<PublicHiscoresCardResult> {
  const now = (deps.now ?? Date.now)();
  const read = () => db.query.publicHiscoresCache.findFirst({ where: eq(publicHiscoresCache.rsnKey, key) });
  const fresh = (row: Awaited<ReturnType<typeof read>>) => (row && isPublicHiscoresFresh(row.outcome, row.fetchedAt, now) ? fromCache(row) : null);
  const cached = await read();
  const hit = fresh(cached);
  if (hit) return hit;

  // Expired or missing. A stale row is still the better answer than "busy" when we cannot refresh it,
  // so it is kept in hand for every failure path.
  const stale = cached ? fromCache(cached) : null;
  const found = await sharedWork('hiscores-ondemand', key, FETCH_HOLD_MS, async () => fresh(await read()), () => refresh(rsn, key, now, stale, deps));
  return found ?? stale ?? { kind: 'busy', retryAfterSec: 30 };
}

async function refresh(rsn: string, key: string, now: number, stale: PublicHiscoresCardResult | null, deps: PublicHiscoresDeps): Promise<PublicHiscoresCardResult> {
  if (!(await (deps.acquire ?? acquireGlobal)())) return stale ?? { kind: 'busy', retryAfterSec: 2 };

  const table = deps.table;
  const res = await (deps.fetch ?? (table ? (name: string) => fetchModeSnapshot(name, table) : fetchSnapshotWithRetry))(rsn);
  // A blip is not an answer: nothing is written, so the next lookup tries again.
  if (res.kind === 'transient') return stale ?? { kind: 'busy', retryAfterSec: 30 };

  const fetchedAt = new Date(now).toISOString();
  const outcome: PublicHiscoresOutcome = res.kind;
  const body = res.kind === 'value' ? JSON.stringify(res.snapshot) : null;
  await db
    .insert(publicHiscoresCache)
    .values({ rsnKey: key, rsn, outcome, body, fetchedAt })
    .onConflictDoUpdate({ target: publicHiscoresCache.rsnKey, set: { rsn, outcome, body, fetchedAt } });

  return res.kind === 'value' ? { kind: 'card', card: hiscoresCard(rsn, res.snapshot, fetchedAt) } : { kind: 'unranked' };
}

function fromCache(row: typeof publicHiscoresCache.$inferSelect): PublicHiscoresCardResult {
  if (row.outcome !== 'value' || !row.body) return { kind: 'unranked' };
  try {
    return { kind: 'card', card: hiscoresCard(row.rsn, JSON.parse(row.body) as HiscoresSnapshot, row.fetchedAt) };
  } catch {
    return { kind: 'unranked' };
  }
}

/** The card a tracked account gets, from the snapshot alone; everything only tracking knows is empty. */
export function hiscoresCard(rsn: string, snapshot: HiscoresSnapshot, fetchedAt: string): PlayerCard {
  const profile = profileFromSnapshot(snapshot);
  const overallXp = snapshot.skills?.overall?.xp;
  return {
    ...shapePlayerCard({
      rsn,
      accountType: null,
      clan: null,
      totalLevel: profile.totalLevel,
      combatLevel: profile.combatLevel,
      overallXp: overallXp != null && overallXp > 0 ? overallXp : null,
      ehp: profile.efficiency?.ehp ?? null,
      ehb: profile.efficiency?.ehb ?? null,
      statsAt: fetchedAt,
      bosses: profile.bosses.map((b) => ({ key: b.key, kc: b.kc })),
      skills: profile.skills.map((sk) => ({ key: sk.key, level: sk.level, xp: sk.xp })),
      activities: profile.activities.map((a) => ({
        key: a.key,
        label: a.label,
        shortLabel: a.shortLabel,
        group: a.group,
        score: a.score,
      })),
      clogHeader: null,
      clogPages: [],
      recentItems: [],
      milestones: [],
      bests: [],
    }),
    source: 'hiscores',
    fetchedAt,
  };
}
