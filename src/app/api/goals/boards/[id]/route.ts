import { NextResponse } from 'next/server';

import { db } from '@/db';
import { events } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { checkGoalBoardName, checkGoalDeadline } from '@/lib/goalBoardRules';
import { editableGoalBoard, updateGoalBoard } from '@/lib/goalEditor';

// One goals board, from its own page (lib/goalEditor). PATCH { name?, deadline?: 'YYYY-MM-DD' | null }
// renames it or moves its end date (a helper may too), invite?: boolean turns the viewers' "make your own board" line
// on or off (the owner only); DELETE removes it. Its owner, or platform staff.

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: Request, params: Ctx['params']) {
  const session = await verifyUser();
  if (!session) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  const rl = await rateLimit(request, 'goal-edit', { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return { error: NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) }) };
  const board = await editableGoalBoard(Number((await params).id), session);
  if (!board) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { board };
}

export async function PATCH(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const patch: { name?: string; endDate?: string | null; invite?: boolean } = {};
  if (body && 'name' in body) {
    const name = checkGoalBoardName(body.name);
    if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
    patch.name = name.value;
  }
  if (body && 'deadline' in body) {
    const deadline = checkGoalDeadline(body.deadline);
    if (!deadline.ok) return NextResponse.json({ error: deadline.error }, { status: 400 });
    patch.endDate = deadline.value;
  }
  if (body && 'invite' in body) {
    if (got.board.role !== 'owner') return NextResponse.json({ error: 'Only the board’s owner can change that.' }, { status: 403 });
    if (typeof body.invite !== 'boolean') return NextResponse.json({ error: 'invite must be true or false.' }, { status: 400 });
    patch.invite = body.invite;
  }
  await updateGoalBoard(got.board.event.id, patch);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  if (got.board.role !== 'owner') return NextResponse.json({ error: 'Only the board’s owner can delete it.' }, { status: 403 });
  await db.delete(events).where(eq(events.id, got.board.event.id));
  return NextResponse.json({ ok: true });
}
