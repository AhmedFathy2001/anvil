import { notPractice } from '@/lib/practiceScope';
import { huntIconFor, huntLine, parseHunt } from '@/lib/itemHunt';
import { huntStandings } from '@/lib/itemHuntDb';
import { db } from '@/db';
import { clanStreaks } from '@/lib/activityStreaks';
import { clanMemberships, clanRoster, clans, completions, events, memberClogItems, memberDailyStats, memberMilestones, settings, teams, tiles, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { weeklyStatus } from '@/lib/weeklyStage';
import { weeklyMetricLabel as metricLabel } from '@/lib/constants';
import { getClanDisplayName, getDiscordInviteUrl } from '@/lib/pluginConfig';
import { competitionIconUrl, itemIconUrl } from '@/lib/tileIcons';
import { clogItemLabels } from '@/lib/clogDataset';

/** Rows the Milestones panel shows, and the per-source fetch cap feeding it. */
const MILESTONE_LIMIT = 6;
import { parseEventRules } from '@/lib/eventRules';
import { eventAxes } from '@/lib/eventAxes';
import { dailyTrust, dayRange, metricGain, type CompetitionType } from '@/lib/competitionInsights';
import { loadEventCards, type EventCard } from '@/lib/eventCards';
import { computeIndividualStandings } from '@/lib/memberBreakdown';
import { parseContributionSnapshot } from '@/lib/statTracking';
import { loadPlayerOwners } from '@/lib/draftProfiles';
import { ladderLifecycle } from '@/lib/ladderView';
import { monthWindow } from '@/lib/ladderInsights';
import { inWindow } from '@/lib/monthWindow';
import { eventParticipants as playersTable, submissions as submissionsTable } from '@/db/schema';
import { totalXpLabel } from '@/lib/totalXpMilestones';
import { listClanEvents } from '@/lib/clanEvents';
import { takesNames } from '@/lib/clanEventModules';
import { ADJUSTED_CURRENT } from '@/lib/weeklyGain';

/**
 * Everything the home page shows, assembled once.
 *
 * The old page led with a name and four counters and then listed what was live. It never showed the
 * clan itself: how much anyone had actually done this week, who won anything, or that there were
 * thirty competitions before this one. All of that already exists in the database — the weekly rows,
 * the completions, and the daily stats the sweep writes — so this is one assembly pass, not new
 * tracking.
 */

/** How many weeklies the rail carries. A year is fifty-two; the rail is a highlight, not an archive.
 *  Fourteen, not eight: a clan running a daily Boss Rush finishes seven a week, and the home folds
 *  those runs into one line (lib/clanHomeRules foldFinished), which needs the week's runs to fold. */
const RAIL_LIMIT = 14;
/** Only recent weeks get their day-by-day shape — older ones keep the result and skip the query. */
const SHAPE_WINDOW_DAYS = 60;

export interface HomeWeekly {
  id: number;
  title: string;
  kind: 'SOTW' | 'BOTW' | 'EOTW' | 'HUNT';
  type: CompetitionType;
  /** An item hunt (lib/itemHunt): ranked by drops, so `top.value` is a count and there is no daily shape. */
  hunt?: boolean;
  /** A hunt scored in points (a points hunt or a Boss Rush), not in drops. */
  huntPoints?: boolean;
  /** A Boss Rush: stored as a hunt, named as its own thing. */
  rush?: boolean;
  metricLabel: string;
  iconUrl: string | null;
  status: 'active' | 'upcoming' | 'completed';
  startDate: string;
  endDate: string;
  entrants: number;
  /** Entrants who have gained anything — "scoring" means this, not everyone who entered. */
  scoring: number;
  /** Winner (completed) or current leader (active), with their gain. Null before anyone scores. */
  top: { rsn: string; value: number; tied: boolean } | null;
  /** Clan-wide gain per day across the competition, for the card's shape. Empty when out of window. */
  days: number[];
  /** The viewer has a seat entered in it and has not opted out (from the rows already read). */
  mine: boolean;
}

/** The home page draws the same card as the events index (lib/eventCards). */
export type HomeEvent = EventCard;

export interface HomeYou {
  rsn: string;
  /** Rank in the live competition, when there is one and they're on it. */
  weekly: { rank: number; total: number; label: string; iconUrl: string | null } | null;
  /** Rank on a live ladder, when one is running. */
  ladder: { rank: number; total: number; eventName: string } | null;
  xpThisWeek: number;
  milestones: number;
  activeDays: number;
  daysElapsed: number;
}

export interface HomeView {
  clanName: string;
  /** The clan's own image (null = the crest) and its 3:1 banner + vertical focus (null = none / centred). */
  logoUrl: string | null;
  bannerUrl: string | null;
  bannerPosition: number | null;
  discordInvite: string | null;
  memberCount: number;
  liveEventCount: number;
  competitionsRun: number;
  /** Clan-wide XP per day for the current week, and how that compares with the week before. */
  clanWeek: { days: { day: string; xp: number }[]; total: number; deltaPct: number | null };
  milestones: { rsn: string; text: string; iconUrl: string | null; day: string }[];
  /** Clan heat: members on a weekly activity streak (lib/activityStreaks); null when it can't say. */
  heat: { on: number; total: number; pct: number; started: number; top: { rsn: string; weeks: number }[]; milestones: { rsn: string; weeks: number; name: string }[] } | null;
  weeklies: HomeWeekly[];
  events: HomeEvent[];
  /** The two cards at the top: what's live, or (when nothing is) what's next and what just ended. */
  live: { weekly: HomeWeekly | null; event: HomeEvent | null; next: HomeWeekly | null; justFinished: HomeWeekly | null };
  you: HomeYou | null;
  /** Clan events (a mass, a hangout) in the next fortnight, soonest first. Absent where nobody built them. */
  clanEvents?: HomeClanEvent[];
}

/** A clan event on the home page, at its occurrence on now or next. */
export interface HomeClanEvent {
  id: number;
  title: string;
  weekly: boolean;
  start: string;
  end: string;
  live: boolean;
  where: string | null;
  imageUrl: string | null;
  /** Going, or signed up; null for an information-only event, which counts nobody. */
  going: number | null;
  signups: boolean;
}

/** How many clan events the home page lists; the events hub has the rest. */
const HOME_CLAN_EVENTS = 4;

const KIND: Record<string, HomeWeekly['kind']> = { skill: 'SOTW', boss: 'BOTW', efficiency: 'EOTW', hunt: 'HUNT' };

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export async function buildHomeView(clanId: number, viewerMemberIds: number[] = [], now: Date = new Date()): Promise<HomeView> {
  const nowIso = now.toISOString();
  const clanName = await getClanDisplayName(clanId);
  const look = await db
    .select({ logoUrl: clans.logoUrl, bannerUrl: clans.bannerUrl, bannerPosition: clans.bannerPosition })
    .from(clans)
    .where(eq(clans.id, clanId))
    .then((r) => r[0]);
  const discordInvite = await getDiscordInviteUrl(clanId);

  const memberCount = await db
    .select({ c: count() })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')))
    .then((r) => r[0]?.c ?? 0);

  // ---- Weeklies: the rail, and a count for the rest ----------------------------------------------
  // Live and next always make the rail; the rest of the slots go to the most recent finished ones.
  // Fetched as three bounded queries rather than one unbounded one: a clan running three weeklies a
  // week has a hundred and fifty a year, and the home page needs eight of them and a number.
  const [live, upcoming, finished, competitionsRun] = await Promise.all([
    db
      .select()
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'active')))
      .orderBy(desc(weeklyCompetitions.startDate)),
    db
      .select()
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'upcoming')))
      .orderBy(desc(weeklyCompetitions.startDate))
      .limit(2),
    db
      .select()
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'completed')))
      .orderBy(desc(weeklyCompetitions.startDate))
      .limit(RAIL_LIMIT),
    db
      .select({ c: count() })
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'completed')))
      .then((r) => r[0]?.c ?? 0),
  ]);
  // The recorded status lags the clock, so bucket by the shared derivation (lib/weeklyStage): a week
  // past its end date is finished here even if the cron has not flipped it yet.
  const nowMs = now.getTime();
  const pool = [...new Map([...live, ...upcoming, ...finished].map((c) => [c.id, c])).values()];
  const byStatus = (st: 'active' | 'upcoming' | 'completed') =>
    pool.filter((c) => weeklyStatus(c, nowMs) === st).sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  const railComps = [...byStatus('active'), ...byStatus('upcoming'), ...byStatus('completed')].slice(0, RAIL_LIMIT);

  const railIds = railComps.map((c) => c.id);
  const partRows = railIds.length
    ? await db
        .select({
          competitionId: weeklyParticipants.competitionId,
          clanMemberId: weeklyParticipants.clanMemberId,
          rsn: weeklyParticipants.rsn,
          optedOut: weeklyParticipants.optedOut,
          baselineValue: weeklyParticipants.baselineValue,
          currentValue: ADJUSTED_CURRENT,
        })
        .from(weeklyParticipants)
        .where(inArray(weeklyParticipants.competitionId, railIds))
    : [];

  // One daily-stats read covers every recent competition on the rail: bounded by the earliest day
  // any of them still needs, so an old archive week costs nothing.
  const shapeCutoff = dayKey(new Date(now.getTime() - SHAPE_WINDOW_DAYS * 86_400_000));
  const shapeComps = railComps.filter((c) => c.endDate.slice(0, 10) >= shapeCutoff);
  const earliestDay = shapeComps.length
    ? shapeComps.map((c) => c.startDate.slice(0, 10)).sort()[0]
    : null;
  // A participant names a SEAT; daily stats are kept per ACCOUNT. Those are different id sequences,
  // so each seat is resolved to its account first. Comparing them raw drew an empty chart for most
  // weeks and, where a seat id happened to equal some other clan's account id, drew that account's.
  // The read is also bounded to exactly these accounts rather than every clan's rows since the day.
  const shapeIds = new Set(shapeComps.map((c) => c.id));
  const shapeSeatIds = [
    ...new Set(
      partRows
        .filter((p) => shapeIds.has(p.competitionId))
        .map((p) => p.clanMemberId)
        .filter((id): id is number => id != null),
    ),
  ];
  // clan-scope: global -- seats named by this clan's own competitions' participants, by id.
  const seatAccounts = shapeSeatIds.length
    ? await db
        .select({ seatId: clanMemberships.id, accountId: clanMemberships.accountId })
        .from(clanMemberships)
        .where(inArray(clanMemberships.id, shapeSeatIds))
    : [];
  const accountBySeat = new Map(seatAccounts.map((r) => [r.seatId, r.accountId]));
  const shapeAccountIds = [...new Set(seatAccounts.map((r) => r.accountId))];
  const dailyRows = earliestDay && shapeAccountIds.length
    ? await db
        .select({
          accountId: memberDailyStats.accountId,
          day: memberDailyStats.day,
          xpGained: memberDailyStats.xpGained,
          ehpMilliGained: memberDailyStats.ehpMilliGained,
          ehbMilliGained: memberDailyStats.ehbMilliGained,
          deltas: memberDailyStats.deltas,
        })
        .from(memberDailyStats)
        .where(and(inArray(memberDailyStats.accountId, shapeAccountIds), gte(memberDailyStats.day, earliestDay)))
    : [];
  const parsedDaily = dailyRows.map((r) => ({
    ...r,
    rsn: '',
    parsed: safeParse(r.deltas),
  }));

  // An item hunt's leader is whoever its rule puts first, with their count of drops (lib/itemHuntDb).
  const huntTops = new Map<number, { top: HomeWeekly['top']; scoring: number }>();
  for (const c of railComps) {
    if (c.type !== 'hunt') continue;
    const standings = await huntStandings(c);
    const first = standings?.rows[0];
    huntTops.set(c.id, {
      top: first && first.count > 0 ? { rsn: first.rsn, value: first.count, tied: false } : null,
      scoring: standings?.rows.filter((r) => r.count > 0).length ?? 0,
    });
  }

  const weeklies: HomeWeekly[] = railComps.map((c) => {
    const type = (['skill', 'boss', 'efficiency'].includes(c.type) ? c.type : 'skill') as CompetitionType;
    const parts = partRows.filter((p) => p.competitionId === c.id);
    const ranked = parts
      .map((p) => ({
        rsn: p.rsn,
        value: (p.currentValue ?? 0) - (p.baselineValue ?? 0),
        trackable: p.clanMemberId != null,
      }))
      .filter((p) => p.value > 0)
      // Name as the second key: a tie at the top is common on a boss week, and without it home and
      // the hub can name different "leaders" from identical numbers.
      .sort((a, b) => b.value - a.value || a.rsn.localeCompare(b.rsn));

    let days: number[] = [];
    if (c.type !== 'hunt' && shapeComps.some((s) => s.id === c.id)) {
      const range = dayRange(c.startDate, c.endDate);
      const accountIds = new Set(
        parts
          .map((p) => (p.clanMemberId != null ? accountBySeat.get(p.clanMemberId) : undefined))
          .filter((id): id is number => id != null),
      );
      const byDay = new Map(range.map((d) => [d, 0]));
      for (const row of parsedDaily) {
        if (!accountIds.has(row.accountId) || !byDay.has(row.day)) continue;
        byDay.set(
          row.day,
          (byDay.get(row.day) ?? 0) +
            metricGain(
              {
                rsn: '',
                day: row.day,
                xpGained: row.xpGained,
                ehpMilliGained: row.ehpMilliGained,
                ehbMilliGained: row.ehbMilliGained,
                deltas: row.parsed,
              },
              type,
              c.metric,
            ),
        );
      }
      const today = dayKey(now);
      days = range.filter((d) => d <= today).map((d) => byDay.get(d) ?? 0);
      // Same judgement the competition page makes: a shape assembled from a fraction of the week
      // isn't a rough version of it, it's a biased one. A card too small to caption is the worst
      // place to show a chart that needs an asterisk, so it just doesn't get one.
      const tracked = days.reduce((a, b) => a + b, 0);
      // Guests can never appear in the day-by-day, so they don't count against it (competitionView
      // scores the same way — the two surfaces must agree about whether a week is drawable).
      const trackable = ranked.reduce((a, b) => a + (b.trackable ? b.value : 0), 0);
      if (dailyTrust(tracked, trackable, days.some((d) => d > 0)) !== 'ok') days = [];
    }

    return {
      id: c.id,
      title: c.title,
      kind: KIND[c.type] ?? 'SOTW',
      type,
      hunt: c.type === 'hunt',
      rush: c.type === 'hunt' && parseHunt(c.hunt)?.rule === 'rush',
      huntPoints: c.type === 'hunt' && ['points', 'rush'].includes(String(parseHunt(c.hunt)?.rule ?? '')),
      // "Uncut onyx from Zulrah · most by the end"
      metricLabel: c.type === 'hunt' ? huntLine(parseHunt(c.hunt), c.metric) : metricLabel(c.type, c.metric),
      iconUrl: c.type === 'hunt' ? huntIconFor(c.hunt) : competitionIconUrl(c.type, c.metric),
      mine: parts.some((p) => p.clanMemberId != null && !p.optedOut && viewerMemberIds.includes(p.clanMemberId)),
      status: weeklyStatus(c, nowMs),
      startDate: c.startDate,
      endDate: c.endDate,
      entrants: parts.length,
      scoring: huntTops.get(c.id)?.scoring ?? ranked.length,
      // A tie at the top is said out loud rather than resolved behind the scenes — see
      // computeLeaderboard on why the pick itself is alphabetical.
      top: c.type === 'hunt'
        ? huntTops.get(c.id)?.top ?? null
        : ranked[0] ? { rsn: ranked[0].rsn, value: ranked[0].value, tied: ranked[1]?.value === ranked[0].value } : null,
      days,
    };
  });

  // ---- Events: what's live and what it came to --------------------------------------------------
  // Shared with the events index so the two pages can never disagree about who is leading.
  // Upcoming boards included: a bingo scheduled for next month is the single thing members most
  // want to see on the front page, and leaving the flag off meant an event was invisible here from
  // the moment it was created until the day it started -- exactly the window it needs sign-ups in.
  const homeEvents = await loadEventCards(clanId, { includeUpcoming: true, pastLimit: 6 }, now);
  // The same predicate the events index uses for "live", asked of SQLite instead of read out of
  // every event the clan has ever run: started, not force-ended, and not past its end date.
  // Several boards can be live at once, so this is a list, not a lookup.
  const liveEvents = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.clanId, clanId),
        notPractice(),
        isNull(events.forceEndedAt),
        isNotNull(events.startDate),
        lte(events.startDate, nowIso),
        or(isNull(events.endDate), gte(events.endDate, nowIso)),
      ),
    )
    .orderBy(desc(events.createdAt));

  // ---- The clan's own week ----------------------------------------------------------------------
  const weekStart = dayKey(new Date(now.getTime() - 6 * 86_400_000));
  const prevStart = dayKey(new Date(now.getTime() - 13 * 86_400_000));
  // SCOPED TO THIS CLAN'S MEMBERS. member_daily_stats is keyed by the GLOBAL account, so without the
  // join this summed every clan's XP onto one clan's home — the cross-clan leak that only shows once
  // two clans share a database. The join to clan_roster (member seats in THIS clan) is the scope.
  const clanRows = await db
    .select({ day: memberDailyStats.day, xpGained: memberDailyStats.xpGained })
    .from(memberDailyStats)
    .innerJoin(
      clanRoster,
      and(
        eq(clanRoster.accountId, memberDailyStats.accountId),
        eq(clanRoster.clanId, clanId),
        eq(clanRoster.kind, 'member'),
        isNull(clanRoster.leftAt),
      ),
    )
    .where(gte(memberDailyStats.day, prevStart));
  const byDay = new Map<string, number>();
  for (const r of clanRows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.xpGained);
  const weekDays = Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - (6 - i) * 86_400_000)));
  const days = weekDays.map((day) => ({ day, xp: byDay.get(day) ?? 0 }));
  const total = days.reduce((s, d) => s + d.xp, 0);
  const prevTotal = Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - (13 - i) * 86_400_000)))
    .reduce((s, day) => s + (byDay.get(day) ?? 0), 0);
  const deltaPct = prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;

  // ---- Milestones ------------------------------------------------------------------------------
  // SCOPED, and named from the same join. Both tables below are keyed by the global account, so the
  // clan_roster join (member seats in THIS clan) both restricts the feed to this clan and hands back
  // the RSN — the previous code looked names up against clan_roster.id, a SEAT id, while it held an
  // ACCOUNT id (the column was renamed clan_member_id → account_id but this read was not).
  const milestoneRows = await db
    .select({
      accountId: memberMilestones.accountId,
      rsn: clanRoster.rsn,
      kind: memberMilestones.kind,
      metric: memberMilestones.metric,
      threshold: memberMilestones.threshold,
      noticedAt: memberMilestones.noticedAt,
    })
    .from(memberMilestones)
    .innerJoin(
      clanRoster,
      and(
        eq(clanRoster.accountId, memberMilestones.accountId),
        eq(clanRoster.clanId, clanId),
        eq(clanRoster.kind, 'member'),
        isNull(clanRoster.leftAt),
      ),
    )
    .where(and(gte(memberMilestones.noticedAt, `${weekStart}T00:00:00.000Z`), lte(memberMilestones.noticedAt, nowIso)))
    .orderBy(desc(memberMilestones.noticedAt))
    .limit(MILESTONE_LIMIT);
  // Collection-log unlocks belong in this feed as much as a 99 does — arguably more, since a drop is
  // the thing people actually talk about. They live in their own table (member_clog_items) rather
  // than member_milestones, which is why they were missing here: this panel only ever read one
  // source.
  //
  // `firstSeenAt` is the natural filter and needs no rarity floor on top of it. It's set only when we
  // WITNESSED the unlock; everything a member already owned at their first sync has it null, because
  // the log doesn't record when they got it. So this is "what happened while we were watching", which
  // is exactly what a week-in-review wants — and it's why a member's first sync doesn't dump their
  // entire back catalogue into the clan feed.
  const unlockRows = await db
    .select({
      rsn: clanRoster.rsn,
      itemId: memberClogItems.itemId,
      pageName: memberClogItems.pageName,
      kcAtUnlock: memberClogItems.kcAtUnlock,
      firstSeenAt: memberClogItems.firstSeenAt,
    })
    .from(memberClogItems)
    .innerJoin(
      clanRoster,
      and(
        eq(clanRoster.accountId, memberClogItems.accountId),
        eq(clanRoster.clanId, clanId),
        eq(clanRoster.kind, 'member'),
        isNull(clanRoster.leftAt),
      ),
    )
    .where(
      and(
        isNotNull(memberClogItems.firstSeenAt),
        gte(memberClogItems.firstSeenAt, `${weekStart}T00:00:00.000Z`),
        lte(memberClogItems.firstSeenAt, nowIso),
      ),
    )
    .orderBy(desc(memberClogItems.firstSeenAt))
    .limit(MILESTONE_LIMIT);

  const itemNames = unlockRows.length ? clogItemLabels() : new Map<number, string>();

  const milestones = [
    ...milestoneRows.map((m) => ({
      rsn: m.rsn ?? 'Someone',
      text: milestoneSentence(m.kind, m.metric, m.threshold),
      // No metric: total XP or total level, which wears the stats icon.
      iconUrl: competitionIconUrl(m.kind === 'kc' ? 'boss' : 'skill', m.metric ?? 'overall'),
      at: m.noticedAt,
      day: m.noticedAt.slice(0, 10),
    })),
    ...unlockRows.map((u) => ({
      rsn: u.rsn ?? 'Someone',
      // The KC is the whole story on a drop — "at 12 KC" is a spoon and "at 1,400" is a drought — so
      // it rides along wherever the plugin caught it live.
      // Name it from the shipped catalogue; fall back to the PAGE when that misses. A miss means the
      // catalogue is older than the game — which is most likely for a brand-new raid unique, exactly
      // the drop a clan most wants to see. "a Chambers of Xeric unlock" degrades honestly where a raw
      // item id would be noise and hiding the row would lose the news.
      text: `unlocked ${itemNames.get(u.itemId) ?? `a ${u.pageName} item`}${
        u.kcAtUnlock != null ? ` at ${u.kcAtUnlock.toLocaleString()} KC` : ''
      }`,
      iconUrl: itemIconUrl(u.itemId),
      at: u.firstSeenAt!,
      day: u.firstSeenAt!.slice(0, 10),
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MILESTONE_LIMIT)
    .map(({ rsn, text, iconUrl, day }) => ({ rsn, text, iconUrl, day }));

  // ---- You -------------------------------------------------------------------------------------
  let you: HomeYou | null = null;
  if (viewerMemberIds.length > 0) {
    // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to their own.
    const mine = await db
      .select({ id: clanRoster.id, accountId: clanRoster.accountId, rsn: clanRoster.rsn })
      .from(clanRoster)
      .where(inArray(clanRoster.id, viewerMemberIds));
    if (mine.length > 0) {
      // Two id spaces, deliberately kept apart: SEAT ids match the weekly-competition rows (which key
      // on clan_member_id), ACCOUNT ids match the history tables (member_daily_stats/_milestones).
      const myIds = new Set(mine.map((m) => m.id));
      const myAccountIds = new Set(mine.map((m) => m.accountId));
      const myDaily = clanRows.length
        ? await db
            .select({ day: memberDailyStats.day, xpGained: memberDailyStats.xpGained })
            .from(memberDailyStats)
            .where(and(inArray(memberDailyStats.accountId, [...myAccountIds]), gte(memberDailyStats.day, weekStart)))
        : [];
      // The viewer's place by GAIN, so a competition that ranks by gain: an item hunt ranks by drops.
      const liveComp = weeklies.find((w) => w.status === 'active' && !w.hunt);
      let weekly: HomeYou['weekly'] = null;
      if (liveComp) {
        const ranked = partRows
          .filter((p) => p.competitionId === liveComp.id)
          .map((p) => ({ ...p, gained: (p.currentValue ?? 0) - (p.baselineValue ?? 0) }))
          .sort((a, b) => b.gained - a.gained || a.rsn.localeCompare(b.rsn));
        const idx = ranked.findIndex((p) => p.clanMemberId != null && myIds.has(p.clanMemberId));
        if (idx >= 0) {
          weekly = {
            rank: idx + 1,
            total: ranked.length,
            label: liveComp.metricLabel,
            iconUrl: liveComp.iconUrl,
          };
        }
      }
      // A live ladder ranks people, so the viewer has a place on it — worth a pill, and cheap
      // because it only runs when a ladder is actually running (usually one, often none).
      let ladder: HomeYou['ladder'] = null;
      const ladderEvent = liveEvents.find((e) => eventAxes({ ...e, rules: parseEventRules(e.rules) }).competitors === 'individuals');
      if (ladderEvent) {
        const ladderPlayers = await db.select().from(playersTable).where(eq(playersTable.eventId, ladderEvent.id));
        const myPlayerIds = new Set(
          ladderPlayers.filter((p) => p.clanMemberId != null && myIds.has(p.clanMemberId)).map((p) => p.id),
        );
        if (myPlayerIds.size > 0) {
          // Loaded here rather than shared: this only runs when a ladder is live AND the viewer is
          // on it, so it costs nothing on an ordinary page load.
          const ladderTiles = await db.select().from(tiles).where(eq(tiles.eventId, ladderEvent.id));
          const ladderTeams = await db.select().from(teams).where(eq(teams.eventId, ladderEvent.id));
          const ladderTileIds = ladderTiles.map((t) => t.id);
          const ladderCompletions = ladderTileIds.length
            ? await db.select().from(completions).where(inArray(completions.tileId, ladderTileIds))
            : [];
          const ladderSubs = ladderTileIds.length
            ? await db
                .select({
                  tileId: submissionsTable.tileId,
                  teamId: submissionsTable.teamId,
                  creditPlayerId: submissionsTable.creditPlayerId,
                  amount: submissionsTable.amount,
                  // Cap counters (lib/tileCaps) are never work; combo parts fold into their combo.
                  goal: submissionsTable.goal,
                })
                .from(submissionsTable)
                .where(inArray(submissionsTable.tileId, ladderTileIds))
            : [];
          // Rank them on the board they'll actually land on: a rolling ladder opens on the current
          // season, so an all-time rank here would say "#1" and the page would then say "#4".
          const lifecycle = ladderLifecycle({ endDate: ladderEvent.endDate, rules: ladderEvent.rules });
          const seasonWindow = lifecycle === 'bounded' ? null : monthWindow(now);
          const standings = computeIndividualStandings({
            scoringMode: ladderEvent.scoringMode,
            teams: ladderTeams,
            players: ladderPlayers,
            tiles: ladderTiles,
            // The frozen KC/XP split is stored as JSON text; the breakdown wants it parsed, or a
            // completed stat tile would score for nobody.
            completions: ladderCompletions
              .filter((c) => !seasonWindow || inWindow(c.completedAt, seasonWindow))
              .map((c) => ({ ...c, statContributions: parseContributionSnapshot(c.statContributions) })),
            submissions: ladderSubs,
            ownerByPlayerId: await loadPlayerOwners(ladderPlayers),
            accountSlotMode: ladderEvent.accountSlotMode,
          });
          const idx = standings.findIndex((r) => myPlayerIds.has(r.playerId));
          if (idx >= 0) ladder = { rank: idx + 1, total: standings.length, eventName: ladderEvent.name };
        }
      }

      you = {
        rsn: mine[0].rsn,
        weekly,
        ladder,
        xpThisWeek: myDaily.reduce((s, r) => s + r.xpGained, 0),
        milestones: milestoneRows.filter((m) => myAccountIds.has(m.accountId)).length,
        activeDays: new Set(myDaily.filter((r) => r.xpGained > 0).map((r) => r.day)).size,
        daysElapsed: 7,
      };
    }
  }

  const activeWeekly = weeklies.find((w) => w.status === 'active') ?? null;
  const liveEvent = homeEvents.find((e) => e.status === 'live') ?? null;
  const clanEvents: HomeClanEvent[] = (await listClanEvents(clanId, { withinDays: 14 })).slice(0, HOME_CLAN_EVENTS).map((e) => ({
    id: e.id,
    title: e.title,
    weekly: e.repeat === 'weekly',
    start: e.occurrence.start,
    end: e.occurrence.end,
    live: e.phase === 'live',
    where: [e.location, e.world ? `W${e.world}` : null].filter(Boolean).join(', ') || null,
    imageUrl: e.imageUrl,
    going: takesNames(e.modules) ? e.going : null,
    signups: e.modules.signups.on,
  }));

  return {
    clanName,
    logoUrl: look?.logoUrl ?? null,
    bannerUrl: look?.bannerUrl ?? null,
    bannerPosition: look?.bannerPosition ?? null,
    discordInvite,
    memberCount,
    liveEventCount: liveEvents.length,
    competitionsRun,
    clanWeek: { days, total, deltaPct },
    milestones,
    heat: await clanStreaks(clanId)
      .then((h) => (h.total ? { on: h.on, total: h.total, pct: h.heat, started: h.started, top: h.top, milestones: h.milestones } : null))
      .catch(() => null),
    weeklies,
    events: homeEvents,
    live: {
      weekly: activeWeekly,
      event: liveEvent,
      next: weeklies.find((w) => w.status === 'upcoming') ?? null,
      justFinished: weeklies.find((w) => w.status === 'completed') ?? null,
    },
    you,
    clanEvents,
  };
}

function safeParse(raw: string | null): { skills?: Record<string, number>; bosses?: Record<string, number> } | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' ? p : null;
  } catch {
    return null;
  }
}

/** "hit 99 Agility" / "passed 1,000 Zulrah KC" — the readable half of a milestone row. */
export function milestoneSentence(kind: string, metric: string | null, threshold: number): string {
  const label = metric ? metricLabel(kind === 'kc' ? 'boss' : 'skill', metric) : null;
  switch (kind) {
    case 'level':
      return `hit ${threshold} ${label ?? ''}`.trim();
    case 'xp':
      return `passed ${(threshold / 1_000_000).toLocaleString()}M ${label ?? 'total'} XP`;
    case 'kc':
      return `passed ${threshold.toLocaleString()} ${label ?? ''} KC`.replace(/\s+/g, ' ');
    case 'total':
      return `reached ${threshold.toLocaleString()} total level`;
    case 'totalxp':
      return `passed ${totalXpLabel(threshold)} total XP`;
    case 'ehp':
      return `passed ${threshold.toLocaleString()} hours played`;
    case 'ehb':
      return `passed ${threshold.toLocaleString()} hours bossed`;
    default:
      return `crossed ${threshold.toLocaleString()}`;
  }
}
