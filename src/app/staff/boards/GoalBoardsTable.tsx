import type { StaffGoalBoardRow } from '@/lib/staffGoalBoards';
import { BOARD_STATUS_LABEL } from '@/lib/staffBoardsRules';

import { dates, STATUS_CLS } from './boardsView';

/** Goals boards by character. Each opens on its own page (/goals/<id>), where staff can edit it. */
export default function GoalBoardsTable({ rows, prepared }: { rows: StaffGoalBoardRow[]; prepared: boolean }) {
  return (
    <div className="mt-5 overflow-x-auto rounded-xl border border-card-border bg-card-bg">
      <table className="w-full min-w-[620px] text-left text-[13px]">
        <thead className="border-b border-card-border text-[12px] text-text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Character</th>
            <th className="px-3 py-2 font-medium">Board</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Dates</th>
            {prepared && <th className="px-3 py-2 font-medium">Prepared by</th>}
            <th className="px-3 py-2 font-medium">Shown on Anvil</th>
            <th className="px-3 py-2 text-right font-medium">Goals</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {rows.map((b) => (
            <tr key={b.id}>
              <td className="px-3 py-2">
                <a href={`/p/${encodeURIComponent(b.rsn)}`} /* clan-prefix: platform */ className="hover:underline">
                  {b.rsn}
                </a>
              </td>
              <td className="px-3 py-2">
                <a href={`/goals/${b.id}`} /* clan-prefix: platform -- goals boards live on the apex */ className="inline-flex min-h-8 items-center font-medium text-gold hover:underline">
                  {b.name}
                </a>
              </td>
              <td className="px-3 py-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_CLS[b.status]}`}>{BOARD_STATUS_LABEL[b.status]}</span>
              </td>
              <td className="px-3 py-2 text-text-muted">{dates(b.startDate, b.endDate)}</td>
              {prepared && <td className="px-3 py-2 text-text-muted">{b.preparedBy ?? 'Nobody'}</td>}
              <td className="px-3 py-2 text-text-muted">{b.listed ? 'Yes' : 'No'}</td>
              <td className="px-3 py-2 text-right tabular-nums">{b.goals}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
