import { db } from '@/db';
import { teams } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import EventApiHost from '@/components/EventApiHost';
import EventPageHeader from '@/components/events/EventPageHeader';
import WarRoomClient from '@/components/team/WarRoomClient';
import { clanHref } from '@/lib/clanPath';
import { clientEvent } from '@/lib/clientRows';
import { requireEventForParticipantPage } from '@/lib/eventScope';
import { idParam } from '@/lib/routeIds';
import { eventSeatsFor } from '@/lib/teamSeats';
import ClanLink from '@/components/ClanLink';

export const dynamic = 'force-dynamic';

/**
 * The war room: the draft pool with everything known about it, plus this team's own shortlist. For
 * whoever manages the team, its captain or a staff seat on it (a visiting clan's moderator, say).
 */
export default async function WarRoomPage({ params }: { params: Promise<{ eventId: string; teamId: string }> }) {
  const { eventId, teamId } = await params;
  const eId = parseInt(eventId, 10);
  const tId = idParam(teamId);
  const user = await verifyUser();
  if (!user) redirect(`/login?return=${encodeURIComponent(await clanHref(`/events/${eId}/teams/${tId}/applicants`))}`);
  const { event, apiPrefix } = await requireEventForParticipantPage(eId);

  const team = await db.query.teams.findFirst({ where: eq(teams.id, tId), columns: { eventId: true, name: true } });
  if (!team || team.eventId !== eId) notFound();
  const seats = await eventSeatsFor(eId, user);
  if (!seats.find((s) => s.teamId === tId)?.canManage) redirect(await clanHref(`/events/${eId}/teams/${tId}`));

  const drafting = event.draftStatus === 'active' || event.draftStatus === 'paused';
  return (
    <div>
      <EventApiHost eventId={eId} prefix={apiPrefix} />
      <EventPageHeader event={clientEvent(event)} apiPrefix={apiPrefix} active="team" title="War room" seats={seats} teamId={tId} />
      <div className="mb-1 flex flex-wrap items-baseline gap-3">
        <h2 className="text-2xl font-bold">War room</h2>
        {drafting && <span className="text-sm text-accent-green-light">The draft is on</span>}
        <ClanLink href={`/events/${eId}/teams/${tId}`} className="ml-auto text-sm text-gold hover:underline">
          Back to {team.name}
        </ClanLink>
      </div>
      <p className="mb-6 max-w-[70ch] text-sm text-text-muted">
        Everyone you could take, what they told you at sign-up, and what they&rsquo;ve done here before.
        Build the order you want them in. It&rsquo;s private, and it&rsquo;s what the pick button follows
        once you&rsquo;re on the clock.
      </p>
      <WarRoomClient teamId={tId} />
    </div>
  );
}
