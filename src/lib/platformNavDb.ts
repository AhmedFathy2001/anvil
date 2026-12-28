import { staffBadges, type StaffPending } from '@/lib/staffPending';
import { todayCount } from '@/lib/staffToday';
import { openStreamReportCount } from '@/lib/liveStaff';

/**
 * The platform rows' counts by link (lib/platformNav): what lib/staffPending counts, plus the stream
 * reports waiting on Live streams, and what the Today list holds (lib/staffToday). The root layout draws the panel with it and /api/staff/pending
 * answers it, so the first paint and every later read agree.
 */
export async function platformBadgeMap(pending: StaffPending): Promise<Record<string, number>> {
  const [live, today] = await Promise.all([openStreamReportCount().catch(() => 0), todayCount().catch(() => 0)]);
  return { ...staffBadges(pending), '/staff': today, '/staff/live': live };
}
