import { desc, eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { db } from '@/db';
import { accounts } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/clanContext';
import { wrappedSeason } from '@/lib/yearlyStoryRules';

export const dynamic = 'force-dynamic';

/**
 * /wrapped → your own year. One link for a notice to everyone (lib/notices has one link per notice,
 * not one per person): it lands each reader on their main character's Wrapped for the year that is
 * out, or this year's page when none is. Signed out, it asks them to sign in first.
 */
export default async function MyWrapped() {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const session = await verifyUser();
  if (!session?.userId) redirect(`/login?return=${encodeURIComponent('/wrapped')}`);
  const year = wrappedSeason() ?? String(new Date().getUTCFullYear());
  if (!session.playerId) redirect('/settings'); // clan-prefix: platform -- no character linked yet
  const [main] = await db
    .select({ rsn: accounts.rsn })
    .from(accounts)
    .where(eq(accounts.playerId, session.playerId))
    .orderBy(desc(accounts.isPrimary), accounts.rsn)
    .limit(1);
  if (!main) redirect('/settings'); // clan-prefix: platform -- no character linked yet
  redirect(`/p/${encodeURIComponent(main.rsn)}/wrapped/${year}`); // clan-prefix: platform -- the apex character page
}
