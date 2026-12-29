import { and, eq, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import { players, users } from '@/db/schema';

/** What Discord says about a login right now. */
export interface DiscordIdentity {
  username: string;
  globalName: string | null;
  avatar: string | null;
}

/** The name Anvil shows for a login: their Discord display name, else their username. */
export function discordDisplayName(d: Pick<DiscordIdentity, 'username' | 'globalName'>): string {
  return d.globalName?.trim() || d.username;
}

/**
 * Store what Discord says now, at sign-in and in the daily refresh. Anvil's own name for the login
 * follows Discord: nobody can edit it here, so an old one is only ever out of date.
 *
 * The person's name moves with it only while it IS the login's old name (or empty). One minted by a
 * roster sync carries an RSN, and that stays.
 */
export async function storeDiscordIdentity(userId: number, discord: DiscordIdentity): Promise<{ renamed: boolean }> {
  const displayName = discordDisplayName(discord);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({ displayName: users.displayName, playerId: users.playerId })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!before) return { renamed: false };
    await tx
      .update(users)
      .set({
        displayName,
        discordUsername: discord.username,
        discordGlobalName: discord.globalName,
        discordAvatar: discord.avatar,
      })
      .where(eq(users.id, userId));
    const renamed = before.displayName !== displayName;
    if (renamed && before.playerId != null) {
      await tx
        .update(players)
        .set({ displayName })
        .where(and(eq(players.id, before.playerId), or(isNull(players.displayName), eq(players.displayName, before.displayName))));
    }
    return { renamed };
  });
}
