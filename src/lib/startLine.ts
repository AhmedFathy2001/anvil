// The start line at the start (rules and the why: lib/startLineRules).
//
// Two passes, both run every minute from /api/cron/flush-notifications (the freeze first thing, the
// reads after the lifecycle tick), plus the freeze on a push (freezeBeforePush, below):
//
//   takePreStartReads — in the PRESTART_LEAD_MS before a start, read the hiscores of everybody on a
//     team who has no recent pre-start read yet, spread over the minutes left (preStartBatchSize).
//     Who reads follows lib/sweepOwner: Site-owned reads go one at a time in the background, with a
//     gap; Forge-owned ones are queued in hiscores_fetches in the competition lane, and Forge paces
//     them. A read the sweep (or Forge) took anyway in the window is reused, not repeated.
//
//   freezeStartLines — from the first tick at or after the start (and at the top of every sweep, so a
//     sweep can never get there first): database only, no hiscores, so it takes every participant in
//     one pass. Start line = per key max(the latest pre-start read, the plugin overlay AS AT the start).
//     Nobody with a pre-start read? Left to the sweep exactly as before (lib/statsSweep needsSnapshot).
//
// A tick that runs late is still right: the overlay at the start is read off each key's last-rise time
// (lib/startLineRules overlayAtStart), so only a key that rose between the start and the freeze is
// approximated, and only by that gap. And a key can only rise on a push, and the first push after the
// start freezes that account's rows before it is applied (freezeBeforePush), so for anybody whose
// plugin pushed in that gap the gap is zero. The write is guarded on the row's start line being unchanged, so
// the sweep, a late-joiner capture or a starting shot that got there first is never overwritten.
//
// Events already running are never touched: the freeze only looks at events that started within
// FREEZE_WINDOW_MS, and only at players with no usable start line.

import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, accountStatSnapshots, clanRoster, eventParticipants, events, hiscoresFetches } from '@/db/schema';
import { fetchSnapshotWithRetry, parseHiscoresBody, type HiscoresSnapshot } from '@/lib/hiscores';
import { normalizeRsn } from '@/lib/auth';
import { parsePluginStats } from '@/lib/pluginStats';
import { parseStatKeyTimes } from '@/lib/liveStats';
import { declaredSweepOwner, type SweepOwner } from '@/lib/sweepOwner';
import { notPractice } from '@/lib/practiceScope';
import { startIsHeld } from '@/lib/eventStage';
import { parseStamp } from '@/lib/dbTime';
import { log } from '@/lib/logger';
import { recordFailedRead } from '@/lib/startingStats';
import {
  PRESTART_MAX_AGE_MS,
  decideStartLine,
  freezeEligible,
  freezeWindowOpen,
  isPreStartRead,
  pickPreStartRead,
  preStartBatchSize,
  preStartWindowOpen,
  wantsPreStartRead,
  type TimedRead,
} from '@/lib/startLineRules';

/** Most Site-owned reads one tick starts. With the gap below, done well inside a minute. */
const SITE_MAX_PER_TICK = 40;
/** Most rows one tick queues for Forge, per event. */
const FORGE_MAX_PER_TICK = 60;
/** Gap between Site-owned reads: gentler than the sweep's own 400ms, since the sweep may be running too. */
const SITE_GAP_MS = 750;
/** Tries per name per start before it is left to the sweep. */
const MAX_TRIES = 2;
/** The competition lane (lib/forgeFetchQueue): ahead of roster filler and probes, behind late joiners. */
const PRESTART_PRIORITY = 0;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Site-owned reads running in the background: one batch at a time, never two ticks at once. */
let siteBatchRunning = false;
/** Tries per `${eventId}:${startDate}:${rsnKey}`, so a 404 isn't asked again every minute. */
const tries = new Map<string, number>();

type EventRow = typeof events.$inferSelect;
type ParticipantRow = typeof eventParticipants.$inferSelect;

interface AccountState {
  live: Record<string, number>;
  keyTimes: Record<string, string>;
  /** The account's latest hiscores read and when it was polled (the row is rewritten only on change). */
  snapshot: HiscoresSnapshot | null;
  polledAt: string | null;
}

interface Who {
  row: ParticipantRow;
  rsn: string;
  rsnKey: string;
  accountId: number | null;
}

function parseSnap(json: string | null | undefined): HiscoresSnapshot | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as HiscoresSnapshot;
  } catch {
    return null;
  }
}

/** Each participant's fetch name (their seat's canonical RSN, as the sweep reads it) and account. */
async function resolveWho(rows: ParticipantRow[]): Promise<Who[]> {
  const seatIds = [...new Set(rows.map((r) => r.clanMemberId).filter((id): id is number => id != null))];
  const seats = new Map<number, { rsn: string; accountId: number }>();
  if (seatIds.length) {
    // clan-scope: global -- the seats this event's own participant rows point at.
    const found = await db.select({ id: clanRoster.id, rsn: clanRoster.rsn, accountId: clanRoster.accountId }).from(clanRoster).where(inArray(clanRoster.id, seatIds));
    for (const s of found) seats.set(s.id, s);
  }
  return rows.map((row) => {
    const seat = row.clanMemberId != null ? seats.get(row.clanMemberId) : undefined;
    const rsn = seat?.rsn ?? row.name;
    return { row, rsn, rsnKey: normalizeRsn(rsn), accountId: seat?.accountId ?? row.accountId ?? null };
  });
}

async function accountStates(ids: number[]): Promise<Map<number, AccountState>> {
  const out = new Map<number, AccountState>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  // clan-scope: global -- the accounts this event's own participants play.
  const rows = await db
    .select({
      id: accounts.id,
      live: accounts.liveStats,
      keyTimes: accounts.liveStatKeyTimes,
      polledAt: accounts.statsPolledAt,
      snapshot: accountStatSnapshots.snapshot,
    })
    .from(accounts)
    .leftJoin(accountStatSnapshots, eq(accountStatSnapshots.accountId, accounts.id))
    .where(inArray(accounts.id, unique));
  for (const r of rows) {
    out.set(r.id, {
      live: parsePluginStats(r.live),
      keyTimes: parseStatKeyTimes(r.keyTimes),
      snapshot: parseSnap(r.snapshot),
      polledAt: r.polledAt,
    });
  }
  return out;
}

/** Forge's answered main-table reads for these names inside the pre-start window (consumed or not). */
async function forgeReads(rsnKeys: string[], startMs: number): Promise<Map<string, TimedRead[]>> {
  const out = new Map<string, TimedRead[]>();
  const keys = [...new Set(rsnKeys.filter(Boolean))];
  if (!keys.length) return out;
  const rows = await db
    .select({ rsnKey: hiscoresFetches.rsnKey, body: hiscoresFetches.body, fetchedAt: hiscoresFetches.fetchedAt })
    .from(hiscoresFetches)
    .where(
      and(
        inArray(hiscoresFetches.rsnKey, keys),
        eq(hiscoresFetches.mode, 'main'),
        eq(hiscoresFetches.outcome, 'ok'),
        gte(hiscoresFetches.fetchedAt, new Date(startMs - PRESTART_MAX_AGE_MS)),
        lt(hiscoresFetches.fetchedAt, new Date(startMs)),
      ),
    )
    .orderBy(desc(hiscoresFetches.fetchedAt));
  for (const r of rows) {
    if (!r.body || !r.fetchedAt) continue;
    let snapshot: HiscoresSnapshot;
    try {
      snapshot = parseHiscoresBody(r.body);
    } catch {
      continue;
    }
    const list = out.get(r.rsnKey) ?? [];
    list.push({ snapshot, at: new Date(r.fetchedAt).toISOString() });
    out.set(r.rsnKey, list);
  }
  return out;
}

/** Every pre-start read we hold for one participant: their own cached read, the account's, Forge's. */
function candidatesFor(w: Who, acct: AccountState | undefined, forge: Map<string, TimedRead[]>): TimedRead[] {
  const out: TimedRead[] = [];
  const own = parseSnap(w.row.cachedStats);
  if (own && w.row.lastStatsFetch) out.push({ snapshot: own, at: w.row.lastStatsFetch });
  if (acct?.snapshot && acct.polledAt) out.push({ snapshot: acct.snapshot, at: acct.polledAt });
  out.push(...(forge.get(w.rsnKey) ?? []));
  return out;
}

// ── The freeze ─────────────────────────────────────────────────────────────────────────────────────

export interface FreezeTally {
  events: number;
  lines: number;
  partialsFilled: number;
  /** No usable pre-start read: left to the sweep. */
  fallback: number;
  /** Overlay keys that rose between the start and the freeze (approximated by their value now). */
  roseAfterStart: number;
}

/** Freeze the start line of everybody on a team at the start, for every event that just started. */
export async function freezeStartLines(nowMs: number = Date.now()): Promise<FreezeTally> {
  const tally: FreezeTally = { events: 0, lines: 0, partialsFilled: 0, fallback: 0, roseAfterStart: 0 };
  // clan-scope: global -- a cron pass across every clan; each event is handled on its own id.
  const all = await db.select().from(events).where(notPractice());
  for (const event of all.filter((e) => freezeWindowOpen(e, nowMs))) {
    try {
      const t = await freezeEvent(event, nowMs);
      if (t.lines + t.partialsFilled > 0) log.info('start-line.frozen', { eventId: event.id, lateMs: nowMs - (parseStamp(event.startDate) ?? nowMs), ...t });
      if (t.lines + t.partialsFilled + t.fallback > 0) {
        tally.events++;
        tally.lines += t.lines;
        tally.partialsFilled += t.partialsFilled;
        tally.fallback += t.fallback;
        tally.roseAfterStart += t.roseAfterStart;
      }
    } catch (e) {
      log.warn('start-line.freeze-failed', { eventId: event.id, error: (e as Error).message });
    }
  }
  return tally;
}

async function freezeEvent(event: EventRow, nowMs: number): Promise<Omit<FreezeTally, 'events'>> {
  // clan-scope: global -- this event's own participants, by its id.
  const rows = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, event.id));
  return freezeRows(event, rows, nowMs);
}

async function freezeRows(event: EventRow, rows: ParticipantRow[], nowMs: number): Promise<Omit<FreezeTally, 'events'>> {
  const t = { lines: 0, partialsFilled: 0, fallback: 0, roseAfterStart: 0 };
  const startMs = parseStamp(event.startDate)!;
  const eligible = rows.filter((r) => freezeEligible(event, r));
  if (!eligible.length) return t;

  const who = await resolveWho(eligible);
  const accts = await accountStates(who.map((w) => w.accountId).filter((id): id is number => id != null));
  const forge = await forgeReads(who.map((w) => w.rsnKey), startMs);
  const lineAt = new Date(startMs).toISOString();

  for (const w of who) {
    const acct = w.accountId != null ? accts.get(w.accountId) : undefined;
    const read = pickPreStartRead(candidatesFor(w, acct, forge), startMs, acct ? { snapshot: acct.snapshot, at: acct.polledAt } : null);
    const decision = decideStartLine(event, w.row, read, acct?.live ?? {}, acct?.keyTimes ?? {}, acct?.snapshot ?? null);
    if (decision.kind === 'fallback') {
      t.fallback++;
      continue;
    }
    // Write only if the row still holds the start line we decided on: never over one the sweep, a
    // late-joiner capture or a starting shot wrote meanwhile.
    const unchanged =
      w.row.snapshotAt == null
        ? and(eq(eventParticipants.id, w.row.id), isNull(eventParticipants.snapshotAt), isNull(eventParticipants.frozenAt))
        : and(eq(eventParticipants.id, w.row.id), eq(eventParticipants.snapshotAt, w.row.snapshotAt), isNull(eventParticipants.frozenAt));
    // The read is also their current stats until the sweep's next one, unless they hold a newer one.
    const ownFetch = parseStamp(w.row.lastStatsFetch);
    const warm = read && (ownFetch == null || ownFetch < parseStamp(read.at)!) ? { cachedStats: JSON.stringify(read.snapshot), lastStatsFetch: read.at } : {};
    if (decision.kind === 'line') {
      const done = await db
        .update(eventParticipants)
        .set({ statsSnapshot: decision.statsSnapshot, snapshotAt: lineAt, ...warm })
        .where(unchanged)
        .returning({ id: eventParticipants.id });
      if (done.length) {
        t.lines++;
        t.roseAfterStart += decision.roseAfterStart.length;
      }
    } else {
      const done = await db
        .update(eventParticipants)
        .set({ statsSnapshot: decision.statsSnapshot, ...warm })
        .where(unchanged)
        .returning({ id: eventParticipants.id });
      if (done.length) t.partialsFilled++;
    }
  }
  return t;
}

// ── The freeze, on a push ─────────────────────────────────────────────────────────────────────────
//
// The minute tick lands seconds after the start, and a key that rose in those seconds is taken at its
// value then (lib/startLineRules overlayAtStart). A push is the only thing that can make a key rise,
// so freezing the pushing account's rows just BEFORE its first push after the start is applied
// (lib/accountPush) closes that gap: at that moment the stored overlay is exactly the overlay at the
// start. Only while an event is inside its freeze window, and only once per account per event; the
// rest of the time it costs one cached check.

/** Events near their start, refreshed at most this often (the push path must not read events each time). */
const RECENT_EVENTS_TTL_MS = 20_000;
let recentEvents: { at: number; rows: EventRow[] } | null = null;
/** `${eventId}:${accountId}` already frozen (or with nothing to freeze) on a push. */
const pushFrozen = new Set<string>();

export async function freezeBeforePush(accountId: number, nowMs: number = Date.now()): Promise<void> {
  if (!recentEvents || nowMs - recentEvents.at > RECENT_EVENTS_TTL_MS) {
    // clan-scope: global -- the events about to start or just started, across clans; filtered below.
    const all = await db.select().from(events).where(notPractice());
    // Those about to start too, so one that starts while this is cached is still seen.
    recentEvents = { at: nowMs, rows: all.filter((e) => freezeWindowOpen(e, nowMs) || preStartWindowOpen(e, nowMs)) };
  }
  const open = recentEvents.rows.filter((e) => freezeWindowOpen(e, nowMs) && !pushFrozen.has(`${e.id}:${accountId}`));
  if (!open.length) return;
  // clan-scope: global -- the seats of the account that is pushing.
  const seatIds = (await db.select({ id: clanRoster.id }).from(clanRoster).where(eq(clanRoster.accountId, accountId))).map((r) => r.id);
  for (const event of open) {
    const mine = seatIds.length
      ? or(eq(eventParticipants.accountId, accountId), inArray(eventParticipants.clanMemberId, seatIds))
      : eq(eventParticipants.accountId, accountId);
    // clan-scope: global -- this event's rows for the pushing account.
    const rows = await db.select().from(eventParticipants).where(and(eq(eventParticipants.eventId, event.id), mine));
    const t = await freezeRows(event, rows, nowMs);
    if (pushFrozen.size > 20_000) pushFrozen.clear();
    pushFrozen.add(`${event.id}:${accountId}`);
    if (t.lines + t.partialsFilled > 0) log.info('start-line.frozen-on-push', { eventId: event.id, accountId, ...t });
  }
}

// ── The start-line hold ─────────────────────────────────────────────────────────────────────────
//
// How many players a start should still wait for (lib/eventLifecycle, lib/startHoldRules): on a team,
// not benched, with no usable start line, no pre-start read inside the window, and no read that
// already came back empty since the reads began. Somebody with no name to read can't be waited for.

/** Players this start is still waiting on for a pre-start read. */
export async function startLinesWaiting(event: EventRow, nowMs: number = Date.now()): Promise<number> {
  const startMs = Math.max(parseStamp(event.startDate) ?? nowMs, nowMs);
  // clan-scope: global -- this event's own participants, by its id.
  const rows = (await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, event.id)))
    .filter((r) => wantsPreStartRead(r) && freezeEligible({ ...event, startDate: new Date(startMs).toISOString() }, r));
  if (!rows.length) return 0;
  const who = (await resolveWho(rows)).filter((w) => w.rsnKey);
  if (!who.length) return 0;
  const accts = await accountStates(who.map((w) => w.accountId).filter((id): id is number => id != null));
  const forge = await forgeReads(who.map((w) => w.rsnKey), startMs);
  // Reads that came back empty (Forge's own rows, and the marker a direct read leaves) since the
  // reads for this start began: nothing to wait for.
  const readsFrom = new Date((parseStamp(event.startLinesHeldFrom) ?? startMs) - PRESTART_MAX_AGE_MS);
  const missed = new Set(
    (
      await db
        .select({ rsnKey: hiscoresFetches.rsnKey })
        .from(hiscoresFetches)
        .where(
          and(
            inArray(hiscoresFetches.rsnKey, [...new Set(who.map((w) => w.rsnKey))]),
            eq(hiscoresFetches.mode, 'main'),
            gte(hiscoresFetches.fetchedAt, readsFrom),
            sql`${hiscoresFetches.outcome} <> 'ok'`,
          ),
        )
    ).map((r) => r.rsnKey),
  );
  let waiting = 0;
  for (const w of who) {
    if (missed.has(w.rsnKey)) continue;
    const acct = w.accountId != null ? accts.get(w.accountId) : undefined;
    if (!candidatesFor(w, acct, forge).some((c) => isPreStartRead(c.at, startMs))) waiting++;
  }
  return waiting;
}

// ── Pre-start reads ────────────────────────────────────────────────────────────────────────────────

export interface PreStartTally {
  events: number;
  /** Participants still without a pre-start read. */
  due: number;
  /** Reads started (Site) or queued (Forge) this tick. */
  asked: number;
}

/**
 * Ask for this tick's share of pre-start reads, for every event inside its lead. Site-owned reads run
 * after this returns (the cron is not held up); Forge-owned ones are queued before it returns.
 */
export async function takePreStartReads(nowMs: number = Date.now(), owner: SweepOwner = declaredSweepOwner()): Promise<PreStartTally> {
  const tally: PreStartTally = { events: 0, due: 0, asked: 0 };
  // clan-scope: global -- a cron pass across every clan; each event is handled on its own id.
  const all = await db.select().from(events).where(and(notPractice(), eq(events.startNotified, 0)));
  // A held start (lib/eventLifecycle) keeps moving: reading for it would repeat every quarter hour.
  const soon = all.filter((e) => preStartWindowOpen(e, nowMs) && !startIsHeld(e));
  const siteBatch: Array<{ eventId: number; startMs: number; rsn: string; rsnKey: string; accountId: number | null; triesKey: string; ids: number[] }> = [];

  for (const event of soon) {
    const startMs = parseStamp(event.startDate)!;
    // clan-scope: global -- this event's own participants, by its id.
    const rows = (await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, event.id))).filter(wantsPreStartRead);
    if (!rows.length) continue;
    tally.events++;
    const who = await resolveWho(rows);
    const accts = await accountStates(who.map((w) => w.accountId).filter((id): id is number => id != null));
    const forge = await forgeReads(who.map((w) => w.rsnKey), startMs);

    // One read per name, however many rows share it.
    const byKey = new Map<string, { rsn: string; accountId: number | null; ids: number[]; has: boolean }>();
    for (const w of who) {
      if (!w.rsnKey) continue;
      const acct = w.accountId != null ? accts.get(w.accountId) : undefined;
      // A read that will still be inside the max age at the start counts as had.
      const has = candidatesFor(w, acct, forge).some((c) => isPreStartRead(c.at, startMs));
      const e = byKey.get(w.rsnKey) ?? { rsn: w.rsn, accountId: w.accountId, ids: [], has: false };
      e.ids.push(w.row.id);
      e.has ||= has;
      byKey.set(w.rsnKey, e);
    }
    // Keyed on the start as first due: a start held for its lines moves every minute (lib/eventLifecycle).
    const startKey = event.startLinesHeldFrom ?? event.startDate;
    let due = [...byKey.entries()].filter(([key, e]) => !e.has && (tries.get(`${event.id}:${startKey}:${key}`) ?? 0) < MAX_TRIES);
    if (owner === 'forge' && due.length) {
      // Already waiting on Forge, or already answered in the window (even with a 404): don't ask again.
      const asked = await db
        .select({ rsnKey: hiscoresFetches.rsnKey, fetchedAt: hiscoresFetches.fetchedAt, requestedAt: hiscoresFetches.requestedAt })
        .from(hiscoresFetches)
        .where(and(inArray(hiscoresFetches.rsnKey, due.map(([k]) => k)), eq(hiscoresFetches.mode, 'main')));
      const windowFrom = startMs - PRESTART_MAX_AGE_MS;
      const skip = new Set(
        asked.filter((r) => r.fetchedAt == null || new Date(r.requestedAt).getTime() >= windowFrom).map((r) => r.rsnKey),
      );
      due = due.filter(([k]) => !skip.has(k));
    }
    tally.due += due.length;
    if (!due.length) continue;

    const take = due.slice(0, preStartBatchSize(due.length, startMs, nowMs, owner === 'forge' ? FORGE_MAX_PER_TICK : SITE_MAX_PER_TICK));
    if (owner === 'forge') {
      await db
        .insert(hiscoresFetches)
        .values(take.map(([rsnKey, e]) => ({ rsn: e.rsn, rsnKey, accountId: e.accountId, priority: PRESTART_PRIORITY, mode: 'main' as const })))
        .onConflictDoNothing();
      for (const [key] of take) bumpTries(`${event.id}:${startKey}:${key}`);
      tally.asked += take.length;
    } else {
      for (const [rsnKey, e] of take) {
        siteBatch.push({ eventId: event.id, startMs, rsn: e.rsn, rsnKey, accountId: e.accountId, triesKey: `${event.id}:${startKey}:${rsnKey}`, ids: e.ids });
      }
    }
  }

  if (siteBatch.length && !siteBatchRunning) {
    siteBatchRunning = true;
    tally.asked += Math.min(siteBatch.length, SITE_MAX_PER_TICK);
    void runSiteBatch(siteBatch.slice(0, SITE_MAX_PER_TICK))
      .catch((e) => log.warn('start-line.prestart-failed', { error: (e as Error).message }))
      .finally(() => {
        siteBatchRunning = false;
      });
  }
  if (tally.asked > 0) log.info('start-line.prestart-reads', { owner, ...tally });
  return tally;
}

function bumpTries(key: string) {
  tries.set(key, (tries.get(key) ?? 0) + 1);
  if (tries.size > 5000) tries.clear();
}

/** One Site-owned read at a time; each lands on its rows' cached stats only if it came back before the start. */
async function runSiteBatch(batch: Array<{ startMs: number; rsn: string; accountId: number | null; triesKey: string; ids: number[] }>): Promise<void> {
  for (const [i, item] of batch.entries()) {
    if (i > 0) await delay(SITE_GAP_MS);
    if (Date.now() >= item.startMs) continue; // too late to be a pre-start read
    bumpTries(item.triesKey);
    const result = await fetchSnapshotWithRetry(item.rsn);
    // Stamped when it came back: never earlier than Jagex served it, so "before the start" is safe.
    const at = new Date();
    // A read that came back empty is recorded, so a start held for its lines stops waiting on it.
    if (result.kind !== 'value') {
      await recordFailedRead(item.rsn, item.accountId, result.kind).catch(() => {});
      continue;
    }
    if (at.getTime() >= item.startMs) continue;
    // clan-scope: global -- participant ids this pass read off their own event.
    await db
      .update(eventParticipants)
      .set({ cachedStats: JSON.stringify(result.snapshot), lastStatsFetch: at.toISOString() })
      .where(inArray(eventParticipants.id, item.ids));
  }
}
