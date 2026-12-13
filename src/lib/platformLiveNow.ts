// Who is streaming on Twitch or Kick right now, for Live now's "Streaming" list (lib/spectateRules).
//
// Only channels a person linked in their settings (lib/connectedAccounts), shows on their profile, and
// whose person is public (players.link_accounts_publicly, not banned): the same rule a profile page
// follows before it shows a channel, since a channel beside a character name ties the two together.
// The name shown is their main character's. YouTube is left out: it has no cheap "is this channel live"
// read (lib/connectedLive). Live state comes from lib/connectedLive (batched, cached a minute per id);
// the list itself is kept LIST_TTL_MS, so a busy Live now asks the database once a minute.

import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { players, userConnectedPrefs, userKickLinks, userTwitchLinks, users } from '@/db/schema';
import { kickLive, twitchLive } from '@/lib/connectedLive';
import { resolveShowOnProfile } from '@/lib/connectedAccountsRules';
import { platformLiveCards, type PlatformLiveCard, type PlatformLiveRow } from '@/lib/spectateRules';

const LIST_TTL_MS = 60_000;
/** Linked channels looked at, at most, per platform (Twitch answers 100 ids a call, Kick 50). */
const MAX_LINKS = 300;

let cached: { at: number; cards: PlatformLiveCard[] } | null = null;

/** A person's main character's name (their primary account, else the first by name), as SQL. */
// Written out in full: a column interpolated into a correlated subquery renders unqualified.
const mainRsn = sql<string | null>`(select a.rsn from accounts a where a.player_id = "players"."id" order by a.is_primary desc, a.rsn limit 1)`;

async function linked(platform: 'twitch' | 'kick'): Promise<{ userId: number; channelId: string; handle: string; rsn: string | null; show: boolean | null }[]> {
  const pref = and(eq(userConnectedPrefs.userId, users.id), eq(userConnectedPrefs.platform, platform));
  if (platform === 'twitch') {
    // clan-scope: global -- people's own linked channels; none belong to a clan.
    return db
      .select({ userId: users.id, channelId: userTwitchLinks.twitchUserId, handle: userTwitchLinks.twitchLogin, rsn: mainRsn, show: userConnectedPrefs.showOnProfile })
      .from(userTwitchLinks)
      .innerJoin(users, eq(users.id, userTwitchLinks.userId))
      .innerJoin(players, eq(players.id, users.playerId))
      .leftJoin(userConnectedPrefs, pref)
      .where(and(eq(players.linkAccountsPublicly, true), eq(players.banned, false)))
      .limit(MAX_LINKS);
  }
  // clan-scope: global -- people's own linked channels; none belong to a clan.
  return db
    .select({ userId: users.id, channelId: userKickLinks.kickUserId, handle: userKickLinks.kickUsername, rsn: mainRsn, show: userConnectedPrefs.showOnProfile })
    .from(userKickLinks)
    .innerJoin(users, eq(users.id, userKickLinks.userId))
    .innerJoin(players, eq(players.id, users.playerId))
    .leftJoin(userConnectedPrefs, pref)
    .where(and(eq(players.linkAccountsPublicly, true), eq(players.banned, false)))
    .limit(MAX_LINKS);
}

/** The people streaming on a platform now, one card each. A failure is an empty list: it is never worth breaking Live now. */
export async function platformLiveNow(now = Date.now()): Promise<PlatformLiveCard[]> {
  if (cached && now - cached.at < LIST_TTL_MS) return cached.cards;
  try {
    const [tw, kk] = await Promise.all([linked('twitch'), linked('kick')]);
    const shown = (r: { rsn: string | null; show: boolean | null }) => !!r.rsn && resolveShowOnProfile(r.show, true);
    const twRows = tw.filter(shown);
    const kkRows = kk.filter(shown);
    const [twLive, kkLive] = await Promise.all([
      twRows.length ? twitchLive(twRows.map((r) => r.channelId)).catch(() => new Map<string, boolean>()) : new Map<string, boolean>(),
      kkRows.length ? kickLive(kkRows.map((r) => r.channelId)).catch(() => new Map<string, { live: boolean }>()) : new Map<string, { live: boolean }>(),
    ]);
    const rows: PlatformLiveRow[] = [
      ...twRows.map((r) => ({ userId: r.userId, platform: 'twitch' as const, handle: r.handle, rsn: r.rsn!, live: twLive.get(r.channelId) ?? false })),
      ...kkRows.map((r) => ({ userId: r.userId, platform: 'kick' as const, handle: r.handle, rsn: r.rsn!, live: kkLive.get(r.channelId)?.live ?? false })),
    ];
    const cards = platformLiveCards(rows);
    cached = { at: now, cards };
    return cards;
  } catch (e) {
    console.error('[live-now] platforms', e);
    return [];
  }
}
