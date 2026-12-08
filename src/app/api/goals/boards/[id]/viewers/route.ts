import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { isPlatformStaff } from '@/lib/analytics';
import { goalBoard, mayManageCharacterGoals } from '@/lib/goalBoards';
import { viewerAct, type ViewerAction } from '@/lib/goalViewers';
import { isGoalHelper } from '@/lib/goalHelpers';

// A viewer joining in on a goals board (lib/goalViewers): POST { action, tileId?, body?, cheerId? }.
//   call / uncall, follow / unfollow, cheer (a finished goal), hide-cheer / show-cheer
//   (the board's owner). Anyone signed in; nothing staked.

export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['call', 'uncall', 'follow', 'unfollow', 'cheer', 'hide-cheer', 'show-cheer']);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in to join in.' }, { status: 401 });
  const rl = await rateLimit(request, 'goal-viewers', { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Slow down a little.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const eventId = Number((await params).id);
  const board = Number.isInteger(eventId) && eventId > 0 ? await goalBoard(eventId) : null;
  if (!board) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as (Record<string, unknown> & { action?: unknown }) | null;
  if (!body || typeof body.action !== 'string' || !ACTIONS.has(body.action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  // A helper the owner let in hides cheers too (lib/goalHelpers).
  const isOwner =
    (await mayManageCharacterGoals(board.accountId, { playerId: session.playerId ?? null, isPlatformStaff: await isPlatformStaff(session.userId) })) ||
    (await isGoalHelper(eventId, session.userId));
  const refused = await viewerAct(eventId, session.userId, body as unknown as ViewerAction, isOwner);
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  return NextResponse.json({ ok: true });
}
