import { eq } from 'drizzle-orm';

import AccountChangeCard from '@/components/AccountChangeCard';
import ClanLink from '@/components/ClanLink';
import EventApiHost from '@/components/EventApiHost';
import RosterShapePanel from '@/components/RosterShapePanel';
import EventPageHeader from '@/components/events/EventPageHeader';
import DraftClockClient from '@/components/team/DraftClockClient';
import DraftWatchClient from '@/components/team/DraftWatchClient';
import TeamManageClient from '@/components/team/TeamManageClient';
import YourTeamClient from '@/components/team/YourTeamClient';
import { db } from '@/db';
import { completions, eventParticipants, teams, tiles } from '@/db/schema';
import { streakStatusForRsns } from '@/lib/activityStreaks';
import { normalizeRsn } from '@/lib/auth';
import { boardPlayer, clientEvent } from '@/lib/clientRows';
import { nestParts } from '@/lib/combo';
import { eventActivityIsValid } from '@/lib/completionGate';
import { attachOwners, loadEventProfiles, loadPlayerOwners } from '@/lib/draftProfiles';
import { areEventRostersFinal } from '@/lib/eventReadiness';
import { parseEventRules, visibleTiles } from '@/lib/eventRules';
import { modeBonusForTeam } from '@/lib/gameModes/scores';
import type { ScopedEvent } from '@/lib/eventScope';
import { eventStage } from '@/lib/eventStage';
import { loadFleets } from '@/lib/gameModes/battleshipDb';
import { isLabClan } from '@/lib/lab';
import { withoutLabPins } from '@/lib/labRules';
import { getTierBands } from '@/lib/pluginConfig';
import { maskRaceTilesForTeams } from '@/lib/raceHideAheadDb';
import { coverageGaps, rosterShape } from '@/lib/rosterShape';
import { startingStatsFor } from '@/lib/startingStats';
import { parseContributionSnapshot } from '@/lib/statTracking';
import { placementOf } from '@/lib/teamPlacement';
import type { EventSeat } from '@/lib/teamSeats';
import type { Completion, Team } from '@/lib/types';

/**
 * The Your team tab: the viewer's own team, inside the event it plays in.
 *
 * What is on it follows the seat (lib/teamSeats). A player sees who is on the team and who did what; a
 * captain also picks here while the draft runs, places the fleet and names the team; team staff and a
 * co-host clan's own people run the roster, requests, fees and invites from the card under it. The
 * tiles stay on the Board tab, the one board, where the same seats file and check proof.
 */
export default async function YourTeam({
  event,
  apiPrefix,
  team,
  seat,
  seats,
}: {
  event: ScopedEvent;
  apiPrefix: string | null;
  team: Team;
  seat: EventSeat;
  seats: EventSeat[];
}) {
  const header = (
    <>
      <EventApiHost eventId={event.id} prefix={apiPrefix} />
      <EventPageHeader event={clientEvent(event)} apiPrefix={apiPrefix} active="team" title={team.name} seats={seats} teamId={team.id} />
      {/* A person can be in twice (two accounts on a players board) or captain one side and play on another. */}
      {seats.length > 1 && (
        <nav aria-label="Your teams in this event" className="mb-5 flex flex-wrap gap-2">
          {seats.map((s) => (
            <ClanLink
              key={s.teamId}
              prefetch={false}
              href={`/events/${event.id}/teams/${s.teamId}`}
              aria-current={s.teamId === team.id ? 'page' : undefined}
              className={`inline-flex min-h-10 max-w-full items-center gap-2 rounded-lg border px-3 text-sm transition-colors ${
                s.teamId === team.id ? 'border-gold bg-gold/15 font-semibold text-gold' : 'border-card-border text-text-muted hover:border-gold/40 hover:text-foreground'
              }`}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
              <span className="truncate">{s.name}</span>
            </ClanLink>
          ))}
        </nav>
      )}
      {/* Asking to play another account is a player's move and answering it a manager's; the card shows
          whichever half applies, and nothing when there is nothing to ask or answer. */}
      <div className="mb-4 empty:hidden">
        <AccountChangeCard eventId={event.id} />
      </div>
    </>
  );
  const eventStarted = !!event.startDate && new Date(event.startDate) <= new Date();
  const drafting = event.draftStatus === 'active' || event.draftStatus === 'paused';
  const ended = eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap';
  const manage = seat.canManage ? (
    <div className="mb-6">
      <TeamManageClient teamId={team.id} eventEnded={ended} defaultOpen={seat.delegated} />
    </div>
  ) : null;

  // While the draft is live the page is the draft: the captain picks, everyone else watches.
  if (drafting) {
    return (
      <div>
        {header}
        <div className="mb-5 flex flex-wrap items-center gap-2.5">
          <span className="h-4 w-4 shrink-0 rounded" style={{ backgroundColor: team.color }} />
          <h2 className="text-2xl font-bold">{team.name}</h2>
          {seat.isCaptain && <span className="rounded-full bg-accent-green/15 px-2 py-0.5 text-xs font-medium text-accent-green-light">Captain</span>}
          {seat.canManage && (
            <ClanLink href={`/events/${event.id}/teams/${team.id}/applicants`} className="ml-auto inline-flex min-h-10 items-center rounded-lg border border-gold/40 px-3 text-sm font-semibold text-gold transition-colors hover:bg-gold/10">
              War room
            </ClanLink>
          )}
        </div>
        {seat.isCaptain ? (
          <DraftClockClient teamId={team.id} eventId={event.id} />
        ) : (
          <DraftWatchClient eventId={event.id} teamId={team.id} teamName={team.name} myPlayerId={seat.playerId} />
        )}
        {seat.delegated && <div className="mt-6">{manage}</div>}
      </div>
    );
  }

  const [allEventTiles, rawEventPlayers, eventTeams, tierBands] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, event.id)),
    db.select().from(eventParticipants).where(eq(eventParticipants.eventId, event.id)),
    db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, event.id)),
    // The HOST's bands: the tiles were authored against them.
    getTierBands(event.clanId),
  ]);
  const teamRows = rawEventPlayers.filter((p) => p.teamId === team.id);
  // A pre-assigned clan-v-clan roster never enters the draft state machine: it is final once every
  // entrant is assigned and every team has players, as Discord role sync and start-readiness read it.
  const rostersFinal = areEventRostersFinal(event.draftStatus, eventTeams.map((t) => t.id), rawEventPlayers.map((p) => p.teamId));
  // A board that places sign-ups itself (lib/teamPlacement) has no draft to wait for.
  const draftToCome = !eventStarted && event.draftStatus === 'none' && event.teamFormation !== 'per_clan' && placementOf(event) === 'draft' && !rostersFinal;
  // The tiles are as hidden here as on the Board tab, with no staff exception: a host who also plays
  // must not see them early by opening their own team.
  const boardHidden = !event.tilesRevealed;
  const rules = parseEventRules(event.rules);
  const battleship = rules.battleship;
  const modeBonus = await modeBonusForTeam(event.id, rules, team.id);
  const fleetPlaced = battleship && !eventStarted ? (await loadFleets(event.id)).some((f) => f.teamId === team.id) : null;
  const eventTiles = boardHidden ? [] : await maskRaceTilesForTeams(event, [team.id], visibleTiles(rules, allEventTiles));
  const teamPlayers = withoutLabPins(attachOwners(teamRows, await loadPlayerOwners(teamRows)), await isLabClan(event.clanId));

  const tileIds = new Set(eventTiles.map((t) => t.id));
  const teamCompletions: Completion[] = tileIds.size
    ? (await db.select().from(completions).where(eq(completions.teamId, team.id)))
        .filter((c) => tileIds.has(c.tileId) && eventActivityIsValid(event, c.completedAt))
        .map((c) => ({
          id: c.id,
          teamId: c.teamId,
          tileId: c.tileId,
          completedAt: c.completedAt,
          creditPlayerId: c.creditPlayerId,
          statContributions: parseContributionSnapshot(c.statContributions),
          awardedPoints: c.awardedPoints,
        }))
    : [];

  // What this roster said about itself at sign-up, added up.
  const memberIds = [...new Set(teamRows.flatMap((p) => (p.clanMemberId != null ? [p.clanMemberId] : [])))];
  const profiles = memberIds.length > 0 ? await loadEventProfiles(event.id) : new Map();
  const shape = rosterShape(memberIds.map((id) => profiles.get(id) ?? {}));
  // Gaps name what the board asks for, so they wait for the board like the tiles do.
  const gaps = coverageGaps(shape, eventTiles.flatMap((t) => (t.trackedStat ?? '').split(',').map((k) => k.trim()).filter(Boolean)));

  const tools = (
    <>
      {seat.canManage && draftToCome && (
        <Chore
          title="The draft hasn’t started yet"
          body="Look over the pool, read their sign-up answers, and put your picks in the order you want them."
          href={`/events/${event.id}/teams/${team.id}/applicants`}
          action="Open the war room"
        />
      )}
      {battleship && !eventStarted && (
        <Chore
          title={fleetPlaced ? 'Your fleet is placed' : 'Place your fleet'}
          body={
            battleship.placement === 'random'
              ? 'This event places every fleet at random. Nothing to do.'
              : seat.isCaptain
                ? fleetPlaced
                  ? 'You can still move it until the event starts. Rivals never see it.'
                  : 'Hide your ships on the board, or let one tap place them at random. A fleet not placed by the start goes down at random.'
                : 'Teammates can drag ships to suggest a layout; the captain locks it in. It locks when the event starts.'
          }
          href={battleship.placement === 'random' ? null : `/events/${event.id}#battleship-title`}
          action={seat.isCaptain && !fleetPlaced ? 'Open placement' : 'See the fleet'}
        />
      )}
      {manage}
    </>
  );

  return (
    <div>
      {header}
      <YourTeamClient
        // Another of the viewer's teams is another page, not this one with new numbers.
        key={team.id}
        event={clientEvent(event)}
        team={team}
        tiles={nestParts(eventTiles)}
        completions={teamCompletions}
        players={teamPlayers.map(boardPlayer)}
        startingStats={await startingStatsFor(event, teamRows)}
        isCaptain={seat.isCaptain}
        myPlayerId={seat.playerId}
        myPlayerName={teamPlayers.find((p) => p.id === seat.playerId)?.name ?? null}
        boardHidden={boardHidden}
        tierBands={tierBands}
        modeBonus={modeBonus}
        streaks={await streaksFor(teamRows.map((p) => p.name))}
        tools={tools}
        shape={shape.answered > 0 ? <RosterShapePanel shape={shape} gaps={gaps} title="Your roster, on paper" collapsed /> : null}
      />
    </div>
  );
}

/** One thing the team still has to do before it plays. */
function Chore({ title, body, href, action }: { title: string; body: string; href: string | null; action: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/30 bg-gold/10 p-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-semibold text-gold">{title}</p>
        <p className="text-sm text-text-muted">{body}</p>
      </div>
      {href && (
        <ClanLink href={href} className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-gold/30 bg-gold/20 px-4 text-sm font-semibold text-gold transition-colors hover:bg-gold/30">
          {action}
        </ClanLink>
      )}
    </div>
  );
}

/** Weekly streaks by name; decoration, so a failed read is none. */
async function streaksFor(names: string[]): Promise<Record<string, number>> {
  const status = await streakStatusForRsns(names).catch(() => new Map<string, { weeks: number }>());
  return Object.fromEntries(names.flatMap((n) => { const weeks = status.get(normalizeRsn(n))?.weeks; return weeks ? [[n, weeks]] : []; }));
}
