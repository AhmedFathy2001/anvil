import ClanEventsClient from './ClanEventsClient';
import EventsTabs from '../events/EventsTabs';
import { parseGapPrefill } from '@/lib/gapPrefill';
import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { redirectFor } from '@/lib/adminAccess';

export const dynamic = 'force-dynamic';

/**
 * Clan events: what the clan hosts that nothing tracks — a weekly boss mass, a skilling hangout, a
 * drop party. A name, a time, a place. Announced in Discord (and edited in place), reminded 15
 * minutes out and at the start, listed on the site and in the plugin, with "I'm going" (lib/clanEvents).
 */
export default async function ClanEventsPage({ searchParams }: { searchParams: Promise<{ start?: string; edit?: string }> }) {
  const sp = await searchParams;
  const gap = parseGapPrefill(sp.start, undefined);
  const editId = sp.edit && /^\d+$/.test(sp.edit) ? Number(sp.edit) : null;
  // Whoever can open Events sees clan events listed there with everything else (no tracker, same
  // list). Here they only get the form, from New event. Moderators keep this page as their list.
  const session = await verifyUser();
  const onEvents =
    !!session &&
    redirectFor('/admin/events', { role: session.role, canEditTiles: session.canEditTiles, editorScope: session.editorScope, canEditGuides: session.canEditGuides, canCreateEvents: session.canCreateEvents, treasurerScope: session.treasurerScope, settingsScope: session.settingsScope }) === null;
  if (onEvents) {
    return (
      <div>
        <ClanLink href={editId ? `/admin/clan-events/${editId}` : '/admin/events/new'} className="mb-3 inline-flex items-center gap-1 text-sm text-text-muted hover:text-gold">
          &larr; {editId ? 'Back' : 'New event'}
        </ClanLink>
        <header className="mb-6">
          <h1 className="mb-1 text-2xl font-bold text-gold sm:text-3xl">{editId ? 'Edit clan event' : 'New clan event'}</h1>
          <p className="text-sm text-text-muted">
            A boss mass, a hangout or a drop party: nothing to track. It is posted to Discord, reminded 15 minutes before and when it
            starts, and listed on Events with the rest.
          </p>
        </header>
        <ClanEventsClient prefillDay={gap?.start ?? null} formOnly editId={editId} />
      </div>
    );
  }
  return (
    <div>
      <EventsTabs />
      <header className="mb-6">
        <h1 className="mb-1 text-2xl font-bold text-gold sm:text-3xl">Clan events</h1>
        <p className="text-sm text-text-muted">
          Boss masses, hangouts, drop parties: anything the clan hosts that doesn&rsquo;t need tracking. Each one is
          posted to Discord, reminded 15 minutes before and when it starts, and shown in the plugin&rsquo;s Clan tab.
        </p>
      </header>
      <ClanEventsClient prefillDay={gap?.start ?? null} />
    </div>
  );
}
