// "Keep my own nickname" (lib/nickKeep), stored per clan as the Discord ids keeping theirs.

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, clans, settings, users } from '@/db/schema';
import { NICK_KEEP_ALLOWED_KEY, NICK_KEEP_KEY, nickKeepAllowed, parseNickKeep } from '@/lib/nickKeep';
import { rosterClanSeat } from '@/lib/seatScope';
import { getSetting, setSetting } from '@/lib/settings';

export async function nickKeepList(clanId: number): Promise<string[]> {
  return parseNickKeep(await getSetting(clanId, NICK_KEEP_KEY));
}

export async function setNickKeep(clanId: number, discordId: string, keep: boolean): Promise<void> {
  const list = new Set(await nickKeepList(clanId));
  if (keep) list.add(discordId);
  else list.delete(discordId);
  await setSetting(clanId, NICK_KEEP_KEY, JSON.stringify([...list]));
}

export async function discordIdOfUser(userId: number): Promise<string | null> {
  const [u] = await db.select({ discordId: users.discordId }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.discordId ?? null;
}

/**
 * The clans whose role sync sets this person's nickname: those they hold a seat in with nickname
 * sync on. With whether they keep their own there, and whether the clan lets them.
 */
export async function nickClansFor(playerId: number, discordId: string): Promise<{ clanId: number; name: string; seatId: number; keeping: boolean; allowed: boolean }[]> {
  // clan-scope: global -- the person's own seats, which span clans by design.
  const seats = await db
    .select({ seatId: clanRoster.id, clanId: clanRoster.clanId, name: clans.name })
    .from(clanRoster)
    .innerJoin(clans, eq(clans.id, clanRoster.clanId))
    .where(and(eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt), rosterClanSeat()));
  const byClan = new Map(seats.map((s) => [s.clanId, s]));
  if (byClan.size === 0) return [];
  // clan-scope: global -- settings of the person's own clans, listed above.
  const rows = await db
    .select({ clanId: settings.clanId, key: settings.key, value: settings.value })
    .from(settings)
    .where(and(inArray(settings.clanId, [...byClan.keys()]), inArray(settings.key, ['discord_nickname_sync_enabled', NICK_KEEP_KEY, NICK_KEEP_ALLOWED_KEY])));
  const get = (clanId: number, key: string) => rows.find((r) => r.clanId === clanId && r.key === key)?.value ?? null;
  return [...byClan.values()]
    .filter((s) => get(s.clanId, 'discord_nickname_sync_enabled') === 'true')
    .map((s) => ({
      clanId: s.clanId,
      name: s.name,
      seatId: s.seatId,
      keeping: parseNickKeep(get(s.clanId, NICK_KEEP_KEY)).includes(discordId),
      allowed: nickKeepAllowed(get(s.clanId, NICK_KEEP_ALLOWED_KEY)),
    }));
}
