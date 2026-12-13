import type { Metadata } from 'next';

import BroadcastView from '@/components/broadcast/BroadcastView';
import EventApiHost from '@/components/EventApiHost';
import { verifyUser } from '@/lib/auth';
import { eventBroadcast } from '@/lib/broadcast';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { requireEventForParticipantPage } from '@/lib/eventScope';
import { requireRecording } from '@/lib/recordingSwitch';
import { idParam } from '@/lib/routeIds';
import { standingsScopeForSession } from '@/lib/standingsAccess';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Event broadcast', robots: { index: false } };

/**
 * An event's broadcast (canvas A1a, A1c): every team's streams side by side with one enlarged, and the
 * board beside them, each team's tiles held to that team's stream delay (lib/broadcast). Who may open
 * it: whoever may see the event (its visibility, a co-host's address included); part of the recording
 * module, so a 404 while that is off for the viewer.
 */
export default async function EventBroadcastPage({ params }: { params: Promise<{ eventId: string }> }) {
  await requireRecording();
  const id = idParam((await params).eventId);
  const { event, apiPrefix } = await requireEventForParticipantPage(id);
  const session = await verifyUser();
  const scope = await standingsScopeForSession(event);
  const state = await eventBroadcast(event, { userId: session?.userId ?? null, insider: viewerIsClanInsider }, scope);
  return (
    <>
      <EventApiHost eventId={id} prefix={apiPrefix} />
      <BroadcastView initial={state} apiPath={`/api/events/${id}/broadcast`} backHref={`/events/${id}`} backLabel="Event" />
    </>
  );
}
