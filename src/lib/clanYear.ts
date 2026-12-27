// Clan Wrapped: loads what lib/clanYearRules shapes into slides. The clan story is public (a
// recruiting page), so everything here is what a stranger could see anyway: current members who are
// on Anvil, the clan's own drops, and events anybody can open. Callers settle whether the viewer may
// read the clan at all (lib/clanAccess canSeeClan) first.

import { and, eq, inArray, isNull, like, ne, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accountStatSnapshots,
  accounts,
  clanAuditLog,
  clanMemberships,
  clans,
  completions,
  eventParticipants,
  events,
  memberDailyStats,
  memberPersonalBests,
  moments,
  teams,
  weeklyCompetitions,
} from '@/db/schema';
import { ownerNotBanned } from '@/lib/bannedPeople';
import { periodHours, rateTableFor } from '@/lib/efficiency';
import { notErasedStandIn } from '@/lib/erasedCharacters';
import { visibilityOf } from '@/lib/eventVisibility';
import { modeKeyFor } from '@/lib/eventModes';
import { getEventWrapped } from '@/lib/eventWrapped';
import { pbsSetInPeriod } from '@/lib/monthlyWrappedRules';
import { notPractice } from '@/lib/practiceScope';
import { isEventEnded } from '@/lib/survey';
import { computeLeaderboard, getEffectiveParticipants } from '@/lib/weekly';
import { yearLoot } from '@/lib/wrappedLoot';
import { STORY_ICONS } from '@/lib/yearlyStory';
import {
  buildClanStory,
  clanTotals,
  countsFrom,
  joinedInYear,
  memberYear,
  pbHighlights,
  type ClanEventResult,
  type ClanPb,
  type ClanSlide,
  type ClanStoryInput,
  type ClanViewer,
  type ClanWeekly,
} from '@/lib/clanYearRules';

export interface ClanYearClan {
  id: number;
  name: string;
  bannerUrl: string | null;
}

/**
 * "On Anvil": the person behind the account has signed in, or the account has run the plugin. A
 * roster name the sync read off the hiscores and nobody has claimed is neither, and stays out.
 * Banned owners and erased stand-ins are never named.
 */
// Raw SQL on purpose: a Drizzle subquery renders `${accounts.playerId}` bare, which would compare the
// inner table's column with itself.
const onAnvil = and(
  sql`(exists (select 1 from users anvil_user where anvil_user.player_id = "accounts"."player_id")
    or exists (select 1 from account_plugin_seen anvil_plugin where anvil_plugin.account_id = "accounts"."id"))`,
  ownerNotBanned,
  notErasedStandIn,
);

async function loadStoryInput(clan: ClanYearClan, year: string): Promise<ClanStoryInput> {
  const today = new Date().toISOString().slice(0, 10);
  const inYear = `${year}-%`;
  const from = `${year}-01-01`;
  const to = `${Number(year) + 1}-01-01`;

  const seats = await db
    .select({
      seatId: clanMemberships.id,
      accountId: accounts.id,
      rsn: accounts.rsn,
      accountType: accounts.accountType,
      ingameJoinedOn: clanMemberships.ingameJoinedOn,
    })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, clan.id), eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt), onAnvil));
  const accountIds = seats.map((s) => s.accountId);
  const seatIds = seats.map((s) => s.seatId);
  const byAccount = new Map(seats.map((s) => [s.accountId, s]));
  const memberRsns = new Set(seats.map((s) => s.rsn.toLowerCase()));

  const [dayRows, snaps, drops, pbs, eventRows, weeklyRows, joinSeats, rankRows] = await Promise.all([
    accountIds.length
      ? db
          .select({
            accountId: memberDailyStats.accountId,
            day: memberDailyStats.day,
            xpGained: memberDailyStats.xpGained,
            ehbMilliGained: memberDailyStats.ehbMilliGained,
            deltas: memberDailyStats.deltas,
          })
          .from(memberDailyStats)
          .where(and(inArray(memberDailyStats.accountId, accountIds), sql`${memberDailyStats.day} >= ${from}`, sql`${memberDailyStats.day} < ${to}`))
      : Promise.resolve([]),
    accountIds.length
      ? db.select({ accountId: accountStatSnapshots.accountId, snapshot: accountStatSnapshots.snapshot }).from(accountStatSnapshots).where(inArray(accountStatSnapshots.accountId, accountIds))
      : Promise.resolve([]),
    // This clan's own drops (the plugin files them against the seat), main game only.
    seatIds.length
      ? db
          .select({
            rsn: moments.rsn,
            kind: moments.kind,
            itemId: moments.itemId,
            itemName: moments.itemName,
            denominator: moments.rarityDenominator,
            valueGp: moments.valueGp,
            kc: moments.kc,
            source: moments.source,
            sourceKind: moments.sourceKind,
            occurredAt: moments.occurredAt,
          })
          .from(moments)
          .where(and(inArray(moments.clanMemberId, seatIds), inArray(moments.kind, ['unique', 'pet', 'loot']), like(moments.occurredAt, inYear), isNull(moments.worldMode)))
      : Promise.resolve([]),
    accountIds.length
      ? db
          .select({
            accountId: memberPersonalBests.accountId,
            activity: memberPersonalBests.activity,
            teamSize: memberPersonalBests.teamSize,
            centis: memberPersonalBests.centis,
            achievedAt: memberPersonalBests.achievedAt,
          })
          .from(memberPersonalBests)
          .where(inArray(memberPersonalBests.accountId, accountIds))
      : Promise.resolve([]),
    db
      .select({
        id: events.id,
        name: events.name,
        format: events.format,
        scoringMode: events.scoringMode,
        rules: events.rules,
        visibility: events.visibility,
        startDate: events.startDate,
        endDate: events.endDate,
        forceEndedAt: events.forceEndedAt,
      })
      .from(events)
      .where(and(eq(events.clanId, clan.id), like(events.startDate, inYear), notPractice())),
    db
      .select({ id: weeklyCompetitions.id, type: weeklyCompetitions.type, title: weeklyCompetitions.title, mode: weeklyCompetitions.mode })
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clan.id), eq(weeklyCompetitions.status, 'completed'), like(weeklyCompetitions.startDate, inYear))),
    // Joins are counted, never named, so every member seat counts here, on Anvil or not.
    db
      .select({ ingameJoinedOn: clanMemberships.ingameJoinedOn })
      .from(clanMemberships)
      .where(and(eq(clanMemberships.clanId, clan.id), eq(clanMemberships.kind, 'member'), like(clanMemberships.ingameJoinedOn, inYear))),
    db
      .select({ n: sql<number>`count(distinct ${clanAuditLog.clanMemberId})` })
      .from(clanAuditLog)
      .where(and(eq(clanAuditLog.clanId, clan.id), eq(clanAuditLog.eventType, 'rank_changed'), like(clanAuditLog.occurredAt, inYear))),
  ]);

  // ── Members ──
  const rowsBy = new Map<number, typeof dayRows>();
  for (const r of dayRows) rowsBy.set(r.accountId, [...(rowsBy.get(r.accountId) ?? []), r]);
  const xpNowBy = new Map<number, Map<string, number>>();
  for (const s of snaps) {
    try {
      const snap = JSON.parse(s.snapshot ?? 'null') as { skills?: Record<string, { xp?: number }> } | null;
      xpNowBy.set(s.accountId, new Map(Object.entries(snap?.skills ?? {}).map(([k, v]) => [k, Math.max(0, v?.xp ?? 0)])));
    } catch {
      // A broken snapshot: hours then start from zero XP, the cautious end of the estimate.
    }
  }
  const members = seats.map((s) =>
    memberYear(
      { accountId: s.accountId, rsn: s.rsn, from: countsFrom(year, s.ingameJoinedOn) },
      year,
      rowsBy.get(s.accountId) ?? [],
      today,
      (days) => periodHours(xpNowBy.get(s.accountId) ?? new Map(), days.skillGains, days.bossGains, rateTableFor(s.accountType)),
    ),
  );

  // ── PBs: per account, the first push left out ──
  const pbsBy = new Map<number, typeof pbs>();
  for (const p of pbs) pbsBy.set(p.accountId, [...(pbsBy.get(p.accountId) ?? []), p]);
  const yearPbs: ClanPb[] = [];
  for (const [accountId, list] of pbsBy) {
    const rsn = byAccount.get(accountId)?.rsn;
    if (!rsn) continue;
    for (const p of pbsSetInPeriod(list, year)) yearPbs.push({ rsn, activity: p.activity, teamSize: p.teamSize, centis: p.centis });
  }

  // ── Events: finished, started this year, the ones anybody can open ──
  const shown = eventRows.filter((e) => visibilityOf(e.visibility) !== 'invited' && isEventEnded(e));
  const ids = shown.map((e) => e.id);
  const [tileRows, partRows] = ids.length
    ? await Promise.all([
        db
          .select({ eventId: teams.eventId, n: sql<number>`count(*)` })
          .from(completions)
          .innerJoin(teams, eq(teams.id, completions.teamId))
          .where(inArray(teams.eventId, ids))
          .groupBy(teams.eventId),
        db
          .select({ eventId: eventParticipants.eventId, accountId: eventParticipants.accountId })
          .from(eventParticipants)
          .where(inArray(eventParticipants.eventId, ids)),
      ])
    : [[], []];
  const tilesBy = new Map(tileRows.map((r) => [r.eventId, Number(r.n)]));
  const partsBy = new Map<number, Set<number>>();
  for (const p of partRows) if (p.accountId != null) partsBy.set(p.eventId, (partsBy.get(p.eventId) ?? new Set()).add(p.accountId));
  const eventResults: ClanEventResult[] = [];
  for (const e of shown) {
    const w = await getEventWrapped(e.id).catch(() => null);
    eventResults.push({
      id: e.id,
      name: e.name,
      mode: modeKeyFor(e.format, e.scoringMode, e.rules),
      startDate: e.startDate,
      endDate: e.forceEndedAt ?? e.endDate,
      players: w?.players.length ?? partsBy.get(e.id)?.size ?? 0,
      tilesFinished: tilesBy.get(e.id) ?? 0,
      teams: (w?.teams ?? []).map((t) => ({
        name: t.name,
        rank: t.rank,
        score: t.score,
        unit: t.unit,
        // Named only when the MVP is one of this clan's members on Anvil.
        mvp: t.mvp && memberRsns.has(t.mvp.toLowerCase()) ? t.mvp : null,
      })),
      accountIds: [...(partsBy.get(e.id) ?? [])],
    });
  }

  // ── Weekly competitions: the winner of a solo week, when they are a member on Anvil ──
  const weeklies: ClanWeekly[] = [];
  for (const c of weeklyRows) {
    const entrants = await getEffectiveParticipants(c.id).catch(() => []);
    const top = c.mode === 'solo' && (c.type === 'skill' || c.type === 'boss') ? computeLeaderboard(entrants.filter((p) => !p.flagged))[0] : undefined;
    const topAccount = top ? entrants.find((p) => p.rsn === top.rsn)?.accountId ?? null : null;
    weeklies.push({
      id: c.id,
      type: c.type,
      title: c.title,
      winner: top && top.gained > 0 && topAccount != null && byAccount.has(topAccount) ? byAccount.get(topAccount)!.rsn : null,
      accountIds: entrants.map((p) => p.accountId).filter((id): id is number => id != null),
    });
  }

  return {
    clanName: clan.name,
    year,
    today,
    banner: clan.bannerUrl || null,
    members,
    totals: clanTotals(members),
    loot: yearLoot(drops.filter((d) => d.itemName).map((d) => ({ ...d, itemName: d.itemName! }))),
    events: eventResults,
    weeklies,
    pbCount: yearPbs.length,
    pbRows: pbHighlights(yearPbs),
    joined: joinedInYear(joinSeats, year),
    rankChanges: Number(rankRows[0]?.n ?? 0),
  };
}

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<ClanStoryInput> }>();

/** The clan's year, kept ten minutes: the page, its link card and each saved slide ask for the same thing. */
export function clanYearInput(clan: ClanYearClan, year: string): Promise<ClanStoryInput> {
  const key = `${clan.id}:${year}:${clan.name}:${clan.bannerUrl ?? ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = loadStoryInput(clan, year).catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 100) cache.delete(cache.keys().next().value!);
  return value;
}

/** The slides, with the member's own one when the viewer is a member with something in the year. */
export async function clanYearStory(clan: ClanYearClan, year: string, viewer: ClanViewer | null): Promise<{ input: ClanStoryInput; slides: ClanSlide[] }> {
  const input = await clanYearInput(clan, year);
  return { input, slides: buildClanStory(input, STORY_ICONS, viewer) };
}

/** A story worth pointing at: anything beyond the opening and the closing card. */
export function storyHasYear(slides: ClanSlide[]): boolean {
  return slides.some((s) => s.id !== 'opening' && s.id !== 'close');
}

/**
 * The viewer as a member of this clan: their member seats here that are on Anvil, named by the one
 * with the most XP this year. Null for anyone else.
 */
export async function clanViewer(clanId: number, playerId: number | null | undefined, year: string, input: ClanStoryInput): Promise<ClanViewer | null> {
  if (playerId == null) return null;
  const mine = await db
    .select({ accountId: accounts.id, rsn: accounts.rsn })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, clanId), eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt), eq(accounts.playerId, playerId), ne(accounts.status, 'archived')));
  if (mine.length === 0) return null;
  const ids = mine.map((m) => m.accountId);
  const lead = input.members.filter((m) => ids.includes(m.accountId)).sort((a, b) => b.xp - a.xp)[0];
  const rsn = lead?.rsn ?? mine[0].rsn;
  const hasYear = (lead?.days.activeDays.length ?? 0) > 0;
  return { rsn, accountIds: ids, wrappedHref: hasYear ? `/p/${encodeURIComponent(rsn)}/wrapped/${year}` : null };
}

/** Whether the clan's year has any tracked day for a current member: the home banner only points at a year with something in it. */
export async function clanHasYearData(clanId: number, year: string): Promise<boolean> {
  const rows = await db
    .select({ id: memberDailyStats.id })
    .from(memberDailyStats)
    .innerJoin(clanMemberships, eq(clanMemberships.accountId, memberDailyStats.accountId))
    .where(
      and(
        eq(clanMemberships.clanId, clanId),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
        sql`${memberDailyStats.day} >= ${`${year}-01-01`}`,
        sql`${memberDailyStats.day} < ${`${Number(year) + 1}-01-01`}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The clan as the story needs it, by id: name, its own logo and banner, and what decides who may read it. */
export async function wrappedClan(id: number): Promise<
  (ClanYearClan & { slug: string; kind: string; visibility: string; status: string; recruiting: boolean; logoUrl: string | null; bannerPosition: number | null }) | null
> {
  const c = await db.query.clans.findFirst({
    where: eq(clans.id, id),
    columns: { id: true, name: true, bannerUrl: true, bannerPosition: true, logoUrl: true, slug: true, kind: true, visibility: true, status: true, recruiting: true },
  });
  return c ? { ...c, bannerUrl: c.bannerUrl ?? null, logoUrl: c.logoUrl ?? null, bannerPosition: c.bannerPosition ?? null } : null;
}
