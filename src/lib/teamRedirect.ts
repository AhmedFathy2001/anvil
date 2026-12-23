import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';

import { db } from '@/db';
import { clans, events, teams } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { currentClan } from '@/lib/clanContext';
import { clanHref } from '@/lib/clanPath';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { eventSeatsFor } from '@/lib/teamSeats';
import { teamPath } from '@/lib/teamPath';

/**
 * Old team addresses (`/team/<id>`, `/captain/<id>`), still in Discord posts, bookmarks and guides.
 * A team lives on its event's page now, so they land there: on the board for a player, on the Your
 * team tab for whoever runs the team or while its draft is on.
 */
export async function redirectToTeam(rawTeamId: string, opts: { tile?: string; warRoom?: boolean } = {}): Promise<never> {
  const teamId = Number(rawTeamId);
  if (!Number.isInteger(teamId)) notFound();
  const user = await verifyUser();
  if (!user) redirect(`/login?return=${encodeURIComponent(await clanHref(`/team/${teamId}${opts.warRoom ? '/applicants' : opts.tile ? `?tile=${opts.tile}` : ''}`))}`);

  // clan-scope: global -- a team is reached through a seat on it, not through a clan; no seat, no answer.
  const [row] = await db
    .select({ eventId: teams.eventId, teamClanId: teams.clanId, hostClanId: events.clanId, draftStatus: events.draftStatus })
    .from(teams)
    .innerJoin(events, eq(events.id, teams.eventId))
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!row) notFound();
  const seat = (await eventSeatsFor(row.eventId, user)).find((s) => s.teamId === teamId);
  if (!seat) redirect(await clanHref('/team'));

  const tile = Number(opts.tile);
  const drafting = row.draftStatus === 'active' || row.draftStatus === 'paused';
  const path = opts.warRoom
    ? `/events/${row.eventId}/teams/${teamId}/applicants`
    : teamPath(row.eventId, teamId, {
        board: !seat.canManage && !drafting,
        tile: Number.isInteger(tile) && tile > 0 ? tile : null,
      });
  // The event answers at its host's address and at a co-host's own: stay where they are when that is
  // one of the two, otherwise go to the team's clan.
  const here = await currentClan();
  if (here && (here.id === row.hostClanId || here.id === row.teamClanId)) redirect(await clanHref(path));
  const home = await db.query.clans.findFirst({ where: eq(clans.id, row.teamClanId ?? row.hostClanId), columns: { slug: true, kind: true } });
  if (!home) notFound();
  redirect(clanPathOf(home, path));
}
