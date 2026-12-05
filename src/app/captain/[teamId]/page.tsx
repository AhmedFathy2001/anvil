import { maskRaceTilesForSession, maskRaceTilesForTeams } from '@/lib/raceHideAheadDb';
import { boardPlayer, clientEvent } from '@/lib/clientRows';
import { db } from '@/db';
import { events, tiles, teams, completions, eventParticipants } from '@/db/schema';
import { nestParts } from '@/lib/combo';
import { tierBandsForScoring } from '@/lib/scoringBands';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { verifyCaptain } from '@/lib/auth';
import { parseEventRules, visibleTiles } from '@/lib/eventRules';
import CaptainBoardClient from './CaptainBoardClient';
import DraftBoardClient from './DraftBoardClient';
import { clanHref } from '@/lib/clanPath';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

export default async function CaptainBoardPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  const tId = idParam(teamId);

  // Verify this captain owns this team
  const captain = await verifyCaptain();
  if (!captain || captain.teamId !== tId) {
    redirect(await clanHref('/captain'));
  }

  const team = await db.query.teams.findFirst({
    where: eq(teams.id, tId),
  });
  if (!team) notFound();

  // clan-scope: global -- a team is reached through membership, not through a clan — that is what lets a visiting clan's staff run their own team.
  const event = await db.query.events.findFirst({
    where: eq(events.id, team.eventId),
  });
  if (!event) notFound();

  // If draft is active or paused, show draft board instead
  if (event.draftStatus === 'active' || event.draftStatus === 'paused') {
    const { captainPassword: _, ...safeTeam } = team;
    return (
      <DraftBoardClient
        event={clientEvent(event)}
        team={safeTeam}
      />
    );
  }

  // Reveal-policy events (lib/eventRules): captain board is a player surface — revealed tiles only.
  // A race hiding the tiles past each team's next step (lib/raceHideAhead): this team's view.
  const eventTiles = await maskRaceTilesForTeams(event, [team.id], visibleTiles(
    parseEventRules(event.rules),
    await db.select().from(tiles).where(eq(tiles.eventId, event.id)),
  ));
  const eventPlayers = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, event.id));

  const tileIds = eventTiles.map((t) => t.id);
  let teamCompletions: { id: number; teamId: number; tileId: number; completedAt: string }[] = [];
  if (tileIds.length > 0) {
    const allCompletions = await db.select().from(completions).where(eq(completions.teamId, tId));
    teamCompletions = allCompletions.filter((c) => tileIds.includes(c.tileId));
  }

  const { captainPassword: _, ...safeTeam } = team;

  return (
    <CaptainBoardClient
      event={clientEvent(event)}
      team={safeTeam}
      // Board cells, each combo carrying its parts (lib/combo); `teamCompletions` keeps the parts'.
      tiles={nestParts(eventTiles)}
      completions={teamCompletions}
      players={eventPlayers.map(boardPlayer)}
      tierBands={await tierBandsForScoring(event.clanId, parseEventRules(event.rules))}
    />
  );
}
