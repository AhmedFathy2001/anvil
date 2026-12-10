import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { db } from '@/db';
import { timingSafeStrEqual } from '@/lib/auth';

// For the game-cache update job (scripts/osrs-cache/update.ts): the UTC days this site holds
// recordings from (clip replays, which stay with their clip, and sessions, which go after 90 days),
// as epoch ms of each day's start. The job keeps every cache build those days were played on
// (lib/replay3d/cacheVersions buildsInUse) and may remove the rest. Read-only.

const CRON_SECRET = process.env.CRON_SECRET;

export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    return NextResponse.json({ error: 'Server misconfigured: CRON_SECRET is required in production' }, { status: 500 });
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rows = await db.execute<{ d: string }>(sql`
    select distinct (extract(epoch from date_trunc('day', t at time zone 'UTC')) * 1000)::bigint as d from (
      select uploaded_at as t from clip_replays where uploaded_at is not null and data is not null
      union all select started_at from replay_sessions
      union all select to_timestamp(last_ms / 1000.0) from replay_sessions
    ) x where t is not null order by 1`);
  const days = rows.rows.map((r) => Number(r.d)).filter((d) => Number.isFinite(d));
  return NextResponse.json({ success: true, days });
}
