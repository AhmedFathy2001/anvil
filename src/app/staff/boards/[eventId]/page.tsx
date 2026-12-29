import { notFound } from 'next/navigation';
import { asc, eq, inArray } from 'drizzle-orm';

import ClanLink from '@/components/ClanLink';
import { db } from '@/db';
import { hosts, completions, eventParticipants, events, submissions, teams, tiles } from '@/db/schema';
import { hasPlatformRole } from '@/lib/clanRoles';
import { nestParts } from '@/lib/combo';
import { getCofferBalance } from '@/lib/coffer';
import { canTurnIntoMission, eventAxes, supportsMissions, supportsContests, supportsFirstOnly } from '@/lib/eventAxes';
import { eventEditLocked } from '@/lib/eventLock';
import { parseEventRules } from '@/lib/eventRules';
import { isLabClan } from '@/lib/lab';
import { requirePlatformPage } from '@/lib/platformAccess';
import { getTierBands } from '@/lib/pluginConfig';
import { tilesFrozenByStart } from '@/lib/practiceRules';
import { logStaffAccess } from '@/lib/staffAccess';
import { clansOpenTo } from '@/lib/staffStepIn';
import { modeLabel } from '@/lib/staffBoards';
import { boardStatus, BOARD_STATUS_LABEL } from '@/lib/staffBoardsRules';
import { canEditClanBoard } from '@/lib/staffBoardEditRules';
import type { Submission, Tile } from '@/lib/types';
import { isPointsMode } from '@/lib/utils';

import CopyBoardToLab from '../CopyBoardToLab';
import { dates, MANAGE_REASONS, STATUS_CLS } from '../boardsView';
import ManageAsStaff from '../ManageAsStaff';
import StaffBoardClient from './StaffBoardClient';

export const dynamic = 'force-dynamic';

/**
 * One clan's board, for platform staff: every tile with what it asks for, each team's progress on it
 * and the credits behind that. Support reads; staff and up can also correct it (a credit's amount, a
 * credit removed, a tile marked done or not, the tile itself), each change through the clan's own
 * save path and written to both the staff log and the clan's audit log (lib/staffBoardEdit). The
 * whole board copies into the lab in one click, or a single tile through "Test in lab". Opening it is
 * written to the staff access log (/staff/audit).
 */
export default async function StaffBoardPage({ params }: { params: Promise<{ eventId: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const id = Number((await params).eventId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  // clan-scope: global -- platform staff, reading any clan's board.
  const [row] = await db
    .select({ event: events, clan: { id: hosts.id, name: hosts.name, slug: hosts.slug, kind: hosts.kind } })
    .from(events)
    .innerJoin(hosts, eq(hosts.id, events.clanId))
    .where(eq(events.id, id))
    .limit(1);
  if (!row || (await isLabClan(row.event.clanId))) notFound();
  const { event, clan } = row;
  await logStaffAccess(actor.user.userId, { kind: 'clan_board', clanId: clan.id, term: `#${event.id} ${event.name}` });
  const canCopy = hasPlatformRole(actor.role, 'staff');
  const openTo = canCopy ? await clansOpenTo(actor.user.userId) : new Set<number>();
  // Rendering only: every write re-checks the role live (lib/staffBoardEdit staffBoardEditor).
  const canEdit = canEditClanBoard(actor.role);

  // clan-scope: global -- this one event's rows, the event settled above.
  const [rawTiles, teamRows, people, tierBands] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, id)).orderBy(asc(tiles.position), asc(tiles.id)),
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, id)).orderBy(asc(teams.id)),
    db.select({ id: eventParticipants.id, name: eventParticipants.name, teamId: eventParticipants.teamId }).from(eventParticipants).where(eq(eventParticipants.eventId, id)),
    getTierBands(clan.id),
  ]);
  const tileIds = rawTiles.map((t) => t.id);
  // clan-scope: global -- completions and credits on this event's tiles only (tileIds above).
  const [doneRows, subRows] = tileIds.length
    ? await Promise.all([
        db
          .select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt, creditPlayerId: completions.creditPlayerId })
          .from(completions)
          .where(inArray(completions.tileId, tileIds)),
        // Only what the page shows and the progress rule reads (hooks/useDropProgress), not the raw evidence columns.
        db
          .select({
            id: submissions.id,
            tileId: submissions.tileId,
            teamId: submissions.teamId,
            playerId: submissions.playerId,
            creditPlayerId: submissions.creditPlayerId,
            amount: submissions.amount,
            imageUrl: submissions.imageUrl,
            note: submissions.note,
            createdAt: submissions.createdAt,
            itemId: submissions.itemId,
            durationSeconds: submissions.durationSeconds,
            flaggedReason: submissions.flaggedReason,
            source: submissions.source,
            worldMode: submissions.worldMode,
            goal: submissions.goal,
          })
          .from(submissions)
          .where(inArray(submissions.tileId, tileIds))
          .orderBy(asc(submissions.createdAt), asc(submissions.id)),
      ])
    : [[], []];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const credits: Submission[] = subRows.map((s) => ({
    ...s,
    uploaderName: s.playerId ? nameOf.get(s.playerId) ?? 'Unknown' : null,
    creditPlayerName: s.creditPlayerId ? nameOf.get(s.creditPlayerId) ?? 'Unknown' : null,
  }));

  const board: Tile[] = nestParts(rawTiles);
  const status = boardStatus(event);
  const rules = parseEventRules(event.rules);
  const axes = eventAxes(event);
  // Team-shaped tile options mean nothing on a one-person-a-side ladder (as the clan's tile page decides).
  const perTeam = new Map<number, number>();
  for (const p of people) if (p.teamId != null) perTeam.set(p.teamId, (perTeam.get(p.teamId) ?? 0) + 1);
  const teamPlay = axes.competitors === 'teams' || [...perTeam.values()].some((n) => n > 1);
  const missionsAllowed = supportsMissions(axes);
  const coffer = canEdit && missionsAllowed ? await getCofferBalance(clan.id) : null;

  return (
    <div>
      <ClanLink href="/staff/boards" className="text-sm text-text-muted hover:text-gold">
        ← Boards
      </ClanLink>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold break-words">{event.name}</h1>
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
          <div className="sm:text-right">
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <ManageAsStaff clans={[{ ...clan, open: openTo.has(clan.id) }]} path={`/admin/events/${event.id}`} label="Manage as the clan does" title={`Manage ${event.name}`} reasons={MANAGE_REASONS} />
              <CopyBoardToLab eventId={event.id} size="md" />
            </div>
            <p className="mt-1 max-w-xs text-[11px] text-text-muted">
              All {board.length} tiles and the rules, on a private board on your own character. Nothing here changes.
            </p>
          </div>
        )}
      </div>

      <StaffBoardClient
        event={{ id: event.id, name: event.name, clanName: clan.name, scoringMode: event.scoringMode ?? null }}
        tiles={board}
        teams={teamRows}
        completions={doneRows}
        credits={credits}
        canEdit={canEdit}
        canLab={canCopy}
        locked={eventEditLocked(event)}
        editor={{
          eventStarted: tilesFrozenByStart(event),
          pointsMode: isPointsMode(event.scoringMode),
          challenge: rules.challenge === true,
          tierBands,
          teamPlay,
          missionsAllowed: canTurnIntoMission(axes),
          contestsAllowed: supportsContests(axes),
          firstAllowed: supportsFirstOnly(axes),
          cofferAvailable: coffer?.available ?? null,
        }}
      />
    </div>
  );
}
