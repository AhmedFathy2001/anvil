/**
 * The ToA read pool's storage (lib/toaPartyReads for the rules): store every read a current plugin
 * sends, load the reads that may be the same raid, prune old ones on the notifications tick.
 *
 * `e0` is the client's word: a read is stored only when its entry time is near the server clock
 * (entryInWindow), at most MAX_READS_PER_REQUEST entries per request, and pruned by the server-set
 * `received_at`, so no client value can keep a row alive.
 */
import { and, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, eventParticipants, toaPartyReads } from '@/db/schema';
import type { InvocationRead } from '@/lib/toaInvocations';
import { KEEP_READS_SECONDS, SAME_RAID_SECONDS, storableReads, type PartyRead } from '@/lib/toaPartyReads';

/** Most rows one pool load looks at: the requester's own first, then the closest entry times. */
const POOL_LIMIT = 100;

/** The character the plugin request speaks for, as the pool names it. */
export async function poolMember(accountId: number): Promise<{ accountId: number; rsn: string } | null> {
  const row = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { id: true, rsn: true } });
  return row ? { accountId: row.id, rsn: row.rsn } : null;
}

/** Store (or refresh) a character's reads, one row per raid entry (see storableReads). */
export async function storeToaReads(who: { accountId: number; rsn: string }, reads: InvocationRead[], nowSec = Math.floor(Date.now() / 1000)): Promise<void> {
  for (const r of storableReads(who, reads, nowSec)) {
    const row = {
      accountId: r.accountId,
      rsn: r.rsn,
      rsnKey: r.key,
      e0: r.e0,
      l0: r.l0,
      il: r.il ?? null,
      invocations: r.i ? JSON.stringify(r.i) : null,
      ia: r.ia ?? null,
      party: JSON.stringify(r.pt),
    };
    // A later fact of the same raid never wipes a read with none: the tab's read is fixed at entry.
    await db
      .insert(toaPartyReads)
      .values(row)
      .onConflictDoUpdate({
        target: [toaPartyReads.accountId, toaPartyReads.e0],
        set: {
          rsn: row.rsn,
          rsnKey: row.rsnKey,
          l0: row.l0,
          party: row.party,
          receivedAt: sql`now()`,
          ...(row.invocations != null ? { il: row.il, invocations: row.invocations, ia: row.ia } : {}),
        },
      });
  }
}

function fromRow(r: typeof toaPartyReads.$inferSelect): PartyRead {
  const list = (s: string | null): string[] | null => {
    if (s == null) return null;
    try {
      const v = JSON.parse(s);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
    } catch {
      return null;
    }
  };
  return { accountId: r.accountId, rsn: r.rsn, key: r.rsnKey, e0: r.e0, l0: r.l0, il: r.il, i: list(r.invocations), ia: r.ia, pt: list(r.party) ?? [] };
}

/**
 * Stored reads that may be the same raid as any of `mine`: the requester's own, or by a name in its
 * party. Bounded: the requester's own rows first, then the entry times closest to its own.
 */
export async function loadToaPool(requester: number, mine: PartyRead[]): Promise<PartyRead[]> {
  if (!mine.length) return [];
  const e0s = mine.map((m) => m.e0);
  const lo = Math.min(...e0s) - SAME_RAID_SECONDS;
  const hi = Math.max(...e0s) + SAME_RAID_SECONDS;
  const centre = Math.round((Math.min(...e0s) + Math.max(...e0s)) / 2);
  const names = [...new Set(mine.flatMap((m) => m.pt))];
  const own = eq(toaPartyReads.accountId, requester);
  const rows = await db
    .select()
    .from(toaPartyReads)
    .where(and(gte(toaPartyReads.e0, lo), lte(toaPartyReads.e0, hi), names.length ? or(own, inArray(toaPartyReads.rsnKey, names)) : own))
    .orderBy(sql`(${toaPartyReads.accountId} = ${requester}) desc`, sql`abs(${toaPartyReads.e0} - ${centre})`)
    .limit(POOL_LIMIT);
  return rows.map(fromRow);
}

/**
 * Of `accountIds`, those seated on one of `boards`' teams (event_participants): a teammate's read
 * may confirm a run only when they are on the same team as the player on a board being credited.
 */
export async function accountsOnTeams(boards: { eventId: number; teamId: number }[], accountIds: number[]): Promise<Set<number>> {
  if (!boards.length || !accountIds.length) return new Set();
  const pairs = [...new Map(boards.map((b) => [`${b.eventId}:${b.teamId}`, b])).values()];
  const rows = await db
    .selectDistinct({ accountId: eventParticipants.accountId })
    .from(eventParticipants)
    .where(and(inArray(eventParticipants.accountId, accountIds), or(...pairs.map((b) => and(eq(eventParticipants.eventId, b.eventId), eq(eventParticipants.teamId, b.teamId))))));
  return new Set(rows.flatMap((r) => (r.accountId != null ? [r.accountId] : [])));
}

/** Drop reads received longer ago than KEEP_READS_SECONDS (the notifications tick). */
export async function pruneToaReads(now = new Date()): Promise<void> {
  await db.delete(toaPartyReads).where(lt(toaPartyReads.receivedAt, new Date(now.getTime() - KEEP_READS_SECONDS * 1000)));
}
