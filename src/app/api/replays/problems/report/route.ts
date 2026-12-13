import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';
import { LIMITS, MAX_REPORT_BYTES, parseViewerReport, readCappedText } from '@/lib/replayProblemRules';
import { recordViewerReport } from '@/lib/replayProblems';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const HOUR = 3_600_000;

/**
 * POST /api/replays/problems/report: a viewer's "Something looks wrong" on a replay: a reason, an
 * optional note, the position and camera, the coarse context and a small JPEG of the canvas.
 * Signed-in only; limited per person (hour and day) and per address; size-capped and checked
 * (lib/replayProblemRules). The screenshot is re-encoded and kept privately (lib/replayProblems).
 */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in to report this.' }, { status: 401 });
  const limited = NextResponse.json({ error: 'Thanks, you have sent a few already. Try again later.' }, { status: 429 });
  if (!(await rateLimit(request, 'replay-report-ip', { limit: LIMITS.reportPerIp, windowMs: HOUR })).ok) return limited;
  if (!(await rateLimitByKey('replay-report-hour', String(session.userId), { limit: LIMITS.reportPerUserHour, windowMs: HOUR })).ok) return limited;
  if (!(await rateLimitByKey('replay-report-day', String(session.userId), { limit: LIMITS.reportPerUserDay, windowMs: 24 * HOUR })).ok) return limited;

  const raw = await readCappedText(request, MAX_REPORT_BYTES);
  if (raw == null) return NextResponse.json({ error: 'That report is too big.' }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const parsed = parseViewerReport(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    await recordViewerReport(session.userId, parsed.report);
  } catch (e) {
    console.error('[replay-problems] report', e);
    return NextResponse.json({ error: 'That did not send. Try again in a moment.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
