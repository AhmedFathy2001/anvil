import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { editableGoalBoard, noteStaffEdit } from '@/lib/goalEditor';
import { goalHelperToken, goalHelpersOf, removeGoalHelper } from '@/lib/goalHelpers';

// A goals board's helpers (lib/goalHelpers), managed by its owner:
//   GET                    the helpers and the link to send
//   POST { action: 'new-link' }  replaces the link; the old one stops working
//   DELETE ?userId=        removes a helper (a helper may remove themselves); the owner removing
//                          someone also replaces the link, so they can't rejoin by it

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: Request, params: Ctx['params']) {
  const session = await verifyUser();
  if (!session) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  const rl = await rateLimit(request, 'goal-helpers', { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return { error: NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) }) };
  const board = await editableGoalBoard(Number((await params).id), session);
  if (!board) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { board, session };
}

export async function GET(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  if (got.board.role !== 'owner') return NextResponse.json({ error: 'Only the board’s owner sees this.' }, { status: 403 });
  const [helpers, token] = await Promise.all([goalHelpersOf(got.board.event.id), goalHelperToken(got.board.event.id)]);
  return NextResponse.json({ helpers, path: `/goals/help/${token}` });
}

export async function POST(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  if (got.board.role !== 'owner') return NextResponse.json({ error: 'Only the board’s owner can do that.' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== 'new-link') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  const token = await goalHelperToken(got.board.event.id, true);
  await noteStaffEdit(got.board, 'made a new helper link');
  return NextResponse.json({ path: `/goals/help/${token}` });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const userId = Number(new URL(request.url).searchParams.get('userId'));
  if (!Number.isInteger(userId) || userId <= 0) return NextResponse.json({ error: 'Who?' }, { status: 400 });
  if (got.board.role !== 'owner' && userId !== got.session.userId) return NextResponse.json({ error: 'Only the board’s owner can do that.' }, { status: 403 });
  await removeGoalHelper(got.board.event.id, userId);
  await noteStaffEdit(got.board, 'removed a helper');
  // The owner removing someone: the link they joined by stops working too, or they'd just rejoin.
  if (got.board.role === 'owner' && userId !== got.session.userId) {
    const token = await goalHelperToken(got.board.event.id, true);
    return NextResponse.json({ ok: true, path: `/goals/help/${token}` });
  }
  return NextResponse.json({ ok: true });
}
