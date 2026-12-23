import { notPractice } from '@/lib/practiceScope';
import { raceGraph, teamRoute } from '@/lib/raceRoutes';
import { eventRaceOpts, loadRacePicks } from '@/lib/raceRoutePicks';
import { db } from '@/db';
import { clans, events, teams, eventParticipants, clanRoster, eventSignups, signupFees, eventStartProofs, teamStaff, tiles, completions } from '@/db/schema';
import { and, eq, inArray, isNull, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { notGoalsEvent } from '@/lib/friendEventsSql';

// The clan a board belongs to, named on every card so a team from another clan is legible as one —
// and so its link can cross to the right address rather than resolving against the page's prefix.
const hostClan = alias(clans, 'host_clan');
// A co-host's team (teams.clan_id) is played from the CO-HOST's own address (lib/eventScope
// `requireEventForParticipantPage`), so its card links there — LEFT joined, a host team has none.
const teamClan = alias(clans, 'team_clan');
// Spelled with sql.raw: inside .select() Drizzle renders `${alias.col}` BARE, and both aliases have
// a `slug` — Postgres would refuse the ambiguity.
const HOME_CLAN_SLUG = sql<string>`coalesce(${sql.raw('"team_clan"."slug"')}, ${sql.raw('"host_clan"."slug"')})`;
const HOME_CLAN_KIND = sql<string>`coalesce(${sql.raw('"team_clan"."kind"')}, ${sql.raw('"host_clan"."kind"')})`;
const HOME_CLAN_NAME = sql<string>`coalesce(${sql.raw('"team_clan"."name"')}, ${sql.raw('"host_clan"."name"')})`;
import { redirect } from 'next/navigation';
import LocalTime from '@/components/LocalTime';
import { verifyUser } from '@/lib/auth';
import { isTileRaceFormat } from '@/lib/utils';
import { parseEventRules } from '@/lib/eventRules';
import { startProofState } from '@/lib/startProof';
import StartProofCard from '@/components/StartProofCard';
import ClanLink from '@/components/ClanLink';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { teamPath } from '@/lib/teamPath';
import { clanHref } from '@/lib/clanPath';

export const dynamic = 'force-dynamic';

interface Involvement {
  teamId: number;
  teamName: string;
  teamColor: string;
  eventId: number;
  eventName: string;
  /** The clan whose board this is — named on the card, and the address its link crosses to. */
  clanSlug: string;
  clanKind: string;
  clanName: string;
  format: string;
  startDate: string | null;
  endDate: string | null;
  forceEndedAt: string | null;
  isCaptain: boolean;
  isPlayer: boolean;
  isStaff: boolean;
}

const FEE_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Fee due', cls: 'bg-yellow-500/15 text-yellow-300' },
  reported: { label: 'Payment reported', cls: 'bg-blue-500/15 text-blue-400' },
  collected: { label: 'Collected', cls: 'bg-blue-500/15 text-blue-400' },
  confirmed: { label: 'Paid', cls: 'bg-accent-green/15 text-accent-green-light' },
  disputed: { label: 'Disputed', cls: 'bg-red-500/15 text-red-400' },
  // The board ended with this one never paid, and the host wrote it off. Says so plainly rather
  // than leaving a "Fee due" nag on an event that's been over for months.
  closed: { label: 'Closed', cls: 'bg-text-muted/15 text-text-muted' },
};

export default async function MyTeamsHubPage() {
  const user = await verifyUser();
  if (!user) redirect(`/login?return=${encodeURIComponent(await clanHref('/team'))}`);

  // WHICH EVENTS THIS PAGE MAY SHOW.
  //
  // The person is the subject — their seats span clans by design — but the page renders under ONE
  // clan's host and wears that clan's nav, so "my teams" has to mean "my teams here". Without this
  // EVERY CLAN, because a team is the PERSON's — like their characters and their profile, and
  // unlike anything on a clan's own pages.
  //
  // It used to filter to the clan in the URL, which produced three complaints at once: the header
  // badge counted teams the page then refused to list (the count was never filtered), a team in
  // another clan rendered through ClanLink and so got a link under the WRONG clan's prefix, and the
  // filtering itself was arguing with the model. The honest page is every live involvement with its
  // clan named on the card and a link that crosses to it. Nothing is disclosed by that: these are
  // the reader's own teams, on a page only they can open.
  // My roster identities → my drafted player rows → teams I play on.
  // clan-scope: this clan -- identities are the person's (they span clans), events are filtered to here.
  const myMembers = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.playerId, user.playerId), isNull(clanRoster.leftAt)));
  const memberIds = myMembers.map((m) => m.id);

  // Kept aside from the team-card fold: the starting-shot card needs the ENROLMENT (player row),
  // not the team, and a captain who isn't playing owes nothing.
  let myPlayerRows: {
    playerId: number;
    playerName: string;
    rules: string | null;
    startProofLocation: string | null;
    startProofDrawnAt: string | null;
    startProofX: number | null;
    startProofY: number | null;
    startProofRadius: number | null;
    eventId: number;
    eventName: string;
    endDate: string | null;
    forceEndedAt: string | null;
  }[] = [];

  const involvements = new Map<number, Involvement>();
  const add = (row: Omit<Involvement, 'isCaptain' | 'isPlayer' | 'isStaff'>, role: 'captain' | 'player' | 'staff') => {
    const existing = involvements.get(row.teamId);
    if (existing) {
      if (role === 'captain') existing.isCaptain = true;
      else if (role === 'staff') existing.isStaff = true;
      else existing.isPlayer = true;
    } else {
      involvements.set(row.teamId, {
        ...row,
        isCaptain: role === 'captain',
        isPlayer: role === 'player',
        isStaff: role === 'staff',
      });
    }
  };

  if (memberIds.length > 0) {
    // clan-scope: global -- a person's own teams span clans; each row carries the clan it belongs to.
    const playerRows = await db
      .select({
        playerId: eventParticipants.id,
        playerName: eventParticipants.name,
        rules: events.rules,
        startProofLocation: events.startProofLocation,
        startProofDrawnAt: events.startProofDrawnAt,
        startProofX: events.startProofX,
        startProofY: events.startProofY,
        startProofRadius: events.startProofRadius,
        teamId: teams.id,
        teamName: teams.name,
        teamColor: teams.color,
        eventId: events.id,
        eventName: events.name,
        format: events.format,
        clanSlug: HOME_CLAN_SLUG,
        clanKind: HOME_CLAN_KIND,
        clanName: HOME_CLAN_NAME,
        startDate: events.startDate,
        endDate: events.endDate,
        forceEndedAt: events.forceEndedAt,
      })
      .from(eventParticipants)
      .innerJoin(teams, eq(eventParticipants.teamId, teams.id))
      .innerJoin(events, eq(eventParticipants.eventId, events.id))
      .innerJoin(hostClan, eq(hostClan.id, events.clanId))
      .leftJoin(teamClan, eq(teamClan.id, teams.clanId))
      .where(and(inArray(eventParticipants.clanMemberId, memberIds), isNotNull(eventParticipants.teamId), notPractice(), notGoalsEvent(events.clanId)));
    for (const r of playerRows) add(r, 'player');
    myPlayerRows = playerRows;
  }

  // clan-scope: global -- a person's own teams span clans; each row carries the clan it belongs to.
  const captainRows = await db
    .select({
      teamId: teams.id,
      teamName: teams.name,
      teamColor: teams.color,
      eventId: events.id,
      eventName: events.name,
      format: events.format,
      clanSlug: HOME_CLAN_SLUG,
      clanKind: HOME_CLAN_KIND,
      clanName: HOME_CLAN_NAME,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
    })
    .from(teams)
    .innerJoin(events, eq(teams.eventId, events.id))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .leftJoin(teamClan, eq(teamClan.id, teams.clanId))
    .where(and(eq(teams.captainUserId, user.userId), notGoalsEvent(events.clanId)));
  for (const r of captainRows) add(r, 'captain');

  // Teams this user was given a staff seat on — typically a moderator from the other clan in a
  // clan-v-clan, who neither captains nor plays but has to run their own half.
  // clan-scope: global -- a person's own teams span clans; each row carries the clan it belongs to.
  const staffRows = await db
    .select({
      teamId: teams.id,
      teamName: teams.name,
      teamColor: teams.color,
      eventId: events.id,
      eventName: events.name,
      format: events.format,
      clanSlug: HOME_CLAN_SLUG,
      clanKind: HOME_CLAN_KIND,
      clanName: HOME_CLAN_NAME,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
    })
    .from(teamStaff)
    .innerJoin(teams, eq(teamStaff.teamId, teams.id))
    .innerJoin(events, eq(teams.eventId, events.id))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .leftJoin(teamClan, eq(teamClan.id, teams.clanId))
    .where(and(eq(teamStaff.userId, user.userId), notGoalsEvent(events.clanId)));
  for (const r of staffRows) add(r, 'staff');

  const now = new Date().toISOString();
  const all = [...involvements.values()];
  // Only worth naming when there is more than one to tell apart; on a single-clan reader every card
  // would otherwise carry the same word.
  const manyClans = new Set(all.map((i) => i.clanSlug)).size > 1;
  const isPast = (i: Involvement) => !!i.forceEndedAt || (!!i.endDate && i.endDate < now);
  const activeTeams = all.filter((i) => !isPast(i));
  const pastTeams = all.filter(isPast);

  // "N of M tiles done" on each live card. Top-level tiles only (a combo's parts are not tiles of
  // their own) and not on a tile race, whose board hides what is ahead of the team.
  const progress = new Map<number, { done: number; total: number; unit?: 'steps' }>();
  const progressTeams = activeTeams.filter((i) => !isTileRaceFormat(i.format));
  if (progressTeams.length > 0) {
    const eventIds = [...new Set(progressTeams.map((i) => i.eventId))];
    const teamIds = progressTeams.map((i) => i.teamId);
    // clan-scope: global -- ids come from this person's own involvements above.
    const [totals, dones] = await Promise.all([
      db
        .select({ eventId: tiles.eventId, n: sql<number>`count(*)::int` })
        .from(tiles)
        .where(and(inArray(tiles.eventId, eventIds), isNull(tiles.parentTileId)))
        .groupBy(tiles.eventId),
      db
        .select({ teamId: completions.teamId, n: sql<number>`count(*)::int` })
        .from(completions)
        .innerJoin(tiles, eq(tiles.id, completions.tileId))
        .where(and(inArray(completions.teamId, teamIds), isNull(tiles.parentTileId)))
        .groupBy(completions.teamId),
    ]);
    const totalByEvent = new Map(totals.map((t) => [t.eventId, t.n]));
    const doneByTeam = new Map(dones.map((d) => [d.teamId, d.n]));
    for (const i of progressTeams) {
      const total = totalByEvent.get(i.eventId) ?? 0;
      if (total > 0) progress.set(i.teamId, { done: Math.min(doneByTeam.get(i.teamId) ?? 0, total), total });
    }
  }
  // A tile race counts STEPS along the team's road, not tiles: the board has several tiles at a
  // fork and the team only ever takes one of them. Steps done says how far they are without
  // showing what is ahead. (This card used to be the only live one with no progress at all.)
  for (const i of activeTeams.filter((t) => isTileRaceFormat(t.format))) {
    // clan-scope: global -- ids come from this person's own involvements above.
    const [board, done, [ev]] = await Promise.all([
      db.select().from(tiles).where(and(eq(tiles.eventId, i.eventId), isNull(tiles.parentTileId))),
      db.select({ tileId: completions.tileId }).from(completions).where(eq(completions.teamId, i.teamId)),
      db.select({ format: events.format, rules: events.rules }).from(events).where(eq(events.id, i.eventId)).limit(1),
    ]);
    if (!ev) continue;
    const graph = raceGraph(board);
    const steps = graph.lastStep + 1;
    if (steps > 0) {
      const route = teamRoute(graph, done.map((d) => d.tileId), await loadRacePicks(ev, i.teamId), eventRaceOpts(ev));
      progress.set(i.teamId, { done: Math.min(route.stepsDone, steps), total: steps, unit: 'steps' });
    }
  }

  // My sign-ups + fee status (the pre-draft stage of the same journey).
  // clan-scope: global -- a person's own teams span clans; each row carries the clan it belongs to.
  const signupRows = await db
    .select({
      signupId: eventSignups.id,
      status: eventSignups.status,
      eventId: events.id,
      eventName: events.name,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
      feeStatus: signupFees.status,
      feeAmount: signupFees.amount,
      clanSlug: hostClan.slug,
      clanName: hostClan.name,
    })
    .from(eventSignups)
    .innerJoin(events, eq(eventSignups.eventId, events.id))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .leftJoin(signupFees, eq(signupFees.signupId, eventSignups.id))
    .where(eq(eventSignups.userId, user.userId));
  // Only surface sign-ups still worth acting on. Drop ended events, and — once an event has
  // started — drop fully-resolved sign-ups (approved, with the fee collected/confirmed or no fee),
  // since the "Sign-ups & fees" card is just clutter at that point.
  const activeSignups = signupRows.filter((s) => {
    if (s.forceEndedAt || (s.endDate && s.endDate < now)) return false;
    const started = s.startDate != null && s.startDate <= now;
    const feeResolved =
      !s.feeStatus || s.feeStatus === 'collected' || s.feeStatus === 'confirmed' || s.feeStatus === 'closed';
    if (started && s.status === 'approved' && feeResolved) return false;
    return true;
  });

  // STARTING SHOT (lib/startProof) — the one thing on this page that's genuinely time-critical, so
  // it sits above everything else. Only live enrolments on an event that has drawn, and only until
  // the shot is accepted.
  const liveEnrolments = myPlayerRows.filter(
    (r) => !r.forceEndedAt && (!r.endDate || r.endDate >= now) && r.startProofDrawnAt,
  );
  const startProofCards: {
    key: string;
    eventId: number;
    eventName: string;
    playerId: number;
    rsn: string;
    location: string;
    spot: { x: number; y: number; radius: number } | null;
    maxSessionMinutes: number;
    keyword: string;
    status: 'pending' | 'rejected' | null;
    reviewNote: string | null;
  }[] = [];
  if (liveEnrolments.length > 0) {
    const proofRows = await db
      .select()
      .from(eventStartProofs)
      .where(inArray(eventStartProofs.playerId, liveEnrolments.map((r) => r.playerId)));
    const byPlayer = new Map(proofRows.map((p) => [p.playerId, p]));
    for (const r of liveEnrolments) {
      const cfg = parseEventRules(r.rules).startProof;
      if (!cfg) continue;
      const proof = byPlayer.get(r.playerId);
      if (proof?.status === 'accepted') continue; // settled — nothing to nag about
      const state = startProofState({
        cfg,
        event: {
          id: r.eventId,
          startProofLocation: r.startProofLocation,
          startProofDrawnAt: r.startProofDrawnAt,
          startProofX: r.startProofX,
          startProofY: r.startProofY,
          startProofRadius: r.startProofRadius,
        },
        playerId: r.playerId,
        proof,
      });
      if (!state.location || !state.keyword) continue;
      // The ask lapses six hours after the start (lib/startProof): the game has force-logged
      // everyone by then, so there is no stack left to prove anything about. Stop nagging.
      if (!state.windowOpen) continue;
      startProofCards.push({
        key: `${r.eventId}-${r.playerId}`,
        eventId: r.eventId,
        eventName: r.eventName,
        playerId: r.playerId,
        rsn: r.playerName,
        location: state.location,
        spot: state.spot,
        maxSessionMinutes: state.maxSessionMinutes,
        keyword: state.keyword,
        status: (proof?.status as 'pending' | 'rejected' | undefined) ?? null,
        reviewNote: proof?.reviewNote ?? null,
      });
    }
  }

  return (
    <div>
      <h1 className="text-2xl sm:text-3xl font-bold text-gold mb-1">My Teams</h1>
      <p className="text-text-muted text-sm mb-8">Your events, teams, sign-ups and fees in one place.</p>

      {startProofCards.length > 0 && (
        <section className="mb-10">
          <h2 className="font-semibold flex items-center gap-2 mb-3">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Before you play
          </h2>
          <div className="grid gap-3">
            {startProofCards.map((c) => (
              <StartProofCard
                key={c.key}
                eventId={c.eventId}
                eventName={c.eventName}
                playerId={c.playerId}
                rsn={c.rsn}
                location={c.location}
                spot={c.spot}
                maxSessionMinutes={c.maxSessionMinutes}
                keyword={c.keyword}
                status={c.status}
                reviewNote={c.reviewNote}
                pluginHint
              />
            ))}
          </div>
        </section>
      )}

      <section className="mb-10">
        <h2 className="font-semibold flex items-center gap-2 mb-3">
          <span className="w-1 h-5 bg-accent-green rounded-full" />
          Active
        </h2>
        {activeTeams.length === 0 ? (
          <div className="text-center py-8 border border-dashed border-card-border rounded-xl text-sm text-text-muted">
            <p>You&apos;re not on a team for any active event yet.</p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <ClanLink href="/events" className="inline-flex items-center min-h-[44px] px-3 rounded-lg border border-gold/40 text-gold font-semibold hover:bg-gold/10">
                Browse events
              </ClanLink>
              {activeSignups.length > 0 && (
                <a href="#signups" className="inline-flex items-center min-h-[44px] px-3 rounded-lg border border-card-border hover:border-gold/40 hover:text-gold">
                  Your sign-ups
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {activeTeams.map((i) => (
              <TeamLink key={i.teamId} i={i} showClan={manyClans} progress={progress.get(i.teamId)} />
            ))}
          </div>
        )}
      </section>

      {activeSignups.length > 0 && (
        <section id="signups" className="mb-10 scroll-mt-20">
          <h2 className="font-semibold flex items-center gap-2 mb-3">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Sign-ups &amp; fees
          </h2>
          <div className="border border-card-border rounded-xl bg-card-bg divide-y divide-card-border">
            {activeSignups.map((s) => {
              const fee = s.feeStatus ? FEE_BADGE[s.feeStatus] : null;
              return (
                <ClanLink
                  key={s.signupId}
                  href={`/events/${s.eventId}/signup`}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-card-bg-hover transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{s.eventName}</div>
                    <div className="text-xs text-text-muted capitalize">Sign-up: {s.status}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {fee && <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${fee.cls}`}>{fee.label}</span>}
                    <span className="text-text-muted text-xs">→</span>
                  </div>
                </ClanLink>
              );
            })}
          </div>
        </section>
      )}

      {pastTeams.length > 0 && (
        <section>
          <h2 className="font-semibold flex items-center gap-2 mb-3">
            <span className="w-1 h-5 bg-text-muted rounded-full" />
            Past
            <span className="text-xs text-text-muted/60 font-normal">({pastTeams.length})</span>
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pastTeams.map((i) => (
              <TeamLink key={i.teamId} i={i} past showClan={manyClans} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function TeamLink({
  i,
  past,
  showClan,
  progress,
}: {
  i: Involvement;
  past?: boolean;
  showClan?: boolean;
  progress?: { done: number; total: number; unit?: 'steps' };
}) {
  return (
    <ClanLink
      // The team inside its event (lib/teamPath), at `/c|s/<slug>/…`. A bare event path resolves against whichever clan's page
      // this happens to be read from, so a team belonging to another clan got a link into the wrong
      // one — the routing half of what made this page confusing. `/c/` and `/s/` are platform roots, so
      // ClanLink passes it through untouched and the address is the team's own.
      href={clanPathOf({ slug: i.clanSlug, kind: i.clanKind }, teamPath(i.eventId, i.teamId))}
      className={`block p-4 border rounded-xl transition-all ${
        past ? 'border-card-border/60 bg-card-bg/50 hover:border-gold/30' : 'border-card-border bg-card-bg hover:border-gold/40 hover:bg-card-bg-hover'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ backgroundColor: i.teamColor }} />
          <span className={`font-semibold truncate ${past ? 'text-text-muted' : ''}`}>{i.teamName}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {i.isCaptain && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-accent-green/15 text-accent-green-light">Captain</span>}
          {i.isStaff && !i.isCaptain && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-gold/15 text-gold">Staff</span>
          )}
          {i.isPlayer && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400">Player</span>}
        </div>
      </div>
      {progress && (
        <div className="mb-2" title={`${progress.done} of ${progress.total} ${progress.unit ?? 'tiles'} done`}>
          <div className="text-[11px] text-text-muted mb-1">
            {progress.done} of {progress.total} {progress.unit ?? 'tiles'} done
          </div>
          <div className="h-1.5 rounded-full bg-brown-dark/60 overflow-hidden">
            <div className="h-full bg-accent-green rounded-full" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        </div>
      )}
      <div className="text-xs text-text-muted truncate">
        {i.eventName}
        {showClan && <span className="text-text-muted/60"> · {i.clanName}</span>}
      </div>
      <div className="text-[10px] text-text-muted/70 mt-1 flex items-center gap-2">
        {isTileRaceFormat(i.format) && <span className="text-blue-400">Tile race</span>}
        {i.startDate && i.endDate && (
          <span>
            <LocalTime date={i.startDate} format="date" /> — <LocalTime date={i.endDate} format="date" />
          </span>
        )}
      </div>
    </ClanLink>
  );
}
