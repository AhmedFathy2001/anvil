import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { hasPlatformRole } from '@/lib/clanRoles';
import { requirePlatformPage } from '@/lib/platformAccess';
import { clanBoardCount, clansWithBoards, staffBoards } from '@/lib/staffBoards';
import { BOARD_STATUS_LABEL, isBoardStatus } from '@/lib/staffBoardsRules';

import { staffGoalBoardCounts, staffGoalBoards } from '@/lib/staffGoalBoards';

import BoardFilters from './BoardFilters';
import { dates, STATUS_CLS } from './boardsView';
import GoalBoardsTable from './GoalBoardsTable';
import CopyBoardToLab from './CopyBoardToLab';

export const dynamic = 'force-dynamic';

const ABOUT = {
  clans: 'Open one to read its tiles, or copy it into the tile lab to play it on your own character. Copying never changes the clan\'s board.',
  goals: 'One character\'s own goals, run by whoever verified that character.',
  prepared: 'Made by staff for a character nobody has verified yet, such as a creator\'s. Send the board\'s link: it becomes theirs when they verify the character with the plugin.',
};

/**
 * Every board, for platform staff, in three tabs: clans' boards, characters' goals boards, and the
 * goals boards staff prepared for a character nobody has claimed yet (a creator's, before they verify).
 *
 * Clan boards: look at one, or copy it whole into the tile lab and play
 * it on your own character the way its players would. No grant in the clan needed. The list itself
 * changes nothing; a board's own page lets staff (not support) correct its progress and tiles, each
 * change written to the staff log and the clan's audit log (lib/staffBoardEdit). Opening a board and
 * copying one are both written to the staff access log (/staff/audit).
 */
export default async function StaffBoardsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; clan?: string; status?: string; page?: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const canWrite = hasPlatformRole(actor.role, 'staff');
  const canCopy = canWrite;
  const sp = await searchParams;
  const tab = sp.tab === 'goals' || sp.tab === 'prepared' ? sp.tab : 'clans';
  const clanId = Number(sp.clan) || null;
  const status = isBoardStatus(sp.status) ? sp.status : null;
  const page = Number(sp.page) || 1;
  const [clanList, clans, goalList, clanCount, goalCounts] = await Promise.all([
    tab === 'clans' ? staffBoards({ q: sp.q, clanId, status, page }) : null,
    tab === 'clans' ? clansWithBoards() : undefined,
    tab === 'clans' ? null : staffGoalBoards({ prepared: tab === 'prepared', q: sp.q, clanId, page }),
    clanBoardCount(),
    staffGoalBoardCounts(),
  ]);
  const list = (clanList ?? goalList)!;
  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    if (tab !== 'clans') p.set('tab', tab);
    if (sp.q) p.set('q', sp.q);
    if (clanId) p.set('clan', String(clanId));
    if (status) p.set('status', status);
    p.set('page', String(page));
    return `/staff/boards?${p}`;
  };
  const tabs = [
    { key: 'clans', href: '/staff/boards', label: 'Clan boards', n: clanCount },
    { key: 'goals', href: '/staff/boards?tab=goals', label: 'Goal boards', n: goalCounts.goals },
    { key: 'prepared', href: '/staff/boards?tab=prepared', label: 'Prepared', n: goalCounts.prepared },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Boards</h1>
        {tab === 'prepared' && canWrite && (
          <ClanLink href="/goals" className="inline-flex min-h-10 items-center rounded-lg bg-gold px-3.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
            Prepare a board
          </ClanLink>
        )}
      </div>
      <nav aria-label="Kinds of board" className="mt-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-card-border">
        {tabs.map((t) => (
          <ClanLink
            key={t.key}
            href={t.href}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${tab === t.key ? 'border-gold text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'}`}
          >
            {t.label} <span className="ml-1 tabular-nums text-text-dim">{t.n}</span>
          </ClanLink>
        ))}
      </nav>
      <p className="mt-4 max-w-[75ch] text-sm text-text-muted">{ABOUT[tab]}</p>

      <div className="mt-4">
        <BoardFilters key={tab} clans={clans} counts={clanList?.counts} />
      </div>

      {list.rows.length === 0 && (
        <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">
          {tab === 'prepared' && !sp.q ? 'No prepared boards waiting for their owner.' : 'No boards match.'}
        </p>
      )}
      {goalList && goalList.rows.length > 0 && <GoalBoardsTable rows={goalList.rows} prepared={tab === 'prepared'} />}
      {clanList && clanList.rows.length > 0 && (
        <div className="mt-5 overflow-x-auto rounded-xl border border-card-border bg-card-bg">
          <table className="w-full min-w-[820px] text-left text-[13px]">
            <thead className="border-b border-card-border text-[12px] text-text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Board</th>
                <th className="px-3 py-2 font-medium">Clan</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Dates</th>
                <th className="px-3 py-2 text-right font-medium">Tiles</th>
                <th className="px-3 py-2 text-right font-medium">Teams</th>
                <th className="px-3 py-2 text-right font-medium">Players</th>
                {canCopy && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {clanList.rows.map((b) => (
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
