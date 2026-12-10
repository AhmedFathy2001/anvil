import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';
import { idParam } from '@/lib/routeIds';

/**
 * The old Teams & draft page. Everything it did is on Players & teams now (the draft, moving people,
 * captains, a team's name and colour, a player's name and starting stats) or on the event's Discord
 * page (team channels), so its address opens Players & teams. One team's own page (./[teamId]) stays.
 */
export default async function EventTeamsPage({ params }: { params: Promise<{ eventId: string }> }) {
  redirect(await clanHref(`/admin/events/${idParam((await params).eventId)}/players`));
}
