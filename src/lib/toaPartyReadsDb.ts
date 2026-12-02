/**
 * The ToA read pool's storage (lib/toaPartyReads for the rules): store every read a current plugin
 * sends, load the reads that may be the same raid, prune old ones on the notifications tick.
 */
import { and, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { accounts, toaPartyReads } from '@/db/schema';
import type { InvocationRead } from '@/lib/toaInvocations';
import { KEEP_READS_SECONDS, SAME_RAID_SECONDS, pickPartyRead, toPartyRead, type PartyRead, type PartyVerdict } from '@/lib/toaPartyReads';

/** The character the plugin request speaks for, as the pool names it. */
export async function poolMember(accountId: number): Promise<{ accountId: number; rsn: string } | null> {
  const row = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { id: true, rsn: true } });
  return row ? { accountId: row.id, rsn: row.rsn } : null;
}

/** Store (or refresh) this character's reads, one row per raid entry. */
export async function storeToaReads(reads: PartyRead[]): Promise<void> {
  const byEntry = new Map<string, PartyRead>();
  // The richest read of each entry wins within a batch: a fresher look over none.
  for (const r of reads) {
    const k = `${r.accountId}:${r.e0}`;
    const had = byEntry.get(k);
    if (!had || (r.i && (!had.i || (r.ia ?? Infinity) < (had.ia ?? Infinity)))) byEntry.set(k, r);
  }
  for (const r of byEntry.values()) {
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

/** Stored reads that may be the same raid as any of `mine`: own, or by a name in its party. */
export async function loadToaPool(mine: PartyRead[]): Promise<PartyRead[]> {
  if (!mine.length) return [];
  const lo = Math.min(...mine.map((m) => m.e0)) - SAME_RAID_SECONDS;
  const hi = Math.max(...mine.map((m) => m.e0)) + SAME_RAID_SECONDS;
  const names = [...new Set(mine.flatMap((m) => m.pt))];
  const accountIds = [...new Set(mine.map((m) => m.accountId))];
  const rows = await db
    .select()
    .from(toaPartyReads)
    .where(and(gte(toaPartyReads.e0, lo), lte(toaPartyReads.e0, hi), names.length ? or(inArray(toaPartyReads.accountId, accountIds), inArray(toaPartyReads.rsnKey, names)) : inArray(toaPartyReads.accountId, accountIds)))
    .limit(200);
  return rows.map(fromRow);
}

/**
 * The pooled verdict for each of a request's ToA reads, after storing them: keyed by the read
 * object. Reads an older plugin sent (no e0) get none and are judged as before.
 */
export async function poolToaReads(accountId: number | null, reads: InvocationRead[]): Promise<Map<InvocationRead, PartyVerdict>> {
  const out = new Map<InvocationRead, PartyVerdict>();
  if (accountId == null || !reads.some((r) => r.e0 != null)) return out;
  const who = await poolMember(accountId);
  if (!who) return out;
  const mine = new Map<InvocationRead, PartyRead>();
  for (const r of reads) {
    const p = toPartyRead(who, r);
    if (p) mine.set(r, p);
  }
  if (!mine.size) return out;
  await storeToaReads([...mine.values()]);
  const pool = await loadToaPool([...mine.values()]);
  for (const [r, p] of mine) out.set(r, pickPartyRead(p, pool));
  return out;
}

/** Drop reads past their use (the notifications tick). */
export async function pruneToaReads(nowSec = Math.floor(Date.now() / 1000)): Promise<void> {
  await db.delete(toaPartyReads).where(lt(toaPartyReads.e0, nowSec - KEEP_READS_SECONDS));
}
