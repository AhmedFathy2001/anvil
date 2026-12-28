import { db } from '@/db';
import { runCountOf, runCountUnit, runCountWords } from '@/lib/runCount';
import { clanRoster, hosts, memberDailyStats, weeklyCompetitionClans, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { and, count, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { EFFICIENCY_LABELS, bossMetricLabel, skillMetricLabel } from '@/lib/constants';
import { competitionIconUrl } from '@/lib/tileIcons';
import { dayRange, metricGain, type CompetitionType } from '@/lib/competitionInsights';
import { countsTowardLeaderboard } from '@/lib/weekly';
import { weeklyStage } from '@/lib/weeklyStage';
import { competitionReadableBy, racingClans } from '@/lib/competitionTeamsDb';
import { hiddenNamesForViewer, isClanInsider } from '@/lib/clanInsider';
import { maskHiddenNames } from '@/lib/hiscoresMembers';
import { huntIconUrl, huntLine, parseHunt } from '@/lib/itemHunt';
import { huntStandings } from '@/lib/itemHuntDb';

/**
 * A weekly competition, reduced to what a card needs.
 *
 * The sibling of lib/eventCards, and deliberately the same shape of thing: the hub draws boards and
 * weeks with one card grammar, so the two loaders have to agree about what a card IS. What differs
 * is where the number comes from — a board sums completions, a week subtracts a baseline from a
 * current value — and that difference stays in here.
 *
 * BOUNDED, like eventCards. A clan running one weekly a week has fifty-two a year; three a week is
 * over a hundred and fifty. So: the caller says how many finished weeks it wants, the entrant
 * counts and leaders are looked up only for those, and the day-by-day shape — the one genuinely
 * expensive read — is fetched only for the ones that are running, because that is the only place
 * the hub draws it.
 */

export type WeeklyKind = 'sotw' | 'botw' | 'eff' | 'hunt' | 'rush';

export interface WeeklyCard {
  id: number;
  kind: WeeklyKind;
  /** 'SOTW: Agility' — whatever the admin named it. */
  name: string;
  /** The thing being raced: 'Agility', 'Zulrah', 'EHP'. */
  metricLabel: string;
  iconUrl: string | null;
  state: 'live' | 'upcoming' | 'past';
  startDate: string;
  endDate: string;
  entrants: number;
  /** XP | KC | h — what the number on the card is measured in. */
  unit: string;
  /** Leader while it runs, winner once it's done. Null before anyone has gained anything. */
  top: { rsn: string; value: number; tied: boolean } | null;
  /** Clan-wide gain per day, for the sparkline. Empty unless the caller asked and it's drawable. */
  days: number[];
  /** Clan vs clan this clan RACES in but another clan hosts (lib/competitionTeamsDb) — its name and
      address, for a "hosted by" hint. Null on this clan's own competitions. */
  hostName?: string | null;
  hostSlug?: string | null;
  /** 'solo' | 'teams' | 'clans' — how it is raced, for the list's "In teams" / "Clan vs clan". */
  mode?: string;
  /** This viewer may read the board. False only for a clan-vs-clan week with a clan racing in it
      that keeps its members private (the card already hides its leader and headcount). */
  readable?: boolean;
}

export interface LoadWeeklyCardsOptions {
  /** Cap on finished weeks. Live and upcoming are never capped — several can run at once. */
  pastLimit?: number;
  /** Fetch the per-day shape for the weeks that are running. Off unless a surface draws it. */
  withDailyShape?: boolean;
  /** Who is looking. A clan-vs-clan week hosted by ANOTHER clan shows its leader and headcount only
      when this viewer may read that board (every racing clan's privacy — competitionReadableBy).
      Absent = treated as a signed-out stranger. */
  viewer?: { playerId: number | null; userId: number | null } | null;
}

const KIND: Record<string, WeeklyKind> = { skill: 'sotw', boss: 'botw', efficiency: 'eff', hunt: 'hunt' };

/** The hub's name for a weekly: a Boss Rush is stored as a hunt, but nobody calls it an item hunt. */
export function weeklyKindOf(c: { type: string; hunt?: string | null }): WeeklyKind {
  if (c.type === 'hunt' && parseHunt(c.hunt)?.rule === 'rush') return 'rush';
  return KIND[c.type] ?? 'sotw';
}

function metricLabel(type: string, metric: string): string {
  if (type === 'skill') return skillMetricLabel(metric) || metric;
  if (type === 'efficiency') return EFFICIENCY_LABELS[metric] ?? metric.toUpperCase();
  return bossMetricLabel(metric) || metric;
}

// A run boss counting waves (lib/runCount): its own words and unit.
const runLabel = (c: { type: string; metric: string; runCount?: string | null }) => {
  const r = runCountOf(c);
  return r ? `${metricLabel(c.type, c.metric)}, ${runCountWords(r.run, r.rule).toLowerCase()}` : null;
};
const runUnit = (c: { type: string; metric: string; runCount?: string | null }) => {
  const r = runCountOf(c);
  return r ? runCountUnit(r.run, r.rule) : null;
};
const unitFor = (type: string) => (type === 'skill' ? 'XP' : type === 'boss' ? 'KC' : type === 'hunt' ? 'drops' : 'h');

export async function loadWeeklyCards(
  clanId: number,
  opts: LoadWeeklyCardsOptions = {},
  now: Date = new Date(),
): Promise<WeeklyCard[]> {
  const byStatus = (status: string, take?: number) => {
    const q = db
      .select()
      .from(weeklyCompetitions)
      .where(
        and(
          // This clan's own weeklies, plus clan-vs-clan ones it ACCEPTED an invite into (any number of
          // clans may race one). Pending invites are not listed here — they are invite cards.
          or(
            eq(weeklyCompetitions.clanId, clanId),
            and(
              eq(weeklyCompetitions.mode, 'clans'),
              inArray(
                weeklyCompetitions.id,
                db
                  .select({ id: weeklyCompetitionClans.competitionId })
                  .from(weeklyCompetitionClans)
                  .where(and(eq(weeklyCompetitionClans.clanId, clanId), eq(weeklyCompetitionClans.status, 'accepted'))),
              ),
            ),
          ),
          eq(weeklyCompetitions.status, status),
        ),
      )
      .orderBy(desc(weeklyCompetitions.startDate));
    return take != null ? q.limit(take) : q;
  };

  const [live, upcoming, past] = await Promise.all([
    byStatus('active'),
    byStatus('upcoming'),
    byStatus('completed', opts.pastLimit),
  ]);
  const shown = [...live, ...upcoming, ...past];
  if (shown.length === 0) return [];

  const ids = shown.map((c) => c.id);

  // The leader of each competition, without reading its entrants. One window function beats N
  // queries and beats pulling every participant row into JS to sort it there.
  const gained = sql<number>`coalesce(${weeklyParticipants.currentValue}, 0) + ${weeklyParticipants.gainAdjust} - coalesce(${weeklyParticipants.baselineValue}, 0)`;
  // clan-scope: this clan -- `ids` comes only from weeklyCompetitions filtered by clanId above.
  const ranked = db
    .select({
      competitionId: weeklyParticipants.competitionId,
      rsn: weeklyParticipants.rsn,
      gained: gained.as('gained'),
      // Ordered by name as well as by gain: on a boss week the top of the board is regularly a tie
      // (4, 4, 1, 1), and without a second key SQLite is free to hand back either one — so the card
      // would name a different "leader" between two renders of the same data.
      rn: sql<number>`row_number() over (partition by ${weeklyParticipants.competitionId} order by ${gained} desc, ${weeklyParticipants.rsn} asc)`.as('rn'),
    })
    .from(weeklyParticipants)
    // Leavers are off the board everywhere else, so a card that ignored them could name somebody
    // who left the clan as the leader of a week their own standings page no longer showed them in.
    .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
    .where(and(inArray(weeklyParticipants.competitionId, ids), countsTowardLeaderboard()))
    .as('ranked');

  const [entrantRows, leaderRows] = await Promise.all([
    // clan-scope: this clan -- `ids` comes only from weeklyCompetitions filtered by clanId above.
    db
      .select({ competitionId: weeklyParticipants.competitionId, c: count() })
      .from(weeklyParticipants)
      // Same rule for the headcount: "18 entrants" has to mean the 18 the board would list.
      .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
      .where(and(inArray(weeklyParticipants.competitionId, ids), countsTowardLeaderboard()))
      .groupBy(weeklyParticipants.competitionId),
    // Top TWO, so a tie at the top can be said out loud rather than silently resolved.
    db
      .select({ competitionId: ranked.competitionId, rsn: ranked.rsn, gained: ranked.gained, rn: ranked.rn })
      .from(ranked)
      .where(lte(ranked.rn, 2)),
  ]);

  const entrants = new Map(entrantRows.map((r) => [r.competitionId, r.c]));
  const leaders = new Map<number, { rsn: string; gained: number; tied: boolean }>();
  // An item hunt's leader is decided by its drops, not by a gain (lib/itemHuntDb): whoever its rule
  // puts first, with their count as the number on the card. Never "tied": the rule breaks every tie.
  const huntLeaders = new Map<number, { rsn: string; gained: number; tied: boolean }>();
  for (const c of shown) {
    if (c.type !== 'hunt') continue;
    const standings = await huntStandings(c);
    const first = standings?.rows[0];
    if (first && first.count > 0) huntLeaders.set(c.id, { rsn: first.rsn, gained: first.count, tied: false });
  }
  for (const row of leaderRows.filter((r) => r.rn === 1)) {
    const runnerUp = leaderRows.find((r) => r.competitionId === row.competitionId && r.rn === 2);
    leaders.set(row.competitionId, {
      rsn: row.rsn,
      gained: row.gained,
      tied: runnerUp != null && runnerUp.gained === row.gained && row.gained > 0,
    });
  }

  // The day-by-day shape, for the running weeks only. member_daily_stats is indexed on `day`, so
  // asking for the current week's rows is a range scan rather than a table sweep — but it is still
  // the heaviest read here, which is why it is opt-in and never runs for the archive.
  const shapeFor = new Map<number, number[]>();
  if (opts.withDailyShape && live.length > 0) {
    const earliest = live.map((c) => c.startDate.slice(0, 10)).sort()[0];
    // Resolve each participant to their ACCOUNT first (weekly_participants.clan_member_id is a SEAT;
    // member_daily_stats is account-keyed), then read the daily rows for exactly those accounts. The
    // old code matched a set of SEAT ids against an account key — never equal, so every card's shape
    // came back flat — and fetched the daily table with no account filter at all.
    // clan-scope: global -- joined onto a driving query that is already scoped; this clause adds columns, not rows.
    const memberRows = await db
      .select({
        competitionId: weeklyParticipants.competitionId,
        accountId: clanRoster.accountId,
      })
      .from(weeklyParticipants)
      .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
      .where(inArray(weeklyParticipants.competitionId, live.map((c) => c.id)));
    const shapeAccountIds = [...new Set(memberRows.map((m) => m.accountId).filter((id): id is number => id != null))];
    const dailyRows = shapeAccountIds.length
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
          .where(and(gte(memberDailyStats.day, earliest), inArray(memberDailyStats.accountId, shapeAccountIds)))
      : [];

    const parsed = dailyRows.map((r) => ({ ...r, parsed: safeParse(r.deltas) }));
    for (const comp of live) {
      // A hunt has no daily gain to draw: its card shows the drops instead.
      if (comp.type === 'hunt') continue;
      const members = new Set(
        memberRows
          .filter((m) => m.competitionId === comp.id && m.accountId != null)
          .map((m) => m.accountId as number),
      );
      const range = dayRange(comp.startDate, comp.endDate);
      const byDay = new Map(range.map((d) => [d, 0]));
      const type = (['skill', 'boss', 'efficiency'].includes(comp.type) ? comp.type : 'skill') as CompetitionType;
      for (const row of parsed) {
        if (!members.has(row.accountId) || !byDay.has(row.day)) continue;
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
              comp.metric,
            ),
        );
      }
      const today = now.toISOString().slice(0, 10);
      shapeFor.set(comp.id, range.filter((d) => d <= today).map((d) => byDay.get(d) ?? 0));
    }
  }

  // Hosts of the clan-vs-clan competitions this clan races in but doesn't own, for "hosted by".
  const foreign = [...new Set(shown.filter((c) => c.clanId !== clanId).map((c) => c.clanId))];
  const hostRows = new Map(
    foreign.length
      ? (await db.select({ id: hosts.id, name: hosts.name, slug: hosts.slug }).from(hosts).where(inArray(hosts.id, foreign))).map((h) => [h.id, h])
      : [],
  );

  // A clan-vs-clan board names players from every racing clan, so its card follows the same rule as
  // /weekly/[id] — whichever clan hosts it, this one included: readable only when every racing
  // clan's privacy lets this viewer in. Solo/teams cards hold one clan, gated by its own pages.
  const unreadable = new Set<number>();
  for (const c of shown) {
    if (c.mode !== 'clans') continue;
    const readable = await competitionReadableBy(c, { playerId: opts.viewer?.playerId ?? null, userId: opts.viewer?.userId ?? null });
    if (!readable) unreadable.add(c.id);
  }

  // The names this viewer must not be shown (lib/clanInsider), as the competition's own page masks
  // them: a card that named the leader told a stranger what the page behind it holds back.
  const hiddenByClan = new Map<number, Promise<Set<string>>>();
  const hiddenOf = (id: number) => {
    let p = hiddenByClan.get(id);
    if (!p) hiddenByClan.set(id, (p = isClanInsider(id, opts.viewer ?? null).then((inside) => hiddenNamesForViewer(id, inside))));
    return p;
  };
  const hiddenFor = new Map<number, Set<string>>();
  for (const c of shown) {
    if (unreadable.has(c.id)) continue;
    const racing = c.mode === 'clans' ? (await racingClans(c)).map((r) => r.id) : [c.clanId];
    const sets = await Promise.all(racing.map(hiddenOf));
    hiddenFor.set(c.id, sets.length === 1 ? sets[0] : new Set(sets.flatMap((s) => [...s])));
  }

  return shown.map((c) => {
    // The stage, not the raw status: a week stays 'active' until the lifecycle cron closes it, so a
    // Boss of the Week that ended yesterday sat under "On now" with a LIVE badge until then.
    const stage = weeklyStage(c, now.getTime());
    const state: WeeklyCard['state'] = stage === 'run' ? 'live' : stage === 'build' ? 'upcoming' : 'past';
    const leader = c.type === 'hunt' ? huntLeaders.get(c.id) : leaders.get(c.id);
    const hunt = c.type === 'hunt' ? parseHunt(c.hunt) : null;
    return {
      id: c.id,
      kind: weeklyKindOf(c),
      name: c.title,
      // "Uncut onyx from Zulrah · most by the end": a hunt's card names its rule too.
      metricLabel: c.type === 'hunt' ? huntLine(hunt, c.metric) : runLabel(c) ?? metricLabel(c.type, c.metric),
      iconUrl: c.type === 'hunt' ? huntIconUrl(hunt) : competitionIconUrl(c.type, c.metric),
      state,
      startDate: c.startDate,
      endDate: c.endDate,
      entrants: unreadable.has(c.id) ? 0 : entrants.get(c.id) ?? 0,
      // A points hunt and a Boss Rush are won on points; the rest of the hunts on drops.
      unit: hunt && (hunt.rule === 'points' || hunt.rule === 'rush') ? 'pts' : runUnit(c) ?? unitFor(c.type),
      top: !unreadable.has(c.id) && leader && leader.gained > 0 ? maskHiddenNames({ rsn: leader.rsn, value: leader.gained, tied: leader.tied }, hiddenFor.get(c.id) ?? new Set()) : null,
      days: unreadable.has(c.id) ? [] : shapeFor.get(c.id) ?? [],
      hostName: hostRows.get(c.clanId)?.name ?? null,
      hostSlug: hostRows.get(c.clanId)?.slug ?? null,
      mode: c.mode,
      readable: !unreadable.has(c.id),
    };
  });
}

function safeParse(json: string | null): Record<string, Record<string, number>> | null {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
