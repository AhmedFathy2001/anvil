import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { requirePlatformPage } from '@/lib/platformAccess';
import { agoLabel, daysSince } from '@/lib/rosterActivity';
import { logStaffAccess } from '@/lib/staffAccess';
import { RSN_SEARCH_MIN, searchRsn } from '@/lib/staffRsnSearch';
import UrlFilterBar from '../../_components/UrlFilterBar';

export const dynamic = 'force-dynamic';

/**
 * "Who is this player?": a character by its name or a past name, anywhere on the platform, with the
 * person and login behind it, every clan roster it is on, and when it was last on the plugin. Each
 * search is logged (lib/staffAccess) and shows under Staff views in the operator log.
 */
export default async function StaffFindCharacterPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const q = ((await searchParams).q ?? '').trim();
  const searching = q.length >= RSN_SEARCH_MIN;
  if (searching) await logStaffAccess(actor.user.userId, { kind: 'rsn_search', term: q });
  const hits = searching ? await searchRsn(q) : [];
  const now = nowMs();

  return (
    <div>
      <ClanLink href="/staff/people" className="mb-4 inline-block text-sm text-text-muted hover:text-gold">
        &larr; People
      </ClanLink>
      <h1 className="text-2xl font-semibold">Find a character</h1>
      <p className="mt-1.5 max-w-[70ch] text-sm text-text-muted">
        By current or past name, across every clan. Searches are recorded under Staff views in the operator log.
      </p>
      <div className="mt-5">
        <UrlFilterBar placeholder="A character name, or part of one" />
      </div>

      {!searching ? (
        <p className="mt-6 text-sm text-text-muted">Type at least {RSN_SEARCH_MIN} characters.</p>
      ) : hits.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">No character by that name.</p>
      ) : (
        <ul className="mt-5 divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
          {hits.map((h) => {
            const d = daysSince(h.pluginSeenMs, now);
            return (
              <li key={h.accountId} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {h.rsn}
                    {h.matchedPast.length > 0 && <span className="ml-2 text-xs text-text-muted">was {h.matchedPast.join(', ')}</span>}
                  </span>
                  <span className="text-xs text-text-muted">
                    {h.status}, plugin {d == null ? 'never' : agoLabel(d)}
                    {h.pluginVersion ? `, v${h.pluginVersion}` : ''}
                  </span>
                </div>
                <p className="mt-1 text-xs text-text-muted">
                  {h.playerId != null ? (
                    <ClanLink href={`/staff/people/${h.playerId}`} className="text-gold hover:underline">
                      {h.personName ?? `Person #${h.playerId}`}
                    </ClanLink>
                  ) : (
                    'Unclaimed'
                  )}
                  {h.login ? `, login ${h.login.name}` : h.playerId != null ? ', no login' : ''}
                </p>
                {h.clans.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {h.clans.map((c) => (
                      <ClanLink key={c.clanId} href={`/staff/clans/${c.clanId}`} className={c.left ? 'text-text-dim hover:text-gold' : 'text-gold hover:underline'}>
                        {c.name} ({c.left ? 'left' : c.kind})
                      </ClanLink>
                    ))}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Read once per request, outside render's purity rule. */
function nowMs(): number {
  return Date.now();
}
