import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replaySessions, replayStreams } from '@/db/schema';
import { checkTitle, fromStreamKey, recordingTitle } from '@/lib/replayTitleRules';

/**
 * Titles for live streams and recordings, the database half (lib/replayTitleRules has the rules). Only the
 * owner writes one. A kept stream's recording carries the stream's title until its owner renames it apart.
 * A title never touches a recording's updated_at (that is how a recording still being written is told).
 */

export type TitleChange = { ok: true; title: string | null } | { ok: false; status: number; error: string };

/** The kept stream's recordings (the one it writes into, and the one shared after it) take the new title when they follow it. */
async function followIntoRecordings(s: { userId: number; keepSessionId: number | null; replaySessionId: number | null }, oldTitle: string | null, title: string | null): Promise<void> {
  const ids = [...new Set([s.keepSessionId, s.replaySessionId].filter((x): x is number => x != null))];
  if (!ids.length) return;
  await db
    .update(replaySessions)
    .set({ title })
    .where(and(inArray(replaySessions.id, ids), eq(replaySessions.userId, s.userId), oldTitle == null ? isNull(replaySessions.title) : or(isNull(replaySessions.title), eq(replaySessions.title, oldTitle))));
}

/**
 * The streamer titles their stream (POST /api/live/:key/host {title}); live or after. Anyone else: 403.
 * `s` is the stream as the route's gate read it (its title then is the old one).
 */
export async function setStreamTitle(
  s: { id: number; userId: number; title: string | null; keepSessionId: number | null; replaySessionId: number | null },
  actorId: number,
  raw: unknown,
): Promise<TitleChange> {
  if (actorId !== s.userId) return { ok: false, status: 403, error: 'Only the streamer can change this.' };
  const c = checkTitle(raw);
  if (!c.ok) return { ok: false, status: 400, error: c.reason };
  await db.update(replayStreams).set({ title: c.title }).where(and(eq(replayStreams.id, s.id), eq(replayStreams.userId, s.userId)));
  // Re-read: the stream may have adopted its recording since the gate read it.
  const [now] = await db.select({ keepSessionId: replayStreams.keepSessionId, replaySessionId: replayStreams.replaySessionId }).from(replayStreams).where(eq(replayStreams.id, s.id)).limit(1);
  await followIntoRecordings({ userId: s.userId, keepSessionId: now?.keepSessionId ?? s.keepSessionId, replaySessionId: now?.replaySessionId ?? s.replaySessionId }, s.title, c.title);
  return { ok: true, title: c.title };
}

/**
 * A kept stream's recording was just made or adopted (lib/liveKeep): it takes the stream's title when it has
 * none of its own. True when it did. Safe to call again (a recording with a title is left alone).
 */
export async function carryStreamTitle(streamId: number): Promise<boolean> {
  const rows = await db
    .update(replaySessions)
    .set({ title: sql`(select ${replayStreams.title} from ${replayStreams} where ${replayStreams.id} = ${streamId})` })
    .where(
      and(
        isNull(replaySessions.title),
        sql`${replaySessions.id} = (select ${replayStreams.keepSessionId} from ${replayStreams} where ${replayStreams.id} = ${streamId} and ${replayStreams.title} is not null)`,
        sql`${replaySessions.userId} = (select ${replayStreams.userId} from ${replayStreams} where ${replayStreams.id} = ${streamId})`,
      ),
    )
    .returning({ id: replaySessions.id });
  return rows.length > 0;
}

/**
 * The owner titles their recording (PATCH /api/replays/sessions/:id/title); the route's gate checked they own it.
 * Answers the stored title and the name it shows now (the default when cleared).
 */
export async function setRecordingTitle(ownerId: number, id: number, raw: unknown): Promise<(TitleChange & { ok: true; name: string }) | (TitleChange & { ok: false })> {
  const c = checkTitle(raw);
  if (!c.ok) return { ok: false, status: 400, error: c.reason };
  const [r] = await db
    .update(replaySessions)
    .set({ title: c.title })
    .where(and(eq(replaySessions.id, id), eq(replaySessions.userId, ownerId)))
    .returning({ raid: replaySessions.raid, startedAt: replaySessions.startedAt, clientKey: replaySessions.clientKey });
  if (!r) return { ok: false, status: 404, error: 'Not found' };
  return { ok: true, title: c.title, name: recordingTitle({ title: c.title, raid: r.raid, startedAt: r.startedAt, fromStream: fromStreamKey(r.clientKey) }) };
}

/**
 * A recording's name and maker for a link preview, only when anyone may watch it (public): a private, clan
 * or link recording's name never reaches a preview. Null otherwise.
 */
export async function publicRecordingName(id: number): Promise<{ name: string; rsn: string } | null> {
  const { recordingFor } = await import('@/lib/recordingAccess');
  const access = await recordingFor(null, id, null, async () => false);
  if (!access || access.visibility !== 'public' || !access.rights.watch) return null;
  const [r] = await db.select({ title: replaySessions.title, raid: replaySessions.raid, startedAt: replaySessions.startedAt, clientKey: replaySessions.clientKey }).from(replaySessions).where(eq(replaySessions.id, id)).limit(1);
  if (!r) return null;
  // Shared by a stream for its live part only: named from that part, never the whole recording's raid or start.
  if (access.range) return { name: recordingTitle({ title: r.title, raid: null, startedAt: new Date(access.range.fromMs), fromStream: true }), rsn: access.rsn };
  return { name: recordingTitle({ title: r.title, raid: r.raid, startedAt: r.startedAt, fromStream: fromStreamKey(r.clientKey) }), rsn: access.rsn };
}
