import { notFound } from 'next/navigation';

import { hasPlatformRole } from '@/lib/clanRoles';
import { deletedAccountPlatformBans } from '@/lib/deletedAccountBans';
import { possibleDuplicates } from '@/lib/duplicatePeople';
import { requirePlatformPage } from '@/lib/platformAccess';
import { allClans, browsePeople, PEOPLE_SORTS, SUPPORTER_FILTERS, type PeopleSort } from '@/lib/platformView';
import { logStaffAccess } from '@/lib/staffAccess';
import DeletedAccountBans from './DeletedAccountBans';
import MergeButton from './MergeButton';
import PeopleClient from './PeopleClient';

export const dynamic = 'force-dynamic';

const NEW_DAYS = 7;

/**
 * Everyone on Anvil: one search, a few ready-made views, and the one picked beside the list with what
 * staff do most. A person's own page (/staff/people/[id]) has the rest.
 */
export default async function StaffPeoplePage({ searchParams }: { searchParams: Promise<Partial<Record<'q' | 'view' | 'clan' | 'login' | 'accounts' | 'banned' | 'multi' | 'sort' | 'page' | 'supporter', string>>> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();

  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : '';
  // A search for somebody is a look at somebody: written down like the person page (lib/staffAccess).
  if (q.trim()) await logStaffAccess(actor.user.userId, { kind: 'rsn_search', term: q });
  const yn = (v?: string): 'yes' | 'no' | '' => (v === 'yes' || v === 'no' ? v : '');
  const view = sp.view === 'new' || sp.view === 'duplicates' ? sp.view : '';
  const filters = {
    view,
    clan: sp.clan ?? '',
    login: yn(sp.login),
    accounts: yn(sp.accounts),
    // The old checkbox's address, too.
    banned: sp.banned === 'true' ? ('yes' as const) : yn(sp.banned),
    multi: sp.multi === 'true' ? 'true' : '',
    supporter: (SUPPORTER_FILTERS as readonly string[]).includes(sp.supporter ?? '') ? (sp.supporter as string) : '',
    sort: PEOPLE_SORTS.includes(sp.sort as PeopleSort) ? (sp.sort as PeopleSort) : view === 'new' ? 'newest' : 'connected',
  };

  const maybe = await possibleDuplicates();
  const [deletedBans, browse, clans] = await Promise.all([
    // Platform bans whose account has since been deleted: no person to list above.
    deletedAccountPlatformBans(),
    browsePeople(
      {
        q,
        clanId: Number(filters.clan) || null,
        login: filters.login || null,
        accounts: filters.accounts || null,
        banned: filters.banned || null,
        multiClan: !!filters.multi,
        supporter: filters.supporter || null,
        createdSince: view === 'new' ? daysAgo(NEW_DAYS) : null,
        onlyIds: view === 'duplicates' ? [...maybe.keys()] : null,
        sort: filters.sort as PeopleSort,
      },
      Number(sp.page) || 1,
    ),
    allClans(),
  ]);
  const canWrite = hasPlatformRole(actor.role, 'staff');

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">People</h1>
        {canWrite && <MergeButton source={null} viewerPlayerId={actor.user.playerId} label="Merge two people" />}
      </div>
      <div className="mt-4">
        <PeopleClient
          key={JSON.stringify([q, filters, browse.page])}
          rows={browse.rows.map((r) => ({ ...r, maybe: maybe.get(r.playerId) ?? null }))}
          total={browse.total}
          page={browse.page}
          pages={browse.pages}
          q={q}
          filters={filters}
          clans={clans.map((c) => ({ id: c.id, name: c.name }))}
          canWrite={canWrite}
          canGrant={hasPlatformRole(actor.role, 'root')}
          // Who is looking, so their own row does not offer them what the API refuses.
          viewerPlayerId={actor.user.playerId}
        />
      </div>
      <DeletedAccountBans initial={deletedBans.map((b) => ({ id: b.id, discordId: b.discordId, bannedAt: b.bannedAt }))} canWrite={canWrite} />
    </div>
  );
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
}
