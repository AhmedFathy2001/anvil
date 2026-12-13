// Spectate: Anvil's own live view, for players who don't stream (clan raids, friends, event spectators).
// It is the game only, drawn from the player's game data: no camera, no voice. Streamers who talk to
// their viewers stream on Twitch, YouTube or Kick and link their channel; their Anvil page shows their
// video (the stream page, /live/<name>) with the game data beside it. Anvil does not compete with those
// platforms. Pure: no database (lib/platformLiveNow reads who is streaming).

import { nameSlug } from './liveViewerRules';

/** What the own-live view is called wherever a viewer sees it. */
export const SPECTATE_LABEL = 'Spectate';

/** The one line under a spectated player's name: what this is, and what it isn't. */
export function spectateLine(rsn: string): string {
  return `The game only, drawn from ${rsn}’s game data. Not a stream: no camera, no voice.`;
}

/** Where a streamer links their Twitch, YouTube or Kick channel (settings, Streaming accounts). */
export const LINK_CHANNEL_PATH = '/settings/account#streaming';

/** The pointer for streamers, on Live now and beside a spectated game. */
export const STREAMER_POINTER = {
  title: 'Spectate is for players who don’t stream',
  body: 'Clan raids, friends, event spectators. Streaming on Twitch, YouTube or Kick? Link your channel and your Anvil page shows your video with all of this beside it.',
  link: 'Streamers: link your channel',
} as const;

/** The platforms whose live state is asked for a listing (YouTube has no cheap "is live" read, lib/connectedLive). */
export type StreamPlatform = 'twitch' | 'kick' | 'youtube';

export const STREAM_PLATFORM_LABEL: Record<StreamPlatform, string> = { twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube' };

/** One linked channel of a person that may be listed (they show it on their profile, their person is public). */
export interface PlatformLiveRow {
  userId: number;
  platform: StreamPlatform;
  /** The channel as people know it (Twitch login, Kick username). */
  handle: string;
  /** Their main character's name: the stream page is /live/<its slug>. */
  rsn: string;
  live: boolean;
}

/** A card on Live now's "Streaming" list: one person, every platform they are live on now. */
export interface PlatformLiveCard {
  userId: number;
  rsn: string;
  /** /live/<name>: the stream page (their video with the game data beside it). */
  path: string;
  platforms: { platform: StreamPlatform; label: string; handle: string }[];
}

/**
 * The people live on a platform now, one card each (a person live on Twitch and Kick at once is one
 * card), in name order. Rows not live, or whose name makes no address, are left out.
 */
export function platformLiveCards(rows: readonly PlatformLiveRow[]): PlatformLiveCard[] {
  const by = new Map<number, PlatformLiveCard>();
  for (const r of rows) {
    if (!r.live) continue;
    const slug = nameSlug(r.rsn);
    if (!slug) continue;
    let c = by.get(r.userId);
    if (!c) by.set(r.userId, (c = { userId: r.userId, rsn: r.rsn, path: `/live/${slug}`, platforms: [] }));
    if (!c.platforms.some((p) => p.platform === r.platform)) c.platforms.push({ platform: r.platform, label: STREAM_PLATFORM_LABEL[r.platform], handle: r.handle });
  }
  const order: StreamPlatform[] = ['twitch', 'youtube', 'kick'];
  return [...by.values()]
    .map((c) => ({ ...c, platforms: [...c.platforms].sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform)) }))
    .sort((a, b) => a.rsn.localeCompare(b.rsn, 'en', { sensitivity: 'base' }));
}

/** "Streaming on Twitch", "Streaming on Twitch and Kick". */
export function streamingOn(platforms: readonly { label: string }[]): string {
  const names = platforms.map((p) => p.label);
  if (names.length <= 1) return `Streaming on ${names[0] ?? 'their channel'}`;
  return `Streaming on ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
