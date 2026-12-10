import { NextResponse } from 'next/server';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, users } from '@/db/schema';
import { verifyAdmin } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { syncRolesForClanMemberFireAndForget } from '@/lib/discord-roles';
import { NICK_KEEP_ALLOWED_KEY, nickKeepAllowed } from '@/lib/nickKeep';
import { nickKeepList, setNickKeep } from '@/lib/nickKeepDb';
import { rosterClanSeat } from '@/lib/seatScope';
import { getSetting, setSetting } from '@/lib/settings';

/**
 * Members keeping their own Discord nickname (lib/nickKeep), for admins.
 *   GET                       whether members may, and who does (with their characters here)
 *   PUT {allowed: boolean}    let members keep their own, or not (off = sync sets everyone's)
 *   PUT {remove: discordId}   turn one member's choice off; sync sets their nickname again
 */
async function view(clanId: number) {
  const [list, allowedRaw] = await Promise.all([nickKeepList(clanId), getSetting(clanId, NICK_KEEP_ALLOWED_KEY)]);
  const seats = list.length
    ? await db
        .select({ seatId: clanRoster.id, rsn: clanRoster.rsn, discordId: users.discordId })
        .from(clanRoster)
        .innerJoin(users, eq(users.playerId, clanRoster.playerId))
        .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), rosterClanSeat(), inArray(users.discordId, list)))
    : [];
  return {
    allowed: nickKeepAllowed(allowedRaw),
    keepers: list.map((discordId) => ({
      discordId,
      names: [...new Set(seats.filter((s) => s.discordId === discordId).map((s) => s.rsn))],
    })),
  };
}

async function seatsOf(clanId: number, discordIds: string[]): Promise<number[]> {
  if (discordIds.length === 0) return [];
  const rows = await db
    .select({ seatId: clanRoster.id })
    .from(clanRoster)
    .innerJoin(users, eq(users.playerId, clanRoster.playerId))
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), rosterClanSeat(), inArray(users.discordId, discordIds)));
  return rows.map((r) => r.seatId);
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  return NextResponse.json(await view(clan.id));
}

export async function PUT(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const body = (await request.json().catch(() => ({}))) as { allowed?: unknown; remove?: unknown };
  let resync: string[] = [];
  if (typeof body.allowed === 'boolean') {
    await setSetting(clan.id, NICK_KEEP_ALLOWED_KEY, body.allowed ? 'true' : 'false');
    // Switched off: everyone who kept theirs gets their names back now, not on the daily run.
    if (!body.allowed) resync = await nickKeepList(clan.id);
  } else if (typeof body.remove === 'string') {
    await setNickKeep(clan.id, body.remove, false);
    resync = [body.remove];
  } else {
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  }
  for (const seatId of await seatsOf(clan.id, resync)) syncRolesForClanMemberFireAndForget(seatId);
  return NextResponse.json(await view(clan.id));
}
