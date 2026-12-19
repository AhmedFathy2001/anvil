import { viewerPlace } from '@/lib/weeklyPlace';
import { db } from '@/db';
import { memberDailyStats, memberMilestones, weeklyCompetitions, clanRoster } from '@/db/schema';
import { and, eq, gte, inArray, isNull, lte, ne, lt, desc } from 'drizzle-orm';
import { computeLeaderboard, getEffectiveParticipants } from '@/lib/weekly';
import { buildCompetitionAwards, type CompetitionAward } from '@/lib/competitionAwards';
import { bestDropMoments, momentsForCompetition } from '@/lib/momentsStore';
import { rankBestDrops, type BestDrop } from '@/lib/bestDrops';
import { weeklyRsnKey } from '@/lib/weeklyRsn';
import { collapseMomentRuns } from '@/lib/feedRuns';
import { rosterClanSeat } from '@/lib/seatScope';
import { MOMENT_EMOJI, momentSentence } from '@/lib/moments';
import { EFFICIENCY_SCALE, weeklyMetricLabel as metricLabel } from '@/lib/constants';
import { runCountOf, runCountUnit, runCountWords } from '@/lib/runCount';
import {
  activeStreak,
  dailyCoverage,
  dailyTrust,
  type DailyTrust,
  buildSeries,
  clipToGain,
  dailyLeaders,
  dailyTotals,
  dayRange,
  daysElapsed,
  projectTotal,
  type CompetitionType,
  type DailyRow,
} from '@/lib/competitionInsights';
import { totalXpLabel } from '@/lib/totalXpMilestones';
import { isHardcoreEntrant, MAIN } from '@/lib/competitionGame';

/**
 * Everything the competition page renders, assembled once on the server.
 *
 * The board itself has always been two numbers per person. The week around it — who moved on which
 * day, who is on a streak, whether this week beats the last one — comes from `member_daily_stats`,
 * which the 15-minute sweep already writes, so the whole page is reads over existing rows.
 */

export interface CompetitionEntry {
  rsn: string;
  /** The competition's own number: currentValue − baselineValue. Authoritative. */
  gained: number;
  /**
   * How much of that the daily history actually accounts for. Lower than `gained` when the sweep
   * started watching this member after the competition's baseline was taken (a gain only lands on a
   * day once there is an earlier snapshot to diff against), and — for every week recorded before the
   * fix in lib/statHistory — because each day's per-metric detail was overwritten by its last tick
   * rather than accumulated. Those weeks can't be repaired, so the page gates on it instead.
   */
  trackedGain: number;
  /** Gain per day, index-aligned with {@link CompetitionView.days}. */
  days: number[];
  /** Today's gain (the last elapsed day). */
  today: number;
  streak: number;
  /**
   * Whether daily history is even possible for this person. Guests rank on the board but have no
   * clan member row, so they have no `member_daily_stats` — counting them against the day-by-day
   * would make a guest-heavy competition look permanently broken rather than partly untrackable.
   */
  trackable: boolean;
  /** Baseline looks stale (weekly_participants.flagged) — say so rather than rank a bad number. */
  flagged: boolean;
  flagReason: string | null;
  /** A Hardcore Worlds character, scored from those hiscores (lib/competitionGame isHardcoreEntrant). */
  hcw: boolean;
  /** A Hardcore Worlds character that died mid-way: keeps what it gained, scores nothing more. */
  stopped: boolean;
  /** Staff corrected the gain (lib/weeklyCorrections). */
  adjusted?: boolean;
  /** Not on Anvil yet: counted from hiscores readings only (lib/hiscoresMembers). */
  hiscores?: boolean;
  isMe: boolean;
}

export interface CompetitionHighlight {
  id: number;
  emoji: string;
  rsn: string;
  /** "got Rift guardian from Guardians of the Rift" — built by lib/moments.momentSentence. */
  sentence: string;
  /** "1 in 3,600 · 210 KC" — the supporting line, absent when we couldn't price it. */
  detail: string | null;
  day: string;
}

export interface CompetitionMilestone {
  emoji: string;
  /** Who crossed it. */
  rsn: string;
  /** What they did — "hit", "passed", "reached". */
  action: string;
  /** The thing itself — "99 Agility", "1,000 Zulrah KC". */
  highlight: string;
  day: string;
}


export interface CompetitionView {
  type: CompetitionType;
  metric: string;
  metricLabel: string;
  /** 'XP' | 'KC' | 'hours' — the unit every number on the page is in. */
  unit: string;
  /** What members did to earn it, for the heat grid's title: "trained" / "killed" / "played". */
  verb: string;
  /** Every UTC day of the competition, and how many have happened. */
  days: string[];
  elapsed: number;
  entries: CompetitionEntry[];
  /** Clan-wide gain per day, and who led each. */
  dailyTotals: number[];
  dailyLeaders: (string | null)[];
  clanTotal: number;
  /** Clan total the day-by-day can explain. Below trackableTotal = the shape is a partial account. */
  trackedTotal: number;
  /** Total gained by people who CAN have daily history — clanTotal minus the guests. */
  trackableTotal: number;
  /** How much of clanTotal came from guests, who rank but are never in the day-by-day. */
  guestGain: number;
  todayTotal: number;
  scoring: number;
  /** Where the clan lands at this pace, and how that compares to the last competition on this metric. */
  projected: number | null;
  previous: { title: string; total: number; deltaPct: number } | null;
  /** The viewer's own row, if they're in it. */
  me: { rank: number; entry: CompetitionEntry; behind: { rsn: string; amount: number } | null } | null;
  /** Every one of the viewer's characters on the board, best placed first (`me` is the first). */
  mine: { rank: number; entry: CompetitionEntry; behind: { rsn: string; amount: number } | null }[];
  milestones: CompetitionMilestone[];
  /**
   * Pets, uniques and deaths this competition's own content produced while it ran (lib/moments).
   * Plugin-reported and never scored — the colour around the standings.
   */
  highlights: CompetitionHighlight[];
  /**
   * The competition's best drops out of ALL its moments, ranked (lib/bestDrops): pets, then rarest,
   * then dearest; no deaths. Only for people still on the board, so someone who opted out or left
   * is off this list as they are off the standings.
   */
  bestDrops: BestDrop[];
  /**
   * The week's superlatives. Every one is decided by the SHAPE of the days rather than by when a
   * number arrived, because the plugin reports in seconds and the sweep can be hours behind — see
   * lib/competitionAwards.
   */
  awards: CompetitionAward[];
  /**
   * Whether the week's shape is worth drawing: 'none' (guest-only board or pre-history competition),
   * 'thin' (rows exist but explain too little of the standings to be honest about), or 'ok'.
   */
  trust: DailyTrust;
  /** Fraction of trackableTotal the daily rows account for, for the copy that explains a thin week. */
  coverage: number;
  /**
   * How much of the week is sitting on TODAY because the hiscores have not caught up with the
   * plugin yet. Not an error — the standings already count it — but it is why the shape can look
   * back-loaded, and the chart says so rather than letting someone wonder.
   */
  pendingTotal: number;
}

const UNIT: Record<CompetitionType, string> = { skill: 'XP', boss: 'KC', efficiency: 'hours' };
const VERB: Record<CompetitionType, string> = { skill: 'trained', boss: 'killed', efficiency: 'played' };

/** Milestone rows are generic; this turns one into the sentence a member reads. */
function milestoneText(
  kind: string,
  metric: string | null,
  threshold: number,
): { emoji: string; action: string; highlight: string } {
  const label = metric ? metricLabel(kind === 'kc' ? 'boss' : 'skill', metric) : null;
  switch (kind) {
    case 'level':
      return { emoji: '🏅', action: 'hit', highlight: `${threshold} ${label ?? 'a skill'}` };
    case 'xp':
      return {
        emoji: '📈',
        action: 'passed',
        highlight: `${(threshold / 1_000_000).toLocaleString()}M ${label ?? 'total'} XP`,
      };
    case 'kc':
      return { emoji: '💀', action: 'passed', highlight: `${threshold.toLocaleString()} ${label ?? ''} KC`.replace(/\s+/g, ' ') };
    case 'total':
      return { emoji: '🎯', action: 'reached', highlight: `${threshold.toLocaleString()} total level` };
    case 'totalxp':
      return { emoji: '📈', action: 'passed', highlight: `${totalXpLabel(threshold)} total XP` };
    case 'ehp':
      return { emoji: '⏱️', action: 'passed', highlight: `${threshold.toLocaleString()} hours played` };
    case 'ehb':
      return { emoji: '⚔️', action: 'passed', highlight: `${threshold.toLocaleString()} hours bossed` };
    default:
      return { emoji: '⭐', action: 'crossed', highlight: threshold.toLocaleString() };
  }
}

export async function buildCompetitionView(
  competition: {
    id: number;
    clanId: number;
    type: string;
    metric: string;
    title: string;
    startDate: string;
    endDate: string;
    status: string;
    /** Which game counts (lib/competitionGame); absent = the main game. */
    countsOn?: string | null;
  },
  viewerMemberIds: number[] = [],
  now: Date = new Date(),
): Promise<CompetitionView> {
  const type = (['skill', 'boss', 'efficiency'].includes(competition.type)
    ? competition.type
    : 'skill') as CompetitionType;
  const metric = competition.metric;

  const participants = await getEffectiveParticipants(competition.id);
  const board = computeLeaderboard(participants);
  const days = dayRange(competition.startDate, competition.endDate);
  const elapsed = daysElapsed(days, now);

  // Daily rows for exactly these members, over exactly these days. Keyed by ACCOUNT — member_daily_stats
  // is account-keyed, so filtering it by the participant's SEAT id (clanMemberId) matched nothing and
  // every competition sparkline came back flat. Guests (no account behind the seat) have no history.
  const rsnByAccount = new Map<number, string>();
  for (const p of participants) if (p.accountId != null) rsnByAccount.set(p.accountId, p.rsn);
  const accountIds = [...rsnByAccount.keys()];
  // The RSNs that have an account behind their seat — "trackable", i.e. a sparkline can be drawn.
  const trackableRsns = new Set(participants.filter((p) => p.accountId != null).map((p) => p.rsn));

  let dailyRows: DailyRow[] = [];
  if (accountIds.length > 0 && days.length > 0) {
    const rows = await db
      .select({
        accountId: memberDailyStats.accountId,
        day: memberDailyStats.day,
        xpGained: memberDailyStats.xpGained,
        ehpMilliGained: memberDailyStats.ehpMilliGained,
        ehbMilliGained: memberDailyStats.ehbMilliGained,
        deltas: memberDailyStats.deltas,
      })
      .from(memberDailyStats)
      .where(
        and(
          inArray(memberDailyStats.accountId, accountIds),
          gte(memberDailyStats.day, days[0]),
          lte(memberDailyStats.day, days[days.length - 1]),
        ),
      );
    dailyRows = rows.map((r) => ({
      rsn: rsnByAccount.get(r.accountId) ?? '',
      day: r.day,
      xpGained: r.xpGained,
      ehpMilliGained: r.ehpMilliGained,
      ehbMilliGained: r.ehbMilliGained,
      deltas: parseDeltas(r.deltas),
    }));
  }

  const series = buildSeries(board.map((b) => b.rsn), dailyRows, days, type, metric);
  const seriesByRsn = new Map(series.map((s) => [s.rsn, s]));
  const flagByRsn = new Map(participants.map((p) => [p.rsn, { flagged: !!p.flagged, reason: p.flagReason ?? null }]));
  const countsOn = competition.countsOn ?? MAIN;
  const gameByRsn = new Map(participants.map((p) => [p.rsn, { hcw: isHardcoreEntrant(p.hiscoresTable, countsOn), stopped: p.stoppedAt != null, hiscores: p.clanMemberId != null && p.claimedAt == null }]));
  const myRsns = new Set(
    participants.filter((p) => p.clanMemberId != null && viewerMemberIds.includes(p.clanMemberId)).map((p) => p.rsn),
  );

  // THE CHART HAS TO AGREE WITH THE STANDINGS.
  //
  // A competition scores off the hiscores PLUS the plugin's live overlay, so it counts a kill the
  // moment the plugin reports it. The daily series has only the hiscores, because that is the only
  // source with a per-day history — and until the hiscores absorb those kills, the two disagree.
  //
  // Disagreeing quietly is the worst of the options. On a live board it drew SPO0KZ at 35 against
  // Drenvox at 12 while the leaderboard beside it read 41 and 43 — the chart said the wrong person
  // was winning, which is exactly what the coverage guard exists to prevent and what it let through
  // at 56%.
  //
  // So the unattributed remainder lands on the CURRENT day. For the overlay — the usual case — that
  // is where it belongs: those kills happened since the last hiscores read, which is hours ago, not
  // days. For somebody the sweep first saw mid-week it is the wrong DAY but the right TOTAL, and a
  // shape that is coarse beats a ranking that is wrong. The caption says so either way.
  const dayIndex = Math.max(0, elapsed - 1);
  let pendingTotal = 0;
  const entries: CompetitionEntry[] = board.map((b) => {
    const raw = seriesByRsn.get(b.rsn) ?? { rsn: b.rsn, days: days.map(() => 0) };
    // …AND IT HAS TO AGREE IN BOTH DIRECTIONS. The top-up below covers the chart running BEHIND the
    // standings. This covers it running AHEAD, which happens on day one of any competition that
    // starts mid-day: the day rows are calendar days, the score starts at the start time, and the
    // first column holds however much was earned before the competition existed. See clipToGain.
    const base = trackableRsns.has(b.rsn)
      ? { ...raw, days: clipToGain(raw.days, elapsed, b.gained) }
      : raw;
    const recorded = base.days.slice(0, elapsed).reduce((sum, d) => sum + d, 0);
    // Only ever adds. A member whose hiscores have run AHEAD of the competition's own total (a
    // corrected baseline, a re-probe) must not have their line pulled backwards.
    const pending = Math.max(0, b.gained - recorded);
    if (trackableRsns.has(b.rsn)) pendingTotal += pending;
    const s =
      pending > 0
        ? { ...base, days: base.days.map((d, i) => (i === dayIndex ? d + pending : d)) }
        : base;
    const flag = flagByRsn.get(b.rsn);
    return {
      rsn: b.rsn,
      gained: b.gained,
      trackedGain: s.days.slice(0, elapsed).reduce((sum, d) => sum + d, 0),
      days: s.days,
      today: s.days[elapsed - 1] ?? 0,
      streak: activeStreak(s.days, elapsed),
      trackable: trackableRsns.has(b.rsn),
      flagged: flag?.flagged ?? false,
      flagReason: flag?.reason ?? null,
      hcw: gameByRsn.get(b.rsn)?.hcw ?? false,
      stopped: gameByRsn.get(b.rsn)?.stopped ?? false,
      ...(b.adjusted ? { adjusted: true } : {}),
      ...(gameByRsn.get(b.rsn)?.hiscores ? { hiscores: true } : {}),
      isMe: myRsns.has(b.rsn),
    };
  });

  // Rebuilt from the reconciled entries so the clan's per-day totals, the day leaders and the race
  // chart all tell the same story as the standings.
  const reconciled = entries.map((e) => ({ rsn: e.rsn, days: e.days }));
  const totals = dailyTotals(reconciled, days.length);
  const leaders = dailyLeaders(reconciled, days.length);
  const clanTotal = entries.reduce((s, e) => s + Math.max(0, e.gained), 0);
  const trackedTotal = entries.reduce((s, e) => s + Math.max(0, e.trackedGain), 0);
  // The denominator for "did we watch this week" is what COULD have been watched. A guest has no
  // daily history by construction, so scoring the day-by-day against a total that includes them
  // punishes the page for something no fix can change.
  const trackableTotal = entries.reduce((s, e) => s + (e.trackable ? Math.max(0, e.gained) : 0), 0);
  const guestGain = clanTotal - trackableTotal;
  const todayTotal = totals[elapsed - 1] ?? 0;
  const scoring = entries.filter((e) => e.gained > 0).length;

  // Daily history only started when the sweep did, so an older competition can legitimately have a
  // board and no shape — and a competition whose rows explain only a sliver of the standings has a
  // shape that is worse than none, because the sliver is biased toward whoever the sweep caught.
  // Say which of the two it is rather than drawing either one.
  const hasRows = dailyRows.length > 0 && !totals.slice(0, elapsed).every((t) => t === 0);
  const trust = dailyTrust(trackedTotal, trackableTotal, hasRows);
  const coverage = dailyCoverage(trackedTotal, trackableTotal);

  const projected = projectTotal(clanTotal, elapsed, days.length);
  const previous = await loadPrevious(competition, projected ?? clanTotal);

  // The viewer's own row, and the exact distance to the person above them.
  // The place itself is worked out in lib/weeklyPlace, which the events list reads too.
  const place = viewerPlace(entries, myRsns);
  const me = place
    ? { rank: place.rank, entry: entries[place.rank - 1], behind: place.behind }
    : null;
  const mine = entries.flatMap((e, i) =>
    myRsns.has(e.rsn) ? [{ rank: i + 1, entry: e, behind: i > 0 ? { rsn: entries[i - 1].rsn, amount: entries[i - 1].gained - e.gained } : null }] : [],
  );

  const milestones = await loadMilestones(accountIds, rsnByAccount, competition, days, type, metric);
  const highlights = await loadHighlights(competition.id);
  const onBoard = new Set(entries.map((e) => weeklyRsnKey(e.rsn)));
  const bestDrops = rankBestDrops((await bestDropMoments(competition.id)).filter((m) => onBoard.has(weeklyRsnKey(m.rsn))));

  // A run boss counting waves (lib/runCount) says so, in its own unit.
  const counted = runCountOf(competition);
  return {
    type,
    metric,
    metricLabel: counted ? `${metricLabel(type, metric)}, ${runCountWords(counted.run, counted.rule).toLowerCase()}` : metricLabel(type, metric),
    unit: counted ? runCountUnit(counted.run, counted.rule) : UNIT[type],
    verb: VERB[type],
    days,
    elapsed,
    entries,
    dailyTotals: totals,
    dailyLeaders: leaders,
    clanTotal,
    trackedTotal,
    trackableTotal,
    guestGain,
    todayTotal,
    scoring,
    projected,
    previous,
    me,
    mine,
    milestones,
    highlights,
    bestDrops,
    // Every record here is a claim about a single day — biggest day, longest streak, most consistent.
    // A week the daily rows can't account for produces confident nonsense (a 397K "biggest day" in a
    // week whose leader gained 1.0M), so it produces nothing instead.
    // Gated on the same judgement every other day-shaped surface uses: a week the daily rows can't
    // explain would hand out awards the standings contradict.
    awards:
      trust === 'ok'
        ? buildCompetitionAwards(entries, {
            elapsed,
            clanTotal,
            fmt: (v) => `${fmtUnit(v, type)}${type === 'efficiency' ? '' : ` ${UNIT[type]}`}`,
            // 'Tue' reads better than a date on an award that is about which day it was.
            dayLabel: (i) =>
              days[i]
                ? new Date(`${days[i]}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })
                : `day ${i + 1}`,
          })
        : [],
    trust,
    coverage,
    pendingTotal,
  };
}

function parseDeltas(raw: string | null): DailyRow['deltas'] {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The last finished competition on the SAME metric, for the "is this a big week" comparison.
 * Comparing an Agility week to a Zulrah week would be meaningless, so the metric has to match.
 */
async function loadPrevious(
  competition: { id: number; clanId: number; type: string; metric: string; startDate: string },
  pace: number,
): Promise<CompetitionView['previous']> {
  const [prev] = await db
    .select({ id: weeklyCompetitions.id, title: weeklyCompetitions.title })
    .from(weeklyCompetitions)
    .where(
      and(
        // The clan's own previous run of this competition — "last time" means last time here.
        eq(weeklyCompetitions.clanId, competition.clanId),
        eq(weeklyCompetitions.type, competition.type),
        eq(weeklyCompetitions.metric, competition.metric),
        ne(weeklyCompetitions.id, competition.id),
        lt(weeklyCompetitions.startDate, competition.startDate),
      ),
    )
    .orderBy(desc(weeklyCompetitions.startDate))
    .limit(1);
  if (!prev) return null;

  const rows = await getEffectiveParticipants(prev.id);
  const total = computeLeaderboard(rows).reduce((s, r) => s + Math.max(0, r.gained), 0);
  if (total <= 0) return null;
  return { title: prev.title, total, deltaPct: Math.round(((pace - total) / total) * 100) };
}

/**
 * Milestones crossed IN THIS COMPETITION'S METRIC while it ran, newest first.
 *
 * Every milestone the clan crossed this week already has a home on the home page. Repeating that
 * list here made the page longer without making it say anything — but "Minjoll hit 99 Agility"
 * during an Agility SOTW is not a coincidence, it is the story of the week. So this keeps the ones
 * that belong to the competition and drops the rest; when none match, the panel doesn't render.
 */
async function loadMilestones(
  accountIds: number[],
  rsnByAccount: Map<number, string>,
  competition: { startDate: string; endDate: string },
  days: string[],
  type: CompetitionType,
  metric: string,
): Promise<CompetitionMilestone[]> {
  if (accountIds.length === 0 || days.length === 0) return [];

  const rows = await db
    .select({
      accountId: memberMilestones.accountId,
      kind: memberMilestones.kind,
      metric: memberMilestones.metric,
      threshold: memberMilestones.threshold,
      noticedAt: memberMilestones.noticedAt,
    })
    .from(memberMilestones)
    .where(
      and(
        inArray(memberMilestones.accountId, accountIds),
        gte(memberMilestones.noticedAt, competition.startDate),
        lte(memberMilestones.noticedAt, competition.endDate),
      ),
    )
    .orderBy(desc(memberMilestones.noticedAt))
    .limit(40);

  // An efficiency week is account-wide, so its own EHP/EHB marks are the relevant ones.
  const relevant = rows.filter((r) =>
    type === 'efficiency' ? r.kind === metric : r.metric === metric,
  );

  return relevant.slice(0, 6).map((r) => ({
    ...milestoneText(r.kind, r.metric, r.threshold),
    rsn: rsnByAccount.get(r.accountId) ?? 'Someone',
    day: r.noticedAt.slice(0, 10),
  }));
}

/**
 * The competition's own highlight feed — a pet from the skill being trained, a unique off the boss
 * being raced, a death to that same boss.
 *
 * No filtering happens here: the ingest already decided that each of these belongs to THIS
 * competition (lib/moments), because that judgement needs the drop tables and the pet map and this
 * page needs neither. It's a read of rows that were already scoped.
 */
async function loadHighlights(competitionId: number): Promise<CompetitionHighlight[]> {
  // Back-to-back repeats (someone's fifteen deaths) are one line with a count (lib/feedRuns).
  const rows = collapseMomentRuns(await momentsForCompetition(competitionId, 24)).slice(0, 8);
  return rows.map((m) => {
    const bits: string[] = [];
    if (m.rarityDenominator && m.rarityDenominator >= 100) {
      bits.push(`1 in ${m.rarityDenominator.toLocaleString()}`);
    }
    if (m.kc && m.kc > 0) bits.push(`${m.kc.toLocaleString()} KC`);
    if (m.valueGp && m.valueGp >= 1_000_000) bits.push(`${(m.valueGp / 1_000_000).toFixed(1)}M`);
    return {
      id: m.id,
      emoji: MOMENT_EMOJI[m.kind] ?? '⭐',
      rsn: m.rsn,
      sentence: momentSentence(m),
      detail: bits.length > 0 ? bits.join(' · ') : null,
      day: m.occurredAt.slice(0, 10),
    };
  });
}

function fmtUnit(value: number, type: CompetitionType): string {
  if (type === 'efficiency') return `${(value / EFFICIENCY_SCALE).toFixed(2)}h`;
  if (type === 'boss') return value.toLocaleString();
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString();
}

/**
 * The viewer's roster-seat ids in this clan, for the "you" strip. Empty when signed out.
 *
 * Takes the SESSION rather than an id on purpose. A user id and a person id are both `number`, so a
 * numeric parameter accepts either and the compiler cannot tell them apart — which is how a viewer
 * once got shown another person's seats because the two sequences had handed out the same number.
 */
export async function viewerMemberIds(clanId: number, session: { playerId: number } | null): Promise<number[]> {
  const playerId = session?.playerId ?? null;
  if (playerId == null) return [];
  const rows = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    // This clan's seats. Unscoped, a viewer's seat in another clan would be treated as theirs here —
    // ranking them on a leaderboard they are not on, and disclosing that they play elsewhere.
    // An event player's seat is not a seat in the clan: no "you" strip, no Clan Hall insider. Nor is
    // one they LEFT: the roster view keeps departed seats, so without this an ex-member got the
    // member week view ("Drenvox · 6 of 7 days active") on a clan they are no longer in.
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt), rosterClanSeat()));
  return rows.map((r) => r.id);
}
