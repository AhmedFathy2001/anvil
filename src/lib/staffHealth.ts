// "Is everything OK?" in one screen for platform staff (/staff/health). Read-only, from data the site
// already keeps: no new tracking. Aggregates over the whole platform, so the answer is cached briefly.
//
//   activity   clans and characters active in the last 7 / 30 days, plugin users, new logins
//   plugin     characters per plugin version, last 7 and 30 days (account_plugin_seen)
//   discord    webhooks blocked, clips Discord refused; live rate limits are per process and not kept
//   clips      clip outcomes in the last 7 days
//   errors     error groups first seen per day (14 days), unresolved now

import { sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { byVersionDesc } from '@/lib/pluginUsersRead';

export interface HealthBoard {
  at: number;
  activity: { clans7: number; clans30: number; players7: number; players30: number; plugin7: number; plugin30: number; logins7: number; logins30: number };
  versions: { version: string; d7: number; d30: number }[];
  discord: { blockedWebhooks: number; clipsRefused7: number };
  clips: Record<string, number>;
  errors: { unresolved: number; occurrences7: number; newByDay: { day: string; groups: number }[] };
}

async function rows<T>(query: SQL): Promise<T[]> {
  const res = await db.execute(query);
  return ((res as unknown as { rows?: T[] }).rows ?? (res as unknown as T[])) as T[];
}
const num = (v: unknown) => Number(v ?? 0);

const CACHE_MS = 60_000;
let cached: HealthBoard | null = null;

export async function healthBoard(now: number = Date.now()): Promise<HealthBoard> {
  if (cached && now - cached.at < CACHE_MS) return cached;
  const d7 = new Date(now - 7 * 86_400_000).toISOString();
  const d30 = new Date(now - 30 * 86_400_000).toISOString();
  // The database's own 'YYYY-MM-DD HH:MM:SS' stamps compare as text against the same shape.
  const t7 = d7.slice(0, 19).replace('T', ' ');
  const t30 = d30.slice(0, 19).replace('T', ' ');
  const t14 = new Date(now - 14 * 86_400_000).toISOString().slice(0, 10);

  // clan-scope: global -- platform-wide health is the purpose of this board.
  const [[act], [clansAct], [logins], versions, [disc], clipRows, [errs], errDays] = await Promise.all([
    rows<Record<string, unknown>>(sql`
      select count(*) filter (where greatest(coalesce(live_stats_at, ''), coalesce(stats_changed_at, ''), coalesce(unseen_play_at, '')) >= ${d7}) as players7,
             count(*) filter (where greatest(coalesce(live_stats_at, ''), coalesce(stats_changed_at, ''), coalesce(unseen_play_at, '')) >= ${d30}) as players30,
             count(*) filter (where live_stats_at >= ${d7}) as plugin7,
             count(*) filter (where live_stats_at >= ${d30}) as plugin30
        from accounts
       where greatest(coalesce(live_stats_at, ''), coalesce(stats_changed_at, ''), coalesce(unseen_play_at, '')) >= ${d30}
    `),
    rows<Record<string, unknown>>(sql`
      select count(distinct r.clan_id) filter (where greatest(coalesce(a.live_stats_at, ''), coalesce(a.stats_changed_at, ''), coalesce(a.unseen_play_at, '')) >= ${d7}) as clans7,
             count(distinct r.clan_id) as clans30
        from clan_roster r
        join accounts a on a.id = r.account_id
       where greatest(coalesce(a.live_stats_at, ''), coalesce(a.stats_changed_at, ''), coalesce(a.unseen_play_at, '')) >= ${d30}
    `),
    rows<Record<string, unknown>>(sql`
      select count(*) filter (where created_at >= ${t7}) as logins7, count(*) as logins30
        from users where created_at >= ${t30}
    `),
    rows<{ version: string; d7: number; d30: number }>(sql`
      select plugin_version as version,
             count(*) filter (where seen_at >= ${d7}) as d7,
             count(*) as d30
        from account_plugin_seen
       where seen_at >= ${d30}
       group by plugin_version
    `),
    rows<Record<string, unknown>>(sql`
      select (select count(*) from blocked_webhooks) as blocked,
             (select count(*) from clips where status = 'failed' and created_at >= ${d7}) as refused
    `),
    rows<{ status: string; n: number }>(sql`
      select case when removed_at is not null then 'removed' else status end as status, count(*) as n
        from clips where created_at >= ${d7} group by 1
    `),
    rows<Record<string, unknown>>(sql`
      select count(*) filter (where resolved_at is null) as unresolved,
             coalesce(sum(count) filter (where last_seen_at >= ${t7}), 0) as occurrences7
        from error_events
    `),
    rows<{ day: string; groups: number }>(sql`
      select substr(first_seen_at, 1, 10) as day, count(*) as groups
        from error_events where first_seen_at >= ${t14}
       group by 1 order by 1
    `),
  ]);

  const clips: Record<string, number> = {};
  for (const c of clipRows) clips[String(c.status)] = num(c.n);
  cached = {
    at: now,
    activity: {
      clans7: num(clansAct?.clans7),
      clans30: num(clansAct?.clans30),
      players7: num(act?.players7),
      players30: num(act?.players30),
      plugin7: num(act?.plugin7),
      plugin30: num(act?.plugin30),
      logins7: num(logins?.logins7),
      logins30: num(logins?.logins30),
    },
    versions: versions.map((v) => ({ version: String(v.version), d7: num(v.d7), d30: num(v.d30) })).sort((a, b) => byVersionDesc(a.version, b.version)),
    discord: { blockedWebhooks: num(disc?.blocked), clipsRefused7: num(disc?.refused) },
    clips,
    errors: { unresolved: num(errs?.unresolved), occurrences7: num(errs?.occurrences7), newByDay: errDays.map((d) => ({ day: String(d.day), groups: num(d.groups) })) },
  };
  return cached;
}
