import { NextResponse } from 'next/server';

import { requirePlatformApi, CAN_WRITE } from '@/lib/platformAccess';
import { listHandovers, prepareSpace } from '@/lib/spaceHandovers';

/**
 * Prepared creator spaces (lib/spaceHandovers): GET lists them, POST makes one with the caller as its
 * owner until the creator claims it. Staff only; support can look.
 */
export async function GET() {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  return NextResponse.json({ handovers: await listHandovers() });
}

export async function POST(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  const made = await prepareSpace({
    staffUserId: gate.actor.user.userId,
    name: String(body.name ?? ''),
    slug: String(body.slug ?? ''),
    platform: body.platform ?? null,
    channel: body.channel ?? null,
    note: body.note ?? null,
  });
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: 400 });
  return NextResponse.json(made);
}
