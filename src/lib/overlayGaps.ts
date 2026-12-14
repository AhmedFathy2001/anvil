/**
 * Overlays seen but not drawn: RuneLite overlays a recording showed drawn (`ov`, Anvil Reel) that the site
 * doesn't redraw yet (lib/replay3d/overlays/overlayMap). Each session and live stream keeps its own list (the
 * recorder's note: "2 plugins on screen aren't shown here yet"), and replay_overlay_gaps counts, per overlay, the
 * recordings and the people that showed it. The count holds no user id: a person counts once per overlay while
 * any recording of theirs still names it (a person whose recordings have all gone may count again later).
 */
import { and, desc, eq, ne, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replayOverlayGaps, replaySessions, replayStreams } from '@/db/schema';
import { pluginsNotDrawn } from '@/lib/replay3d/overlays/overlayMap';

const MAX = 60;

/** Adds a recording's newly seen not-drawn overlays to its own list and to the counts. Returns those new to it. */
export async function noteOverlayGaps(where: { session: number } | { stream: number }, userId: number, ids: readonly string[], now = new Date()): Promise<string[]> {
  if (!ids.length) return [];
  const isSession = 'session' in where;
  const rowId = isSession ? where.session : where.stream;
  return db.transaction(async (tx) => {
    const [row] = isSession
      ? await tx.select({ list: replaySessions.overlaysMissing }).from(replaySessions).where(eq(replaySessions.id, rowId)).for('update').limit(1)
      : await tx.select({ list: replayStreams.overlaysMissing }).from(replayStreams).where(eq(replayStreams.id, rowId)).for('update').limit(1);
    if (!row) return [];
    const held = new Set(Array.isArray(row.list) ? row.list : []);
    const fresh = ids.filter((id) => !held.has(id)).slice(0, Math.max(0, MAX - held.size));
    if (!fresh.length) return [];
    const list = [...held, ...fresh].sort();
    if (isSession) await tx.update(replaySessions).set({ overlaysMissing: list }).where(eq(replaySessions.id, rowId));
    else await tx.update(replayStreams).set({ overlaysMissing: list }).where(eq(replayStreams.id, rowId));
    for (const id of fresh) {
      const has = sql`${JSON.stringify([id])}::jsonb`;
      const [s] = await tx
        .select({ id: replaySessions.id })
        .from(replaySessions)
        .where(and(eq(replaySessions.userId, userId), sql`${replaySessions.overlaysMissing} @> ${has}`, isSession ? ne(replaySessions.id, rowId) : sql`true`))
        .limit(1);
      const [l] = s
        ? [s]
        : await tx
            .select({ id: replayStreams.id })
            .from(replayStreams)
            .where(and(eq(replayStreams.userId, userId), sql`${replayStreams.overlaysMissing} @> ${has}`, isSession ? sql`true` : ne(replayStreams.id, rowId)))
            .limit(1);
      const newUser = l ? 0 : 1;
      await tx
        .insert(replayOverlayGaps)
        .values({ overlay: id, users: newUser, recordings: 1, lastSeenAt: now })
        .onConflictDoUpdate({
          target: replayOverlayGaps.overlay,
          set: { users: sql`${replayOverlayGaps.users} + ${newUser}`, recordings: sql`${replayOverlayGaps.recordings} + 1`, lastSeenAt: now },
        });
    }
    return fresh;
  });
}

export interface OverlayGapRow {
  overlay: string;
  users: number;
  recordings: number;
  lastSeenAt: string;
}

/** Staff: the overlays seen but not drawn, most people first. */
export async function overlayGaps(limit = 200): Promise<OverlayGapRow[]> {
  const rows = await db.select().from(replayOverlayGaps).orderBy(desc(replayOverlayGaps.users), desc(replayOverlayGaps.recordings)).limit(limit);
  return rows.map((r) => ({ overlay: r.overlay, users: r.users, recordings: r.recordings, lastSeenAt: r.lastSeenAt.toISOString() }));
}

/** The recorder's note for their own live stream or session: the plugins on screen not shown here yet. */
export async function ownOverlayNote(where: { session: number } | { stream: number }, userId: number): Promise<string[]> {
  const [row] =
    'session' in where
      ? await db
          .select({ list: replaySessions.overlaysMissing })
          .from(replaySessions)
          .where(and(eq(replaySessions.id, where.session), eq(replaySessions.userId, userId)))
          .limit(1)
      : await db
          .select({ list: replayStreams.overlaysMissing })
          .from(replayStreams)
          .where(and(eq(replayStreams.id, where.stream), eq(replayStreams.userId, userId)))
          .limit(1);
  return row && Array.isArray(row.list) ? pluginsNotDrawn(row.list) : [];
}
