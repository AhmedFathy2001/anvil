import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { rateLimit } from '@/lib/rate-limit';
import { recordingFor, type RecordingAccess } from '@/lib/recordingAccess';

export const noStore = { 'Cache-Control': 'private, no-store' };
export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

/**
 * The signed-in owner for a /api/replays/sessions route, rate-limited per person under `bucket`,
 * with the session id when the route has one. Sessions are private: every query scopes by this user.
 */
export async function sessionGate(
  request: Request,
  bucket: string,
  limit: number,
  params?: Promise<{ id: string }>,
): Promise<{ userId: number; id: number } | NextResponse> {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `${bucket}:${session.userId}`, { limit, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  if (!params) return { userId: session.userId, id: 0 };
  const raw = (await params).id;
  const id = /^\d{1,10}$/.test(raw) ? Number(raw) : 0;
  if (!id || id > 2_147_483_647) return notFound();
  return { userId: session.userId, id };
}

/**
 * A /api/replays/sessions/:id route that others may reach too (lib/recordingAccess): the viewer's
 * rights to the recording, refused as not there unless they reach `need` (watch: its owner, their
 * mods, or as shared; edit: owner and mods; owner: only them). Rate-limited per person, or per address
 * signed out. A link share's code comes as ?k=. Reads go on as `ownerId`.
 */
export async function recordingGate(
  request: Request,
  bucket: string,
  limit: number,
  params: Promise<{ id: string }>,
  need: 'watch' | 'edit' | 'owner',
): Promise<{ viewerId: number | null; ownerId: number; id: number; access: RecordingAccess } | NextResponse> {
  const session = await verifyUser().catch(() => null);
  const viewerId = session?.userId ?? null;
  if (need !== 'watch' && viewerId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `${bucket}:${viewerId ?? 'anon'}`, { limit, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const raw = (await params).id;
  const id = /^\d{1,10}$/.test(raw) ? Number(raw) : 0;
  if (!id || id > 2_147_483_647) return notFound();
  const code = new URL(request.url).searchParams.get('k');
  const access = await recordingFor(viewerId, id, code, viewerIsClanInsider);
  if (!access) return notFound();
  if ((need === 'edit' && !access.rights.edit) || (need === 'owner' && !access.rights.owner)) return notFound();
  return { viewerId, ownerId: access.ownerId, id, access };
}
