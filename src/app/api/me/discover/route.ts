import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { discoverPrefsFor, setDiscoverPrefs } from '@/lib/discover';

export const dynamic = 'force-dynamic';

/** GET /api/me/discover: the plugin panel's tips switch, and how many tips are hidden. */
export async function GET() {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const p = await discoverPrefsFor(session.userId);
  return NextResponse.json({ on: !p.off, hidden: p.hidden.length });
}

/** PUT /api/me/discover { on?: boolean, resetHidden?: true }: the switch, and "show hidden tips again". */
export async function PUT(request: Request) {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  const p = await setDiscoverPrefs(session.userId, {
    ...(typeof body.on === 'boolean' ? { off: !body.on } : {}),
    ...(body.resetHidden === true ? { resetHidden: true } : {}),
  });
  return NextResponse.json({ on: !p.off, hidden: p.hidden.length });
}
