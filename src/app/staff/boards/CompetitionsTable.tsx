import ClanLink from '@/components/ClanLink';
import { clanPathOf } from '@/lib/clanScopedPaths';
import type { StaffCompetitionRow } from '@/lib/staffCompetitions';
import { BOARD_STATUS_LABEL } from '@/lib/staffBoardsRules';

import { dates, MANAGE_REASONS, STATUS_CLS } from './boardsView';
import ManageAsStaff from './ManageAsStaff';

/** Every clan's weekly competitions. The name opens its standings; Manage, its clan's admin page for it. */
export default function CompetitionsTable({ rows, openTo, canWrite }: { rows: StaffCompetitionRow[]; openTo: Set<number>; canWrite: boolean }) {
  return (
    <div className="mt-5 overflow-x-auto rounded-xl border border-card-border bg-card-bg">
      <table className="w-full min-w-[760px] text-left text-[13px]">
        <thead className="border-b border-card-border text-[12px] text-text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Competition</th>
            <th className="px-3 py-2 font-medium">Clan</th>
            <th className="px-3 py-2 font-medium">Type</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Dates</th>
            <th className="px-3 py-2 text-right font-medium">Players</th>
            {canWrite && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {rows.map((c) => (
            <tr key={c.id}>
              <td className="px-3 py-2">
                <ClanLink href={clanPathOf(c.clan, `/weekly/${c.id}`)} className="font-medium text-gold hover:underline">
                  {c.name}
                </ClanLink>
              </td>
              <td className="px-3 py-2">
                <ClanLink href={`/staff/boards?tab=competitions&clan=${c.clan.id}`} className="hover:underline">
                  {c.clan.name}
                </ClanLink>
              </td>
              <td className="px-3 py-2 text-text-muted">{c.type}</td>
              <td className="px-3 py-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_CLS[c.status]}`}>{BOARD_STATUS_LABEL[c.status]}</span>
              </td>
              <td className="px-3 py-2 text-text-muted">{dates(c.startDate, c.endDate)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{c.players}</td>
              {canWrite && (
                <td className="px-3 py-2 text-right">
                  <ManageAsStaff clans={[{ ...c.clan, open: openTo.has(c.clan.id) }]} path={`/admin/events/weekly/${c.id}`} label="Manage" title={`Manage ${c.name}`} reasons={MANAGE_REASONS} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
