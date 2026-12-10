import { redirect } from 'next/navigation';

import { clanHref } from '@/lib/clanPath';
import { requireEventForPage } from '@/lib/eventScope';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

/**
 * The event has one Stats page, the players' one; staff find their tools at its bottom
 * (app/events/[eventId]/stats). Old links land there.
 */
export default async function EventStatsPage({ params }: { params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  await requireEventForPage(id);
  redirect(await clanHref(`/events/${id}/stats#staff-tools`));
}
