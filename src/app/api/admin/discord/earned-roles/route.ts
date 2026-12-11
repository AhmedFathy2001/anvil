import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { events } from '@/db/schema';
import { notPractice } from '@/lib/practiceScope';

import { verifyAdmin } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { anvilManagedRoleIds, fetchGuildRoles, loadRoleSyncConfig } from '@/lib/discord-roles';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';
import { earnedRoleIds, parseEarnedRoles } from '@/lib/earnedRoles';
import { loadEarnedRoles, saveEarnedRoles } from '@/lib/earnedRolesDb';
import { loadPanels } from '@/lib/rolePanelsDb';

/**
 * Earned roles (lib/earnedRoles): roles Anvil gives for account type, a confirmed character,
 * supporting Anvil, a weekly streak or a recent event win. They ride on role sync.
 *   GET           the config, whether role sync is on, and the roles that may be used
 *   PUT {config}  save it
 * Admins only.
 */

async function view(clanId: number) {
  const [config, guildRoles, sync, recent] = await Promise.all([
    loadEarnedRoles(clanId),
    fetchGuildRoles(clanId).catch(() => []),
    loadRoleSyncConfig(clanId).catch(() => null),
    // The clan's latest events, to give one its own winner role.
    db
      .select({ id: events.id, name: events.name, endDate: events.endDate })
      .from(events)
      .where(and(eq(events.clanId, clanId), notPractice()))
      .orderBy(desc(events.id))
      .limit(40),
  ]);
  const taken = await takenRoles(clanId, guildRoles, earnedRoleIds(config));
  return {
    config,
    syncOn: !!sync,
    events: recent,
    roles: guildRoles
      .filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, '') && !taken.has(r.id))
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color ?? 0 })),
  };
}

/** Roles something else already hands out (ranks, members, teams, role panels): not for earning. */
async function takenRoles(clanId: number, guildRoles: Awaited<ReturnType<typeof fetchGuildRoles>>, ownIds: Set<string>) {
  const managed = (await anvilManagedRoleIds(clanId, guildRoles).catch(() => null)) ?? new Set<string>();
  const taken = new Set([...managed].filter((id) => !ownIds.has(id)));
  for (const p of await loadPanels(clanId)) for (const i of p.items) taken.add(i.roleId);
  return taken;
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  return NextResponse.json(await view(clan.id));
}

export async function PUT(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const body = (await request.json().catch(() => ({}))) as { config?: unknown };
  const config = parseEarnedRoles(body.config ?? null);
  const picked = earnedRoleIds(config);
  if (picked.size) {
    const guildRoles = await fetchGuildRoles(clan.id).catch(() => []);
    if (guildRoles.length === 0) return NextResponse.json({ error: 'Anvil can’t see your server’s roles. Check the bot is connected.' }, { status: 400 });
    const byId = new Map(guildRoles.map((r) => [r.id, r]));
    const before = earnedRoleIds(await loadEarnedRoles(clan.id));
    const taken = await takenRoles(clan.id, guildRoles, before);
    for (const id of picked) {
      const role = byId.get(id);
      if (!role) return NextResponse.json({ error: 'One of the roles no longer exists in your server. Pick it again.' }, { status: 400 });
      if (role.name === '@everyone' || !isSafeAutomatedRole(role, '')) {
        return NextResponse.json({ error: `${role.name} has powerful permissions, so Anvil won’t hand it out.` }, { status: 400 });
      }
      if (taken.has(id)) {
        return NextResponse.json({ error: `${role.name} is already given out another way (ranks, teams or a role panel). Pick a role just for this.` }, { status: 400 });
      }
    }
  }
  // An event's own winner role only for this clan's events.
  if (config.eventRoles.length) {
    const own = new Set(
      (await db.select({ id: events.id }).from(events).where(eq(events.clanId, clan.id))).map((e) => e.id),
    );
    config.eventRoles = config.eventRoles.filter((e) => own.has(e.eventId));
  }
  await saveEarnedRoles(clan.id, config);
  return NextResponse.json(await view(clan.id));
}
