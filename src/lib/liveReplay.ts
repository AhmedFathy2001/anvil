import { and, desc, eq, gte, lte } from 'drizzle-orm';

import { db } from '@/db';
import { replaySessions, replayStreams } from '@/db/schema';
import { recordingFor, setRecordingVisibility } from '@/lib/recordingAccess';
import { readRecordingVisibility, recordingPath } from '@/lib/recordingRules';
import type { StreamRow } from '@/lib/liveStream';
import { checkPublicReplay, replayCodeFor, replayMatchesStream, replayShareFor, unshareOnOff, type PublicReplayChange } from '@/lib/liveReplayRules';
import { readLiveVisibility } from '@/lib/liveStreamRules';

/**
 * "Keep a public replay", the database half (lib/liveReplayRules has the rules). The replay is the
 * streamer's own recording of the stream's stretch, shared through the recording's sharing with the
 * stream's own audience, so the recording's gate (lib/recordingAccess) and what it shows to others
 * (chat kinds) are the ones that apply. Nothing new is kept.
 */

/** The streamer's recording that covers the stream (the newest that overlaps it), or null. */
export async function recordingOfStream(s: Pick<StreamRow, 'userId' | 'accountId' | 'firstMs' | 'lastMs'>): Promise<number | null> {
  const [rec] = await db
    .select({ id: replaySessions.id })
    .from(replaySessions)
    .where(and(eq(replaySessions.userId, s.userId), eq(replaySessions.accountId, s.accountId), lte(replaySessions.startedAt, new Date(s.lastMs)), gte(replaySessions.lastMs, s.firstMs)))
    .orderBy(desc(replaySessions.startedAt))
    .limit(1);
  return rec?.id ?? null;
}

/** The streamer turns the switch on or off. On shares the recording with the stream's audience; off takes back only that share. */
export async function setPublicReplay(s: StreamRow, actorId: number, on: boolean): Promise<PublicReplayChange & { publicReplay?: boolean }> {
  const share = replayShareFor({ visibility: readLiveVisibility(s.visibility), clanId: s.clanId });
  if (!on) {
    if (actorId !== s.userId) return { ok: false, status: 403, error: 'Only the streamer can change this.' };
    if (s.replaySessionId != null && s.replayShare) {
      const [cur] = await db.select({ vis: replaySessions.visibility, clanId: replaySessions.clanId }).from(replaySessions).where(eq(replaySessions.id, s.replaySessionId)).limit(1);
      const made = { visibility: readRecordingVisibility(s.replayShare), clanId: s.clanId };
      if (cur && unshareOnOff({ visibility: readRecordingVisibility(cur.vis), clanId: cur.clanId }, made)) await setRecordingVisibility(s.userId, s.replaySessionId, 'private', null);
    }
    await db.update(replayStreams).set({ publicReplay: false, replaySessionId: null, replayShare: null }).where(eq(replayStreams.id, s.id));
    return { ok: true, publicReplay: false };
  }
  const sessionId = actorId === s.userId ? await recordingOfStream(s) : null;
  const check = checkPublicReplay({ actorIsOwner: actorId === s.userId, hasRecording: sessionId != null, share });
  if (!check.ok) return check;
  const w = await setRecordingVisibility(s.userId, sessionId!, share!.visibility, share!.clanId);
  if (!w.ok) return { ok: false, status: w.status, error: w.error };
  await db.update(replayStreams).set({ publicReplay: true, replaySessionId: sessionId, replayShare: share!.visibility }).where(eq(replayStreams.id, s.id));
  return { ok: true, publicReplay: true };
}

/**
 * The stream's audience changed (POST /api/live/:key/host): a kept replay follows it, on every change.
 * The recording is shared again with the new audience, or, when it can't be (a clan stream with no
 * clan, the share refused), put back to private and the switch turned off. Never left wider.
 */
export async function followStreamVisibility(s: StreamRow, visibility: string): Promise<void> {
  if (!s.publicReplay || s.replaySessionId == null) return;
  const share = replayShareFor({ visibility: readLiveVisibility(visibility), clanId: s.clanId });
  const w = share ? await setRecordingVisibility(s.userId, s.replaySessionId, share.visibility, share.clanId).catch(() => null) : null;
  if (share && w?.ok) {
    await db.update(replayStreams).set({ replayShare: share.visibility }).where(eq(replayStreams.id, s.id));
    return;
  }
  await setRecordingVisibility(s.userId, s.replaySessionId, 'private', null);
  await db.update(replayStreams).set({ publicReplay: false, replaySessionId: null, replayShare: null }).where(eq(replayStreams.id, s.id));
}

/**
 * The replay's address for this viewer, when the stream kept one, the recording is still shared exactly
 * with the stream's current audience, and the recording's own gate lets them watch it. `viaKey`: they
 * reached the stream by its key; only then does a link replay's code go with it (lib/liveReplayRules).
 */
export async function replayFor(s: StreamRow, viewerId: number | null, insider: (clanId: number) => Promise<boolean>, viaKey = false): Promise<string | null> {
  if (!s.publicReplay || s.replaySessionId == null) return null;
  const [rec] = await db.select({ code: replaySessions.shareCode, vis: replaySessions.visibility, clanId: replaySessions.clanId }).from(replaySessions).where(eq(replaySessions.id, s.replaySessionId)).limit(1);
  if (!rec) return null;
  const share = replayShareFor({ visibility: readLiveVisibility(s.visibility), clanId: s.clanId });
  if (!replayMatchesStream({ visibility: readRecordingVisibility(rec.vis), clanId: rec.clanId }, share)) return null;
  const code = replayCodeFor({ replayShare: s.replayShare, visibility: readLiveVisibility(s.visibility) }, viaKey, rec.code);
  const access = await recordingFor(viewerId, s.replaySessionId, code, insider);
  if (!access?.rights.watch) return null;
  return recordingPath(s.replaySessionId, access.visibility, code);
}
