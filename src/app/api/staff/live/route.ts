import { NextResponse } from 'next/server';

import { staffLiveAct } from '@/lib/liveStaff';
import { requirePlatformApi } from '@/lib/platformAccess';
import { rateLimitByKey } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * POST /api/staff/live {action, ...} — platform staff on live streams (/staff/live):
 *   {action: 'end' | 'hide' | 'unhide', streamId, reason, reportId?}
 *   {action: 'suspend', userId, period: '1d'|'7d'|'30d'|'forever', reason, reportId?} | {action: 'unsuspend', userId, reason?}
 *   {action: 'resolve', reportId, reason} | {action: 'dismiss', reportId}
 * Support may dismiss; everything else is staff's (lib/liveModRules staffLiveMay), the role read live.
 * Every act is in the operator log.
 */
export async function POST(request: Request) {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  if (!(await rateLimitByKey('staff-live', String(gate.actor.user.userId), { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const body = await request.json().catch(() => null);
  const r = await staffLiveAct({ userId: gate.actor.user.userId, role: gate.actor.role }, body);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
}
