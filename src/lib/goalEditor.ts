// The goals page's editor, database half (rules in lib/goalEditorRules): who may edit a board, and
// the writes themselves. A head-to-head board's goals are fixed once its race has started.

import { mergeEventRulesPatch } from '@/lib/eventRules';
import { isGoalHelper } from '@/lib/goalHelpers';
import { checkGoalDue, checkGoalEdit, goalItemIds } from '@/lib/goalEditorRules';
import { cleanEventImageUrl } from '@/lib/eventImage';
import { syncDropTileCompletion } from '@/lib/submissions';
import { creditStatTilesForTeam } from '@/lib/statTileCredit';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventParticipants, events, teams, tiles } from '@/db/schema';
import { isPlatformStaff } from '@/lib/analytics';
import { goalBoard, mayManageCharacterGoals } from '@/lib/goalBoards';
import { MAX_GOALS_PER_BOARD } from '@/lib/goalBoardRules';
import type { GoalTileFields } from '@/lib/goalEditorRules';

/** `role`: the owner (or platform staff), or a helper the owner let in (lib/goalHelpers). */
export type EditableBoard = NonNullable<Awaited<ReturnType<typeof goalBoard>>> & { sides: number; role: 'owner' | 'helper' };

/** The board when this session may edit it, else null. */
export async function editableGoalBoard(eventId: number, session: { userId: number; playerId?: number | null } | null): Promise<EditableBoard | null> {
  if (!session) return null;
  const board = await goalBoard(eventId);
  if (!board) return null;
  const viewer = { playerId: session.playerId ?? null, isPlatformStaff: await isPlatformStaff(session.userId) };
  const role = (await mayManageCharacterGoals(board.accountId, viewer)) ? 'owner' : (await isGoalHelper(eventId, session.userId)) ? 'helper' : null;
  if (!role) return null;
  // clan-scope: global -- the board just resolved.
  const sides = await db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId));
  return { ...board, sides: sides.length, role };
}

/** A started head-to-head race keeps the goals both sides agreed to. */
export function goalsLocked(board: EditableBoard): string | null {
  return board.sides > 1 ? 'The race has started: its goals are fixed.' : null;
}

export async function addGoal(eventId: number, tile: GoalTileFields): Promise<string | null> {
  // clan-scope: global -- one goals board's own cells.
  const cells = await db.select({ position: tiles.position }).from(tiles).where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId)));
  if (cells.length >= MAX_GOALS_PER_BOARD) return `A board holds up to ${MAX_GOALS_PER_BOARD} goals.`;
  const position = cells.reduce((m, c) => Math.max(m, c.position), -1) + 1;
  await db.insert(tiles).values({ eventId, position, ...tile, statBasis: tile.statBasis ?? 'gain' });
  return null;
}

/**
 * Rename a goal or change its amount (lib/goalEditorRules checkGoalEdit). A lowered amount the
 * character already meets is credited at once, the way an admin's "Recheck all tiles" would; a
 * goal already done stays done.
 */
export async function editGoal(
  eventId: number,
  tileId: number,
  input: { label?: unknown; amount?: unknown; description?: unknown; icon?: unknown; due?: unknown; itemIds?: unknown },
): Promise<string | null> {
  // clan-scope: global -- one goals board's own cell.
  const [tile] = await db.select().from(tiles).where(and(eq(tiles.id, tileId), eq(tiles.eventId, eventId)));
  if (!tile) return 'That goal is gone.';
  const checked = checkGoalEdit(tile, input);
  if (!checked.ok) return checked.error;
  // A picture of the owner's own (lib/eventImage): only an upload of ours, or none to fall back to
  // the item's own art.
  const set: Partial<typeof tiles.$inferInsert> = { ...checked.patch };
  if (input.icon !== undefined) {
    const icon = cleanEventImageUrl(input.icon);
    if (!icon.ok) return icon.error;
    set.icon = icon.value;
  }
  if (input.due !== undefined) {
    const due = checkGoalDue(input.due);
    if (!due.ok) return due.error;
    set.goalDue = due.value;
  }
  // An item goal's items: the same pick as adding it, any of them counts.
  let itemsChanged = false;
  if (input.itemIds !== undefined) {
    if (tile.tileType !== 'drop' || !tile.trackedItemIds) return 'Only an item goal has items to change.';
    const ids = goalItemIds(input.itemIds);
    if (ids.length === 0) return 'Pick at least one item.';
    const next = JSON.stringify(ids);
    if (next !== tile.trackedItemIds) {
      set.trackedItemIds = next;
      itemsChanged = true;
    }
  }
  if (Object.keys(set).length === 0) return null;
  await db.update(tiles).set(set).where(eq(tiles.id, tileId));
  if (checked.patch.statGoal != null || checked.patch.requiredAmount != null || itemsChanged) {
    const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId)).limit(1);
    if (team) {
      const fresh = { ...tile, ...checked.patch };
      if (fresh.trackedStat && fresh.statType && fresh.statGoal && !fresh.autoTrackDisabled) {
        await creditStatTilesForTeam({ eventId, teamId: team.id, statTiles: [fresh] }).catch(() => {});
      } else {
        await syncDropTileCompletion(tileId, team.id, { silent: true }).catch(() => {});
      }
    }
  }
  return null;
}

export async function removeGoal(eventId: number, tileId: number): Promise<boolean> {
  const gone = await db.delete(tiles).where(and(eq(tiles.id, tileId), eq(tiles.eventId, eventId))).returning({ id: tiles.id });
  return gone.length > 0;
}

/** Rename a board or move its end date (null = none). */
export async function updateGoalBoard(eventId: number, patch: { name?: string; endDate?: string | null; invite?: boolean }): Promise<void> {
  const set: Partial<typeof events.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.endDate !== undefined) set.endDate = patch.endDate;
  if (patch.invite !== undefined) {
    // clan-scope: global -- the board's own event row.
    const row = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { rules: true } });
    // Into the stored object, so turning it back on leaves no key behind.
    set.rules = JSON.stringify(mergeEventRulesPatch(row?.rules, { noBoardInvite: patch.invite ? null : true }));
  }
  if (Object.keys(set).length) await db.update(events).set(set).where(eq(events.id, eventId));
}

/** Tick a manual goal done, or undo it, for the board's own character. */
export async function setManualGoalDone(board: EditableBoard, tileId: number, done: boolean): Promise<string | null> {
  // clan-scope: global -- the board's own cell and its own player.
  const tile = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tileId), eq(tiles.eventId, board.event.id)) });
  if (!tile || tile.tileType !== 'standard' || tile.trackedStat) return 'Only a goal you tick yourself can be ticked here.';
  const player = await db.query.eventParticipants.findFirst({ where: and(eq(eventParticipants.eventId, board.event.id), eq(eventParticipants.accountId, board.accountId)) });
  if (!player?.teamId) return 'This board has no player.';
  if (done) {
    await db
      .insert(completions)
      .values({ tileId, teamId: player.teamId, creditPlayerId: player.id })
      .onConflictDoNothing();
  } else {
    await db.delete(completions).where(and(eq(completions.tileId, tileId), eq(completions.teamId, player.teamId)));
  }
  return null;
}
