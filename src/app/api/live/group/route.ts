import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { createGroup, myGroups, suggestionsFor } from '@/lib/liveGroup';
import { cleanGroupTitle, readGroupKind } from '@/lib/liveGroupRules';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/** GET /api/live/group — the signed-in streamer's open groups (owned, joined, asked into) and who they might co-stream with now. */
export async function GET() {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  const [groups, suggest] = await Promise.all([myGroups(session.userId), suggestionsFor(session.userId, viewerIsClanInsider).catch(() => [])]);
  return NextResponse.json({ groups, suggest }, { headers: noStore });
}

/** POST /api/live/group {title, kind} — a new group ("co-stream with…"), its maker its first member. */
export async function POST(request: Request) {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-group-write', String(session.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as { title?: unknown; kind?: unknown } | null;
  const title = cleanGroupTitle(body?.title);
  if (!title) return NextResponse.json({ error: 'Give the group a name.' }, { status: 400, headers: noStore });
  const r = await createGroup(session.userId, { title, kind: readGroupKind(body?.kind) });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ key: r.key }, { headers: noStore });
}
