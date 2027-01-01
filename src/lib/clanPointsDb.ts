// Clan points: the database half (lib/clanPoints holds the rules).
//
// Automatic awards are swept on the weekly cron from what Anvil already stores (event facts, the
// activity streak's active days, finished SOTW/BOTW standings). Every award is one ledger row whose
// (clan, seat, source, ref) is unique, so a sweep that runs twice gives nothing twice.

import { and, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanPoints, clanRoster, eventCohosts, events, playerEventFacts, settings, teams, weeklyCompetitionClans, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { streakStatusFor } from '@/lib/activityStreaks';
import {
  AUTO_SOURCES,
  POINTS_KEY,
  creditedSeat,
  leastGain,
  mutualThanks,
  parsePointsSetting,
  thanksRefusal,
  tilePoints,
  tookPart,
  weekOf,
  type PointSeat,
  type PointSource,
  type PointsConfig,
  type ThanksRefusal,
} from '@/lib/clanPoints';
import { huntRowPlaced, huntRsnKey } from '@/lib/itemHunt';
import { huntStandings } from '@/lib/itemHuntDb';
import { log } from '@/lib/logger';
import { getSetting, setSetting } from '@/lib/settings';
import { computeLeaderboard, getEffectiveParticipants } from '@/lib/weekly';

export async function loadPointsConfig(clanId: number): Promise<PointsConfig> {
  return parsePointsSetting(await getSetting(clanId, POINTS_KEY));
}

export async function savePointsConfig(clanId: number, cfg: PointsConfig): Promise<void> {
  await setSetting(clanId, POINTS_KEY, JSON.stringify(cfg));
}

type Comp = typeof weeklyCompetitions.$inferSelect;

/** This clan's own entrants: a partner clan's rows carry its id, the host's may carry none. */
const ownSide = (comp: Comp, clanId: number) =>
  comp.clanId === clanId ? or(isNull(weeklyParticipants.clanId), eq(weeklyParticipants.clanId, clanId)) : eq(weeklyParticipants.clanId, clanId);

/** A finished SOTW or BOTW's first ten from this clan, best first, as the results show them, with enough gained to count. */
async function gainTopSeats(comp: Comp, clanId: number, cfg: PointsConfig): Promise<{ seatId: number | null }[]> {
  const ours = new Set(
    (await db.select({ id: weeklyParticipants.id }).from(weeklyParticipants).where(and(eq(weeklyParticipants.competitionId, comp.id), eq(weeklyParticipants.flagged, 0), ownSide(comp, clanId)))).map((p) => p.id),
  );
  const rows = (await getEffectiveParticipants(comp.id)).filter((p) => ours.has(p.id));
  const seatOf = new Map(rows.map((p) => [p.rsn, p.clanMemberId]));
  return computeLeaderboard(rows)
    .filter((e) => e.gained >= leastGain(cfg, comp.type))
    .slice(0, 10)
    .map((e) => ({ seatId: seatOf.get(e.rsn) ?? null }));
}

/** A finished hunt's first ten placed entrants from this clan's roster, best first. */
async function huntTopSeats(comp: Comp, clanId: number): Promise<{ seatId: number | null }[]> {
  const st = await huntStandings(comp);
  if (!st) return [];
  const ours = await db
    .select({ rsn: weeklyParticipants.rsn, seatId: weeklyParticipants.clanMemberId })
    .from(weeklyParticipants)
    .where(and(eq(weeklyParticipants.competitionId, comp.id), eq(weeklyParticipants.flagged, 0), ownSide(comp, clanId)));
  const seatOf = new Map(ours.map((p) => [huntRsnKey(p.rsn), p.seatId]));
  return st.rows
    .filter((r) => huntRowPlaced(st.config, r) && seatOf.has(huntRsnKey(r.rsn)))
    .slice(0, 10)
    .map((r) => ({ seatId: seatOf.get(huntRsnKey(r.rsn)) ?? null }));
}

export interface Award {
  clanId: number;
  seatId: number;
  source: PointSource;
  ref: string;
  points: number;
  giverSeatId?: number | null;
  giverUserId?: number | null;
  reason?: string | null;
}

/** One award, once: false when this (seat, source, ref) already has one. */
export async function award(a: Award): Promise<boolean> {
  if (!Number.isFinite(a.points) || a.points === 0) return false;
  const rows = await db
    .insert(clanPoints)
    .values({
      clanId: a.clanId,
      seatId: a.seatId,
      source: a.source,
      ref: a.ref.slice(0, 80),
      points: Math.round(a.points),
      giverSeatId: a.giverSeatId ?? null,
      giverUserId: a.giverUserId ?? null,
      reason: a.reason ? a.reason.slice(0, 300) : null,
    })
    .onConflictDoNothing()
    .returning({ id: clanPoints.id });
  return rows.length > 0;
}

/** The clan's current seats (members and guests, not event seats), for checking who may be credited. */
async function currentSeats(clanId: number) {
  return db
    .select({ id: clanRoster.id, accountId: clanRoster.accountId, kind: clanRoster.kind })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event')));
}

/** For a batch of event rows: each one's clans (host first) and the person's current seats in them. */
async function clansAndSeats(rows: { eventId: number; hostId: number; accountId: number | null; playerId: number | null }[]) {
  const eventIds = [...new Set(rows.map((r) => r.eventId))];
  const partners = eventIds.length
    ? await db.select({ eventId: eventCohosts.eventId, clanId: eventCohosts.clanId }).from(eventCohosts).where(and(inArray(eventCohosts.eventId, eventIds), eq(eventCohosts.status, 'accepted')))
    : [];
  const clanIds = [...new Set([...rows.map((r) => r.hostId), ...partners.map((p) => p.clanId)])];
  const accountIds = [...new Set(rows.flatMap((r) => r.accountId ?? []))];
  const playerIds = [...new Set(rows.flatMap((r) => r.playerId ?? []))];
  const seats: (PointSeat & { playerId: number | null })[] = accountIds.length
    ? await db
        .select({ id: clanRoster.id, clanId: clanRoster.clanId, accountId: clanRoster.accountId, kind: clanRoster.kind, playerId: clanRoster.playerId })
        .from(clanRoster)
        // clan-scope: global -- the clans running these events, to settle which one each player's points belong to.
        .where(
          and(
            inArray(clanRoster.clanId, clanIds),
            isNull(clanRoster.leftAt),
            ne(clanRoster.kind, 'event'),
            or(inArray(clanRoster.accountId, accountIds), playerIds.length ? inArray(clanRoster.playerId, playerIds) : undefined),
          ),
        )
    : [];
  return (r: (typeof rows)[number]) => ({
    clans: [r.hostId, ...partners.filter((p) => p.eventId === r.eventId).map((p) => p.clanId)],
    seats: seats.filter((s) => s.accountId === r.accountId || (r.playerId != null && s.playerId === r.playerId)),
  });
}

/**
 * The automatic awards for one clan: events that ended in the last 30 days, this week's active
 * members, and SOTW/BOTW that finished in the last 30 days. Returns how many rows were added.
 */
export async function sweepAutoPoints(clanId: number, cfg: PointsConfig, now = Date.now()): Promise<number> {
  if (!cfg.on) return 0;
  const seats = await currentSeats(clanId);
  if (seats.length === 0) return 0;
  const seatIds = new Set(seats.map((s) => s.id));
  const since = new Date(now - 30 * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
  const nowText = new Date(now).toISOString().replace('T', ' ').slice(0, 19);
  // What the last sweeps already gave, so a sweep every 15 minutes writes only what's new.
  const had = new Set(
    (
      await db
        .select({ seatId: clanPoints.seatId, source: clanPoints.source, ref: clanPoints.ref })
        .from(clanPoints)
        .where(and(eq(clanPoints.clanId, clanId), inArray(clanPoints.source, [...AUTO_SOURCES]), gte(clanPoints.createdAt, new Date(now - 40 * 86_400_000))))
    ).map((r) => `${r.seatId}|${r.source}|${r.ref}`),
  );
  let added = 0;
  const give = async (a: Omit<Award, 'clanId'>) => {
    if (had.has(`${a.seatId}|${a.source}|${a.ref}`)) return;
    if (await award({ ...a, clanId })) added += 1;
  };

  if (cfg.auto.event > 0 || cfg.auto.top3 > 0 || cfg.auto.tile > 0) {
    // endDate is stored either as ISO or as 'YYYY-MM-DD HH:MM:SS'; both compare as text once 'T' is a space.
    const ended = sql`replace(${events.endDate}, 'T', ' ')`;
    const rows = await db
      .select({
        eventId: playerEventFacts.eventId,
        hostId: events.clanId,
        teamClanId: teams.clanId,
        playedClanId: clanRoster.clanId,
        accountId: clanRoster.accountId,
        playerId: clanRoster.playerId,
        submissions: playerEventFacts.submissions,
        activeDays: playerEventFacts.activeDays,
        xpGained: playerEventFacts.xpGained,
        kcGained: playerEventFacts.kcGained,
        tiles: playerEventFacts.tilesContributed,
        teamRank: playerEventFacts.teamRank,
        teamsTotal: playerEventFacts.teamsTotal,
      })
      .from(playerEventFacts)
      .innerJoin(events, eq(events.id, playerEventFacts.eventId))
      .innerJoin(clanRoster, eq(clanRoster.id, playerEventFacts.clanMemberId))
      .leftJoin(teams, eq(teams.id, playerEventFacts.teamId))
      // clan-scope: this clan -- events it hosts, or co-hosts and said yes to.
      .where(
        and(
          or(
            eq(events.clanId, clanId),
            inArray(events.id, db.select({ id: eventCohosts.eventId }).from(eventCohosts).where(and(eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')))),
          ),
          eq(events.practice, false),
          gte(ended, since),
          lt(ended, nowText),
        ),
      );
    const seatsIn = await clansAndSeats(rows);
    for (const r of rows) {
      if (!tookPart(cfg, r)) continue;
      const { clans, seats: theirs } = seatsIn(r);
      const seat = creditedSeat(theirs, r.accountId, [r.teamClanId, r.playedClanId, r.hostId, ...clans].filter((c) => c != null && clans.includes(c)));
      // Another of the event's clans gives theirs, from its own sweep.
      if (!seat || seat.clanId !== clanId) continue;
      const ref = `e${r.eventId}`;
      if (cfg.auto.event > 0) await give({ seatId: seat.id, source: 'event', ref, points: cfg.auto.event });
      // The winning team always; second and third only when there were more than three teams.
      const top = r.teamRank === 1 || (r.teamRank != null && r.teamRank <= 3 && (r.teamsTotal ?? 0) > 3);
      if (cfg.auto.top3 > 0 && top) await give({ seatId: seat.id, source: 'top3', ref, points: cfg.auto.top3 });
      const tp = tilePoints(cfg, r.tiles);
      if (tp > 0) await give({ seatId: seat.id, source: 'tile', ref, points: tp });
    }
  }

  if (cfg.auto.week > 0) {
    const status = await streakStatusFor([...new Set(seats.map((s) => s.accountId))]);
    const week = weekOf(now);
    for (const s of seats) if (status.get(s.accountId)?.active) await give({ seatId: s.id, source: 'week', ref: week, points: cfg.auto.week });
  }

  if (cfg.auto.weekly > 0) {
    const comps = await db
      .select()
      .from(weeklyCompetitions)
      // clan-scope: this clan -- competitions it runs, or takes part in as an invited clan.
      .where(
        and(
          or(
            eq(weeklyCompetitions.clanId, clanId),
            inArray(
              weeklyCompetitions.id,
              db.select({ id: weeklyCompetitionClans.competitionId }).from(weeklyCompetitionClans).where(and(eq(weeklyCompetitionClans.clanId, clanId), eq(weeklyCompetitionClans.status, 'accepted'))),
            ),
          ),
          eq(weeklyCompetitions.status, 'completed'),
          gte(sql`replace(${weeklyCompetitions.endDate}, 'T', ' ')`, since),
        ),
      );
    for (const c of comps) {
      // Not before the last readings are in and the results are out (lib/weeklyFinish settleFinished).
      if (!c.resultsPostedAt && now - Date.parse(c.endDate) < 3 * 3_600_000) continue;
      // A hunt is won by its own rule (drops, points, who was first), not by the kills or XP behind it.
      const top = c.type === 'hunt' ? await huntTopSeats(c, clanId) : await gainTopSeats(c, clanId, cfg);
      for (const t of top) if (t.seatId != null && seatIds.has(t.seatId)) await give({ seatId: t.seatId, source: 'weekly', ref: `w${c.id}`, points: cfg.auto.weekly });
    }
  }
  return added;
}

/** Every clan with points switched on: their automatic awards. Runs on the weekly cron. */
export async function sweepAllPoints(now = Date.now()): Promise<void> {
  // clan-scope: every clan, each swept with its own id.
  const rows = await db.select({ clanId: settings.clanId, value: settings.value }).from(settings).where(eq(settings.key, POINTS_KEY));
  for (const r of rows) {
    const cfg = parsePointsSetting(r.value);
    if (!cfg.on) continue;
    const n = await sweepAutoPoints(r.clanId, cfg, now).catch((err) => {
      log.warn('clan-points.sweep-failed', { clanId: r.clanId }, err);
      return 0;
    });
    if (n > 0) log.info('clan-points.swept', { clanId: r.clanId, added: n });
  }
}

/** Points inside the window and lifetime, for these seats. */
export async function seatPointTotals(clanId: number, seatIds: number[], windowDays: number, now = Date.now()): Promise<Map<number, { recent: number; lifetime: number }>> {
  const out = new Map<number, { recent: number; lifetime: number }>();
  if (seatIds.length === 0) return out;
  const from = new Date(now - windowDays * 86_400_000);
  const rows = await db
    .select({
      seatId: clanPoints.seatId,
      lifetime: sql<number>`coalesce(sum(${clanPoints.points}), 0)`,
      recent: sql<number>`coalesce(sum(${clanPoints.points}) filter (where ${clanPoints.createdAt} >= ${from}), 0)`,
    })
    .from(clanPoints)
    .where(and(eq(clanPoints.clanId, clanId), inArray(clanPoints.seatId, seatIds)))
    .groupBy(clanPoints.seatId);
  for (const r of rows) out.set(r.seatId, { recent: Math.max(0, Number(r.recent)), lifetime: Math.max(0, Number(r.lifetime)) });
  return out;
}

export interface LedgerRow {
  id: number;
  seatId: number;
  rsn: string;
  source: string;
  points: number;
  reason: string | null;
  giver: string | null;
  at: string;
}

/** The newest awards in the clan (staff), or for some seats (a member's own). */
export async function ledger(clanId: number, opts: { seatIds?: number[]; limit?: number } = {}): Promise<LedgerRow[]> {
  const giver = sql<string | null>`(select r.rsn from clan_roster r where r.id = ${clanPoints.giverSeatId})`;
  const rows = await db
    .select({
      id: clanPoints.id,
      seatId: clanPoints.seatId,
      rsn: clanRoster.rsn,
      source: clanPoints.source,
      points: clanPoints.points,
      reason: clanPoints.reason,
      giver,
      at: clanPoints.createdAt,
    })
    .from(clanPoints)
    .innerJoin(clanRoster, eq(clanRoster.id, clanPoints.seatId))
    .where(and(eq(clanPoints.clanId, clanId), opts.seatIds ? inArray(clanPoints.seatId, opts.seatIds.length ? opts.seatIds : [-1]) : undefined))
    .orderBy(desc(clanPoints.id))
    .limit(opts.limit ?? 100);
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
}

/** The clan's top point holders inside the window. */
export async function topHolders(clanId: number, windowDays: number, limit = 25, now = Date.now()): Promise<{ seatId: number; rsn: string; recent: number; lifetime: number }[]> {
  const from = new Date(now - windowDays * 86_400_000);
  const recent = sql<number>`coalesce(sum(${clanPoints.points}) filter (where ${clanPoints.createdAt} >= ${from}), 0)`;
  const rows = await db
    .select({ seatId: clanPoints.seatId, rsn: clanRoster.rsn, recent, lifetime: sql<number>`coalesce(sum(${clanPoints.points}), 0)` })
    .from(clanPoints)
    .innerJoin(clanRoster, eq(clanRoster.id, clanPoints.seatId))
    .where(and(eq(clanPoints.clanId, clanId), isNull(clanRoster.leftAt)))
    .groupBy(clanPoints.seatId, clanRoster.rsn)
    .orderBy(desc(recent))
    .limit(limit);
  return rows.map((r) => ({ ...r, recent: Number(r.recent), lifetime: Number(r.lifetime) }));
}

/** Pairs who mostly thank each other (last 90 days), by RSN, for staff to look at. */
export async function mutualThanksFlags(clanId: number, now = Date.now()): Promise<[string, string][]> {
  const from = new Date(now - 90 * 86_400_000);
  const rows = await db
    .select({
      from: sql<string>`coalesce((select 'p' || g.player_id from clan_roster g where g.id = ${clanPoints.giverSeatId}), 's' || ${clanPoints.giverSeatId})`,
      to: sql<string>`coalesce(${clanRoster.playerId}::text, 's' || ${clanPoints.seatId})`,
      toRsn: clanRoster.rsn,
      fromRsn: sql<string>`(select g.rsn from clan_roster g where g.id = ${clanPoints.giverSeatId})`,
    })
    .from(clanPoints)
    .innerJoin(clanRoster, eq(clanRoster.id, clanPoints.seatId))
    .where(and(eq(clanPoints.clanId, clanId), eq(clanPoints.source, 'thanks'), gte(clanPoints.createdAt, from)));
  // A player id on the receiving side reads the same as on the giving side.
  const norm = (k: string) => (/^\d+$/.test(k) ? `p${k}` : k);
  const name = new Map<string, string>();
  for (const r of rows) {
    name.set(r.from, r.fromRsn);
    name.set(norm(r.to), r.toRsn);
  }
  return mutualThanks(rows.map((r) => ({ from: r.from, to: norm(r.to) }))).map(([a, b]) => [name.get(a) ?? a, name.get(b) ?? b]);
}

// ── /thanks ──────────────────────────────────────────────────────────────────────────────────────

export type ThanksResult = { ok: true; points: number; left: number; targetRsn: string } | { ok: false; why: ThanksRefusal | 'off' };

/**
 * A member thanks another. `giverSeatIds` are the giver's seats here (from their Discord identity);
 * the named character (`targetSeatId`) gets the points.
 */
export async function giveThanks(clanId: number, giverSeatIds: number[], targetSeatId: number, reason: string | null, giverUserId: number | null, now = Date.now()): Promise<ThanksResult> {
  const cfg = await loadPointsConfig(clanId);
  if (!cfg.on || !cfg.thanks.on) return { ok: false, why: 'off' };
  const ids = [...new Set([...giverSeatIds, targetSeatId])];
  const seats = ids.length
    ? await db
        .select({ id: clanRoster.id, kind: clanRoster.kind, playerId: clanRoster.playerId, rsn: clanRoster.rsn, isPrimary: clanRoster.isPrimary })
        .from(clanRoster)
        .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), inArray(clanRoster.id, ids)))
    : [];
  const byId = new Map(seats.map((s) => [s.id, s]));
  const giverSeats = giverSeatIds.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => !!s && s.kind !== 'event');
  const t = byId.get(targetSeatId);
  const target = t && t.kind !== 'event' ? t : null;
  const week = weekOf(now);
  const weekStart = new Date(`${week}T00:00:00Z`);
  const giverIds = giverSeats.map((s) => s.id);
  // The count and the insert happen under one lock per giver, so two thanks sent at the same moment
  // can't both slip under the weekly limit.
  const lockKey = `clan-thanks:${clanId}:${Math.min(...(giverIds.length ? giverIds : [0]))}`;
  return db.transaction(async (tx): Promise<ThanksResult> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
    const sent = giverIds.length
      ? await tx
          .select({ seatId: clanPoints.seatId, playerId: clanRoster.playerId })
          .from(clanPoints)
          .innerJoin(clanRoster, eq(clanRoster.id, clanPoints.seatId))
          .where(and(eq(clanPoints.clanId, clanId), eq(clanPoints.source, 'thanks'), inArray(clanPoints.giverSeatId, giverIds), gte(clanPoints.createdAt, weekStart)))
      : [];
    const why = thanksRefusal({ giverSeats, target, sentThisWeek: sent, perWeek: cfg.thanks.perWeek });
    if (why) return { ok: false, why };
    const giver = giverSeats.find((s) => s.kind === 'member' && s.isPrimary) ?? giverSeats.find((s) => s.kind === 'member')!;
    const rows = await tx
      .insert(clanPoints)
      .values({ clanId, seatId: target!.id, source: 'thanks', ref: `${giver.id}:${week}`, points: cfg.thanks.points, giverSeatId: giver.id, giverUserId, reason: reason ? reason.slice(0, 300) : null })
      .onConflictDoNothing()
      .returning({ id: clanPoints.id });
    if (rows.length === 0) return { ok: false, why: 'same_person' };
    return { ok: true, points: cfg.thanks.points, left: cfg.thanks.perWeek - sent.length - 1, targetRsn: target!.rsn };
  });
}
