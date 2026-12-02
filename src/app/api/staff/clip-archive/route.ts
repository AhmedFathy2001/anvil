import { NextResponse } from 'next/server';

import { archiveStatus, createArchiveWebhooks, saveArchiveConfig } from '@/lib/clipArchive';
import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';

export const dynamic = 'force-dynamic';

// The clip archive (lib/clipArchive): Anvil's own private server that keeps a second copy of every
// posted clip. Staff set the server and its two channels, then have the bot make the webhooks.
// Changes are platform audit rows (/staff/audit). Never answers with a webhook URL or token.

// GET /api/staff/clip-archive — what is set up, and how many clips have a copy.
export async function GET() {
  const gate = await requirePlatformApi();
  if ('response' in gate) return gate.response;
  return NextResponse.json(await archiveStatus());
}

// PUT /api/staff/clip-archive — { guildId, channelIds: [a, b] }
export async function PUT(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { guildId?: unknown; channelIds?: unknown } | null;
  if (!body || typeof body.guildId !== 'string' || !Array.isArray(body.channelIds) || !body.channelIds.every((c) => typeof c === 'string')) {
    return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  }
  const res = await saveArchiveConfig(gate.actor.user.userId, { guildId: body.guildId, channelIds: body.channelIds as string[] });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
  return NextResponse.json({ ok: true, status: await archiveStatus() });
}

// POST /api/staff/clip-archive — { action: 'create-webhooks' }
export async function POST(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== 'create-webhooks') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  const res = await createArchiveWebhooks(gate.actor.user.userId);
  if (!res.ok) return NextResponse.json({ error: res.error, status: await archiveStatus() }, { status: 400 });
  return NextResponse.json({ ok: true, status: await archiveStatus() });
}
