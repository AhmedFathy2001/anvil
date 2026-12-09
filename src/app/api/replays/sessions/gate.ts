import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';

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
