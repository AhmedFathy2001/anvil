// Names somebody asked for: looked up in the plugin, with /stats or on the Wrapped box, and not on
// Anvil. From then on the stats sweep reads them once a day (once a week while they don't play), so
// next year's Wrapped and their profile, once they join, have a history from our own readings.
//
// A tracked name is an ordinary unclaimed account with `tracked_at` set (lib/statsSweep reads it,
// lib/hiscoresMembersDb keeps its readings). It has no page, no search result and no place on any
// table: all of those ask for a claimed account. Only a name the hiscores know is ever added.

import { and, count, eq, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts } from '@/db/schema';
import { isPlausibleRsn, normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { isErasedStandIn } from '@/lib/erasedCharacters';
import { log } from '@/lib/logger';
import { findOrCreateAccount } from '@/lib/roster';

/**
 * A brake on somebody feeding us names by script, not a target: what limits tracking is how many reads
 * a day the sweep spends on it (lib/statsSweep TRACKED_PER_TICK). More names only means each is read
 * less often, longest-waiting first.
 */
export const MAX_TRACKED = 100_000;

/** Names already dealt with by this process, so a popular one costs no query. */
const seen = new Set<string>();

/**
 * Start reading a name from now on. True when it is being read (by this, or because it's on Anvil
 * already). Never throws: a lookup must not fail over its bookkeeping. Callers have just seen the
 * name on the hiscores.
 */
export async function trackName(raw: string): Promise<boolean> {
  try {
    const rsn = sanitizeRsn(raw);
    const key = normalizeRsn(rsn);
    if (!key || !isPlausibleRsn(rsn)) return false;
    if (seen.has(key)) return true;

    // clan-scope: global -- a character belongs to a person, not to a clan.
    const acct = await db.query.accounts.findFirst({ where: eq(accounts.rsnNormalized, key) });
    // "Delete me" and "leave them out" are about what we store, so they still hold here.
    if (acct && (isErasedStandIn(acct) || (acct.claimedAt == null && acct.hiscoresOptOutAt))) return false;
    if (!acct || (acct.claimedAt == null && acct.trackedAt == null)) {
      // clan-scope: global -- the platform's own ceiling.
      const [{ n }] = await db.select({ n: count() }).from(accounts).where(and(isNotNull(accounts.trackedAt), isNull(accounts.claimedAt)));
      if (n >= MAX_TRACKED) {
        log.warn('trackedNames.full', { n });
        return false;
      }
      await db.transaction(async (tx) => {
        const row = acct ?? (await findOrCreateAccount({ rsn, rsnNormalized: key }, tx));
        await tx.update(accounts).set({ trackedAt: new Date().toISOString() }).where(and(eq(accounts.id, row.id), isNull(accounts.trackedAt)));
      });
    }
    if (seen.size > 10_000) seen.clear();
    seen.add(key);
    return true;
  } catch (err) {
    log.warn('trackedNames.fail', {}, err);
    return false;
  }
}
