import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { log } from '@/lib/logger';

/**
 * Guards that must hold across every site process, not just this one.
 *
 * Production runs several identical Next.js processes behind Caddy (Anvil.Infra deploy.sh REPLICAS).
 * Caddy keeps one plugin token on one process, so a guard keyed by ONE person can stay in memory. A
 * guard that spans people (a clan's OAuth token, a team's progress line, an event's announcement)
 * can be reached from two processes at once, and needs Postgres.
 */

/**
 * Run `fn` while holding a Postgres advisory lock on (`scope`, `id`), so no two processes run it for
 * the same id at once. The lock is held by a transaction and released when it ends; `fn` itself uses
 * `db` as usual. Read state again inside `fn`: whoever held the lock first may already have done the
 * work.
 */
export async function withAdvisoryLock<T>(scope: string, id: number, fn: () => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope}), ${id})`);
    return fn();
  });
}

/**
 * Claim `key` within `scope` for `ms`: true for the first caller in any process, false for anyone
 * else until the claim lapses. Atomic: one upsert on the `rate_limits` table, taking the row only when
 * it is missing or expired. Fails OPEN (true) when the database errors: these guard repeat posts, and
 * a repeat is better than a lost one.
 */
export async function claimWindow(scope: string, key: string, ms: number, now = Date.now()): Promise<boolean> {
  const k = `claim:${scope}:${key}`;
  const nowIso = new Date(now).toISOString();
  const until = new Date(now + ms).toISOString();
  try {
    const res = await db.execute(sql`
      insert into rate_limits (key, count, expires_at) values (${k}, 1, ${until})
      on conflict (key) do update set count = 1, expires_at = excluded.expires_at
        where rate_limits.expires_at <= ${nowIso}
      returning key`);
    // A taken row's expired neighbours are cleared now and then, so the table stays small.
    if (Math.random() < 0.01) void db.execute(sql`delete from rate_limits where key like 'claim:%' and expires_at <= ${nowIso}`).catch(() => {});
    return res.rows.length > 0;
  } catch (err) {
    log.warn('cross-process.claim-failed', { scope }, err);
    return true;
  }
}
