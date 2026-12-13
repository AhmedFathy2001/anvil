import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { answerGroup, groupByKey, groupState, inviteToGroup, removeFromGroup } from '@/lib/liveGroup';
import { isGroupKey } from '@/lib/liveGroupRules';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

/**
 * GET /api/live/group/:key — a group as this viewer may see it: only the members whose streams they may watch
 * (and those not streaming), the delay every feed is held to. A wrong key is 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'live-group', { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const key = (await params).key;
  if (!isGroupKey(key)) return notFound();
  const g = await groupByKey(key);
  if (!g) return notFound();
  const session = await verifyUser().catch(() => null);
  return NextResponse.json(await groupState(g, session?.userId ?? null, viewerIsClanInsider), { headers: noStore });
}

/**
 * POST /api/live/group/:key {action} — the owner: {action: 'invite', name, side?} asks a player in by
 * character name, {action: 'remove', userId}. A member: {action: 'accept'} or {action: 'leave'} (declines an
 * ask; the owner leaving ends the group).
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-group-write', String(session.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const key = (await params).key;
  if (!isGroupKey(key)) return notFound();
  const body = (await request.json().catch(() => null)) as { action?: unknown; name?: unknown; side?: unknown; userId?: unknown } | null;
  const uid = session.userId;
  const r =
    body?.action === 'invite' && typeof body.name === 'string'
      ? await inviteToGroup(uid, key, body.name.slice(0, 40), body.side === 1 ? 1 : 0)
      : body?.action === 'accept'
        ? await answerGroup(uid, key, true)
        : body?.action === 'leave'
          ? await answerGroup(uid, key, false)
          : body?.action === 'remove' && typeof body.userId === 'number'
            ? await removeFromGroup(uid, key, body.userId)
            : ({ ok: false, status: 400, error: 'Say invite, accept, leave or remove.' } as const);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ ok: true, key: r.key }, { headers: noStore });
}
