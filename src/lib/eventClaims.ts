import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';

import { db } from '@/db';
import { pluginEventClaims } from '@/db/schema';
import { CLAIM_KEEP_MS, SAME_OCCURRENCE_MS, claimSubject, judgeClaim, type ClaimRow } from '@/lib/eventClaimRules';
import type { PluginClient } from '@/lib/pluginClient';

/** A report the other plugin already made: the index in the push, and the other plugin's key for it. */
export interface DuplicateReport {
  index: number;
  otherKey: string;
}

/**
 * Record a push's reports for this character and say which repeat the other plugin's (lib/eventClaimRules).
 * Locked per character, so Anvil's push and Reel's arriving together pair up exactly once. Kinds no
 * other plugin reports are not recorded. Never fails the push: on any error nothing is a duplicate.
 */
export async function claimReports(accountId: number, client: PluginClient, raws: unknown[], now = Date.now()): Promise<DuplicateReport[]> {
  const items: { index: number; kind: string; subject: string; clientKey: string; at: number }[] = [];
  raws.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return;
    const r = raw as Record<string, unknown>;
    const key = typeof r.key === 'string' ? r.key.slice(0, 64) : '';
    const s = claimSubject(r);
    if (!key || !s) return;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    items.push({ index, ...s, clientKey: key, at: Number.isFinite(at) && Math.abs(at - now) < CLAIM_KEEP_MS ? at : now });
  });
  if (items.length === 0) return [];
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('event-claims'), ${accountId})`);
      // A day's worth at most, per character: cleared as it goes.
      await tx.delete(pluginEventClaims).where(and(eq(pluginEventClaims.accountId, accountId), lt(pluginEventClaims.createdAt, new Date(now - CLAIM_KEEP_MS))));
      const ats = items.map((i) => i.at);
      const rows = await tx
        .select()
        .from(pluginEventClaims)
        .where(
          and(
            eq(pluginEventClaims.accountId, accountId),
            inArray(pluginEventClaims.kind, [...new Set(items.map((i) => i.kind))]),
            gte(pluginEventClaims.at, new Date(Math.min(...ats) - SAME_OCCURRENCE_MS)),
            lte(pluginEventClaims.at, new Date(Math.max(...ats) + SAME_OCCURRENCE_MS)),
          ),
        );
      // Retries are found by key whatever their time: a resent push keeps its first `at`.
      const keyed = await tx
        .select()
        .from(pluginEventClaims)
        .where(and(eq(pluginEventClaims.accountId, accountId), eq(pluginEventClaims.client, client), inArray(pluginEventClaims.clientKey, items.map((i) => i.clientKey))));
      const kept: ClaimRow[] = [...new Map([...rows, ...keyed].map((r) => [r.id, { ...r, at: r.at.getTime() }])).values()];
      const dups: DuplicateReport[] = [];
      for (const item of items) {
        const v = judgeClaim(kept, { client, ...item });
        if (v.type === 'retry') {
          if (v.row.dupOf != null) {
            const first = kept.find((r) => r.id === v.row.dupOf);
            dups.push({ index: item.index, otherKey: first?.clientKey ?? '' });
          }
          continue;
        }
        const dupOf = v.type === 'dupOf' ? v.row : null;
        if (dupOf) {
          await tx.update(pluginEventClaims).set({ matched: true }).where(eq(pluginEventClaims.id, dupOf.id));
          dupOf.matched = true;
          dups.push({ index: item.index, otherKey: dupOf.clientKey });
        }
        const [row] = await tx
          .insert(pluginEventClaims)
          .values({ accountId, client, kind: item.kind, subject: item.subject, clientKey: item.clientKey, at: new Date(item.at), dupOf: dupOf?.id ?? null })
          .returning();
        kept.push({ ...row, at: row.at.getTime() });
      }
      return dups;
    });
  } catch {
    return [];
  }
}
