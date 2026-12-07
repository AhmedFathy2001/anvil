import { notFound } from 'next/navigation';

import { hasPlatformRole } from '@/lib/clanRoles';
import { requirePlatformPage } from '@/lib/platformAccess';
import PreparedSpacesClient from './PreparedSpacesClient';

export const dynamic = 'force-dynamic';

/**
 * Creator spaces Anvil builds for a creator and hands over (lib/spaceHandovers). Make one, build its
 * boards like any space, send the claim link. A claim from the right channel moves at once; any other
 * waits here for an approve.
 */
export default async function StaffPreparedPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  return (
    <div>
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gold">
        <span className="h-6 w-1 rounded-full bg-gold" />
        Prepared spaces
      </h1>
      <p className="mb-6 text-sm text-text-muted">
        Build a creator&rsquo;s space for them, then send the claim link. You own it until it is claimed, so you set up its boards
        with the normal admin pages. It stays unlisted. Whoever opens the link signed in with the channel&rsquo;s verified Twitch, Kick
        or YouTube gets it straight away; anyone else waits here for you to approve their account.
      </p>
      <PreparedSpacesClient canWrite={hasPlatformRole(actor.role, 'staff')} />
    </div>
  );
}
