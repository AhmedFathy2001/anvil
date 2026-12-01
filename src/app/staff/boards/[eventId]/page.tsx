import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';

import ClanLink from '@/components/ClanLink';
import TestInLabButton from '@/components/TestInLabButton';
import TileTargets from '@/components/TileTargets';
import { db } from '@/db';
import { clans, events, tiles } from '@/db/schema';
import { hasPlatformRole } from '@/lib/clanRoles';
import { nestParts } from '@/lib/combo';
import { partGoalText } from '@/lib/comboPartGoal';
import { isLabClan } from '@/lib/lab';
import { requirePlatformPage } from '@/lib/platformAccess';
import { logStaffAccess } from '@/lib/staffAccess';
import { modeLabel } from '@/lib/staffBoards';
import { boardStatus, BOARD_STATUS_LABEL } from '@/lib/staffBoardsRules';
import { tileKindBadge } from '@/lib/tileKinds';

import CopyBoardToLab from '../CopyBoardToLab';
import { dates, STATUS_CLS } from '../boardsView';

export const dynamic = 'force-dynamic';

/**
 * One clan's board, read-only, for platform staff: every tile with what it asks for, the whole board
 * copied into the lab in one click, or a single tile through "Test in lab". Opening it is written to
 * the staff access log (/staff/audit).
 */
export default async function StaffBoardPage({ params }: { params: Promise<{ eventId: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const id = Number((await params).eventId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  // clan-scope: global -- platform staff, reading any clan's board (read-only).
  const [row] = await db
    .select({ event: events, clan: { id: clans.id, name: clans.name } })
    .from(events)
    .innerJoin(clans, eq(clans.id, events.clanId))
    .where(eq(events.id, id))
    .limit(1);
  if (!row || (await isLabClan(row.event.clanId))) notFound();
  const { event, clan } = row;
  await logStaffAccess(actor.user.userId, { kind: 'clan_board', clanId: clan.id, term: `#${event.id} ${event.name}` });
  const canCopy = hasPlatformRole(actor.role, 'staff');
  const board = nestParts(await db.select().from(tiles).where(eq(tiles.eventId, id)).orderBy(asc(tiles.position), asc(tiles.id)));
  const status = boardStatus(event);

  return (
    <div>
      <ClanLink href="/staff/boards" className="text-sm text-text-muted hover:text-gold">
        ← Boards
      </ClanLink>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{event.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-text-muted">
            <ClanLink href={`/staff/clans/${clan.id}`} className="text-gold hover:underline">
              {clan.name}
            </ClanLink>
            <span>{modeLabel(event.format, event.scoringMode, event.rules)}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_CLS[status]}`}>{BOARD_STATUS_LABEL[status]}</span>
            <span>{dates(event.startDate, event.endDate)}</span>
            {event.practice && <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px]">Practice board</span>}
          </p>
        </div>
        {canCopy && (
          <div className="text-right">
            <CopyBoardToLab eventId={event.id} size="md" />
            <p className="mt-1 max-w-xs text-[11px] text-text-muted">
              All {board.length} tiles and the rules, on a private board on your own character. Nothing here changes.
            </p>
          </div>
        )}
      </div>

      {board.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">No tiles yet.</p>
      ) : (
        <ol className="mt-5 space-y-2">
          {board.map((t, i) => {
            const badge = tileKindBadge(t);
            return (
              <li key={t.id} className="rounded-xl border border-card-border bg-card-bg px-4 py-3">
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                    <span className="w-7 text-xs tabular-nums text-text-dim">{i + 1}</span>
                    <span className="font-medium">{t.label}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${badge.cls}`}>{badge.label}</span>
                    {t.mission === 1 && <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-[11px] text-purple-300">Mission</span>}
                    {event.scoringMode === 'points' && <span className="text-xs text-text-muted">{t.points} pts</span>}
                    {t.parts && t.parts.length > 0 && <span className="text-xs text-text-muted">{t.parts.length} parts</span>}
                  </summary>
                  <div className="mt-3 space-y-2 pl-9 text-sm">
                    {t.description && <p className="whitespace-pre-line text-text-muted">{t.description}</p>}
                    <TileTargets tile={t} />
                    {t.parts && t.parts.length > 0 && (
                      <ul className="space-y-2 border-l border-card-border pl-3">
                        {t.parts.map((p) => (
                          <li key={p.id} className="space-y-1">
                            <p className="flex flex-wrap items-center gap-2">
                              <span>{p.label}</span>
                              <span className={`rounded px-1.5 py-0.5 text-[11px] ${tileKindBadge(p).cls}`}>{tileKindBadge(p).label}</span>
                            </p>
                            {partGoalText(p) && <p className="text-foreground/80">{partGoalText(p)}</p>}
                            <TileTargets tile={p} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {t.easier && t.easier.length > 0 && (
                      <p className="text-xs text-text-muted">Easier options: {t.easier.map((e) => e.label).join(', ')}</p>
                    )}
                    {canCopy && <TestInLabButton tileId={t.id} mission={t.mission === 1} />}
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
