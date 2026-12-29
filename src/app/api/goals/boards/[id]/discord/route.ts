import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { editableGoalBoard, noteStaffEdit } from '@/lib/goalEditor';
import { checkGoalHookUrl, parseGoalHookKinds } from '@/lib/goalBoardHookRules';
import { clearGoalHook, goalHookStatus, saveGoalHook, sendGoalHookTest } from '@/lib/goalBoardHook';
import { refuseBlockedWebhooks } from '@/lib/sharedWebhooks';

// A goals board's own Discord webhook (lib/goalBoardHook). Its owner or a helper (a streamer's mods
// set it up for them): GET what is saved (masked, never the token), PUT { url?, kinds? } saves,
// POST sends a test post to the saved hook, DELETE removes it.

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function load(request: Request, params: Ctx['params'], bucket = 'goal-hook') {
  const session = await verifyUser();
  if (!session) return { error: NextResponse.json({ error: 'Sign in first.' }, { status: 401 }) };
  const rl = await rateLimit(request, bucket, { limit: bucket === 'goal-hook-test' ? 5 : 30, windowMs: 60_000 });
  if (!rl.ok) return { error: NextResponse.json({ error: 'Too many at once. Try again in a minute.' }, { status: 429, headers: rateLimitHeaders(rl) }) };
  const board = await editableGoalBoard(Number((await params).id), session);
  if (!board) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { board, userId: session.userId };
}

export async function GET(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  return NextResponse.json(await goalHookStatus(got.board.event.id));
}

export async function PUT(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const input: { url?: string; kinds?: ReturnType<typeof parseGoalHookKinds> } = {};
  if (body && typeof body.url === 'string' && body.url.trim()) {
    const url = checkGoalHookUrl(body.url);
    if (!url.ok) return NextResponse.json({ error: url.error }, { status: 400 });
    const blocked = await refuseBlockedWebhooks([url.url]);
    if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
    input.url = url.url;
  }
  if (body && 'kinds' in body) {
    if (!Array.isArray(body.kinds)) return NextResponse.json({ error: 'kinds must be a list.' }, { status: 400 });
    input.kinds = parseGoalHookKinds(body.kinds);
  }
  try {
    await saveGoalHook(got.board.event.id, got.userId, input);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  await noteStaffEdit(got.board, 'changed its Discord posts');
  return NextResponse.json(await goalHookStatus(got.board.event.id));
}

export async function POST(request: Request, { params }: Ctx) {
  const got = await load(request, params, 'goal-hook-test');
  if ('error' in got) return got.error;
  const ok = await sendGoalHookTest(got.board.event.id);
  if (!ok) return NextResponse.json({ error: 'Discord didn’t take the test post. Check the webhook still exists, or paste a new one.' }, { status: 400 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  await clearGoalHook(got.board.event.id);
  await noteStaffEdit(got.board, 'removed its Discord posts');
  return NextResponse.json(await goalHookStatus(got.board.event.id));
}
