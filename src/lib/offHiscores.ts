// A character that had hiscores numbers and is no longer found there. Jagex takes a banned account off
// the hiscores, but a rename looks exactly the same from here, so nothing says "banned": the site says
// since when, stops ranking them, and undoes both by itself once the name (or its new one) answers.
//
// Not said at once: the 6-hourly re-check (api/cron/weekly) gets two chances to clear a bad answer
// first. And never while the plugin is still reporting them: that is a rename waiting to be noticed.

import { sql } from 'drizzle-orm';

export const OFF_HISCORES_AFTER_MS = 13 * 3_600_000;

const ms = (v: string | null | undefined): number | null => {
  if (!v) return null;
  // Two timestamp formats live in this database; the space one is UTC too.
  const t = Date.parse(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`);
  return Number.isNaN(t) ? null : t;
};

/** When they left the hiscores, or null while they're on them (or it's too soon to say). */
export function offHiscoresSince(a: { offHiscoresAt: string | null; liveStatsAt: string | null }, now: number): string | null {
  const at = ms(a.offHiscoresAt);
  if (at == null || now - at < OFF_HISCORES_AFTER_MS) return null;
  const live = ms(a.liveStatsAt);
  return live != null && live > at ? null : new Date(at).toISOString();
}

/** The same rule for a query that reads `accounts` unaliased: true for a row that may still be ranked. */
export const onHiscores = sql`("accounts"."off_hiscores_at" is null
  or "accounts"."off_hiscores_at"::timestamptz > now() - interval '13 hours'
  or coalesce("accounts"."live_stats_at"::timestamptz > "accounts"."off_hiscores_at"::timestamptz, false))`;
