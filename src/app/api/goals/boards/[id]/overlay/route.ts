import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { editableGoalBoard, noteStaffEdit } from '@/lib/goalEditor';
import { overlayKeyFor, removeOverlayKey, rotateOverlayKey } from '@/lib/overlay/overlayData';

// A goals board's stream overlay link, from the board's own page: the same key the event overlay
// uses (lib/overlay), minted by the board's owner or platform staff instead of a clan admin.
//   GET → { key, accent: null }   POST → { key } (make or reset)   DELETE → { key: null }

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: Request, params: Ctx['params']) {
  const session = await verifyUser();
  if (!session) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  const rl = await rateLimit(request, 'goal-edit', { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return { error: NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) }) };
  const board = await editableGoalBoard(Number((await params).id), session);
  if (!board) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { board, eventId: board.event.id };
}

export async function GET(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  return NextResponse.json({ key: await overlayKeyFor(got.eventId), accent: null });
}

export async function POST(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const key = await rotateOverlayKey(got.eventId);
  await noteStaffEdit(got.board, 'made a stream overlay link');
  return NextResponse.json({ key });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  await removeOverlayKey(got.eventId);
  await noteStaffEdit(got.board, 'removed the stream overlay link');
  return NextResponse.json({ key: null });
}
