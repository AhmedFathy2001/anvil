import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, players } from '@/db/schema';
import { accountMetal, caTierIndex, readPillars, sidesToNextMetal } from '@/lib/accountTiers';
import { streakForAccount } from '@/lib/activityStreaks';
import { personMediaVisible } from '@/lib/characterProfileRules';
import { characterHiddenFromViewer } from '@/lib/clanInsider';
import { getCollectionLog } from '@/lib/clogRead';
import type { MemberCard } from '@/lib/memberCardTypes';
import { getMemberProfile } from '@/lib/memberProfile';
import { getMemberProgress } from '@/lib/memberProgressRead';
import { mediaForCharacter } from '@/lib/profileMedia';

/**
 * The top of a member's profile, for the side panel on the Members page: the account's metal, its five
 * sides and their pictures. The same reads and the same rules as the profile page
 * (components/character/CharacterProfile), so the two can never say different things. Null when that
 * page would not open for this viewer. The caller has already asked whether they may see the clan.
 */
export async function memberCard(clanId: number, rsn: string, viewerPlayerId: number | null, insider?: boolean): Promise<MemberCard | null> {
  const profile = await getMemberProfile(clanId, rsn);
  if (!profile || (await characterHiddenFromViewer(clanId, profile.accountId, insider))) return null;
  return accountTop({ accountId: profile.accountId, rsn: profile.rsn, clanId, totalLevel: profile.totalLevel, ehb: profile.efficiency?.ehb ?? 0, combatLevel: profile.combatLevel, viewerPlayerId });
}

/**
 * The same top for one character whose page this viewer may already open: the Members panel above, and
 * each corner of /compare.
 */
export async function accountTop({ accountId, rsn, clanId, totalLevel, ehb, combatLevel, viewerPlayerId }: { accountId: number; rsn: string; clanId?: number; totalLevel: number; ehb: number; combatLevel: number | null; viewerPlayerId: number | null }): Promise<MemberCard> {
  const [collection, progress, streak, [owner]] = await Promise.all([
    getCollectionLog(accountId, rsn, clanId),
    getMemberProgress(accountId),
    streakForAccount(accountId).catch(() => null),
    // clan-scope: global -- one account's own owner, by its id.
    db.select({ id: players.id, banned: players.banned, linkAccountsPublicly: players.linkAccountsPublicly }).from(accounts).innerJoin(players, eq(players.id, accounts.playerId)).where(eq(accounts.id, accountId)).limit(1),
  ]);
  const viewerOwns = viewerPlayerId != null && owner?.id === viewerPlayerId;
  const media = personMediaVisible({ personId: owner?.id ?? null, owner: owner ?? null, viewerOwns })
    ? await mediaForCharacter(accountId, owner!.id)
    : { avatar: null, banner: null };
  const pillars = readPillars({
    totalLevel,
    ehb,
    logSlots: collection.synced?.obtained ?? 0,
    logTotal: collection.synced?.total ?? 0,
    caTier: caTierIndex(progress.caTiers),
    logValue: collection.totalValue,
  });
  return {
    combatLevel,
    metal: accountMetal(pillars),
    next: sidesToNextMetal(pillars),
    // The top rungs are infinite, which JSON has no word for; the panel only draws how far along each is.
    sides: pillars.map((p) => ({ key: p.key, value: p.value, metal: p.metal, next: p.next, progress: p.progress })),
    streak: streak && streak.weeks > 0 ? streak.weeks : null,
    banner: media.banner,
    avatar: media.avatar,
  };
}
