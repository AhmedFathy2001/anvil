import { NextResponse } from 'next/server';

import { resetDiscoverTip, saveDiscoverTip } from '@/lib/discover';
import { TIP_KEYS, tipEditFrom } from '@/lib/discoverRules';
import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';

export const dynamic = 'force-dynamic';

// The Discover tips in the plugin panel (lib/discover), edited on /staff/discover: words and the switch.
// Who each tip is for and where it links stay in code (lib/discoverRules).

/** PUT { key, title, body, how, enabled }: save one tip's words and switch. */
export async function PUT(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  const parsed = tipEditFrom(body as Record<string, unknown>);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  await saveDiscoverTip(parsed.edit, gate.actor.user.userId);
  return NextResponse.json({ ok: true });
}

/** DELETE { key }: back to the words in code. */
export async function DELETE(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = await request.json().catch(() => null);
  const key = typeof body?.key === 'string' ? body.key : '';
  if (!TIP_KEYS.has(key)) return NextResponse.json({ error: 'No tip with that key.' }, { status: 400 });
  await resetDiscoverTip(key);
  return NextResponse.json({ ok: true });
}
