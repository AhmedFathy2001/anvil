import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { checkGoalDeadline } from '@/lib/goalBoardRules';
import { goalViewer, goalBoard, mayManageCharacterGoals } from '@/lib/goalBoards';
import { logStaffAccess } from '@/lib/staffAccess';
import { createVersusBoard } from '@/lib/goalVersus';

// Head to head (lib/goalVersus). POST { eventId, deadline?: 'YYYY-MM-DD' } makes a head-to-head copy
// of one of the viewer's goals boards, with an invite link for the opponent.

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = await rateLimit(request, 'goal-versus', { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const eventId = Number(body?.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return NextResponse.json({ error: 'Pick a board.' }, { status: 400 });
  const board = await goalBoard(eventId);
  if (!board) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const viewer = await goalViewer(session);
  if (!(await mayManageCharacterGoals(board.accountId, viewer))) {
    return NextResponse.json({ error: 'Only the board’s owner can challenge someone with it.' }, { status: 403 });
  }
  const deadline = checkGoalDeadline(body?.deadline);
  if (!deadline.ok) return NextResponse.json({ error: deadline.error }, { status: 400 });
  const made = await createVersusBoard({ sourceEventId: eventId, endDate: deadline.value });
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: 400 });
  if (!(await mayManageCharacterGoals(board.accountId, { ...viewer, isPlatformStaff: false }))) {
    await logStaffAccess(session.userId, { kind: 'goal_board_edit', clanId: board.event.clanId, term: `${board.event.name}: made a head-to-head copy` });
  }
  return NextResponse.json({ ok: true, eventId: made.eventId });
}
