// Helpers on a goals board (a streamer's mods): the owner sends one link, whoever opens it signed in
// joins. A helper edits goals, ticks manual ones, sets their dates and hides cheers; only the owner
// deletes the board, flips its switches or changes who helps.

import { randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { goalBoardHelperLinks, goalBoardHelpers, users } from '@/db/schema';

/** A board takes this many helpers; a stream's mod team fits well inside it. */
export const MAX_GOAL_HELPERS = 25;

export async function isGoalHelper(eventId: number, userId: number | null | undefined): Promise<boolean> {
  if (!userId) return false;
  // clan-scope: global -- one board's own helper row.
  const row = await db.query.goalBoardHelpers.findFirst({ where: and(eq(goalBoardHelpers.eventId, eventId), eq(goalBoardHelpers.userId, userId)), columns: { userId: true } });
  return !!row;
}

export async function goalHelpersOf(eventId: number): Promise<{ userId: number; name: string }[]> {
  // clan-scope: global -- one board's own helpers.
  return db
    .select({ userId: goalBoardHelpers.userId, name: users.displayName })
    .from(goalBoardHelpers)
    .innerJoin(users, eq(users.id, goalBoardHelpers.userId))
    .where(eq(goalBoardHelpers.eventId, eventId))
    .orderBy(asc(goalBoardHelpers.createdAt));
}

/** The board's helper link token, made on first ask; `fresh` replaces it so the old link stops working. */
export async function goalHelperToken(eventId: number, fresh = false): Promise<string> {
  // clan-scope: global -- one board's own link.
  const row = await db.query.goalBoardHelperLinks.findFirst({ where: eq(goalBoardHelperLinks.eventId, eventId) });
  if (row && !fresh) return row.token;
  const token = randomBytes(18).toString('base64url');
  await db
    .insert(goalBoardHelperLinks)
    .values({ eventId, token })
    .onConflictDoUpdate({ target: goalBoardHelperLinks.eventId, set: { token, createdAt: new Date().toISOString().slice(0, 19).replace('T', ' ') } });
  return token;
}

/** The board a helper link opens, or null when it was replaced or never was. */
export async function goalBoardOfHelperToken(token: string): Promise<number | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  // clan-scope: global -- looked up by its own unguessable token.
  const row = await db.query.goalBoardHelperLinks.findFirst({ where: eq(goalBoardHelperLinks.token, token), columns: { eventId: true } });
  return row?.eventId ?? null;
}

/** Join a board as a helper through its link. Null when done (or already a helper), else why not. */
export async function joinGoalHelpers(token: string, userId: number): Promise<{ eventId: number } | { error: string }> {
  const eventId = await goalBoardOfHelperToken(token);
  if (!eventId) return { error: 'This helper link was replaced or doesn’t exist. Ask for a new one.' };
  if (await isGoalHelper(eventId, userId)) return { eventId };
  const now = await goalHelpersOf(eventId);
  if (now.length >= MAX_GOAL_HELPERS) return { error: `A board takes up to ${MAX_GOAL_HELPERS} helpers.` };
  await db.insert(goalBoardHelpers).values({ eventId, userId }).onConflictDoNothing();
  return { eventId };
}

export async function removeGoalHelper(eventId: number, userId: number): Promise<void> {
  await db.delete(goalBoardHelpers).where(and(eq(goalBoardHelpers.eventId, eventId), eq(goalBoardHelpers.userId, userId)));
}
