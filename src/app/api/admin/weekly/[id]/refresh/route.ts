import { countsWorld } from '@/lib/competitionGame';
import { NextResponse } from 'next/server';
import { competitionForRequest } from '@/lib/eventScope';
import { verifyAdminOrModerator } from '@/lib/auth';
import { db } from '@/db';
import { weeklyParticipants } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { competitionStat } from '@/lib/weeklyMetric';
import { pullWeeklyStatsSoon } from '@/lib/startingStats';
import { log } from '@/lib/logger';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const compId = parseInt(id, 10);

  const comp = await competitionForRequest(request, compId).then((c) => (c ? [c] : []));
  if (comp.length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // { rebaseline: true } resets every participant's baseline to null first; the pull below then
  // backfills baseline = their stats now (hiscores or plugin, whichever is higher). The repair path for a comp
  // whose baselines were poisoned (e.g. a boss the hiscores parser didn't know yet).
  const { rebaseline } = await request.json().catch(() => ({ rebaseline: false }));
  if (rebaseline === true) {
    await db.update(weeklyParticipants)
      .set({ baselineValue: null, currentValue: null, baselineParts: null, currentParts: null, flagged: 0, flagReason: null })
      .where(eq(weeklyParticipants.competitionId, compId));
  }

  const participants = await db.select().from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, compId));

  // An item hunt refreshes the stat it shows beside its drops; one with none has nothing to read.
  // This reads the main game's hiscores: a mode-only competition, and a Hardcore Worlds character in a
  // mixed one, are read off their own table by the sweep instead (lib/weeklyModeScores).
  const stat = competitionStat(comp[0]);
  const mainCounts = countsWorld(comp[0].countsOn, null);
  const readable = stat && mainCounts ? participants.filter((p) => !p.hiscoresTable && !p.stoppedAt) : [];
  // In the background, with the plugin's numbers folded in (lib/startingStats pullWeeklyStatsSoon):
  // the roster fills in as the reads come back.
  const queued = pullWeeklyStatsSoon(comp[0], readable);
  log.info('weekly-refresh.queued', { competitionId: compId, queued, rebaseline: rebaseline === true });
  return NextResponse.json({ queued, total: readable.length });
}
