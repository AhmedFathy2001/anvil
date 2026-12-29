import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { clogPageNames } from '@/lib/clogDataset';
import { checkGoalAdd, checkGoalDue } from '@/lib/goalEditorRules';
import { addGoal, editGoal, editableGoalBoard, goalsLocked, noteStaffEdit, removeGoal, setManualGoalDone } from '@/lib/goalEditor';

// A goals board's goals, from its own page (lib/goalEditor):
//   POST   { kind, metric?, target?, itemIds?, itemNames?, label? }  adds one (lib/goalEditorRules)
//   PATCH  { tileId, done }                                         ticks a manual goal, or undoes it
//   PATCH  { tileId, label?, amount?, description?, icon?, due?, itemIds?, reqs? } edits a goal (icon: our upload,
//          or null; due: 'YYYY-MM-DD' or null; retrack: what it counts, as POST takes it; reqs: [{skill, level}]
//          level lines shown under it, or null)
//   DELETE ?tileId=                                                  removes one
// Its owner, a helper they let in (lib/goalHelpers), or platform staff. A started head-to-head race's goals are fixed.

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

export async function POST(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const locked = goalsLocked(got.board);
  if (locked) return NextResponse.json({ error: locked }, { status: 400 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const check = checkGoalAdd(body ?? {}, body?.kind === 'clog' ? clogPageNames() : undefined);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
  const due = checkGoalDue(body?.due);
  if (!due.ok) return NextResponse.json({ error: due.error }, { status: 400 });
  const refused = await addGoal(got.board.event.id, check.tile, due.value);
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  await noteStaffEdit(got.board, `added the goal ${check.tile.label}`);
  return NextResponse.json({ ok: true });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const tileId = Number(body?.tileId);
  if (body && ['label', 'amount', 'description', 'icon', 'due', 'retrack', 'reqs'].some((k) => k in body)) {
    const locked = goalsLocked(got.board);
    if (locked) return NextResponse.json({ error: locked }, { status: 400 });
    const refused = await editGoal(got.board.event.id, tileId, { label: body.label, amount: body.amount, description: body.description, icon: body.icon, due: body.due, retrack: body.retrack, reqs: body.reqs });
    if (refused) return NextResponse.json({ error: refused }, { status: 400 });
    await noteStaffEdit(got.board, `changed goal #${tileId}`);
    return NextResponse.json({ ok: true });
  }
  const refused = await setManualGoalDone(got.board, tileId, body?.done === true);
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  await noteStaffEdit(got.board, `${body?.done === true ? 'ticked' : 'unticked'} goal #${tileId}`);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const got = await load(request, params);
  if ('error' in got) return got.error;
  const locked = goalsLocked(got.board);
  if (locked) return NextResponse.json({ error: locked }, { status: 400 });
  const tileId = Number(new URL(request.url).searchParams.get('tileId'));
  if (!(await removeGoal(got.board.event.id, tileId))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await noteStaffEdit(got.board, `removed goal #${tileId}`);
  return NextResponse.json({ ok: true });
}
