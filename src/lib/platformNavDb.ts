import { staffBadges, type StaffPending } from '@/lib/staffPending';
import { openStreamReportCount } from '@/lib/liveStaff';

/**
 * The platform rows' counts by link (lib/platformNav): what lib/staffPending counts, plus the stream
 * reports waiting on Live streams. The root layout draws the panel with it and /api/staff/pending
 * answers it, so the first paint and every later read agree.
 */
export async function platformBadgeMap(pending: StaffPending): Promise<Record<string, number>> {
  const live = await openStreamReportCount().catch(() => 0);
  return { ...staffBadges(pending), '/staff/live': live };
}
