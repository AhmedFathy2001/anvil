import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, clipRenders, clipReplays, clips, replaySequences } from '@/db/schema';
import { mayEditSessionClip } from '@/lib/recordingAccess';
import { publicClipFor } from '@/lib/clipFeed';
import { parseClipMoments } from '@/lib/clipRules';
import { parseSequence, type SequenceDraft } from '@/lib/studio/sequence';

/**
 * The replay studio's server side: what the page needs to know about one replay (whose it is, who a
 * link reaches), the list of your own replays to stitch from, and your saved sequences. Who may
 * load a replay at all stays with /api/replays/:id; nothing here widens it.
 */

/** A clip's name in a list: its own title, else its first moment's words, else its date. */
export function clipName(title: string | null, moments: unknown, createdAt: Date): string {
  if (title?.trim()) return title.trim().slice(0, 80);
  const m = parseClipMoments(moments)[0];
  if (m?.text) return m.text.slice(0, 80);
  return `Clip of ${createdAt.toISOString().slice(0, 10)}`;
}

export interface ReplayShareInfo {
  /** The viewer recorded it. */
  mine: boolean;
  /** Anyone with the link may watch (a posted clip in a clan open to all). */
  anyone: boolean;
  /** Posted in a clan (who then may watch is that clan's readers). */
  clanName: string | null;
  /** Its name, for the page and the share text (only when the viewer may see it). */
  title: string | null;
  /** The recording character's name, when the viewer may see it. */
  rsn: string | null;
  /** The viewer may edit it in the studio: its owner, or the owner's mod. Everyone else watches. */
  edit?: boolean;
  /** It has a scene replay. False: an OBS video alone, which gets the watch page and no studio. */
  hasScene?: boolean;
}

/**
 * What the replay page shows about sharing replay `id` to this viewer. A viewer who may not watch it
 * gets nulls (the player itself then says it isn't there).
 */
export async function replayShareInfo(id: number, viewer: { userId: number; playerId?: number | null } | null): Promise<ReplayShareInfo> {
  const none: ReplayShareInfo = { mine: false, anyone: false, clanName: null, title: null, rsn: null };
  const [row] = await db
    .select({ userId: clips.userId, clanId: clips.clanId, title: clips.title, moments: clips.moments, createdAt: clips.createdAt, rsn: accounts.rsn, uploadedAt: clipReplays.uploadedAt, videoKey: clips.videoKey, removedAt: clips.removedAt })
    .from(clips)
    .leftJoin(clipReplays, eq(clips.id, clipReplays.clipId))
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .where(eq(clips.id, id))
    .limit(1);
  // A scene replay, or else an OBS video: a clip with neither has no page.
  const hasScene = !!row?.uploadedAt;
  // An OBS-only clip that was deleted has no page, even for its owner.
  if (!row || (!hasScene && (!row.videoKey || row.removedAt != null))) return none;
  const mine = viewer?.userId === row.userId;
  const [asStranger, asViewer] = await Promise.all([
    publicClipFor(id, null),
    mine || !viewer ? Promise.resolve(null) : publicClipFor(id, { userId: viewer.userId, playerId: viewer.playerId ?? null }),
  ]);
  // The owner's mod opening a clip of their recording in the studio (lib/recordingAccess).
  const asMod = !mine && !asViewer && !asStranger && viewer ? await mayEditSessionClip(id, viewer.userId) : false;
  if (!mine && !asViewer && !asStranger && !asMod) return none;
  const [clan] = row.clanId != null ? await db.select({ name: clans.name }).from(clans).where(eq(clans.id, row.clanId)).limit(1) : [];
  return { mine, anyone: !!asStranger, clanName: clan?.name ?? null, title: clipName(row.title, row.moments, row.createdAt), rsn: row.rsn ?? null, edit: hasScene && (mine || asMod), hasScene };
}

/** The card a link to replay `id` unfurls into: only for a replay anyone may watch, else null. */
export async function publicReplayCard(id: number): Promise<{ title: string; rsn: string | null; clanName: string | null; ticks: number | null; hasScene: boolean } | null> {
  const clip = await publicClipFor(id, null);
  if (!clip) return null;
  const [row] = await db
    .select({ ticks: clipReplays.ticks, uploadedAt: clipReplays.uploadedAt, rsn: accounts.rsn, clanName: clans.name })
    .from(clips)
    .leftJoin(clipReplays, eq(clips.id, clipReplays.clipId))
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .leftJoin(clans, eq(clans.id, clips.clanId))
    .where(eq(clips.id, id))
    .limit(1);
  const hasScene = !!row?.uploadedAt;
  if (!row || (!hasScene && !clip.videoKey)) return null;
  return { title: clipName(clip.title, clip.moments, clip.createdAt), rsn: row.rsn ?? null, clanName: row.clanName ?? null, ticks: row.ticks, hasScene };
}

export interface MyReplay {
  id: number;
  title: string;
  createdAt: string;
  ticks: number | null;
  /** Its replay video (lib/clipRenders): 'done' kept, 'queued' or 'rendering' on its way, 'failed', null none asked for. */
  video: 'done' | 'queued' | 'rendering' | 'failed' | null;
  /** The owner took it off their profile and the clan feed (lib/clipFeed setClipHidden). */
  hidden: boolean;
}

/** Your own clips that have a scene replay, newest first (what a sequence may draw from). */
export async function myReplays(userId: number, limit = 60): Promise<MyReplay[]> {
  const rows = await db
    .select({ id: clips.id, title: clips.title, moments: clips.moments, createdAt: clips.createdAt, ticks: clipReplays.ticks, video: clipRenders.status, hiddenAt: clips.hiddenAt })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .leftJoin(clipRenders, eq(clipRenders.clipId, clips.id))
    .where(and(eq(clips.userId, userId), isNotNull(clipReplays.uploadedAt), isNull(clips.removedAt)))
    .orderBy(desc(clips.createdAt))
    .limit(limit);
  const videoOf = (s: string | null): MyReplay['video'] => (s === 'done' || s === 'queued' || s === 'rendering' || s === 'failed' ? s : null);
  return rows.map((r) => ({ id: r.id, title: clipName(r.title, r.moments, r.createdAt), createdAt: r.createdAt.toISOString(), ticks: r.ticks, video: videoOf(r.video), hidden: r.hiddenAt != null }));
}

/** Which of `ids` are this person's own replays (a sequence may only stitch those). */
async function ownReplayIds(userId: number, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db
    .select({ id: clips.id })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .where(and(eq(clips.userId, userId), inArray(clips.id, ids), isNotNull(clipReplays.uploadedAt)));
  return new Set(rows.map((r) => r.id));
}

export interface SavedSequence extends SequenceDraft {
  id: number;
  updatedAt: string;
}

/** The most sequences one person keeps. */
export const SEQUENCES_MAX = 50;

function toSaved(r: typeof replaySequences.$inferSelect): SavedSequence | null {
  const p = parseSequence({ title: r.title, aspect: r.aspect, segments: r.segments, audio: r.audio });
  return p.ok ? { ...p.draft, id: r.id, updatedAt: r.updatedAt.toISOString() } : null;
}

export async function mySequences(userId: number): Promise<SavedSequence[]> {
  const rows = await db.select().from(replaySequences).where(eq(replaySequences.userId, userId)).orderBy(desc(replaySequences.updatedAt)).limit(SEQUENCES_MAX);
  return rows.map(toSaved).filter((s): s is SavedSequence => s !== null);
}

export type SequenceWrite = { ok: true; sequence: SavedSequence } | { ok: false; status: number; error: string };

/** Saves a sequence (new when `id` is null). Only your own replays may be in it. */
export async function saveSequence(userId: number, id: number | null, input: unknown): Promise<SequenceWrite> {
  const parsed = parseSequence(input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { draft } = parsed;
  const wanted = [...new Set(draft.segments.map((s) => s.replayId))];
  const own = await ownReplayIds(userId, wanted);
  if (wanted.some((r) => !own.has(r))) return { ok: false, status: 400, error: 'A sequence can only use your own replays' };
  const values = { title: draft.title, aspect: draft.aspect, segments: draft.segments, audio: draft.audio ?? {}, updatedAt: new Date() };
  if (id == null) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(replaySequences).where(eq(replaySequences.userId, userId));
    if (n >= SEQUENCES_MAX) return { ok: false, status: 409, error: `You can keep ${SEQUENCES_MAX} sequences. Delete one first.` };
    const [row] = await db.insert(replaySequences).values({ userId, ...values }).returning();
    const saved = toSaved(row);
    return saved ? { ok: true, sequence: saved } : { ok: false, status: 500, error: 'Not saved' };
  }
  const [row] = await db
    .update(replaySequences)
    .set(values)
    .where(and(eq(replaySequences.id, id), eq(replaySequences.userId, userId)))
    .returning();
  if (!row) return { ok: false, status: 404, error: 'Not found' };
  const saved = toSaved(row);
  return saved ? { ok: true, sequence: saved } : { ok: false, status: 500, error: 'Not saved' };
}

export async function deleteSequence(userId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(replaySequences)
    .where(and(eq(replaySequences.id, id), eq(replaySequences.userId, userId)))
    .returning({ id: replaySequences.id });
  return gone.length > 0;
}
