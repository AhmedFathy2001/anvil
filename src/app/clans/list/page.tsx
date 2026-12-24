import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { and, asc, eq, notInArray } from 'drizzle-orm';

import ClanLink from '@/components/ClanLink';
import { db } from '@/db';
import { clanStaff, clans } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { apexDomain, isApexHost } from '@/lib/clanContext';
import { clanBasePath } from '@/lib/clanScopedPaths';
import ListClanClient from './ListClanClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'List your OSRS clan',
  description: 'Put your Old School RuneScape clan in Anvil’s directory and let players ask to join. One short form, free, nothing to install.',
  alternates: { canonical: '/clans/list' },
};

/**
 * "Just list my clan": for a clan that wants recruits and nothing else yet (lib/clanListingStart).
 *
 * /clans/new makes a clan to run events in, and sends its owner on to an event, a plugin and a roster.
 * Somebody who came to be found has no use for any of that today. This asks for the recruiting
 * profile, makes the same clan already recruiting, and is finished. Apex only, like /clans/new.
 */
export default async function ListClanPage() {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const session = await verifyUser();
  if (!session) redirect(`/login?return=${encodeURIComponent('/clans/list')}`); // clan-prefix: platform -- apex-only page

  // Clans they already run: those are listed by turning recruiting on, not by making a second one.
  // clan-scope: global -- the caller's own admin seats, on the apex.
  const mine = await db
    .select({ id: clans.id, slug: clans.slug, name: clans.name, kind: clans.kind, recruiting: clans.recruiting })
    .from(clans)
    .innerJoin(clanStaff, eq(clanStaff.clanId, clans.id))
    .where(and(eq(clanStaff.userId, session.userId), eq(clanStaff.role, 'owner'), eq(clans.status, 'active'), notInArray(clans.kind, ['creator', 'friends', 'goals'])))
    .orderBy(asc(clans.name));

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <h1 className="text-2xl font-bold">List your clan</h1>
      <p className="mt-1 text-sm text-text-muted">
        Players find it in the Clan Hall and ask to join; you answer them here. It is free, and there is nothing to install.
      </p>
      {mine.length > 0 && (
        <section className="mt-6 rounded-xl border border-gold/30 bg-gold/[0.06] p-5">
          <h2 className="text-[15px] font-semibold">Already on Anvil</h2>
          <p className="mt-1 text-[13px] text-text-muted">You don&rsquo;t need to make these again. Their recruiting details are in the clan&rsquo;s settings.</p>
          <ul className="mt-3 space-y-2">
            {mine.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="text-[12.5px] text-text-dim">{c.recruiting ? 'Taking members' : 'Not taking members yet'}</span>
                <ClanLink href={`${clanBasePath(c)}/admin/clan#clan-recruiting`} className="ml-auto text-[13px] text-gold hover:text-gold-light">
                  {c.recruiting ? 'Edit recruiting' : 'Turn on recruiting'}
                </ClanLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-6">
        <ListClanClient apex={apexDomain()} />
      </div>
    </div>
  );
}
