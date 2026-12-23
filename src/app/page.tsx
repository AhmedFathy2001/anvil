import { landingClans, recruitingClans } from '@/lib/landingClans';
import ClanPolls from '@/components/home/ClanPolls';
import MyRank from '@/components/home/MyRank';
import MyPoints from '@/components/home/MyPoints';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { memberStartGuide, personStartGuide } from '@/lib/guidedFlowFacts';
import GuidedFlow from '@/components/GuidedFlow';
import { clansOfPerson } from '@/lib/myClans';
import { clanBasePath, clanPathOf, linkCharacterHref } from '@/lib/clanScopedPaths';
import ClanWrappedRibbon from '@/components/wrapped/ClanWrappedRibbon';
import { clanHasYearData } from '@/lib/clanYear';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import ActivityPage from './activity/page';
import { isFriendsHost } from '@/lib/friendEventRules';
import { currentClan, isApexHost } from '@/lib/clanContext';
import LiveStreams from '@/components/live/LiveStreams';
import ClanRecentClips from '@/components/replays/ClanRecentClips';
import { clanRankFor } from '@/lib/clanLeaderboard';
import { JsonLd, clanLd, faqLd, softwareLd, websiteLd } from '@/lib/jsonLd';
import { ANVIL_DEFINITION, LANDING_FAQ } from '@/lib/answers';
import { clanSectionMetadata } from '@/lib/seoPages';
import { ordinal } from '@/lib/utils';
import ApexLanding from '@/components/landing/ApexLanding';
import { landingShowcase } from '@/lib/landingShowcase';
import { openEventModes } from '@/lib/eventTypeRollout';
import ApexHome from '@/components/landing/ApexHome';
import WrappedBanner from '@/components/wrapped/WrappedBanner';
import { hasYearData } from '@/lib/yearlyStory';
import { wrappedSeason } from '@/lib/yearlyStoryRules';
import { platformStats } from '@/lib/platformStats';
import { apexHomeView } from '@/lib/apexHome';
import { apexSignals } from '@/lib/apexHomeSignals';
import { seatsWaitingFor } from '@/lib/foundYou';
import { supporterForUser } from '@/lib/supporter';
import { db } from '@/db';
import { users, clanStaff, clanRoster } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import PublicClanHome from '@/components/PublicClanHome';
import { publicClanActivity, publicClanHomeView } from '@/lib/clanHome';
import { getDiscordInviteUrl } from '@/lib/pluginConfig';
import { verifyUser } from '@/lib/auth';
import { buildHomeView } from '@/lib/homeView';
import { viewerEventEntries, type ViewerEventEntry } from '@/lib/viewerEvents';
import { viewerWeeklyStandings } from '@/lib/viewerWeeklyStandings';
import { viewerMemberIds } from '@/lib/competitionView';
import { clanHallView, hallConfig } from '@/lib/clanHall';
import ClanHall from '@/components/ClanHall';
import { countLiveTeamInvolvements } from '@/lib/myTeamNav';
import { ClanEvents } from '@/components/home/HomeSections';
import { FinishedCard, HomeBanner, HomeLinks, InGameChips, LootGrid, NextUpCard, OnNowMini, PreviewBar, RacePanel, SeeAsVisitor, ThisWeekCard, TopPlayerCard, YouBlock } from '@/components/home/ClanHomeParts';
import { MemberOnNow, MilestonesCard, memberFinished, memberNextUp, memberOnNow, shortNumber } from '@/components/home/MemberHome';
import { clanWeekXp, inGameNow, liveRace, myPointsTotal, myRankStanding, seatRsns, signupOpenIds, takingMembers, topPlayerWeek, weekLoot, type LootItem } from '@/lib/clanHomeData';
import { streakLine } from '@/lib/clanHomeRules';
import ClanLink from '@/components/ClanLink';
import CreatorHome from '@/components/CreatorHome';
import { creatorHomeView, isSpaceStaff } from '@/lib/creatorHome';
import { highlightsForSpace } from '@/lib/highlights/store';
import { publicSpacePage } from '@/lib/spacePage/store';
import { canSeeEvent } from '@/lib/eventAccess';
import { isCreatorSpace, spaceDescription } from '@/lib/creatorSpaces';
import { showReportButton } from '@/lib/platformReportRules';
import { boostViewerFor, clanBoostSummary, type ClanBoostSummary } from '@/lib/clanBoosts';
import { ClanBoostPanel } from '@/components/ClanBoost';

export const dynamic = 'force-dynamic';

/**
 * The clan's own front door, described with facts rather than with the product's tagline.
 *
 * Every clan page carried the layout's "Bingos, competitions and the roster for X." — true of all of
 * them, useful about none of them, and the same sentence a hundred times over is not a description.
 * A snippet that says how many people are in a clan, what it is running right now and where it sits
 * on the table is the difference between a result somebody clicks and one they scroll past.
 *
 * The apex is deliberately left alone: there the layout's platform metadata is already correct.
 */
export async function generateMetadata(): Promise<Metadata> {
  const clan = await currentClan();
  if (!clan) return {};
  // A friends host has no page of its own (lib/friendEventRules), so nothing to describe or index.
  if (isFriendsHost(clan) || isGoalsHost(clan)) return { robots: { index: false, follow: false } };

  // A creator space: no members, no clan table, and its events counted the way a stranger sees them
  // (lib/creatorHome) — never the invite-only ones a raw count of rows would include.
  if (isCreatorSpace(clan)) {
    const view = await creatorHomeView(clan.id);
    if (!view) return {};
    const live = view.events.groups.live[0];
    const facts = live
      ? `${live.name} running now`
      : view.events.groups.open[0]
        ? `${view.events.groups.open[0].name} open to join`
        : view.eventsRun > 0
          ? `${view.eventsRun.toLocaleString()} event${view.eventsRun === 1 ? '' : 's'}`
          : '';
    const own = (view.tagline || '').trim().replace(/\s+/g, ' ');
    const description = own
      ? `${own.length > 110 ? `${own.slice(0, 107)}…` : own}${facts ? ` — ${facts}.` : ''}`
      : `${spaceDescription(clan.kind, view.name)}${facts ? ` ${facts}.` : ''}`;
    return clanSectionMetadata({ description });
  }

  const view = await publicClanHomeView(clan.id);
  if (!view) return {};

  // Only for a clan that is on the table at all — lib/clanListing keeps private and unlisted clans
  // off it, so this cannot describe a clan by a standing it never agreed to publish.
  const rank = await clanRankFor(clan.id);

  const bits: string[] = [];
  if (view.memberCount > 0) {
    bits.push(`${view.memberCount.toLocaleString()} member${view.memberCount === 1 ? '' : 's'}`);
  }
  if (rank) bits.push(`${ordinal(rank.rank)} of ${rank.field} clans this week`);
  const live = view.recentEvents.find((e) => isLive(e));
  if (live) bits.push(`${live.name} running now`);
  else if (view.eventsRun > 0) bits.push(`${view.eventsRun.toLocaleString()} events run`);

  // The clan's own words first when it has written any — nobody describes a clan better than it
  // does — with the facts appended rather than replacing them.
  const own = (view.tagline || view.description || '').trim().replace(/\s+/g, ' ');
  const facts = bits.join(' · ');
  const description = own
    ? `${own.length > 110 ? `${own.slice(0, 107)}…` : own}${facts ? ` — ${facts}.` : ''}`
    : facts
      ? `${facts}. Old School RuneScape clan events on Anvil.`
      : `Old School RuneScape clan events, competitions and roster for ${view.name}.`;

  return clanSectionMetadata({ description });
}

/**
 * Running right now, by the event's own dates.
 *
 * The two timestamp formats these columns hold (see lib/dbTime) compare correctly against an ISO
 * `now` once the space form is normalised, which is all this needs — it is choosing a word for a
 * meta description, not settling a scoring dispute.
 */
function isLive(e: { startDate: string | null; endDate: string | null }): boolean {
  const now = new Date().toISOString();
  const start = e.startDate?.replace(' ', 'T');
  const end = e.endDate?.replace(' ', 'T');
  return !!start && start <= now && (!end || end >= now);
}

/**
 * The clan home page.
 *
 * It used to be a name, four counters and a list of what was live — which meant a member who opened
 * it between events saw an empty page, and a member who opened it during one saw less than the
 * Discord post already told them. What it never showed was the clan: what anyone actually did this
 * week, who won anything, or that there were thirty competitions before this one.
 *
 * Everything here is assembled in lib/homeView from rows that already exist.
 */
/**
 * The apex home, which is TWO pages behind one URL.
 *
 * Signed out it is marketing, and it argues to the person who ORGANISES — they are who signs a clan
 * up, and their problem is that running an event is a fortnight of data entry while everyone else
 * enjoys the thing they built.
 *
 * Signed in it is your clans and what is running in them. It used to be the clan directory in both
 * cases, which asked a signed-in member to read a list of strangers: you already know which clans
 * are yours, and the rest are somebody else's. The directory moved to /clans, where it is a lookup
 * you visit on purpose.
 */
async function ApexRoot() {
  const session = await verifyUser();
  if (!session) {
    return (
      <>
        {/* The signed-out apex is the only page a crawler indexes as "the platform", so it is the
            one place the platform describes itself as a thing rather than as a set of clan pages. */}
        <JsonLd data={websiteLd()} />
        <JsonLd data={softwareLd({ description: ANVIL_DEFINITION })} />
        {/* Matches the FAQ ApexLanding renders, item for item. */}
        <JsonLd data={faqLd(LANDING_FAQ)} />
        <ApexLanding stats={await platformStats()} clans={await landingClans()} openModes={await openEventModes()} showcase={await landingShowcase()} nowMs={Date.now()} />
      </>
    );
  }

  const [view, userRow, signals, found, supporter] = await Promise.all([
    apexHomeView(session.playerId, session.userId),
    db.query.users.findFirst({ where: eq(users.id, session.userId), columns: { displayName: true } }),
    // The "how am I doing" half. Fetched alongside rather than inside apexHomeView so the two stay
    // separable: this half is about the person, that half is about what wants them.
    apexSignals(session.playerId, session.userId),
    // Roster seats that name-match this login and nobody has claimed — the reason somebody can be
    // signed in, on a clan's roster, and in no clan as far as this platform is concerned.
    seatsWaitingFor(session.userId),
    // Their Supporter look, once: every character name the signed-in home draws is their own.
    supporterForUser(session.userId),
  ]);
  // The clanless home also offers somewhere to go. Only read for people in no clan.
  const clanless = view.clans.length === 0;
  const recruiting = clanless ? await recruitingClans() : [];
  // The "Getting started" guide strip (lib/guidedFlows/memberStart): for somebody in no clan, the
  // clanless one; otherwise the member one, pointed at their first clan's events and team page.
  // The same choice /profile makes (lib/guidedFlowFacts personStartGuide), so the two never disagree.
  const guide = await personStartGuide(session.userId, session.playerId, view.clans, view.discover?.length ?? 0);
  // While a year's Wrapped is out: the first of their characters with anything in it gets the banner.
  const season = wrappedSeason();
  let wrapped: { year: string; href: string } | null = null;
  if (season) {
    for (const c of view.characters.slice(0, 5)) {
      if (await hasYearData(c.id, season).catch(() => false)) {
        wrapped = { year: season, href: `/p/${encodeURIComponent(c.rsn)}/wrapped/${season}` };
        break;
      }
    }
  }
  return (
    <>
    {wrapped && <WrappedBanner year={wrapped.year} href={wrapped.href} className="mx-auto mb-6 w-full max-w-5xl" />}
    <ApexHome
      recruiting={recruiting}
      guide={guide}
      view={view}
      signals={signals}
      displayName={userRow?.displayName ?? 'there'}
      found={found}
      flair={supporter ? { tier: supporter.tier.id, style: supporter.style } : null}
    />
    </>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Discord launches the Activity at the root of its URL mapping, with frame_id in the address. It is
  // served right here, never redirected: Discord's proxy follows a redirect itself, so the frame
  // keeps the address "/" with /activity's page in it, Next then reloads the frame to match, and
  // after that reload document.referrer is our own page, not Discord's. The SDK addresses its
  // handshake to document.referrer, so the browser drops it and the Activity waits forever.
  const sp = await searchParams;
  if (typeof sp.frame_id === 'string') return <ActivityPage />;
  const clan = await currentClan();
  if (!clan) {
    // No clan resolved. That is the apex if the host IS the apex, and nothing at all otherwise —
    // an unrecognised host must not land on a real page just because it failed to name a clan.
    const host = (await headers()).get('host');
    if (isApexHost(host)) return <ApexRoot />;
    notFound();
  }
  // A friends host (lib/friendEventRules) has no home page: its events are reached by invite link
  // and its owner manages them from /host/friends. Its own staff go there; anybody else gets a 404.
  // A goals host (lib/goalBoards) neither: its boards live on /goals on the apex.
  if (isGoalsHost(clan)) redirect('/goals'); // clan-prefix: platform -- goals boards live on the apex
  if (isFriendsHost(clan)) {
    const viewer = await verifyUser();
    if (viewer && (await isSpaceStaff(clan.id, viewer.userId))) redirect('/host/friends'); // clan-prefix: platform -- the friends host's home is on the apex
    notFound();
  }
  // A creator space (lib/creatorSpaces) has one page for everyone — the creator, their stream links,
  // their events and who has played them. There is no member week view: nobody is a member.
  if (isCreatorSpace(clan)) {
    const viewer = await verifyUser();
    const viewerIsStaff = await isSpaceStaff(clan.id, viewer?.userId);
    // Its own events by the creator rules (lib/creatorHome creatorEventsView), not the clan hub: the
    // hub leaves undated events out, and a creator's undated event is the one viewers can join now.
    const canSee = (eventId: number) => canSeeEvent({ eventId, playerId: viewer?.playerId ?? null });
    const [creatorView, highlights, spacePage] = await Promise.all([
      creatorHomeView(clan.id, { viewerIsStaff }),
      // Stream highlights (lib/highlights), only from events this viewer may open.
      highlightsForSpace(clan.id, canSee).catch(() => []),
      // Bio, panels, schedule, featured (lib/spacePage). Hidden content never comes back from here.
      publicSpacePage({ id: clan.id, slug: clan.slug }, { canSeeEvent: canSee }).catch(() => null),
    ]);
    if (creatorView) {
      // The space's own staff run the page; the Report flag is for everyone else signed in.
      const canReport = showReportButton({ signedIn: !!viewer?.userId, staffOfTarget: viewerIsStaff });
      return <CreatorHome view={creatorView} highlights={highlights} page={spacePage} canReport={canReport} />;
    }
  }
  const session = await verifyUser();
  const myMemberIds = await viewerMemberIds(clan.id, session);
  // Insider = signed in and either holds a seat here or runs the clan → the member week view. Everyone
  // else (a signed-out visitor, or a member of some OTHER clan) gets the public clan home: what this
  // clan IS, not what's happening for you this week. The layout already gated `members`-only clans out,
  // so reaching here at all means the clan is readable.
  const staffHere = session?.userId
    ? (
        await db
          .select({ id: clanStaff.id })
          .from(clanStaff)
          .where(and(eq(clanStaff.clanId, clan.id), eq(clanStaff.userId, session.userId)))
          .limit(1)
      ).length > 0
    : false;
  const insider = !!session && (myMemberIds.length > 0 || staffHere);
  // Staff can look at the page as a stranger does (`?as=visitor`): the public home, with what it
  // shows strangers, and a bar to come back. Only staff: for anyone else it is the page they'd get.
  const asVisitor = sp.as === 'visitor' && staffHere;
  /** Who the page is drawn for: an insider, unless staff asked for the visitor's view. */
  const insiderView = insider && !asVisitor;
  const now = Date.now();

  // While a year's Wrapped is out (December and January): the clan's own year, for everyone here.
  const season = wrappedSeason();
  const clanWrapped =
    season && clan.kind === 'clan' && (await clanHasYearData(clan.id, season).catch(() => false)) ? (
      <ClanWrappedRibbon year={season} href={clanPathOf(clan, `/wrapped/${season}`)} clanName={clan.name} className="mb-4" />
    ) : null;

  // Who's around (lib/clanHall). Names for insiders; for everyone else only when the clan chose that.
  // A Discord that is off, unreachable or switched off for the server is simply no card.
  // The clan's Clan Hall switches, read once: the hall card and the boosters wall both follow its
  // choice of whether strangers see members' names.
  const hallConfigPromise = hallConfig(clan.id);
  const hallPromise = (async () => {
    const config = await hallConfigPromise;
    // Hidden by the platform (/staff/clans): the card is for insiders only.
    if (config.platformHidden && !insiderView) return null;
    // The viewer's own accounts, so the card can offer "My team" during an event.
    const viewerAccountIds = myMemberIds.length
      ? (await db.select({ accountId: clanRoster.accountId }).from(clanRoster).where(and(eq(clanRoster.clanId, clan.id), inArray(clanRoster.id, myMemberIds)))).map((r) => r.accountId)
      : [];
    return clanHallView(clan.id, { includeNames: insiderView || config.publicNames, viewerAccountIds });
  })().catch(() => null);

  // Boosts (lib/clanBoosts): looks only, so a failed read is a page without them, never a broken one.
  // A stranger sees boosters' names only where the clan shows strangers its members' names.
  const boostPromise: Promise<ClanBoostSummary | null> = (async () => {
    const showNames = insiderView || (await hallConfigPromise.catch(() => null))?.publicNames === true;
    return clanBoostSummary(clan.id, { showNames });
  })().catch(() => null);

  if (!insiderView) {
    const [publicView, hall, activity, boost, taking, loot, top, week] = await Promise.all([
      publicClanHomeView(clan.id, await getDiscordInviteUrl(clan.id)),
      hallPromise,
      // What a visitor can open (live, coming, finished, the week's top players). A failure here is
      // just a shorter page, never a broken one.
      publicClanActivity(clan.id).catch(() => null),
      boostPromise,
      // The banner's "who plays here" and the visitor's fit (lib/clanHomeData).
      takingMembers(clan.id, asVisitor ? null : session?.playerId ?? null).catch(() => null),
      weekLoot(clan.id, now, 8, true).catch(() => ({ items: [], total: 0 })),
      topPlayerWeek(clan.id, new Date(now), true).catch(() => null),
      clanWeekXp(clan.id).catch(() => null),
    ]);
    if (publicView) {
      // A signed-in visitor still gets the getting-started strip here: arriving straight from a first
      // sign-in (lib/firstLogin) skips the /welcome chooser, so setup is offered on the page they came
      // for, never forced before it. Not in staff's preview: that guide would be their own.
      const arrivalGuide =
        session?.userId != null && !asVisitor
          ? await clansOfPerson(session.playerId ?? null, session.userId)
              .then((mine) => personStartGuide(session.userId, session.playerId ?? null, mine, null))
              .catch(() => null)
          : null;
      // The banner's race: the clan's live weeks and boards, read the way members' home reads them,
      // with no viewer in them.
      const race = activity && activity.live.length > 0
        ? await buildHomeView(clan.id, [])
            .then((v) => liveRace(v.weeklies, v.events.filter((e) => !activity.hiddenBoards.includes(e.id)), null, true))
            .catch(() => null)
        : null;
      return (
        <>
          {/* Structured data on the PUBLIC branch only, which is the branch a crawler ever reaches —
              they arrive signed out, and a `members` clan never renders children at all (the layout
              swaps in ClanPrivate). So this cannot describe a clan that withheld itself. */}
          <JsonLd
            data={clanLd({
              name: publicView.name,
              slug: publicView.slug,
              description:
                (publicView.tagline || publicView.description || '').trim() ||
                `Old School RuneScape clan events and roster for ${publicView.name}.`,
              memberCount: publicView.memberCount,
              discordInvite: publicView.discordInvite,
            })}
          />
          {asVisitor && <PreviewBar home={clanBasePath(clan)} />}
          {clanWrapped}
          <LiveStreams where={{ clanId: clan.id }} place={{ clanId: clan.id, insider: false }} className="mb-4" />
          <PublicClanHome
            guide={arrivalGuide ? <GuidedFlow view={arrivalGuide} className="mb-4" /> : null}
            view={publicView}
            signedIn={!!session?.userId && !asVisitor}
            canReport={!asVisitor && showReportButton({ signedIn: !!session?.userId, staffOfTarget: staffHere })}
            hall={hall ? <ClanHall initial={hall} src="public" compact /> : null}
            activity={activity}
            race={race}
            taking={taking}
            loot={loot}
            top={top}
            week={week}
            now={now}
            streams={<LiveStreams where={{ clanId: clan.id }} place={{ clanId: clan.id, insider: false }} />}
            clips={<ClanRecentClips clanId={clan.id} />}
            boost={boost ? { level: boost.level, recruitingLine: boost.recruitingLine, nameStyle: boost.nameStyle } : null}
            // Visitors see the badge and the wall, never the progress line.
            boosters={
              boost && boost.counted > 0 ? (
                <ClanBoostPanel level={boost.level} counted={boost.counted} platformBoosts={boost.platformCount} progress={null} graceEndsAt={null} wall={boost.wall} member={false} viewer={null} />
              ) : null
            }
          />
        </>
      );
    }
  }

  const [view, hall, boost, boostViewer, rank, points, loot, top, inGame, rsns] = await Promise.all([
    buildHomeView(clan.id, myMemberIds),
    hallPromise,
    boostPromise,
    session?.userId ? boostViewerFor(clan.id, session.userId, session.playerId ?? null).catch(() => null) : Promise.resolve(null),
    // The banner's "you" block: rank on the clan's ladder and clan points (lib/clanHomeData).
    myRankStanding(clan.id, session?.playerId ?? null).catch(() => null),
    myPointsTotal(clan.id, myMemberIds).catch(() => null),
    weekLoot(clan.id, now).catch(() => ({ items: [], total: 0 })),
    topPlayerWeek(clan.id).catch(() => null),
    inGameNow(clan.id, now).catch(() => [] as string[]),
    seatRsns(clan.id, myMemberIds).catch(() => [] as string[]),
  ]);
  // The board events on the page the viewer has a team in (or is signed up to), so the list below
  // puts theirs first and names their team, as the Events page does (lib/viewerEvents: three queries).
  const openEvents = view.events.filter((e) => e.status !== 'past');
  const myBoards = session
    ? await viewerEventEntries(
        { userId: session.userId, playerId: session.playerId ?? null },
        openEvents.map((e) => e.id),
        openEvents.filter((e) => e.status === 'upcoming').map((e) => e.id),
      )
    : new Map<number, ViewerEventEntry>();
  // Where they stand in the weeks they are in (two queries, none when they are in none).
  const myWeeks = await viewerWeeklyStandings(
    { playerId: session?.playerId ?? null },
    session ? view.weeklies.filter((w) => w.mine && w.status !== 'completed').map((w) => w.id) : [],
  );
  const signupOpen = await signupOpenIds(view.events.filter((e) => e.status === 'upcoming').map((e) => e.id)).catch(() => new Set<number>());
  const race = await liveRace(view.weeklies, view.events, { memberIds: myMemberIds, rsns, boards: myBoards }, false).catch(() => null);
  // Same rule as the nav: the shortcut only exists when there's something of theirs behind it.
  const myTeams = session?.userId ? await countLiveTeamInvolvements(session.userId) : 0;
  // The "Getting started" guide strip, until a first proof of theirs has landed.
  const guide = session?.userId ? await memberStartGuide(session.userId, session.playerId ?? null, { insider: true }) : null;

  const onNow = memberOnNow(view, myBoards, myWeeks, signupOpen);
  const finished = memberFinished(view, now).lines;
  const next = memberNextUp(view, signupOpen, myBoards);
  const you = view.you;
  const returnTo = clanBasePath(clan);
  const youBlock = you ? (
    <YouBlock
      title={`${you.rsn}${rank?.rank ? `, ${rank.rank}` : ''}`}
      aside={points != null ? `${points.toLocaleString('en-US')} clan points` : null}
      pct={rank && rank.needs > 0 ? Math.round((rank.met / rank.needs) * 100) : null}
      line={[
        rank?.line ? `${rank.line}.` : null,
        you.activeDays > 0 ? `Played ${you.activeDays} of ${you.daysElapsed} days this week${you.xpThisWeek > 0 ? `, ${shortNumber(you.xpThisWeek)} XP` : ''}.` : 'Nothing tracked this week yet.',
        you.milestones > 0 ? `${you.milestones} milestone${you.milestones === 1 ? '' : 's'}.` : null,
      ]
        .filter(Boolean)
        .join(' ')}
      href={rank ? '#your-rank' : '/profile'}
    />
  ) : session?.userId ? (
    // Signed in and staff here, but no character of theirs on the roster: linking one is the step.
    <YouBlock title="You’re not on this clan’s roster yet" pct={null} line="Link a RuneScape account, or ask a mod to add you as a guest." href={linkCharacterHref('', returnTo, 'clan')} />
  ) : null;

  return (
    <div>
      <HomeBanner
        name={view.clanName}
        slug={clan.slug}
        logoUrl={view.logoUrl}
        bannerUrl={view.bannerUrl}
        bannerPosition={view.bannerPosition}
        boostLevel={boost?.level ?? 0}
        boostNameStyle={boost?.nameStyle}
        stats={[
          { n: view.memberCount.toLocaleString('en-US'), label: view.memberCount === 1 ? 'member' : 'members' },
          ...(inGame.length > 0 ? [{ n: String(inGame.length), label: 'in game now' }] : []),
          ...(view.clanWeek.total > 0 ? [{ n: shortNumber(view.clanWeek.total), label: 'XP this week' }] : []),
          ...(view.competitionsRun > 0 ? [{ n: view.competitionsRun.toLocaleString('en-US'), label: 'competitions run' }] : []),
        ]}
        corner={staffHere ? <SeeAsVisitor home={clanBasePath(clan)} /> : null}
        foot={youBlock}
        side={
          race ? (
            <RacePanel race={race} now={now} more={<ClanLink href={race.href} className="text-gold hover:text-gold-light">Standings</ClanLink>} />
          ) : (
            <OnNowMini items={onNow.filter((i) => i.tone === 'live').map((i) => ({ key: i.key, href: i.href, name: i.name, line: i.you ?? i.sub }))} />
          )
        }
      />
      {clanWrapped}
      {guide && <GuidedFlow view={guide} className="mb-4" />}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <LootGrid items={loot.items} total={loot.total} />
          {(finished.length > 0 || next) && (
            <div className={`grid gap-4 ${finished.length > 0 && next ? 'md:grid-cols-2' : ''}`}>
              <FinishedCard lines={finished.slice(0, 4)} />
              {next && <NextUpCard name={next.name} href={next.href} start={next.start} now={now} line={next.line} action={next.action} />}
            </div>
          )}
          <MemberOnNow items={onNow} />
          {/* Streams and clips keep their own switches (the recording switch gates them inside). */}
          <div className="empty:hidden">
            <LiveStreams where={{ clanId: clan.id }} place={{ clanId: clan.id, insider: true }} />
          </div>
          {/* Votes on what comes next, and a winner's pick (lib/clanPolls). Renders nothing when there are none. */}
          <div className="empty:hidden [&>section]:mb-0!">
            <ClanPolls />
          </div>
          <ClanEvents view={view} />
          {/* The member's own rank progress (lib/rankLadders) and clan points (lib/clanPoints). Each renders nothing when the clan doesn't use it. */}
          <div id="your-rank" className="scroll-mt-20 empty:hidden [&>section]:mb-0!">
            <MyRank />
          </div>
          <div id="clan-points" className="scroll-mt-20 empty:hidden [&>section]:mb-0!">
            <MyPoints />
          </div>
          <div className="empty:hidden">
            <ClanRecentClips clanId={clan.id} />
          </div>
        </div>
        <aside className="flex min-w-0 flex-col gap-4">
          {top && <TopPlayerCard rsn={top.rsn} line={topPlayerLine(top, view)} drop={topDrop(top.rsn, loot.items)} />}
          {/* Who is around (lib/clanHall); without a Discord card, who the plugin says is in game. */}
          {hall ? <ClanHall initial={hall} src="home" compact /> : <InGameChips names={inGame} />}
          <ThisWeekCard days={view.clanWeek.days} total={view.clanWeek.total} deltaPct={view.clanWeek.deltaPct} line={streakLine(view.heat)} />
          <MilestonesCard view={view} />
        </aside>
      </div>
      {boost && (
        <ClanBoostPanel
          level={boost.level}
          counted={boost.counted}
          platformBoosts={boost.platformCount}
          progress={boost.progress}
          graceEndsAt={boost.graceEndsAt}
          wall={boost.wall}
          member={myMemberIds.length > 0}
          viewer={boostViewer}
        />
      )}

      <HomeLinks
        links={[
          { href: '/events', label: 'Competitions' },
          ...(myTeams > 0 ? [{ href: '/team', label: myTeams > 1 ? 'My Teams' : 'My Team' }] : []),
          { href: '/profile', label: 'Your profile', hint: 'Your characters, teams and settings' },
          ...(view.discordInvite ? [{ href: view.discordInvite, label: 'Discord', external: true }] : []),
        ]}
      />
    </div>
  );
}

/** "4.0M XP this week. Won 2 this week." from the week's XP and its finished weeks. */
function topPlayerLine(top: { rsn: string; xp: number }, view: { weeklies: { status: string; endDate: string; top: { rsn: string } | null }[] }): string {
  const since = Date.now() - 7 * 86_400_000;
  const wins = view.weeklies.filter((w) => w.status === 'completed' && w.top?.rsn === top.rsn && (Date.parse(w.endDate.replace(' ', 'T')) || 0) >= since).length;
  return `${shortNumber(top.xp)} XP this week.${wins > 0 ? ` Won ${wins} competition${wins === 1 ? '' : 's'}.` : ''}`;
}

/** Their best drop of the week, as the loot grid has it. */
function topDrop(rsn: string, items: LootItem[]): { itemId: number; text: string } | null {
  const d = items.find((i) => i.rsn === rsn && i.itemId != null);
  if (!d) return null;
  const day = new Date(Date.parse(d.occurredAt)).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return { itemId: d.itemId!, text: `${d.itemName} on ${day}` };
}
