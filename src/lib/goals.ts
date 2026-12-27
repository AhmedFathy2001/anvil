import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { playerGoals, tiles } from '@/db/schema';
import { defaultGoalBoard } from '@/lib/goalBoards';
import { simpleGoalTile, tileAsSimpleGoal, type SimpleGoal } from '@/lib/simpleGoalTiles';
import { closestGoals, type ClosestGoal } from '@/lib/closestGoals';
import { rateTableFor } from '@/lib/efficiency';
import { checkGoal, MAX_GOALS, type GoalInput } from '@/lib/goalRules';
import { goalProgress, type GoalRates, type GoalRow, type GoalView } from '@/lib/goalProgress';
import { BOSSES, SKILLS } from '@/lib/constants';
import { getAccountProfile } from '@/lib/memberProfile';
import { getCollectionLog } from '@/lib/clogRead';

// The one place simple goals are written — the plugin route and the profile page both come through
// here, so the cap and the "same goal again = new target" rule can't differ between them.
//
// A simple goal is a TILE on the character's "My goals" board (lib/goalBoards defaultGoalBoard,
// lib/simpleGoalTiles), so it shows on the goals page and the plugin tracks it like any board. The
// old player_goals rows move onto that board the first time the character's goals are read.

/** The board's tiles that are simple goals, oldest first. */
async function boardGoals(eventId: number): Promise<GoalRow[]> {
  // clan-scope: global -- one goals board's own cells.
  const rows = await db
    .select({
      id: tiles.id,
      tileType: tiles.tileType,
      trackedStat: tiles.trackedStat,
      statType: tiles.statType,
      statGoal: tiles.statGoal,
      countMode: tiles.countMode,
      targetNpcs: tiles.targetNpcs,
      rules: tiles.rules,
    })
    .from(tiles)
    .where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId), isNull(tiles.easeLevel)))
    .orderBy(asc(tiles.position), asc(tiles.id));
  return rows.map(tileAsSimpleGoal).filter((g): g is GoalRow => g != null);
}

async function addGoalTile(eventId: number, goal: SimpleGoal): Promise<void> {
  // clan-scope: global -- appended to the end of one goals board.
  const [{ max }] = await db.select({ max: sql<number | null>`max(${tiles.position})` }).from(tiles).where(eq(tiles.eventId, eventId));
  await db.insert(tiles).values({ eventId, position: (max ?? -1) + 1, ...simpleGoalTile(goal) });
}

/**
 * Move the character's old player_goals rows onto its board, once. Under a per-character lock so two
 * reads at once can't both copy them.
 */
async function moveOldGoals(accountId: number): Promise<void> {
  // clan-scope: global -- goals belong to an account, not a clan.
  const old = await db.select().from(playerGoals).where(eq(playerGoals.accountId, accountId)).orderBy(asc(playerGoals.id));
  if (old.length === 0) return;
  const eventId = await defaultGoalBoard(accountId, true);
  if (eventId == null) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7342001, ${accountId})`);
    // clan-scope: global -- re-read under the lock.
    const still = await tx.select().from(playerGoals).where(eq(playerGoals.accountId, accountId)).orderBy(asc(playerGoals.id));
    if (still.length === 0) return;
    const [{ max }] = await tx.select({ max: sql<number | null>`max(${tiles.position})` }).from(tiles).where(eq(tiles.eventId, eventId));
    let pos = (max ?? -1) + 1;
    for (const g of still) {
      const kind = g.kind === 'skill' || g.kind === 'boss' || g.kind === 'clog' ? g.kind : null;
      if (!kind) continue;
      await tx.insert(tiles).values({ eventId, position: pos++, ...simpleGoalTile({ kind, metric: g.metric, target: g.target, dueOn: g.dueOn }) });
    }
    await tx.delete(playerGoals).where(eq(playerGoals.accountId, accountId));
  });
}

export async function listGoals(accountId: number): Promise<GoalRow[]> {
  await moveOldGoals(accountId);
  const eventId = await defaultGoalBoard(accountId, false);
  return eventId == null ? [] : boardGoals(eventId);
}

/** Add (or retarget) a goal. Returns the refusal as text, or null when it's saved. */
export async function saveGoal(accountId: number, input: GoalInput): Promise<string | null> {
  const goal = checkGoal(input);
  if (!goal.ok) return goal.error;
  await moveOldGoals(accountId);
  const eventId = await defaultGoalBoard(accountId, true);
  if (eventId == null) return 'Your goals board couldn’t be made. Try again.';
  const goals = await boardGoals(eventId);
  const existing = goals.find((g) => g.kind === goal.kind && g.metric === goal.metric);
  const next: SimpleGoal = { kind: goal.kind, metric: goal.metric, target: goal.target, dueOn: goal.dueOn };
  if (existing) {
    // Same goal again = a new target (and deadline) for it, not a duplicate.
    const t = simpleGoalTile(next);
    await db.update(tiles).set({ label: t.label, statGoal: t.statGoal, rules: t.rules }).where(eq(tiles.id, existing.id));
    return null;
  }
  if (goals.length >= MAX_GOALS) return `Up to ${MAX_GOALS} goals — remove one first.`;
  await addGoalTile(eventId, next);
  return null;
}

export async function deleteGoal(accountId: number, id: number): Promise<void> {
  const eventId = await defaultGoalBoard(accountId, false);
  if (eventId == null) return;
  // Only a simple goal on this character's own quick-add board.
  if (!(await boardGoals(eventId)).some((g) => g.id === id)) return;
  await db.delete(tiles).where(and(eq(tiles.id, id), eq(tiles.eventId, eventId)));
}

/**
 * The plugin's You tab: each goal with where it stands, read exactly as the profile page reads it, so
 * the plugin only draws it. Still carries the bare goal fields older plugins read.
 */
export async function goalsWithProgress(accountId: number, rsn: string): Promise<GoalView[]> {
  return (await goalsAndClosest(accountId, rsn)).goals;
}

/** The same, with what the character is nearest to and hasn't made a goal of (lib/closestGoals). */
export async function goalsAndClosest(accountId: number, rsn: string): Promise<{ goals: GoalView[]; closest: ClosestGoal[] }> {
  const [rows, profile, log] = await Promise.all([listGoals(accountId), getAccountProfile(accountId), getCollectionLog(accountId, rsn)]);
  const stats = { skills: profile?.skills ?? [], bosses: profile?.bosses ?? [], pages: log.synced ? log.pages : null };
  const pages = stats.pages && log.pages.map((p) => {
    const owned = new Set(p.ownedIds);
    const odds = (log.catalogue[p.name] ?? []).filter((i) => !owned.has(i.id)).map((i) => log.rarityById[i.id] ?? null);
    return { ...p, rarest: odds.length && odds.every((o) => o != null) ? Math.max(...(odds as number[])) : null };
  });
  return {
    goals: rows.map((g) => goalProgress(g, stats)),
    closest: closestGoals({ ...stats, pages }, rows, rateTableFor(profile?.accountType)),
  };
}

/** What a profile page's GoalsCard needs: the goals with progress, and what may be picked. */
export async function goalsForProfile(
  accountId: number,
  stats: { skills: { key: string; xp: number }[]; bosses: { key: string; kc: number }[] },
  pages: { name: string; obtained: number; total: number }[] | null,
  /** Recent gains per day (last 7 days ÷ 7), for "on pace" on a goal with a deadline. */
  rates?: GoalRates,
): Promise<{ goals: GoalView[]; boardId: number | null; options: { skills: string[]; bosses: { key: string; label: string }[]; pages: string[] } }> {
  const rows = await listGoals(accountId);
  const boardId = await defaultGoalBoard(accountId, false);
  const goals = rows.map((g) => goalProgress(g, { skills: stats.skills, bosses: stats.bosses, pages }, { rates }));
  return {
    goals,
    boardId,
    options: {
      skills: SKILLS.filter((s) => s !== 'overall'),
      bosses: [...BOSSES].map((b) => ({ key: b.key, label: b.label })).sort((a, b) => a.label.localeCompare(b.label)),
      pages: (pages ?? []).map((p) => p.name),
    },
  };
}
