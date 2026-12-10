import { maskRaceTilesForSession } from '@/lib/raceHideAheadDb';
import { boardPlayer, clientEvent } from '@/lib/clientRows';
import { db } from '@/db';
import type { events } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { teams, tiles, eventParticipants } from '@/db/schema';
import { eq } from 'drizzle-orm';
import StatsClient from './StatsClient';
import { getStatStandings, getTeamStandings } from '@/lib/statStandings';
import { startingStatsFor } from '@/lib/startingStats';

/**
 * The event's staff numbers (tracked stats, the stats pull, who earned what), at the bottom of the
 * players' Stats page for staff (app/events/[eventId]/stats). The caller has scoped the event to this clan.
 */
export default async function StatsSection({ event, clanId }: { event: typeof events.$inferSelect; clanId: number }) {
  const id = event.id;
  const eventTeams = await db.select().from(teams).where(eq(teams.eventId, id));
  const safeTeams = eventTeams.map(({ captainPassword: _, ...rest }) => rest);
  const [eventTiles, eventPlayers] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, id)).then((list) => maskRaceTilesForSession(event, list)),
    db.select().from(eventParticipants).where(eq(eventParticipants.eventId, id)),
  ]);

  const [statStandings, teamStandings, pullRow] = await Promise.all([
    getStatStandings(id),
    getTeamStandings(id, event.scoringMode),
    getSetting(clanId, `stats_pull_at:${id}`),
  ]);

  return (
    <StatsClient
      event={clientEvent(event)}
      teams={safeTeams}
      tiles={eventTiles}
      players={eventPlayers.map(boardPlayer)}
      statStandings={statStandings}
      teamStandings={teamStandings}
      statsPulledAt={pullRow}
      startingStats={await startingStatsFor(event, eventPlayers)}
      hideTeamStandings
    />
  );
}
