import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { hasPlatformRole } from '@/lib/clanRoles';
import { requirePlatformPage } from '@/lib/platformAccess';
import { clansWithBoards, staffBoards } from '@/lib/staffBoards';
import { BOARD_STATUS_LABEL, isBoardStatus } from '@/lib/staffBoardsRules';

import BoardFilters from './BoardFilters';
import { dates, STATUS_CLS } from './boardsView';
import CopyBoardToLab from './CopyBoardToLab';

export const dynamic = 'force-dynamic';

/**
 * Every clan's boards, for platform staff: look at one, or copy it whole into the tile lab and play
 * it on your own character the way its players would. No grant in the clan needed. The list itself
 * changes nothing; a board's own page lets staff (not support) correct its progress and tiles, each
 * change written to the staff log and the clan's audit log (lib/staffBoardEdit). Opening a board and
 * copying one are both written to the staff access log (/staff/audit).
 */
export default async function StaffBoardsPage({ searchParams }: { searchParams: Promise<{ q?: string; clan?: string; status?: string; page?: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const canCopy = hasPlatformRole(actor.role, 'staff');
  const sp = await searchParams;
  const clanId = Number(sp.clan) || null;
  const status = isBoardStatus(sp.status) ? sp.status : null;
  const [list, clans] = await Promise.all([
    staffBoards({ q: sp.q, clanId, status, page: Number(sp.page) || 1 }),
    clansWithBoards(),
  ]);
  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    if (sp.q) p.set('q', sp.q);
    if (clanId) p.set('clan', String(clanId));
    if (status) p.set('status', status);
    p.set('page', String(page));
    return `/staff/boards?${p}`;
  };

  return (
    <div>
      <h1 className="text-2xl font-bold">Boards</h1>
      <p className="mt-1 text-sm text-gray-400">
        Every clan&rsquo;s boards: drafts, upcoming, running and finished. Open one to read its tiles, or copy it into the
        tile lab to play it on your own character. The clan&rsquo;s board is never changed, and its teams and progress
        don&rsquo;t come along.
      </p>

      <div className="mt-5">
        <BoardFilters clans={clans} counts={list.counts} />
      </div>

      {list.rows.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">No boards match.</p>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-card-border bg-card-bg">
          <table className="w-full min-w-[820px] text-left text-[13px]">
            <thead className="border-b border-card-border text-[11px] uppercase tracking-wide text-text-dim">
              <tr>
                <th className="px-3 py-2">Board</th>
                <th className="px-3 py-2">Clan</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Dates</th>
                <th className="px-3 py-2 text-right">Tiles</th>
                <th className="px-3 py-2 text-right">Teams</th>
                <th className="px-3 py-2 text-right">Players</th>
                {canCopy && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {list.rows.map((b) => (
                <tr key={b.id}>
                  <td className="px-3 py-2">
                    <ClanLink href={`/staff/boards/${b.id}`} className="font-medium text-gold hover:underline">
                      {b.name}
                    </ClanLink>
                  </td>
                  <td className="px-3 py-2">
                    <ClanLink href={`/staff/boards?clan=${b.clan.id}`} className="hover:underline">
                      {b.clan.name}
                    </ClanLink>
                  </td>
                  <td className="px-3 py-2 text-text-muted">{b.type}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_CLS[b.status]}`}>{BOARD_STATUS_LABEL[b.status]}</span>
                  </td>
                  <td className="px-3 py-2 text-text-muted">{dates(b.startDate, b.endDate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.tiles}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.teams}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.players}</td>
                  {canCopy && (
                    <td className="px-3 py-2 text-right">
                      <CopyBoardToLab eventId={b.id} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.pages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-sm">
          {list.page > 1 && (
            <ClanLink href={pageHref(list.page - 1)} className="text-gold hover:underline">
              Previous
            </ClanLink>
          )}
          <span className="text-text-muted">
            Page {list.page} of {list.pages}, {list.total} in all
          </span>
          {list.page < list.pages && (
            <ClanLink href={pageHref(list.page + 1)} className="text-gold hover:underline">
              Next
            </ClanLink>
          )}
        </div>
      )}
    </div>
  );
}
