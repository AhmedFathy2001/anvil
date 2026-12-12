import { eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { reelObsStatus } from '@/db/schema';
import { type ObsState, obsView, type ObsView } from '@/lib/reelObs';

/** Reel's latest word on the person's OBS (POST /api/reel/status). */
export async function putObsStatus(userId: number, status: ObsState, bufferSec: number | null): Promise<void> {
  await db
    .insert(reelObsStatus)
    .values({ userId, status, bufferSec })
    .onConflictDoUpdate({ target: reelObsStatus.userId, set: { status, bufferSec, updatedAt: sql`now()` } });
}

/** The setup page's view of it (lib/reelObs obsView). */
export async function getObsView(userId: number, now = Date.now()): Promise<ObsView> {
  const row = await db.query.reelObsStatus.findFirst({ where: eq(reelObsStatus.userId, userId) });
  return obsView(row ?? null, now);
}
