// Deleting a clan outright — the platform's last resort, past archiving.
//
// One DELETE on `clans`; the schema's cascades take the rest (events and everything under them,
// staff, settings, weeklies, guides, the clan's own audit log). Members are UNLINKED, not deleted:
// characters are not the clan's (the clan/character boundary), so people, logins, accounts and their
// stats stay, and only this clan's seats on them go. Its address is retired, never reissued.
//
// It runs in a transaction so a delete that something blocks leaves nothing half-gone. The blocker
// in practice is event_signups.clan_member_id (ON DELETE RESTRICT): a seat signed up to ANOTHER
// clan's event — a co-hosted one — cannot be removed out from under that event. That is reported
// rather than forced; the other clan's board is not ours to rewrite.
//
// Media in object storage is not touched here; it ages out with the retention sweep.

import { rememberTrialBeforeDelete } from '@/lib/planTrials';
import { eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, hosts, retiredClanSlugs } from '@/db/schema';
import { findHost } from '@/lib/hostRow';

export interface DeletedClan {
  id: number;
  slug: string;
  name: string;
  /** What went with it, for the operator's confirmation and the platform log. */
  counts: { seats: number; events: number; weeklies: number };
}

export class ClanDeleteBlocked extends Error {
  constructor(readonly detail: string) {
    super(`Clan delete blocked: ${detail}`);
  }
}

const pgCode = (e: unknown): string | undefined =>
  (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;
const pgDetail = (e: unknown): string =>
  (e as { detail?: string }).detail ?? (e as { cause?: { detail?: string } }).cause?.detail ?? String(e);

/**
 * Delete the clan and everything that cascades from it, then record it in the platform log (a row
 * with no clan, since the clan's own log just went with it). Null when there is no such clan.
 */
export async function deleteClan(clanId: number, actorUserId: number | null, reason: string): Promise<DeletedClan | null> {
  try {
    return await db.transaction(async (tx) => {
      const clan = await findHost(eq(hosts.id, clanId), tx);
      if (!clan) return null;

      // clan-scope: this clan only -- counted before they cascade away.
      const [c] = (
        await tx.execute(sql`
          select
            (select count(*)::int from clan_memberships where clan_id = ${clanId}) as seats,
            (select count(*)::int from events where clan_id = ${clanId}) as events,
            (select count(*)::int from weekly_competitions where clan_id = ${clanId}) as weeklies
        `)
      ).rows as { seats: number; events: number; weeklies: number }[];
      const counts = { seats: Number(c?.seats ?? 0), events: Number(c?.events ?? 0), weeklies: Number(c?.weeklies ?? 0) };

      // Its address is never reissued: plugins and old posts still carry it. The row's clan_id goes
      // null with the clan (ON DELETE SET NULL), as do those of any addresses it had moved away from.
      await tx
        .insert(retiredClanSlugs)
        .values({ slug: clan.slug, kind: clan.kind === 'creator' ? 'creator' : 'clan', clanId })
        .onConflictDoUpdate({ target: [retiredClanSlugs.kind, retiredClanSlugs.slug], set: { clanId } });
      // Its trial rows go with it; the platform log keeps that this in-game name used one.
      await rememberTrialBeforeDelete(tx, clan);
      await tx.delete(hosts).where(eq(hosts.id, clanId));

      await tx.insert(clanAuditLog).values({
        clanId: null,
        eventType: 'platform_clan_deleted',
        actorUserId,
        oldValue: JSON.stringify({ id: clan.id, slug: clan.slug, name: clan.name, customDomain: clan.customDomain, ...counts }),
        newValue: null,
        notes: reason,
      });

      return { id: clan.id, slug: clan.slug, name: clan.name, counts };
    });
  } catch (e) {
    // 23001: what Postgres 18 calls a RESTRICT refusal; 17 and before said 23503.
    if (['23503', '23001'].includes(pgCode(e) ?? '')) throw new ClanDeleteBlocked(pgDetail(e));
    throw e;
  }
}
