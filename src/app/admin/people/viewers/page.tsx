import { redirect } from 'next/navigation';

import { verifyUser } from '@/lib/auth';
import { holdsModeratorTier } from '@/lib/clanRoles';
import { requireClan } from '@/lib/clanContext';
import { clanHref } from '@/lib/clanPath';
import { streamsEvents } from '@/lib/creatorSpaces';
import PastViewersClient from './PastViewersClient';

export const dynamic = 'force-dynamic';

// "Past viewers" tab of People (lib/eventPlayers): the event players of the clan's events. A
// streaming space's are viewers; an ordinary clan's are players from outside it, who get an event
// seat unless the clan keeps them as guests (lib/guestRules). Moderator tier, like the roster.
export default async function PastViewersPage() {
  const [session, clan] = await Promise.all([verifyUser(), requireClan()]);
  if (!holdsModeratorTier(session)) {
    redirect(await clanHref('/admin/people'));
  }
  return <PastViewersClient streams={streamsEvents(clan)} />;
}
