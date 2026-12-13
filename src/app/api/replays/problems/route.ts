import { verifyUser } from '@/lib/auth';
import { log } from '@/lib/logger';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';
import { LIMITS, MAX_BATCH_BYTES, parseBatch, readCappedText } from '@/lib/replayProblemRules';
import { recordProblemBatch } from '@/lib/replayProblems';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const HOUR = 3_600_000;
const done = (status = 204) => new Response(null, { status });

/**
 * POST /api/replays/problems: a batch of rendering problems the replay viewer noticed itself
 * (lib/replay3d/problemWatch). Open to anyone who can watch a replay, signed in or not; limited per
 * person (or per address), size-capped, every field checked (lib/replayProblemRules). The only
 * person-level thing stored is the signed-in user id, taken from the session, never the body.
 * Often sent by sendBeacon, which never reads the answer: bad input is a quiet 204 too.
 */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  try {
    const session = await verifyUser();
    const rl = session?.userId
      ? await rateLimitByKey('replay-problems', String(session.userId), { limit: LIMITS.batchPerUser, windowMs: HOUR })
      : await rateLimit(request, 'replay-problems-anon', { limit: LIMITS.batchPerIp, windowMs: HOUR });
    if (!rl.ok) return done(429);
    const raw = await readCappedText(request, MAX_BATCH_BYTES);
    if (raw == null) return done(413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return done(400);
    }
    const batch = parseBatch(body);
    if (!batch) return done(400);
    await recordProblemBatch(batch, session?.userId ?? null);
    return done();
  } catch (e) {
    log.warn('replay-problems.batch-failed', {}, e);
    return done(500);
  }
}
