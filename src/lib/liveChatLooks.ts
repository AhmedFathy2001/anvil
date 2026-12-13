import { and, eq, inArray, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, users } from '@/db/schema';
import { chatLook, type ChatLook, type TierMark } from '@/lib/liveChatLook';
import { supporterForUsers } from '@/lib/supporter';
import type { SupporterStyle } from '@/lib/supporterStyle';

/** How one chat name looks: its colour, its rank in the streamer's clan, a supporter's tier and own colours. */
export interface LineLook extends ChatLook {
  style: SupporterStyle | null;
}

/**
 * The looks of the people on a page of chat (lib/streamChat chatState), by login. A rank only for the
 * stream's own clan, read from the chatter's characters' seats there; supporters from their tier now.
 * Decoration: a failed read is plain names.
 */
export async function chatLooks(userIds: readonly (number | null)[], clanId: number | null): Promise<Map<number, LineLook>> {
  const ids = [...new Set(userIds.filter((u): u is number => u != null))];
  const out = new Map<number, LineLook>();
  if (!ids.length) return out;
  try {
    const [ranks, supporters] = await Promise.all([
      clanId != null
        ? db
            .select({ userId: users.id, rank: clanMemberships.rank })
            .from(users)
            .innerJoin(accounts, eq(accounts.playerId, users.playerId))
            .innerJoin(clanMemberships, eq(clanMemberships.accountId, accounts.id))
            .where(and(inArray(users.id, ids), eq(clanMemberships.clanId, clanId), isNull(clanMemberships.leftAt), ne(clanMemberships.kind, 'event')))
        : Promise.resolve([] as { userId: number; rank: string | null }[]),
      supporterForUsers(ids),
    ]);
    const rankOf = new Map<number, string>();
    for (const r of ranks) if (r.rank && !rankOf.has(r.userId)) rankOf.set(r.userId, r.rank);
    for (const id of ids) {
      const sup = supporters.get(id) ?? null;
      out.set(id, { ...chatLook(id, rankOf.get(id) ?? null, (sup?.tier.id as TierMark | undefined) ?? null), style: sup?.style ?? null });
    }
  } catch {
    for (const id of ids) out.set(id, { ...chatLook(id, null, null), style: null });
  }
  return out;
}
