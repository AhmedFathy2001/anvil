import { redirect } from 'next/navigation';

import { clanHref } from '@/lib/clanPath';
import { requireClan } from '@/lib/clanContext';
import { requireFeature } from '@/lib/clanFeatures';

export const dynamic = 'force-dynamic';

/** "Post to Discord" is a button on To do now (./PostToDiscordButton); the old address opens it there. */
export default async function AdminAnnouncePage() {
  const clan = await requireClan();
  await requireFeature(clan.id, 'announce', '/admin/dashboard');
  redirect(await clanHref('/admin/dashboard?post=1'));
}
