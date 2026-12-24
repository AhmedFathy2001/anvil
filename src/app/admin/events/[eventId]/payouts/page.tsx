import { requireEventForPage } from '@/lib/eventScope';
import { redirect } from 'next/navigation';
import { verifyEventTreasurer } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { isEventEnded } from '@/lib/survey';
import PayoutsClient from './PayoutsClient';
import { clanHref } from '@/lib/clanPath';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

export default async function EventPayoutsPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  const id = idParam(eventId);

  // Per board, not per clan: this is the page a treasurer granted one event actually comes for.
  const session = await verifyEventTreasurer(id);
  if (!session) redirect(await clanHref('/admin'));

  // Scoped, not just fetched by id — see the layout above for what an unguarded read let through.
  const event = await requireEventForPage(id);

  // Everyone past the gate runs this board's money, whatever their role in the clan is called: a board
  // editor or moderator who is also its treasurer gets the buttons, not a read-only copy.
  return <PayoutsClient eventId={id} viewerRole={atLeast(session.role, 'admin') ? session.role : 'treasurer'} ended={isEventEnded(event)} />;
}
