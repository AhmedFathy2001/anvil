import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replaySessions, replayStreamBatches, replayStreams } from '@/db/schema';
import { finishKeep, flushKeep, recordingOfStream, shareKept, streamShareRange } from '@/lib/liveKeep';
import { keepResumeAfter } from '@/lib/liveKeepRules';
import { recordingFor, setRecordingVisibility } from '@/lib/recordingAccess';
import { readRecordingVisibility, recordingPath } from '@/lib/recordingRules';
import type { StreamRow } from '@/lib/liveStream';
import { checkPublicReplay, replayCodeFor, replayMatchesStream, replayShareFor, unshareOnOff, type PublicReplayChange } from '@/lib/liveReplayRules';
import { LIVE_IDLE_MS, readLiveVisibility } from '@/lib/liveStreamRules';

/**
 * "Keep a replay", the database half (lib/liveReplayRules has the rules). The stream saves itself as it runs
 * into a recording of the streamer's own (lib/liveKeep); at its end that recording is shared with the stream's
 * own audience through the recording's sharing, so the recording's gate (lib/recordingAccess) and what it shows
 * to others (chat kinds) are the ones that apply.
 */

/**
 * The streamer turns the switch on or off.
 *  - On while the stream runs: it saves itself from now (the first time on, with the two minutes the ring still
 *    holds; on again, only from then), and is shared with the stream's audience when it ends.
 *  - On after it ended: the replay it saved is shared now; one that saved nothing shares the streamer's own
 *    recording of it instead, when there is one.
 *  - Off: saving stops (what came so far is saved first) and what was saved stays, private to the streamer, in
 *    their recordings; a share the switch made is taken back (only that share).
 */
export async function setPublicReplay(s: StreamRow, actorId: number, on: boolean, now = Date.now()): Promise<PublicReplayChange & { publicReplay?: boolean }> {
  const share = replayShareFor({ visibility: readLiveVisibility(s.visibility), clanId: s.clanId });
  const keeping = s.keepEndedAt == null;
  if (!on) {
    if (actorId !== s.userId) return { ok: false, status: 403, error: 'Only the streamer can change this.' };
    // Off first, so no new batch is saved; then what came before it is.
    await db.update(replayStreams).set({ publicReplay: false }).where(eq(replayStreams.id, s.id));
    if (keeping && s.publicReplay) {
      const [newest] = await db.select({ seq: sql<number | null>`max(${replayStreamBatches.seq})` }).from(replayStreamBatches).where(eq(replayStreamBatches.streamId, s.id));
      await flushKeep(s.id, { switchedOff: newest?.seq ?? null }, now);
      // Saved up to here: nothing after the switch went off is (on again starts from then: keepResumeAfter).
      if (newest?.seq != null) await db.update(replayStreams).set({ keepSeq: sql`greatest(${replayStreams.keepSeq}, ${newest.seq})` }).where(eq(replayStreams.id, s.id));
    }
    if (s.replaySessionId != null && s.replayShare) {
      const [cur] = await db.select({ vis: replaySessions.visibility, clanId: replaySessions.clanId }).from(replaySessions).where(eq(replaySessions.id, s.replaySessionId)).limit(1);
      const made = { visibility: readRecordingVisibility(s.replayShare), clanId: s.clanId };
      if (cur && unshareOnOff({ visibility: readRecordingVisibility(cur.vis), clanId: cur.clanId }, made)) await setRecordingVisibility(s.userId, s.replaySessionId, 'private', null);
    }
    await db.update(replayStreams).set({ publicReplay: false, replaySessionId: null, replayShare: null }).where(eq(replayStreams.id, s.id));
    return { ok: true, publicReplay: false };
  }
  const owner = actorId === s.userId;
  const sessionId = owner && !keeping ? (s.keepSessionId ?? (await recordingOfStream(s))) : null;
  const check = checkPublicReplay({ actorIsOwner: owner, live: keeping, hasRecording: sessionId != null, share });
  if (!check.ok) return check;
  if (keeping) {
    // Saving from now: on again in the same stream skips what played while it was off.
    const [newest] = await db.select({ seq: sql<number | null>`max(${replayStreamBatches.seq})` }).from(replayStreamBatches).where(eq(replayStreamBatches.streamId, s.id));
    await db
      .update(replayStreams)
      .set({ publicReplay: true, keepStop: null, keepSeq: keepResumeAfter(s.keepSeq, newest?.seq ?? null) })
      .where(and(eq(replayStreams.id, s.id), isNull(replayStreams.keepEndedAt)));
    // The stream has stopped already (its end not closed yet): closed and shared now, from what the ring holds.
    if (s.endedAt != null || now - s.lastSeenAt.getTime() >= LIVE_IDLE_MS) {
      // The streamer asked: shared even when staff ended it (as they could share any recording by hand).
      if ((await finishKeep(s.id, now)) == null) {
        const [k] = await db.select({ id: replayStreams.keepSessionId, ended: replayStreams.keepEndedAt }).from(replayStreams).where(eq(replayStreams.id, s.id)).limit(1);
        // Not closed yet (its delay still playing out): shared when it is, never sooner.
        if (!k?.ended) return { ok: true, publicReplay: true };
        const rec = k.id ?? (await recordingOfStream(s));
        if (rec == null || (await shareKept(s, rec)) == null) {
          await db.update(replayStreams).set({ publicReplay: false }).where(eq(replayStreams.id, s.id));
          return rec == null ? checkPublicReplay({ actorIsOwner: true, live: false, hasRecording: false, share }) : { ok: false, status: 409, error: 'Could not share this replay.' };
        }
      }
    } else void flushKeep(s.id, {}, now);
    return { ok: true, publicReplay: true };
  }
  const w = await setRecordingVisibility(s.userId, sessionId!, share!.visibility, share!.clanId, await streamShareRange(s.id));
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
  const w = share ? await setRecordingVisibility(s.userId, s.replaySessionId, share.visibility, share.clanId, await streamShareRange(s.id)).catch(() => null) : null;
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
export async function replayFor(s: StreamRow, viewerId: number | null, insider: (clanId: number) => Promise<boolean>, viaKey = false, now = Date.now()): Promise<string | null> {
  // The stream has stopped and saved itself: closed and shared now, not at the next cleanup (lib/liveKeep).
  if (s.publicReplay && s.keepEndedAt == null && (s.endedAt != null || now - s.lastSeenAt.getTime() >= LIVE_IDLE_MS)) {
    const shared = await finishKeep(s.id, now).catch(() => null);
    if (shared != null) s = { ...s, replaySessionId: shared, replayShare: replayShareFor({ visibility: readLiveVisibility(s.visibility), clanId: s.clanId })?.visibility ?? null };
  }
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
