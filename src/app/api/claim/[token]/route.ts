import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { rateLimitByKey } from '@/lib/rate-limit';
import { claimHandover } from '@/lib/spaceHandovers';
import { cleanClaimToken } from '@/lib/spaceHandoverRules';

/**
 * POST /api/claim/<token> — claim a creator space Anvil prepared (lib/spaceHandovers). Moves it at
 * once when the caller's verified channel is the one it was made for, else waits for Anvil staff.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const limited = await rateLimitByKey('space-claim', String(session.userId), { limit: 10, windowMs: 3600_000 });
  if (!limited.ok) return NextResponse.json({ error: 'Too many tries just now. Try again later.' }, { status: 429 });
  const token = cleanClaimToken((await params).token);
  if (!token) return NextResponse.json({ error: 'This link is not valid.' }, { status: 404 });
  const res = await claimHandover(token, session.userId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 409 });
  return NextResponse.json({ ok: true, moved: res.moved, next: res.moved ? clanPathOf({ slug: res.clanSlug, kind: 'creator' }, '/admin') : null });
}
