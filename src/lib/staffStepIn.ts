// Which clans' admin a platform staff member can open right now, for the Manage buttons on
// /staff/boards: where they hold a live temporary grant (lib/actAs) or an admin seat of their own.
// Anywhere else the button takes a grant first.

import { and, asc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanStaff, hosts } from '@/db/schema';
import { myLiveGrants } from '@/lib/actAs';

export async function clansOpenTo(userId: number): Promise<Set<number>> {
  const [grants, seats] = await Promise.all([
    myLiveGrants(userId),
    // clan-scope: global -- one staff member's own admin seats, wherever they are.
    db.select({ clanId: clanStaff.clanId }).from(clanStaff).where(and(eq(clanStaff.userId, userId), inArray(clanStaff.role, ['owner', 'admin']))),
  ]);
  return new Set([...grants.map((g) => g.clanId), ...seats.map((s) => s.clanId)]);
}

export interface ClanChoice {
  id: number;
  name: string;
  slug: string;
  kind: string;
}

/** Clans and creator spaces an event can be made for. */
export async function clansToRunFor(): Promise<ClanChoice[]> {
  // clan-scope: global -- platform staff, picking a clan to make an event for.
  return db
    .select({ id: hosts.id, name: hosts.name, slug: hosts.slug, kind: hosts.kind })
    .from(hosts)
    .where(and(inArray(hosts.kind, ['clan', 'creator']), eq(hosts.status, 'active')))
    .orderBy(asc(hosts.name));
}
