import { formatJoinDate } from '@/lib/clanJoinDate';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import RecordsCard from '@/components/records/RecordsCard';
import { getAccountRecords, type AccountRecord } from '@/lib/records';
import Persona from '@/app/members/[rsn]/Persona';
import ProfileArcade from '@/components/character/arcade/ProfileArcade';
import ProfileHero from '@/components/character/arcade/ProfileHero';
import { accountMetal, caTierIndex, killStepsFor, readPillars, sidesToNextMetal } from '@/lib/accountTiers';
import { bossKillsPerHour } from '@/lib/efficiency';
import ProfileShare from '@/app/p/[rsn]/ProfileShare';
import { accountTypeLabel } from '@/lib/accountType';
import {
  getActivityStandings,
  getCompetitionHistory,
  getPersona,
  ingameJoinDates,
  getUpcomingMilestones,
  getDailySeries,
  listMembers,
  getMilestones,
  getTrackingSince,
  getStandings,
  type AccountProfile,
  type ActivityStanding,
  type CompetitionHistory,
  type MemberProfile,
  type Standing,
} from '@/lib/memberProfile';
import type { ApexCharacter } from '@/lib/apexProfiles';
import { characterList } from '@/lib/apexHome';
import { gameClanForAccount, type CharacterGameClan } from '@/lib/gameClans';
import { buildPlayerShape } from '@/lib/playerShape';
import PlayerShapeRadar from '@/components/PlayerShapeRadar';
import type { ProfileLinkState } from '@/lib/profileLink';
import { bossPagesFor } from '@/lib/clogKillcounts';
import { bossTasksByKey, combatTasks } from '@/lib/combatTasks';
import { BOSSES } from '@/lib/constants';
import { dropsForAccount, momentsForMembers } from '@/lib/momentsStore';
import { tidyProfileMoments } from '@/lib/profileMoments';
import { profileClipIndex, type FeedClip } from '@/lib/clipFeed';
import { linkClipsToMoments, type ClipAnchor } from '@/lib/clipMomentLinks';
import { PROFILE_CLIPS_COUNT_CAP } from '@/lib/clipFeedRules';
import { collapseMomentRuns } from '@/lib/feedRuns';
import { siteReactions } from '@/lib/siteReactions';
import { getCollectionLog } from '@/lib/clogRead';
import { getMemberItems, getMemberProgress } from '@/lib/memberProgressRead';
import AccountProgressCard from '@/components/AccountProgressCard';
import GoalBoardsShelf from '@/components/character/arcade/GoalBoardsShelf';
import H2hCard from '@/components/H2hCard';
import DisplayCase from '@/components/DisplayCase';
import ConnectedAccounts from '@/components/ConnectedAccounts';
import ClanCrest from '@/components/ClanCrest';
import { ProfileAvatar } from '@/components/ProfileMedia';
import { db } from '@/db';
import { accounts, players } from '@/db/schema';
import { eq } from 'drizzle-orm';
import type { verifyUser } from '@/lib/auth';
import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import { SUPPORTER_TIERS, inkForSurface, supporterInk, supporterLooksByName, tenureLabel } from '@/lib/supporter';
import { mediaForCharacter } from '@/lib/profileMedia';
import { displayCaseForPlayer } from '@/lib/displayCase';
import { profileConnectedAccounts } from '@/lib/connectedAccounts';
import { profileSections } from '@/lib/characterProfileRules';
import { streakForAccount } from '@/lib/activityStreaks';
import type { Streak } from '@/lib/activityStreak';
import { clanBasePath, clanPathOf } from '@/lib/clanScopedPaths';


/** Nothing to say without a clan, but the tabs still want the shape. */
const NO_COMPETITIONS: CompetitionHistory = {
  events: [],
  weeklies: [],
  eventWins: 0,
  eventPodiums: 0,
  weeklyWins: 0,
  weeklyPodiums: 0,
  totalPoints: 0,
};
const NO_STANDINGS: { ehp?: Standing | null; ehb?: Standing | null; xp?: Standing | null } = {};

function fmtXp(xp: number): string {
  if (xp >= 1_000_000_000) return `${(xp / 1_000_000_000).toFixed(2)}B`;
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(1)}M`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(0)}K`;
  return Math.round(xp).toLocaleString();
}

/**
 * One number and its clan placing, as a single chip.
 *
 * The placing used to be grey small-print under a card; here it rides with the number, because
 * "277 EHP" means nothing on its own and "#1 of 41" is the whole point of tracking a clan. With no
 * clan behind the page (/p/) the chip is the number alone.
 */
function Placing({ label, value, standing }: { label: string; value: string; standing?: Standing | null }) {
  return (
    <span className="text-xs border border-card-border rounded-full px-3 py-1 bg-brown-dark text-text-muted">
      {label} <span className="text-foreground font-semibold tabular-nums">{value}</span>
      {standing && standing.outOf > 1 && (
        <>
          {' · '}
          <span className="text-gold tabular-nums">#{standing.rank}</span> of {standing.outOf}
        </>
      )}
    </span>
  );
}

/**
 * Where the profile is being shown.
 *
 *   public — /p/<rsn>: the caller has already applied apexCharacter's rule.
 *   clan   — a clan's view of its seat: /c/<clan>/members/<rsn>, and the owner's locker /profile.
 */
export type CharacterProfileContext =
  | { kind: 'public'; character: ApexCharacter; profile: AccountProfile }
  | { kind: 'clan'; clanId: number; seat: MemberProfile };

export interface CharacterProfileProps {
  context: CharacterProfileContext;
  viewer: Awaited<ReturnType<typeof verifyUser>>;
  /** Deep links: ?tab=, ?stat=, ?page=. */
  link: ProfileLinkState;
  /** ?progress= (quests / diaries / combat). */
  progressTab?: string;
  /** The character's name is the page heading, except on /profile, which has its own. */
  nameAs?: 'h1' | 'h2';
  /**
   * 'embedded' — inside the owner's /profile, under their own person card. No banner and no hero
   * band (the card above already is one): a compact character line with the placings and best
   * days, then the rest of the profile. The page's own chips switch characters, so no switcher.
   */
  variant?: 'full' | 'embedded';
}

/**
 * THE character profile — one component for /p/<rsn>, a clan's member page and the owner's locker.
 *
 * Three pages used to render three different subsets of the same character: the clan page had the
 * placings, persona and radar; /p/ had the display case, head-to-head and the owner's pictures; the
 * locker had neither and a member had to find themselves on the roster. Every section is now here,
 * each gated by `profileSections` (lib/characterProfileRules) on where it is shown and who is
 * looking — never wider than the stricter of the old pages showed it.
 *
 * Every query is for ONE character; callers render this for the selected character only.
 */
export default async function CharacterProfile({
  context,
  viewer,
  link,
  progressTab,
  nameAs = 'h1',
  variant = 'full',
}: CharacterProfileProps) {
  const Name = nameAs;
  const embedded = variant === 'embedded';
  const clanCtx = context.kind === 'clan' ? context : null;
  const pubCtx = context.kind === 'public' ? context : null;
  const profile: AccountProfile = clanCtx ? clanCtx.seat : pubCtx!.profile;
  const accountId = profile.accountId;
  // Started now, read after the big batch below: decoration, so a failed read is no chip.
  const streakP = streakForAccount(accountId).catch(() => null);
  // Clips posted to a clan's clips channel (lib/clipFeed): in a clan's view that clan's only, on /p/
  // every clan this viewer may read. Never a personal webhook's. Not in the locker, which has its
  // own card of every clip (app/profile/YourClips). The count, for the Clips tab's label (0 hides it),
  // and each clip's moments, so a Lately row can open the clip of it (lib/clipMomentLinks); the tab
  // fetches its pages when opened. Decoration: a failed read is no tab.
  const NO_CLIPS = { clips: [] as FeedClip[], anchors: new Map<number, ClipAnchor[]>() };
  const clipsP = embedded
    ? Promise.resolve(NO_CLIPS)
    : profileClipIndex(accountId, viewer ? { playerId: viewer.playerId, userId: viewer.userId } : null, { clanId: clanCtx?.clanId }).catch(() => NO_CLIPS);
  const rsn = profile.rsn;
  const viewerPlayerId = viewer?.playerId ?? null;

  // The character behind the page: who owns it (goals are theirs to edit) and whether it is
  // verified; and that person's "show my characters as one person" switch.
  // clan-scope: global -- an OSRS account is one account however many clans roster it.
  const acct = await db.query.accounts.findFirst({
    where: eq(accounts.id, accountId),
    columns: { playerId: true, verifiedAt: true, previousRsns: true },
  });
  const personId = acct?.playerId ?? null;
  // clan-scope: global -- the person's own switches, not a clan's.
  const owner = personId != null
    ? await db.query.players.findFirst({ where: eq(players.id, personId), columns: { banned: true, linkAccountsPublicly: true } })
    : null;
  const viewerOwns = viewerPlayerId != null && personId === viewerPlayerId;
  const show = profileSections({
    context: context.kind,
    viewerOwns,
    signedIn: !!viewer,
    personId,
    owner,
  });

  // Every tab's data in one round trip — every query is small and the tabs then switch instantly.
  //
  // TWO IDS, AND WHICH ONE EACH CALL WANTS IS THE WHOLE POINT. `accountId` is the OSRS character,
  // which is what every stats table is keyed by; `seat.id` is the seat, which is what "their place
  // in THIS clan" is keyed by. Passing the seat to the account-keyed ones drew another member's
  // history on every profile in the app, silently, because both are small integers and the wrong
  // row is always a plausible one.
  //
  // The persona ties an RSN to a Discord identity and names that person's other accounts — in OSRS
  // exactly what people keep private (ironman and PK alts especially) — so it resolves only for a
  // signed-in clan viewer: the clan can see who owns an alt; the open internet can't.
  // Inside this clan (a seat, its staff)? Decides how much of the persona and the history shows.
  const insiderP = clanCtx ? viewerIsClanInsider(clanCtx.clanId).catch(() => false) : Promise.resolve(false);
  const [
    milestones, records, series, collection, progress, questItems, caItems, trackingSince, supporterLooks,
    media, showcase, connected,
    joinedOn, standings, history, persona, activityStandings, moments, roster,
    gameClan, myCharacters,
  ] = await Promise.all([
    getMilestones(accountId, 50),
    getAccountRecords(accountId),
    getDailySeries(accountId, 365),
    getCollectionLog(accountId, rsn, clanCtx?.clanId ?? null),
    getMemberProgress(accountId),
    getMemberItems(accountId, 'quest'),
    getMemberItems(accountId, 'ca'),
    getTrackingSince(accountId),
    // Supporter flair on this character's name only — the person behind it stays out of it.
    supporterLooksByName([rsn]),

    // This character's own banner/avatar where it has one, else the person's (lib/profileMedia).
    show.personMedia ? mediaForCharacter(accountId, personId) : Promise.resolve({ avatar: null, banner: null }),
    // This character's own pins only.
    show.displayCase
      ? displayCaseForPlayer(personId!, { accountId })
      : Promise.resolve([]),
    show.personStreams ? profileConnectedAccounts(personId!, viewerOwns) : Promise.resolve([]),

    // ── What only a clan knows ──
    clanCtx ? ingameJoinDates([clanCtx.seat.id]).then((m) => m.get(clanCtx.seat.id) ?? null) : Promise.resolve(null),
    clanCtx ? getStandings(clanCtx.seat.id) : Promise.resolve(NO_STANDINGS),
    clanCtx ? insiderP.then((insider) => getCompetitionHistory(clanCtx.seat.id, rsn, { insider })) : Promise.resolve(NO_COMPETITIONS),
    // A clanmate sees who plays this (Discord name, the characters seated here); a signed-in visitor
    // from outside sees only what the person published and linked (lib/rosterVisibility).
    clanCtx && show.persona
      ? insiderP.then((insider) => getPersona(clanCtx.seat.id, { insider }))
      : Promise.resolve(null),
    // Standings are a clan's answer — "#3 of 47" says nothing on a page with no clan behind it.
    clanCtx ? getActivityStandings(clanCtx.clanId, rsn) : Promise.resolve({} as Record<string, ActivityStanding>),
    // The drops, pets and combat tasks we watched happen. Keyed by the SEAT: a moment belongs to
    // the clan it happened in, so the platform profile never carries one clan's social content.
    // Back-to-back repeats (a run of deaths) are one line with a count (lib/feedRuns), cut to 20 after.
    // On /p/ only their DROPS come along, from every seat: a drop is the player's own news, already
    // public in game and in their clan's Discord. Deaths, tasks and reactions stay with the clan.
    // One row per drop, one per chest opening, no filler stacks (lib/profileMoments).
    clanCtx
      ? momentsForMembers([clanCtx.seat.id], 120).then((rows) => collapseMomentRuns(tidyProfileMoments(rows)).slice(0, 20))
      : dropsForAccount(accountId, 80).then((rows) => collapseMomentRuns(tidyProfileMoments(rows)).slice(0, 20)),
    // Everyone's totals, for the shape's percentiles — one query for the whole roster.
    clanCtx ? listMembers(clanCtx.clanId) : Promise.resolve([]),

    // ── What only the apex says ──
    pubCtx ? gameClanForAccount(accountId) : Promise.resolve(null),
    // The owner's other characters, so a person with three accounts can move between them. Only
    // ever the viewer's OWN list — it says these accounts are one person.
    show.publicSwitcher && !embedded ? characterList(viewerPlayerId) : Promise.resolve([]),
  ]);
  const [streak, clipIndex] = await Promise.all([streakP, clipsP]);
  const clips = clipIndex.clips.length;
  const clipById = new Map(clipIndex.clips.map((c) => [c.id, c]));
  const clipLinks = Object.fromEntries(
    Object.entries(linkClipsToMoments(moments, [...clipIndex.anchors].map(([id, anchors]) => ({ id, anchors })))).flatMap(([m, c]) => {
      const clip = clipById.get(c);
      return clip ? [[m, clip] as const] : [];
    }),
  );

  // In a clan, its drops / pets / deaths in "Lately" take the clan feed's reactions (lib/siteReactions).
  const reactions = clanCtx ? await siteReactions(moments, { clanId: clanCtx.clanId }, viewer?.userId ?? null).catch(() => undefined) : undefined;
  const upcoming = getUpcomingMilestones(profile);
  const shape = clanCtx
    ? buildPlayerShape({
        members: roster.map((m) => ({
          id: m.id,
          // The directory hands these back already divided out of milli — the shape only cares
          // about the ordering, so whichever unit they arrive in is the unit the percentile is taken in.
          ehpMilli: m.ehp ?? 0,
          ehbMilli: m.ehb ?? 0,
          overallXp: m.overallXp ?? 0,
        })),
        standings: activityStandings,
        memberId: clanCtx.seat.id,
      })
    : null;

  const character = pubCtx?.character ?? null;
  // The same clan as their Anvil seat: the rank title joins that chip instead of a second one.
  const seatIsGameClan = !!gameClan && !!character?.clan && gameClan.anvilClan?.slug === character.clan.slug;
  const clanJoinedOn = character?.clan?.joinedOn ?? (seatIsGameClan ? gameClan?.joinedOn ?? null : null);

  const eff = profile.efficiency;
  // Summed from the skill rows: `skills` carries the real skills only, so looking for an 'overall'
  // row found nothing and the chip read 0 XP.
  const skillXp = profile.skills.reduce((sum, s) => sum + (s.key === 'overall' ? 0 : s.xp), 0);
  const totalXp = skillXp > 0 ? skillXp : character?.overallXp ?? 0;
  const seat = clanCtx?.seat ?? null;

  // Their Supporter standing, worn on the hero: the tier's (or their own chosen) colours and how long.
  const look = supporterLooks[rsn];
  const supporter = look?.tier
    ? (() => {
        const ink = inkForSurface(supporterInk(look.tier, look.style), 'dark');
        return {
          tier: SUPPORTER_TIERS[look.tier].name,
          since: look.tenure && look.tenure.months > 0 ? tenureLabel(look.tenure.months) : null,
          colors: ink.grad && ink.grad.length > 1 ? ink.grad : [ink.color, ink.color],
          moving: !!ink.move,
        };
      })()
    : null;

  const nameNode = (
    <SupporterName name={rsn} tier={supporterLooks[rsn]?.tier} style={supporterLooks[rsn]?.style} tenure={supporterLooks[rsn]?.tenure} />
  );
  const tags = (
    <>
        {acct?.verifiedAt && (
          <span className="rounded-md border border-accent-green/35 bg-accent-green/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-accent-green-light">
            Verified
          </span>
        )}
        {show.clanSections && accountTypeLabel(profile.accountType) && profile.accountType !== 'normal' && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-brown-light text-foreground/80">
            {accountTypeLabel(profile.accountType)}
          </span>
        )}
        {seat?.isGuest && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-text-muted/15 text-text-muted">guest</span>
        )}
        {seat?.rank && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-gold/15 text-gold capitalize">{seat.rank}</span>
        )}
        {seat?.leftAt && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300">left the clan</span>
        )}
        {joinedOn && (
          <span
            className="text-[11px] px-2 py-0.5 rounded-full bg-brown-light text-foreground/80"
            title="When this character joined the clan in game"
          >
            In the clan since {formatJoinDate(joinedOn, true)}
          </span>
        )}
    </>
  );
  const clanLine = (
    <>
      {/* The apex's answer to "which clan?" — the listed clan they are a member of, the
          in-game clan the plugin reported, and the person, when they chose to be shown as one. */}
      {show.platformHeader && character && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-text-muted">
          {character.clan && (
            <ClanLink href={clanBasePath(character.clan)} className="flex min-w-0 items-center gap-2 transition-colors hover:text-gold">
              <ClanCrest name={character.clan.name} logoUrl={character.clan.logoUrl} size={18} />
              {/* One inline run, so a narrow screen wraps it as a line, not as columns. */}
              <span className="min-w-0">
                {character.clan.name}
                {seatIsGameClan && gameClan?.title && <span className="whitespace-nowrap text-text-dim">, {gameClan.title}</span>}
                {/* The roster sync's date, else the one the player's own plugin reported. */}
                {clanJoinedOn && <span className="whitespace-nowrap text-text-dim">, since {formatJoinDate(clanJoinedOn)}</span>}
              </span>
            </ClanLink>
          )}
          {gameClan && !seatIsGameClan && <GameClanChip clan={gameClan} />}
          {character.clan ? (
            // The same character, seen by its clan: standings, competition history, moments.
            <ClanLink
              href={clanPathOf(character.clan, `/members/${encodeURIComponent(rsn)}`)}
              className="text-gold hover:underline"
            >
              Clan profile →
            </ClanLink>
          ) : gameClan ? null : (
            <span className="text-text-dim">No clan</span>
          )}
          {/* Only present when its owner turned linking on, and named by another of their
              RSNs — never by anything from Discord (apexCharacter). */}
          {character.owner && (
            <span>
              also plays{' '}
              <ClanLink href={`/u/${character.owner.playerId}`} className="text-gold hover:underline">
                {character.owner.label}
              </ClanLink>
            </span>
          )}
        </div>
      )}

    </>
  );

  // The character's identity, shared by the full hero band and the embedded line.
  const identity = (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Name className="text-2xl font-bold text-gold break-words">{nameNode}</Name>
        {tags}
      </div>

      {clanLine}

      <p className="text-xs text-text-muted mt-1">
        {profile.statsAt
          ? `Stats as at ${new Date(profile.statsAt).toLocaleString()}`
          : 'Stats from the last hiscores sweep'}
        {trackingSince && (
          <>
            {' · '}
            <span title="History before this day was never recorded">
              Tracked since {new Date(`${trackingSince}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          </>
        )}
        {show.clanSections && (
          <>
            {' · '}
            {/* The same character on the platform — the two pages used to have no way between them. */}
            <ClanLink href={`/p/${encodeURIComponent(rsn)}`} className="text-gold hover:underline">
              Public profile ↗
            </ClanLink>
          </>
        )}
        {' · '}
        {/* Their year and finished months as shareable cards (app/p/[rsn]/wrapped). */}
        <ClanLink href={`/p/${encodeURIComponent(rsn)}/wrapped`} className="text-gold hover:underline">
          Wrapped
        </ClanLink>
        {' · '}
        {/* Side by side with somebody else — the compare page asks for the other name. */}
        <ClanLink href={`/compare?a=${encodeURIComponent(rsn)}`} className="text-gold hover:underline">
          Compare ↗
        </ClanLink>
        {/* Someone else's character: buy them Supporter. Quiet, last, never a pitch on your own page. */}
        {!show.ownerControls && (
          <>
            {' · '}
            <ClanLink href={`/supporter/gift?to=${encodeURIComponent(rsn)}`} className="text-text-muted hover:text-gold">
              Gift Supporter
            </ClanLink>
          </>
        )}
      </p>

      {(eff || totalXp > 0 || embedded) && (
        <div className="flex flex-wrap gap-2 mt-3">
          {eff && <Placing label="Hours played" value={eff.ehp.toFixed(1)} standing={standings.ehp} />}
          {eff && <Placing label="Hours bossed" value={eff.ehb.toFixed(1)} standing={standings.ehb} />}
          <Placing label="XP" value={fmtXp(totalXp)} standing={standings.xp} />
          {streak && streak.best > 0 && <StreakChip streak={streak} />}
          {eff && (
            <span className="text-xs border border-card-border rounded-full px-3 py-1 bg-brown-dark text-text-muted">
              {eff.ttm >= 1 ? (
                <>
                  <span className="text-gold font-semibold tabular-nums">{Math.round(eff.ttm).toLocaleString()}h</span> to max
                </>
              ) : (
                <span className="text-gold font-semibold">maxed</span>
              )}
            </span>
          )}
          {embedded && <EmbeddedFacts profile={profile} records={records} />}
        </div>
      )}
    </>
  );

  // The account's metal and its five sides (lib/accountTiers).
  const pillars = readPillars({
    totalLevel: profile.totalLevel,
    ehb: eff?.ehb ?? 0,
    logSlots: collection.synced?.obtained ?? 0,
    caTier: caTierIndex(progress.caTiers),
    logValue: collection.totalValue,
  });
  const metal = accountMetal(pillars);
  const pastNames = parsePastNames(acct?.previousRsns ?? null, rsn);

  const btn = 'inline-flex h-9 items-center rounded-lg border border-white/10 bg-black/35 px-3 text-xs font-semibold text-foreground/90 backdrop-blur-sm transition-colors hover:border-gold/60 hover:text-gold';
  const actions = (
    <>
      <ClanLink href={`/p/${encodeURIComponent(rsn)}/wrapped`} className={btn}>Wrapped</ClanLink>
      <ClanLink href={`/compare?a=${encodeURIComponent(rsn)}`} className={btn}>Compare</ClanLink>
      {show.clanSections && (
        <ClanLink href={`/p/${encodeURIComponent(rsn)}`} className={btn}>Public profile</ClanLink>
      )}
      {show.ownerControls ? (
        <ClanLink href={`/settings/characters/${accountId}`} className={btn} aria-label={`Settings for ${rsn}`}>Settings</ClanLink>
      ) : (
        <ClanLink href={`/supporter/gift?to=${encodeURIComponent(rsn)}`} className={btn}>Gift Supporter</ClanLink>
      )}
      {eff && standings.ehp && standings.ehp.outOf > 1 && (
        <span className="inline-flex h-9 items-center rounded-lg border border-gold/30 bg-gold/10 px-3 text-xs font-semibold text-gold">
          #{standings.ehp.rank} of {standings.ehp.outOf} in the clan
        </span>
      )}
    </>
  );
  const statsLine = (
    <>
      {profile.statsAt ? `Stats as at ${new Date(profile.statsAt).toLocaleString()}` : 'Stats from the last hiscores sweep'}
      {trackingSince && `. Tracked since ${new Date(`${trackingSince}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`}
      {eff && `. ${eff.ehp.toFixed(0)} efficient hours played, ${fmtXp(totalXp)} XP${eff.ttm >= 1 ? `, ${Math.round(eff.ttm).toLocaleString()}h to max` : ', maxed'}.`}
    </>
  );
  const switcher =
    myCharacters.length > 1 ? (
      <nav aria-label="Your characters" className="mt-4 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] uppercase tracking-[0.12em] text-text-dim">Your characters</span>
        {myCharacters
          .slice()
          .sort((a, b) => a.rsn.localeCompare(b.rsn))
          .map((c) =>
            c.id === accountId ? (
              <span key={c.id} aria-current="page" className="rounded-full border border-gold/50 bg-gold/10 px-2.5 py-0.5 text-xs text-gold">
                {c.rsn}
              </span>
            ) : (
              <ClanLink
                key={c.id}
                href={`/p/${encodeURIComponent(c.rsn)}`}
                className="rounded-full border border-card-border bg-black/30 px-2.5 py-0.5 text-xs text-text-muted transition-colors hover:border-gold/40 hover:text-foreground"
              >
                {c.rsn}
              </ClanLink>
            ),
          )}
      </nav>
    ) : null;

  return (
    <>
      {embedded ? (
        // Inside /profile: the person card above is the hero, so this is one compact line — who the
        // character is, where it places, its best stretches — and no banner.
        <div className="mt-6 mb-6 border-b border-card-border pb-5">{identity}</div>
      ) : (
        <ProfileHero
          banner={media.banner}
          supporter={supporter}
          avatar={media.avatar ? <ProfileAvatar avatar={media.avatar} size={92} eager className="rounded-none" /> : null}
          combatLevel={profile.combatLevel}
          name={
            <Name className="text-3xl font-black tracking-tight text-gold break-words sm:text-4xl">{nameNode}</Name>
          }
          tags={tags}
          pastNames={pastNames}
          clanLine={clanLine}
          actions={actions}
          switcher={switcher}
          metal={metal}
          nextMetal={sidesToNextMetal(pillars)}
          pillars={pillars}
          logTotal={collection.synced?.total ?? 0}
          caPoints={progress.caPoints}
          streak={streak && streak.best > 0 ? { weeks: streak.weeks, best: streak.best } : null}
          statsLine={statsLine}
        />
      )}

      {/* The owner's streams and their Supporter display case. */}
      <ConnectedAccounts links={connected} className="-mt-3 mb-6" />
      <DisplayCase entries={showcase} showRsn={false} className="mb-6" />

      {/* One human, several accounts. Null for a single linked account, and for a signed-out visitor. */}
      {/* Not on the owner's own /profile: the characters above already list them all, with switching. */}
      {persona && seat && !embedded && <Persona persona={persona} currentMemberId={seat.id} />}

      {/* What kind of account this is, against the clan, before the tabs break it into numbers. */}
      {shape && !shape.empty && (
        <div className="mb-6">
          <PlayerShapeRadar shape={shape} rsn={rsn} />
        </div>
      )}

      {/* The tabs render with or without a hiscores snapshot: gating them hid everything the plugin
          pushes on its own (collection log, quests, combat achievements, records). */}
      {!profile.statsAt && profile.skills.length === 0 && (
        <div className="mb-5 rounded-xl border border-dashed border-card-border px-5 py-4 text-center text-sm text-text-muted">
          No stats yet for this character. They appear within minutes of playing with the Anvil plugin running,
          or once we next check the OSRS Hiscores.
        </div>
      )}

      <ProfileArcade
        // Each boss's rungs from its main-game kill rate: everyone climbs the same ladder per boss.
        killSteps={Object.fromEntries(profile.bosses.filter((b) => b.kc > 0).map((b) => [b.key, killStepsFor(bossKillsPerHour(b.key))]))}
        // A same-profile display-case link changes only the query. Keying its destination remounts
        // the tab state so the requested collection page opens instead of preserving a stale tab.
        key={`${progressTab && !link.tab ? 'collection' : link.tab ?? 'stats'}:${link.page ?? ''}`}
        records={records.length > 0 ? <RecordsCard accountId={accountId} /> : null}
        // Head-to-head (lib/h2h): this character's public record and a Challenge button.
        h2h={<H2hCard accountId={accountId} rsn={rsn} viewerPlayerId={viewerPlayerId} />}
        // Goals boards (lib/goalBoards): simple goals live on the character's "My goals" board too.
        goals={<GoalBoardsShelf accountId={accountId} owner={!!show.ownerControls} />}
        bossPages={bossPagesFor(profile.bosses)}
        bossTasks={caItems ? bossTasksByKey(combatTasks(caItems.items), BOSSES.filter((b) => profile.bosses.some((p) => p.key === b.key && p.kc > 0))) : undefined}
        clips={{ count: clips, capped: clips >= PROFILE_CLIPS_COUNT_CAP, accountId, clanId: clanCtx?.clanId }}
        initial={progressTab && !link.tab ? { ...link, tab: 'collection' } : link}
        profile={profile}
        series={series}
        milestones={milestones}
        history={history}
        upcoming={upcoming}
        collection={collection}
        moments={moments}
        clipLinks={clipLinks}
        reactions={reactions}
        streak={streak ? { weeks: streak.weeks, best: streak.best, history: streak.history } : null}
        accountProgress={
          <AccountProgressCard summary={progress} quests={questItems} combat={caItems} initialTab={progressTab} />
        }
      />

      {/* /p/ only: the owner's share link. */}
      {character && show.ownerControls && <ProfileShare rsn={rsn} />}
    </>
  );
}

/** The character's earlier names, newest first, without its current one. */
function parsePastNames(raw: string | null, current: string): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const now = current.trim().toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const n of list.map(String).reverse()) {
      const key = n.trim().toLowerCase();
      if (!key || key === now || seen.has(key)) continue;
      seen.add(key);
      out.push(n.trim());
    }
    return out;
  } catch {
    return [];
  }
}

const BEST_LABEL: Record<string, string> = { day: 'Best day', week: 'Best week', month: 'Best month' };

/**
 * The embedded line's extra chips: combat and total level (the hero's shield and dial), and the
 * best XP day / week / month — the numbers /profile's old "Personal bests" card carried.
 */
function EmbeddedFacts({ profile, records }: { profile: AccountProfile; records: AccountRecord[] }) {
  const chip = 'text-xs border border-card-border rounded-full px-3 py-1 bg-brown-dark text-text-muted';
  return (
    <>
      {profile.combatLevel != null && (
        <span className={chip}>
          Combat <span className="text-foreground font-semibold tabular-nums">{profile.combatLevel}</span>
        </span>
      )}
      {profile.totalLevel > 0 && (
        <span className={chip}>
          Total <span className="text-foreground font-semibold tabular-nums">{profile.totalLevel.toLocaleString()}</span>
        </span>
      )}
      {(['day', 'week', 'month'] as const).map((period) => {
        const r = records.find((x) => x.period === period && x.metric === 'overall');
        if (!r) return null;
        return (
          <span key={period} className={chip} title={`Ending ${r.endedAt.slice(0, 10)}`}>
            {BEST_LABEL[period]} <span className="text-gold font-semibold tabular-nums">{fmtXp(r.value)}</span> XP
          </span>
        );
      })}
    </>
  );
}

/**
 * The in-game clan, when it is not the Anvil clan already shown: its Anvil page when it has a listed
 * one, else its ghost page — or plain text for an Anvil clan that keeps itself off public pages.
 */
function GameClanChip({ clan }: { clan: CharacterGameClan }) {
  const body = (
    <>
      {!clan.anvilClanUnlisted && (
        <ClanCrest name={clan.anvilClan?.name ?? clan.name} logoUrl={clan.anvilClan?.logoUrl ?? null} size={18} />
      )}
      <span className="min-w-0">
        {clan.name}
        {clan.title && <span className="whitespace-nowrap text-text-dim">, {clan.title}</span>}
        {clan.joinedOn && <span className="whitespace-nowrap text-text-dim">, since {formatJoinDate(clan.joinedOn)}</span>}
      </span>
    </>
  );
  if (clan.anvilClanUnlisted) return <span className="flex items-center gap-2">{body}</span>;
  return (
    <ClanLink
      // anvilClan comes from the in-game clan's key, so it is always a clan, never a space.
      href={clan.anvilClan ? `/c/${clan.anvilClan.slug}` : `/clans/g/${encodeURIComponent(clan.key)}`}
      className="flex items-center gap-2 transition-colors hover:text-gold"
      title={clan.joinedOn ? `In-game clan · joined ${clan.joinedOn}` : 'In-game clan'}
    >
      {body}
    </ClanLink>
  );
}

/** The weekly activity streak (lib/activityStreak) as one chip, its last 12 weeks in the hover. */
function StreakChip({ streak }: { streak: Streak }) {
  const recent = streak.history.slice(-12);
  const label = streak.weeks > 0 ? `${streak.weeks}-week streak` : 'No streak this week';
  const detail = streak.safe ? 'this week counts' : `${streak.thisWeek} of ${streak.needed} days this week`;
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border border-card-border bg-brown-dark px-3 py-1 text-xs text-text-muted"
      title={`Weeks with ${streak.needed}+ active days, in a row · ${detail}${streak.restBanked ? ' · rest week banked' : ''}`}
    >
      <span className={`whitespace-nowrap font-semibold tabular-nums ${streak.weeks > 0 ? 'text-[#ff8a3d]' : ''}`}>{label}</span>
      <span className="flex gap-[2px]" aria-hidden>
        {recent.map((m, i) => (
          <i key={i} className={`block h-2.5 w-1.5 rounded-[1px] ${m === 'active' ? 'bg-[#ff8a3d]' : m === 'rest' ? 'bg-[#7ae0ff]' : 'bg-card-border'}`} />
        ))}
      </span>
      <span className="whitespace-nowrap">best {streak.best}</span>
    </span>
  );
}
