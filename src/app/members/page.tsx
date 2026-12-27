import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { clans } from '@/db/schema';
import { getWeekLuck } from '@/lib/weekLuck';
import type { Metadata } from 'next';
import { clanViewer, hiddenNamesForViewer } from '@/lib/clanInsider';
import { memberSource, sourceCounts, type HiscoresRosterView } from '@/lib/hiscoresMembers';
import { hiscoresSwitches, notOnAnvilDetails } from '@/lib/hiscoresMembersDb';
import { atLeast } from '@/lib/clanRoles';
import { absoluteUrl, clanCanonicalPath } from '@/lib/seo';
import { itemAssetUrl } from '@/lib/assetUrls';
import type { MemberListRow, RosterEvent } from '@/lib/memberProfile';
import type { Moment } from '@/lib/clanMomentsRules';
import { isHiddenName, withoutHiddenKeys, withoutHiddenNames, withoutHiddenRows } from '@/lib/rosterVisibility';
import { rosterTypeOf } from '@/lib/accountType';
import { clanMoments } from '@/lib/clanMoments';
import { inGameNow } from '@/lib/clanHomeData';
import { headcounts, type RosterPlayer } from '@/lib/memberRoster';
import { HOURS, justHappened, type Happening, type TitleTaken, type WeekMetric } from '@/lib/memberWeek';
import { clanHoursRecord, memberWeek, monthOfMoves } from '@/lib/memberWeekDb';
import { rosterPeople } from '@/lib/memberRosterDb';
import { clanRankIcon, clanRankTitle } from '@/lib/clanRankIcons';
import { clanStreaks } from '@/lib/activityStreaks';
import RecordsBoard from '@/components/records/RecordsBoard';
import { getClanRecordHolders } from '@/lib/records';
import { RECORD_PERIODS } from '@/lib/recordsRules';
import {
  getClanActivityAnalytics,
  getClanAnalytics,
  getRosterLog,
  getRosterMovement,
  listMembers,
} from '@/lib/memberProfile';
import { requireClan } from '@/lib/clanContext';
import { creatorPublicAway } from '@/lib/creatorGuard';
import { getClanDisplayName } from '@/lib/pluginConfig';
import { clanSectionMetadata } from '@/lib/seoPages';
import { getSetting } from '@/lib/settings';
import { RANK_NUMBERS_KEY, RANK_ORDER_KEY, effectiveRankOrder, normalizeRank, parseRankNumbers, parseRankOrder, rankOrderWithNumbers } from '@/lib/rankRules';
import MembersTabs from './MembersTabs';
import { getLuckBoards } from '@/lib/clogLuckBoard';
import { momentsForClan } from '@/lib/momentsStore';
import { collapseMomentRuns } from '@/lib/feedRuns';
import MomentsFeed from '@/components/MomentsFeed';
import { clanFeedClips } from '@/lib/clipFeed';
import { clipPageWindow } from '@/lib/clipFeedRules';
import { KINDS_OF } from '@/lib/pluginUi/feedLists';
import { LATELY_FILTERS, LatelyFilters, LatelyPaging } from './LatelyNav';
import { supporterLooksByName } from '@/lib/supporter';
import { verifyUser } from '@/lib/auth';
import { siteReactions } from '@/lib/siteReactions';
import { boosterMarks } from '@/lib/clanBoosts';
import { hallConfig } from '@/lib/clanHall';
import { viewerMemberIds } from '@/lib/competitionView';

/**
 * A static export named the product instead of the clan — "Members — Anvil" on every clan's roster,
 * so a person with three clans open had three identical tabs and search had three identical results.
 */
export async function generateMetadata(): Promise<Metadata> {
  const clan = await requireClan();
  const name = (await getClanDisplayName(clan.id, clan.name)) || clan.name;
  return clanSectionMetadata({
    section: 'Members',
    // No article in front of the name: a great many clans are called "The <something>", and
    // "the The AFK Spot roster" is what a template that assumes otherwise produces.
    description: `Every member of ${name}, with their efficient hours, total experience and what they gained this week.`,
  });
}

// Roster and stats both move on the sweep, so there's nothing worth caching between requests.
export const dynamic = 'force-dynamic';

/** Roster events read for the clan's numbers and "Just happened". */
const ROSTER_LOG = 20;

/** Rows the Lately tab shows per page, a collapsed run counting as one. */
const LATELY_PAGE = 50;

/** The Lately tab's page cursor: an ISO time, nothing else (it goes into a comparison, never markup). */
function latelyCursor(raw: string | undefined): string | null {
  if (!raw || raw.length > 40) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export default async function MembersPage({ searchParams }: { searchParams: Promise<{ tab?: string; f?: string; before?: string }> }) {
  const clan = await requireClan();
  const { tab: requestedTab, f: requestedFilter, before: requestedBefore } = await searchParams;
  // Lately is the clan's whole feed (the plugin panel's Feed links here): its filters and pages.
  const latelyFilter = LATELY_FILTERS.find((x) => x.key === requestedFilter)?.key ?? 'all';
  const latelyBefore = latelyCursor(requestedBefore);
  // A creator space has no roster (lib/creatorSpaces CREATOR_HIDDEN_PUBLIC_PATHS): its home instead.
  await creatorPublicAway('/members', clan);
  // A visitor from outside the clan is not shown the characters of a platform-banned owner
  // (lib/rosterVisibility). Counts and clan totals below still come from the whole roster.
  const session = await verifyUser();
  const viewer = await clanViewer(clan.id, session);
  const insider = viewer !== 'outsider';
  const hidden = await hiddenNamesForViewer(clan.id, insider);
  // "Hide guests from the Members page" (members_hide_guests): the clan lists its members only.
  // Dropped at the source, so the roster, its counts, the podium and the totals all agree, and no
  // guest row reaches the page's payload for anyone.
  const hideGuests = (await getSetting(clan.id, 'members_hide_guests')) === '1';
  const allMembers = (await listMembers(clan.id)).filter((m) => !hideGuests || !m.isGuest);
  // One player's characters are one entry: which seats are somebody's second character, as far as this
  // viewer may know (lib/memberRosterDb), and the picture each wears.
  const people = await rosterPeople(allMembers, { insider, playerId: session?.playerId ?? null });
  // Roster names not on Anvil yet (lib/hiscoresMembers): an outsider's `hidden` already holds them, so
  // only the clan's own people get them, marked by where their numbers come from.
  const hiscores = insider ? await hiscoresRosterFor(clan, withoutHiddenRows(allMembers, hidden), new Set(people.alts.keys())) : null;
  const members = withoutHiddenRows(hiscores?.members ?? allMembers, hidden);
  // Who is in game is the clan's to see, guests included; who came and went in the last month, its members'.
  const [online, moves] = await Promise.all([
    insider ? inGameNow(clan.id).then((n) => new Set(n)).catch(() => new Set<string>()) : new Set<string>(),
    viewer === 'member' ? monthOfMoves(clan.id).catch(() => null) : null,
  ]);
  const joined = new Set(moves?.joined);
  // What the browser gets of each: what a player is shown. No status, no last seen, no person id.
  const players: RosterPlayer[] = members.map((m) => {
    const type = rosterTypeOf(m.accountType, m.onHardcoreWorlds);
    const alt = people.alts.get(m.id);
    const face = people.faces.get(m.id);
    return {
      id: m.id,
      accountId: m.accountId,
      rsn: m.rsn,
      rank: m.rank,
      isGuest: m.isGuest,
      overallXp: m.overallXp,
      ehp: m.ehp,
      ehb: m.ehb,
      ...(face ? { face } : {}),
      ...(alt ? { altOf: alt.of, altWords: alt.words } : {}),
      ...(people.mine.has(m.id) ? { mine: true as const } : {}),
      ...((hiscores?.view.bySeat[m.id]?.source ?? 'anvil') !== 'anvil' ? { notOnAnvil: true as const } : {}),
      ...(type ? { type } : {}),
      ...(online.has(m.rsn) ? { online: true as const } : {}),
      ...(joined.has(m.id) ? { isNew: true as const } : {}),
      ...(m.offHiscores ? { offHiscores: true as const } : {}),
    };
  });
  // Head counts describe the whole roster (a number is not a name), so they can run past the list.
  const counted = headcounts(allMembers.map((m) => ({ isGuest: m.isGuest, altOf: people.alts.get(m.id)?.of })));
  const unlisted = counted.all - headcounts(players).all;
  // Guests are listed but not counted, unless this clan says otherwise — see getClanAnalytics.
  // Hidden guests are never counted: a total that includes people the page won't show can't be checked.
  const countGuests = !hideGuests && (await getSetting(clan.id, 'members_count_guests')) === '1';
  // Rank sorts by seniority, not alphabetically.
  const rankCounts = new Map<string, number>();
  for (const m of allMembers) if (m.rank && !m.isGuest) rankCounts.set(m.rank, (rankCounts.get(m.rank) ?? 0) + 1);
  // The game's own order where the plugin has reported rank numbers (custom titles included); the
  // ladder for anything it hasn't.
  const rankOrder = rankOrderWithNumbers(
    parseRankNumbers(await getSetting(clan.id, RANK_NUMBERS_KEY)),
    effectiveRankOrder(
      parseRankOrder(await getSetting(clan.id, RANK_ORDER_KEY)),
      [...rankCounts].map(([rank, count]) => ({ rank, count })),
    ),
  );
  const ranks = Object.fromEntries(
    members.flatMap((m) => {
      const k = m.isGuest ? null : normalizeRank(m.rank);
      return k ? [[k, { title: clanRankTitle(m.rank!), icon: clanRankIcon(m.rank) }]] : [];
    }),
  );
  // Whether a stranger can be asked in: the clan's own recruiting switch.
  // clan-scope: this clan -- its own row, by id.
  const recruiting = viewer === 'outsider' && !!(await db.query.clans.findFirst({ where: eq(clans.id, clan.id), columns: { recruiting: true } }))?.recruiting;
  // Analytics reuses the list rather than re-querying it, so the whole page is a handful of
  // statements. The activity read is its own query, but a narrow one — two columns off the roster,
  // where the alternative was every member's full hiscores snapshot.
  const [analytics, rosterLog, activities, movement, luck, moments, supporterLooks, boosters, streaks, recordRows, hoursRecord, wall, clanName] = await Promise.all([
    getClanAnalytics(allMembers, { countGuests }).then((a) => ({
      ...withoutHiddenNames(a, hidden),
      // A single name rather than a row, so the walk above leaves it: held back here.
      allTimeLeader: isHiddenName(hidden, a.allTimeLeader?.rsn) ? null : a.allTimeLeader,
    })),
    // Leaving is the members' to know: a guest or a stranger is not shown who did.
    getRosterLog(clan.id, ROSTER_LOG).then((rows) => withoutHiddenRows(rows, hidden).filter((e) => viewer === 'member' || e.type !== 'left')),
    getClanActivityAnalytics(clan.id, { countGuests }).then((a) => withoutHiddenNames(a, hidden)),
    getRosterMovement(members),
    // All time, and the last seven days (lib/weekLuck) under the same hidden-name rule.
    Promise.all([getLuckBoards(clan.id), getWeekLuck(clan.id).catch(() => null)]).then(([b, w]) => ({
      ...withoutHiddenNames(b, hidden),
      week: w ? { ...withoutHiddenNames({ dry: w.dry, spooned: w.spooned }, hidden), judged: w.judged, members: w.members } : null,
    })),
    // Every scope's moments together — see momentsForClan for why a board's drop and a quiet
    // Tuesday's pet are the same news to someone reading this page.
    // Back-to-back repeats are one line with a count (lib/feedRuns), cut to 30 after.
    // Read past a page so back-to-back repeats still fill one; the extra says whether Older exists.
    momentsForClan(clan.id, LATELY_PAGE * 3, latelyFilter === 'all' ? undefined : KINDS_OF[latelyFilter], latelyBefore).then((rows) =>
      collapseMomentRuns(withoutHiddenRows(rows, hidden)).slice(0, LATELY_PAGE + 1),
    ),
    // Supporter flair on each character's name: one query for the whole roster (the podium's names
    // are roster names, so the same record covers them).
    supporterLooksByName(members.map((m) => m.rsn)),
    // The Booster mark: who boosts THIS clan, by the character the boost rides on. A stranger sees it
    // only where the clan shows strangers its members' names (the Clan Hall's switch), like the wall.
    boosterMarksFor(clan.id).then((marks) => withoutHiddenKeys(marks, hidden)),
    // Weekly activity streaks (lib/activityStreaks): decoration, so a failed read is no column values.
    clanStreaks(clan.id)
      .then((h) => withoutHiddenKeys(Object.fromEntries([...h.byRsn].filter(([, s]) => s.weeks > 0).map(([rsn, s]) => [rsn, s.weeks])), hidden))
      .catch(() => ({}) as Record<string, number>),
    Promise.all(RECORD_PERIODS.map((p) => getClanRecordHolders(clan.id, p))).then((r) => withoutHiddenRows(r.flat(), hidden)),
    // Held back whole when its holder is: the next best week is not the record.
    clanHoursRecord(clan.id).then((r) => (r && !isHiddenName(hidden, r.rsn) ? r : null)).catch(() => null),
    clanMoments(clan.id).then((m) => withoutHiddenRows(m, hidden)).catch(() => []),
    getClanDisplayName(clan.id, clan.name),
  ]);
  // This week's titles (lib/memberWeek), over the people this viewer is shown and nobody else.
  const week = await memberWeek(members, { countGuests, records: recordRows.filter((r) => r.period === 'week'), hoursRecord });
  // Only those who played or moved: a quiet member's row is zeros nobody prints.
  const moved = Object.fromEntries(
    members.flatMap((m) => {
      const [hours, delta] = [week.hours[m.id] ?? 0, movement[m.id]?.delta ?? 0];
      return hours > 0 || delta !== 0 ? [[m.id, { week: hours, delta }]] : [];
    }),
  );
  const recordHolders = recordRows
    .map((h) => ({ ...h, href: `/members/${encodeURIComponent(h.rsn)}` }));
  const happened = justHappened([...wallItems(wall), ...rosterItems(rosterLog, rankOrder)], takenItem(week.taken, week.metrics));
  // GZ / Sad / Sit under each: counts for anyone, who gave them (and a press) for a clanmate.
  const latelyRows = moments.slice(0, LATELY_PAGE);
  const latelyLast = latelyRows[latelyRows.length - 1];
  // The next page starts below this one's oldest entry (a run's first, when the last row is a run).
  const latelyOlder = moments.length > LATELY_PAGE && latelyLast ? (latelyLast.run?.firstAt ?? latelyLast.occurredAt) : null;
  // Clips posted to the clan's clips channel over this page's span (lib/clipFeed), placed among the
  // moments by time. Decoration: a failed read is a feed without them.
  const clipWindow = clipPageWindow(latelyBefore, latelyOlder);
  const [reactions, latelyClips] = await Promise.all([
    siteReactions(latelyRows, { clanId: clan.id }, session?.userId ?? null),
    clanFeedClips(clan.id, session ? { playerId: session.playerId, userId: session.userId } : null, {
      ...clipWindow,
      hidden,
      kinds: latelyFilter === 'all' ? undefined : KINDS_OF[latelyFilter],
    }).catch(() => []),
  ]);

  return (
    <main>
      <header className="mb-3">
        <h1 className="display display-lg text-[32px] font-semibold leading-tight sm:text-[40px]">Members</h1>
      </header>

      <MembersTabs
        initialTab={requestedTab}
        activities={activities}
        luck={luck}
        roster={{
          players,
          stats: { movement: moved, streaks },
          week,
          viewer,
          countGuests,
          unlisted,
          ranks,
          rankOrder,
          happened,
          left: moves?.left ?? null,
          analytics,
          rosterLog,
          tracked: counted.all,
          supporterLooks,
          boosters,
          hiscores: hiscores?.view,
          hallHref: `/leaderboard?from=${encodeURIComponent(clan.slug)}`,
          ask: viewer === 'outsider' && recruiting ? { clanName: clanName || clan.name, href: `/clans?ask=${encodeURIComponent(clan.slug)}` } : null,
        }}
        records={
          <div className="border border-card-border rounded-xl bg-card-bg p-4">
            <p className="text-sm text-text-muted mb-3">Who holds the clan&apos;s biggest day, week, month and year for each skill and boss. Counted from when Anvil started tracking records.</p>
            <RecordsBoard rows={recordHolders} emptyText="No records yet. They fill in as members gain XP and kills." />
          </div>
        }
        lately={
          <>
          <LatelyFilters filter={latelyFilter} />
          <MomentsFeed
            moments={latelyRows}
            clips={latelyClips}
            reactions={reactions}
            boosters={boosters}
            looks={supporterLooks}
            blurb="pets, big drops, achievements and deaths, as they happened. Nothing here scores."
            title={latelyBefore ? 'Older' : 'Lately'}
            emptyNote={latelyBefore ? 'Nothing older.' : 'Nothing yet. Moments arrive from the Anvil plugin — pets and rare drops always, and anything else that clears the floors on Admin → Integrations.'}
          />
          <LatelyPaging filter={latelyFilter} before={latelyBefore} older={latelyOlder} />
          </>
        }
      />
    </main>
  );
}

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The wall's moments (lib/clanMoments) as "Just happened" says them. */
function wallItems(wall: Moment[]): Happening[] {
  return wall.map((m) => ({ rsn: m.rsn, text: m.tag === 'Pet' || m.tag === 'New log slot' ? `Got ${m.text}` : sentence(m.text), icon: m.iconUrl, at: m.at }));
}

/** Arrivals, those of one day as one line, and promotions. Leaving and demotions are not news here. */
function rosterItems(log: RosterEvent[], rankOrder: string[]): Happening[] {
  const arrivals = new Map<string, RosterEvent[]>();
  const out: Happening[] = [];
  const seniority = (rank: string) => {
    const i = rankOrder.indexOf(normalizeRank(rank) ?? '');
    return i === -1 ? Infinity : i;
  };
  for (const e of log) {
    if (e.type === 'joined') arrivals.set(e.at.slice(0, 10), [...(arrivals.get(e.at.slice(0, 10)) ?? []), e]);
    if (e.type === 'returned') out.push({ rsn: e.rsn, text: 'Came back to the clan', icon: null, at: e.at });
    if (e.type === 'rank_changed') {
      const [was, now] = (e.detail ?? '').split(' → ');
      if (was && now && seniority(now) < seniority(was)) out.push({ rsn: e.rsn, text: `Promoted to ${clanRankTitle(now)}`, icon: clanRankIcon(now), at: e.at });
    }
  }
  for (const [, day] of arrivals) {
    const others = day.length - 1;
    out.push({ rsn: day[0].rsn, text: others ? `Joined with ${others.toLocaleString('en-US')} ${others === 1 ? 'other' : 'others'}` : 'Joined the clan', icon: null, at: day[0].at });
  }
  return out;
}

function takenItem(t: TitleTaken | null, metrics: Record<string, WeekMetric>): Happening | null {
  if (!t) return null;
  const what = t.metric === HOURS ? 'most hours this week' : metrics[t.metric]?.label;
  return what ? { rsn: t.by, text: `Took ${what} from ${t.from}`, icon: metrics[t.metric]?.icon ?? null, at: t.day } : null;
}

/**
 * The members list's view of names not on Anvil. The caller asks for a clan insider only: anyone else
 * never gets those rows. A name the clan does not read has its stale figures blanked here.
 */
async function hiscoresRosterFor(
  clan: { id: number; name: string; slug: string; kind?: string | null },
  rows: MemberListRow[],
  /** Second characters by seat: part of a player already counted. */
  alts: ReadonlySet<number>,
): Promise<{ view: HiscoresRosterView; members: MemberListRow[] }> {
  const [switches, session, clanName] = await Promise.all([hiscoresSwitches(clan.id), verifyUser(), getClanDisplayName(clan.id, clan.name)]);
  const unclaimed = rows.filter((m) => !m.claimed);
  const details = await notOnAnvilDetails(clan.id, unclaimed.map((m) => m.accountId));
  const bySeat: HiscoresRosterView['bySeat'] = {};
  const members = rows.map((m) => {
    const d = details[m.accountId];
    const source = memberSource({
      claimed: !!m.claimed,
      status: m.status,
      hasReading: m.overallXp != null || !!d?.hasReading,
      clanReads: switches.reads,
      optedOut: d?.optedOut ?? false,
    });
    bySeat[m.id] = { source };
    return source === 'off' ? { ...m, overallXp: null, ehp: null, ehb: null } : m;
  });
  return {
    members,
    view: {
      counts: sourceCounts(rows.filter((m) => !alts.has(m.id)).map((m) => bySeat[m.id])),
      bySeat,
      details,
      clanName: clanName || clan.name,
      inviteUrl: absoluteUrl(clanCanonicalPath(clan)),
      canLeaveOut: atLeast(session?.role, 'moderator'),
      // Vorki, the collection log, a stopwatch, a casket: what the plugin brings once they join.
      locked: [
        { label: 'Drops and pets', icon: itemAssetUrl(21992) },
        { label: 'Collection log', icon: itemAssetUrl(22711) },
        { label: 'Personal bests', icon: itemAssetUrl(2575) },
        { label: 'Bingo tiles and when they play', icon: itemAssetUrl(405) },
      ],
      readsOn: switches.reads,
    },
  };
}

async function boosterMarksFor(clanId: number): Promise<Record<string, number>> {
  const session = await verifyUser();
  const insider = !!session && (await viewerMemberIds(clanId, session)).length > 0;
  if (!insider && !(await hallConfig(clanId).catch(() => null))?.publicNames) return {};
  return boosterMarks(clanId);
}
