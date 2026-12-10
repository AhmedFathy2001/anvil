import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { events } from '@/db/schema';
import { requireAdminPath } from '@/lib/adminGuard';
import { requireEventForPage } from '@/lib/eventScope';
import { getClanFeatures } from '@/lib/clanFeatures';
import { idParam } from '@/lib/routeIds';
import SurveySection from './SurveySection';

export const dynamic = 'force-dynamic';

/** The event's survey, a page of its own again (it was stacked under Overview's board). */
export default async function EventSurveyPage({ params }: { params: Promise<{ eventId: string }> }) {
  const id = idParam((await params).eventId);
  await requireAdminPath(`/admin/events/${id}`);
  await requireEventForPage(id);
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event || !(await getClanFeatures(event.clanId)).on('survey')) notFound();
  return <SurveySection event={event} />;
}
