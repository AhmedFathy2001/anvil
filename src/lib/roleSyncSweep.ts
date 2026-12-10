// Role sync over a whole clan: every member, plus guests someone confirmed. Used by the admin's
// "Apply to everyone" (api/admin/discord/sync-roles) and the daily cron (api/cron/role-sync), which
// is what takes back roles that run out by themselves: an event winner's, a lapsed streak's.

import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, settings } from '@/db/schema';
import { buildSweepContext, syncRolesForClanMember } from '@/lib/discord-roles';
import { log } from '@/lib/logger';
import { rosterClanSeat } from '@/lib/seatScope';

export interface SweepReport {
  memberId: number;
  rsn: string;
  ok: boolean;
  reason?: string;
  /** Did we find a Discord id at all? */
  resolved: boolean;
  added: number;
  removed: number;
  nickSet?: string;
}

const pause = (ms: number) => new Promise((res) => setTimeout(res, ms));

export async function sweepClanRoles(clanId: number): Promise<{ bulk: boolean; total: number; synced: number; skipped: number; reports: SweepReport[] }> {
  // A role reflects membership, not whether the hiscores can track them, so status isn't a filter.
  const eligible = await db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn })
    .from(clanRoster)
    .where(
      and(
        // THIS clan's roster: the sweep is bounded by the clan, not by the guild.
        eq(clanRoster.clanId, clanId),
        isNull(clanRoster.leftAt),
        or(eq(clanRoster.kind, 'member'), isNotNull(clanRoster.verifiedAt)),
        // A verified event player is still not in the clan: no role.
        rosterClanSeat(),
      ),
    );

  // Bulk mode: the whole guild fetched once (needs the Server Members Intent) and matched in memory.
  // Null = intent not granted: the live per-member path instead.
  const ctx = (await buildSweepContext(clanId)) ?? undefined;
  const reports: SweepReport[] = [];
  let synced = 0;
  let skipped = 0;
  for (const m of eligible) {
    const r = await syncRolesForClanMember(m.id, ctx);
    if (r.ok) synced++;
    else skipped++;
    // Pace only what calls Discord: a write, or any member on the live path.
    if (r.added.length > 0 || r.removed.length > 0 || !ctx) await pause(150);
    reports.push({ memberId: m.id, rsn: m.rsn, ok: r.ok, reason: r.reason, resolved: !!r.discordUserId, added: r.added.length, removed: r.removed.length, nickSet: r.nickSet });
  }
  return { bulk: !!ctx, total: eligible.length, synced, skipped, reports };
}

/** Every clan with role sync switched on, one after another. For the daily cron. */
export async function sweepAllClanRoles(): Promise<{ clans: number; added: number; removed: number; failed: number }> {
  // clan-scope: global -- the daily sweep visits every clan that switched role sync on.
  const on = await db
    .select({ clanId: settings.clanId })
    .from(settings)
    .where(and(eq(settings.key, 'discord_role_sync_enabled'), eq(settings.value, 'true')));
  let added = 0;
  let removed = 0;
  let failed = 0;
  for (const { clanId } of on) {
    try {
      const r = await sweepClanRoles(clanId);
      for (const x of r.reports) {
        added += x.added;
        removed += x.removed;
      }
    } catch (err) {
      failed++;
      log.warn('role-sync-cron.clan-failed', { clanId, err: String(err) });
    }
  }
  return { clans: on.length, added, removed, failed };
}
