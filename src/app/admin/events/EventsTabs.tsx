import SectionHeader from '@/components/SectionHeader';
import { verifyUser } from '@/lib/auth';
import { redirectFor, type AdminAccess } from '@/lib/adminAccess';
import { requireClan } from '@/lib/clanContext';
import { getClanFeatures } from '@/lib/clanFeatures';
import { isCreatorSpace } from '@/lib/creatorSpaces';

/**
 * The tabs of Events: the list, the calendar and the task library, as one place.
 *
 * They were four lines under "Events" in the menu. The list already holds every kind (boards,
 * competitions, clan events), so the menu has one "Events" line (lib/staffNav) and these tabs reach
 * the rest. Each page keeps its own heading and buttons; this is the strip above them. A tab shows
 * only to whoever the admin gate lets open it (lib/adminAccess).
 */
export default async function EventsTabs() {
  const [session, clan] = await Promise.all([verifyUser(), requireClan()]);
  const access: AdminAccess | null = session
    ? { role: session.role, canEditTiles: session.canEditTiles, editorScope: session.editorScope, canEditGuides: session.canEditGuides, canCreateEvents: session.canCreateEvents, treasurerScope: session.treasurerScope, settingsScope: session.settingsScope }
    : null;
  const can = (href: string) => redirectFor(href, access) === null;
  const creator = isCreatorSpace(clan);
  const features = await getClanFeatures(clan.id);
  return (
    <SectionHeader
      bare
      pages={[
        { href: '/admin/events', exact: true, title: 'All events', blurb: '', show: can('/admin/events') },
        { href: '/admin/schedule', title: 'Calendar', blurb: '', show: can('/admin/schedule') },
        // All events lists clan events and New event makes them, so this tab is only for someone who
        // cannot open All events (a moderator without authoring): the clan events page is theirs.
        { href: '/admin/clan-events', title: 'Clan events', blurb: '', show: !creator && can('/admin/clan-events') && !can('/admin/events') },
        { href: '/admin/polls', title: 'Polls', blurb: '', show: !creator && features.on('weekly') && can('/admin/polls') },
        { href: '/admin/tile-library', title: 'Task library', blurb: '', show: can('/admin/tile-library') && session?.canEditTiles !== false },
      ]}
    />
  );
}
