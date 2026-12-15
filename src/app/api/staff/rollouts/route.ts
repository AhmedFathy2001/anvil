import { NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clans } from '@/db/schema';
import { CAN_GRANT, requirePlatformApi } from '@/lib/platformAccess';
import { eventTypeRollouts, rolloutClans, setEventTypeRollout } from '@/lib/eventTypeRollout';
import { isRolloutStage } from '@/lib/eventTypeRolloutRules';
import { findFormat } from '@/lib/formatCatalog';

export const dynamic = 'force-dynamic';

// Event type rollout (lib/eventTypeRollout). Anyone with a platform role reads it; only root changes
// it, and every change lands in the operator log (/staff/audit).

// GET /api/staff/rollouts — { map, clans }.
export async function GET() {
  const gate = await requirePlatformApi();
  if ('response' in gate) return gate.response;
  const map = await eventTypeRollouts(true);
  return NextResponse.json({ map, clans: await rolloutClans(map) }, { headers: { 'Cache-Control': 'no-store' } });
}

// PUT /api/staff/rollouts — { type, stage: 'everyone' | 'clans' | 'nobody', clans?: string }
// `clans` is clan slugs or ids, separated by commas or spaces.
export async function PUT(request: Request) {
  const gate = await requirePlatformApi(CAN_GRANT);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { type?: unknown; stage?: unknown; clans?: unknown } | null;
  const card = findFormat(typeof body?.type === 'string' ? body.type : null);
  if (!card) return NextResponse.json({ error: 'Unknown event type' }, { status: 400 });
  if (!isRolloutStage(body?.stage)) return NextResponse.json({ error: 'stage must be everyone, clans or nobody' }, { status: 400 });

  let ids: number[] = [];
  if (body.stage === 'clans') {
    const words = String(body.clans ?? '').split(/[\s,]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
    const numbers = words.filter((w) => /^\d+$/.test(w)).map(Number);
    const slugs = words.filter((w) => !/^\d+$/.test(w));
    // clan-scope: global -- platform staff picking clans by slug or id.
    const found = [
      ...(numbers.length ? await db.select({ id: clans.id, slug: clans.slug }).from(clans).where(inArray(clans.id, numbers)) : []),
      ...(slugs.length ? await db.select({ id: clans.id, slug: clans.slug }).from(clans).where(inArray(clans.slug, slugs)) : []),
    ];
    const missing = words.filter((w) => !found.some((c) => String(c.id) === w || c.slug.toLowerCase() === w));
    if (missing.length) return NextResponse.json({ error: `No clan called ${missing.join(', ')}` }, { status: 400 });
    ids = [...new Set(found.map((c) => c.id))];
    if (ids.length === 0) return NextResponse.json({ error: 'Name at least one clan, or pick Everyone or Nobody.' }, { status: 400 });
  }
  const map = await setEventTypeRollout({ key: card.key, next: { stage: body.stage, clans: ids }, actorUserId: gate.actor.user.userId, actorRole: gate.actor.role });
  return NextResponse.json({ ok: true, map, clans: await rolloutClans(map) });
}

