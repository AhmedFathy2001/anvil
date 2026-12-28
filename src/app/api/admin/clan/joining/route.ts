import { NextResponse } from 'next/server';

import { verifyAdmin, verifyAdminOrModerator } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { loadSheet, saveSheet } from '@/lib/clanTrialsDb';
import { JOINING_ACTIONS, joiningAction, joiningRules, saveJoiningRules, type JoiningAction } from '@/lib/joining';
import { cleanJoiningRules } from '@/lib/joiningRules';

/**
 * Someone on the way into this clan (lib/joining). POST { accountId, action, text? }: moderator tier,
 * like the rest of Joining. PATCH { invite?, retry?, closeAfter?, trials? }: the clan's rules, admins.
 */
export async function POST(request: Request) {
  const actor = await verifyAdminOrModerator();
  if (!actor) return NextResponse.json({ error: 'Staff only' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const body = await request.json().catch(() => null);
  const accountId = Number(body?.accountId);
  if (!Number.isInteger(accountId) || accountId <= 0 || !JOINING_ACTIONS.includes(body?.action)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const out = await joiningAction({ clan, accountId, action: body.action as JoiningAction, text: typeof body.text === 'string' ? body.text : null, userId: actor.userId });
  return out.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: out.error }, { status: out.status });
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admins set the rules.' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const sheet = await loadSheet(clan.id);
  if (typeof body.trials === 'boolean') {
    if (body.trials && !sheet.raids.length) return NextResponse.json({ error: 'Write the trial checklist first.' }, { status: 400 });
    await saveSheet(clan.id, { ...sheet, on: body.trials });
  }
  const rules = cleanJoiningRules({ ...(await joiningRules(clan.id)), ...body });
  await saveJoiningRules(clan.id, rules);
  return NextResponse.json({ ok: true, rules });
}
