// The goals page's editor, database half (rules in lib/goalEditorRules): who may edit a board, and
// the writes themselves. A head-to-head board's goals are fixed once its race has started.

import { checkLevelReqs, goalItemIds, levelReqsJson, unlockReqsFor } from '@/lib/goalLevelReqs';
import { mergeEventRulesPatch } from '@/lib/eventRules';
import { isGoalHelper } from '@/lib/goalHelpers';
import { checkGoalAdd, checkGoalDue, checkGoalEdit, type GoalAddInput, type GoalTileFields } from '@/lib/goalEditorRules';
import { clogPageNames } from '@/lib/clogDataset';
import { cleanEventImageUrl } from '@/lib/eventImage';
import { syncDropTileCompletion } from '@/lib/submissions';
import { creditStatTilesForTeam } from '@/lib/statTileCredit';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, completions, eventParticipants, events, teams, tiles } from '@/db/schema';
import { goalBoard, goalViewer } from '@/lib/goalBoards';
import { logStaffAccess } from '@/lib/staffAccess';
import { mayManageGoals, MAX_GOALS_PER_BOARD, type GoalOwnerFacts } from '@/lib/goalBoardRules';

/**
 * `role`: the owner (or platform staff), or a helper the owner let in (lib/goalHelpers). `byStaff`: they
 * run it as platform staff, not as its owner, so what they change is written down (noteStaffEdit).
 */
export type EditableBoard = NonNullable<Awaited<ReturnType<typeof goalBoard>>> & { sides: number; role: 'owner' | 'helper'; byStaff: boolean; userId: number; rsn: string; facts: GoalOwnerFacts; viewer: { playerId: number | null; isPlatformStaff: boolean } };

/** The board when this session may edit it, else null. */
export async function editableGoalBoard(eventId: number, session: { userId: number; playerId?: number | null } | null): Promise<EditableBoard | null> {
  if (!session) return null;
  const board = await goalBoard(eventId);
  if (!board) return null;
  // clan-scope: global -- the board's own character.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, board.accountId), columns: { rsn: true, playerId: true, claimedAt: true } });
  if (!account) return null;
  const viewer = await goalViewer(session);
  const facts = { accountPlayerId: account.playerId, claimedAt: account.claimedAt };
  const role = mayManageGoals(viewer, facts) ? 'owner' : (await isGoalHelper(eventId, session.userId)) ? 'helper' : null;
  if (!role) return null;
  // clan-scope: global -- the board just resolved.
  const sides = await db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId));
  const byStaff = role === 'owner' && !mayManageGoals({ ...viewer, isPlatformStaff: false }, facts);
  return { ...board, sides: sides.length, role, byStaff, userId: session.userId, rsn: account.rsn, facts, viewer };
}

/** Write down a change platform staff made to somebody's board (/staff/audit). Nothing for the owner's own. */
export async function noteStaffEdit(board: EditableBoard, what: string): Promise<void> {
  if (!board.byStaff) return;
  await logStaffAccess(board.userId, { kind: 'goal_board_edit', clanId: board.event.clanId, term: `${board.rsn}, ${board.event.name}: ${what}` });
}

/** A started head-to-head race keeps the goals both sides agreed to. */
export function goalsLocked(board: EditableBoard): string | null {
  return board.sides > 1 ? 'The race has started: its goals are fixed.' : null;
}

export async function addGoal(eventId: number, tile: GoalTileFields, due: string | null = null): Promise<string | null> {
  // clan-scope: global -- one goals board's own cells.
  const cells = await db.select({ position: tiles.position }).from(tiles).where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId)));
  if (cells.length >= MAX_GOALS_PER_BOARD) return `A board holds up to ${MAX_GOALS_PER_BOARD} goals.`;
  const position = cells.reduce((m, c) => Math.max(m, c.position), -1) + 1;
  // An item that needs levels to use (lib/goalLevelReqs) brings them along, shown under the goal.
  const { ids, match } = goalItemIds({ tileType: tile.tileType ?? null, trackedItemIds: tile.trackedItemIds ?? null, itemRequirements: tile.itemRequirements ?? null });
  const goalReqs = levelReqsJson(unlockReqsFor(ids, match));
  await db.insert(tiles).values({ eventId, position, ...tile, statBasis: tile.statBasis ?? 'gain', goalReqs, goalDue: due });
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
  input: { label?: unknown; amount?: unknown; description?: unknown; icon?: unknown; due?: unknown; retrack?: unknown; reqs?: unknown },
): Promise<string | null> {
  // clan-scope: global -- one goals board's own cell.
  const [tile] = await db.select().from(tiles).where(and(eq(tiles.id, tileId), eq(tiles.eventId, eventId)));
  if (!tile) return 'That goal is gone.';
  // Counting something else: the same words as adding a goal (lib/goalEditorRules checkGoalAdd), and
  // they bring their own name and number, so the in-place rename and amount don't apply on top.
  const retrack = input.retrack != null && typeof input.retrack === 'object' ? (input.retrack as GoalAddInput) : null;
  let tracking: GoalTileFields | null = null;
  if (retrack) {
    const add = checkGoalAdd(retrack, retrack.kind === 'clog' ? clogPageNames() : undefined);
    if (!add.ok) return add.error;
    tracking = add.tile;
  }
  const checked = checkGoalEdit(tile, retrack ? { description: input.description } : input);
  if (!checked.ok) return checked.error;
  // A picture of the owner's own (lib/eventImage): only an upload of ours, or none to fall back to
  // the item's own art.
  const set: Partial<typeof tiles.$inferInsert> = { ...checked.patch };
  if (tracking) Object.assign(set, TRACKING_RESET, tracking);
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
  // Level lines: what the item needs refills when it counts other items; a hand edit wins over both.
  if (tracking) {
    const { ids, match } = goalItemIds({ tileType: tracking.tileType ?? null, trackedItemIds: tracking.trackedItemIds ?? null, itemRequirements: tracking.itemRequirements ?? null });
    set.goalReqs = levelReqsJson(unlockReqsFor(ids, match));
  }
  if (input.reqs !== undefined) {
    const reqs = checkLevelReqs(input.reqs);
    if (!reqs.ok) return reqs.error;
    set.goalReqs = reqs.value;
  }
  if (Object.keys(set).length === 0) return null;
  await db.update(tiles).set(set).where(eq(tiles.id, tileId));
  const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId)).limit(1);
  // A goal counting something new starts over: whatever finished the old one says nothing of this.
  if (tracking) await db.delete(completions).where(eq(completions.tileId, tileId));
  if (team && (tracking || checked.patch.statGoal != null || checked.patch.requiredAmount != null)) {
    const fresh = { ...tile, ...set };
    if (fresh.trackedStat && fresh.statType && fresh.statGoal && !fresh.autoTrackDisabled) {
      await creditStatTilesForTeam({ eventId, teamId: team.id, statTiles: [fresh as typeof tile] }).catch(() => {});
    } else if (fresh.tileType === 'drop') {
      await syncDropTileCompletion(tileId, team.id, { silent: true }).catch(() => {});
    }
  }
  return null;
}

/** Every column a goal's kind sets, cleared before another kind's are written over them. */
const TRACKING_RESET: Partial<typeof tiles.$inferInsert> = {
  tileType: 'standard',
  trackedStat: null,
  statType: null,
  statGoal: null,
  statBasis: 'gain',
  trackedItemIds: null,
  itemRequirements: null,
  requiredAmount: null,
  targetNpcs: null,
  sourceNpcs: null,
  conditions: null,
  countMode: null,
  groupMode: null,
  setsRequired: null,
};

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
