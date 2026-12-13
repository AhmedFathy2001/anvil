/**
 * The streamer's own video players, embedded beside the Anvil layer. PURE: every URL Anvil puts in an
 * iframe is built here from a checked id, never from stored or typed text.
 *
 *   Twitch   https://player.twitch.tv/?channel=<login>&parent=<each host we serve the page from>
 *            (Twitch refuses to play without the exact parent host), driven by its JS embed for the
 *            latency reading (auto-sync).
 *   Kick     https://player.kick.com/<slug>. No player API: manual sync only.
 *   YouTube  https://www.youtube-nocookie.com/embed/<video id>, the id from a link the streamer pasted
 *            for this stream (no YouTube API: it needs app verification). Without one, the page offers
 *            "Open on YouTube" for a linked channel instead. Manual sync only.
 *
 * The players are shown as they come: nothing of ours is drawn over them or restyles them, and our
 * controls sit outside the frame. FRAME_HOSTS is what the page's CSP frame-src allows (next.config.ts).
 */

import { parseYouTube } from '@/lib/youtube';

import type { EmbedPlatform } from './sync';

/** The hosts the live pages may frame (next.config.ts LIVE_FRAME_SRC). */
export const FRAME_HOSTS = ['https://player.twitch.tv', 'https://embed.twitch.tv', 'https://www.youtube-nocookie.com', 'https://www.youtube.com', 'https://player.kick.com'] as const;

const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;
const KICK_SLUG = /^[a-z0-9_-]{1,40}$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_CHANNEL = /^UC[A-Za-z0-9_-]{22}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** One channel a streamer linked, as the stream page offers it. */
export interface StreamChannel {
  platform: EmbedPlatform;
  /** What the switcher reads (@login, the Kick name, the YouTube channel title). */
  handle: string;
  /** Live there now (Twitch and Kick ask the platform; YouTube: a link pasted for this stream). */
  live: boolean;
  /** The id the player is built from: Twitch login, Kick slug, YouTube video id. Null: link out only. */
  embedId: string | null;
  /** The channel on the platform's own site (https, built from a checked id), for "Open on …". */
  url: string | null;
}

/** Hosts Twitch's parent= may name: bare host names (no port, no scheme), deduplicated, at most 8. */
export function twitchParents(hosts: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const h of hosts) {
    const host = (h ?? '').trim().toLowerCase().replace(/:\d+$/, '');
    if (host && HOST.test(host) && !out.includes(host)) out.push(host);
  }
  return out.slice(0, 8);
}

export function twitchEmbedUrl(login: string, parents: readonly string[], opts: { muted?: boolean } = {}): string | null {
  const l = login.trim().toLowerCase();
  const ps = twitchParents(parents);
  if (!TWITCH_LOGIN.test(l) || !ps.length) return null;
  const q = new URLSearchParams({ channel: l, autoplay: 'true', muted: opts.muted ? 'true' : 'false' });
  for (const p of ps) q.append('parent', p);
  return `https://player.twitch.tv/?${q}`;
}

export function kickEmbedUrl(slug: string, opts: { muted?: boolean } = {}): string | null {
  const s = slug.trim().toLowerCase();
  if (!KICK_SLUG.test(s)) return null;
  return `https://player.kick.com/${s}?autoplay=true${opts.muted ? '&muted=true' : ''}`;
}

export function youTubeLiveEmbedUrl(videoId: string, opts: { muted?: boolean } = {}): string | null {
  if (!YT_ID.test(videoId)) return null;
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1${opts.muted ? '&mute=1' : ''}`;
}

/** The player URL for a channel on this page's hosts, or null when it can't be embedded. */
export function embedUrlFor(c: Pick<StreamChannel, 'platform' | 'embedId'>, parents: readonly string[], opts: { muted?: boolean } = {}): string | null {
  if (!c.embedId) return null;
  if (c.platform === 'twitch') return twitchEmbedUrl(c.embedId, parents, opts);
  if (c.platform === 'kick') return kickEmbedUrl(c.embedId, opts);
  return youTubeLiveEmbedUrl(c.embedId, opts);
}

/** A pasted YouTube link (watch, youtu.be, /live/, embed) to its video id, or null. */
export function youTubeVideoIdFrom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (YT_ID.test(t)) return t;
  return parseYouTube(t)?.id ?? null;
}

export const youTubeWatchUrl = (videoId: string): string | null => (YT_ID.test(videoId) ? `https://www.youtube.com/watch?v=${videoId}` : null);
export const youTubeChannelUrl = (channelId: string): string | null => (YT_CHANNEL.test(channelId) ? `https://www.youtube.com/channel/${channelId}` : null);

/**
 * The order the switcher lists channels and the one it opens on: live first; then Twitch (auto-sync),
 * Kick, YouTube. Channels that can't be embedded come last.
 */
export function orderChannels(list: readonly StreamChannel[]): StreamChannel[] {
  const rank: Record<EmbedPlatform, number> = { twitch: 0, kick: 1, youtube: 2 };
  return [...list].sort((a, b) => Number(b.live && !!b.embedId) - Number(a.live && !!a.embedId) || rank[a.platform] - rank[b.platform]);
}

/** The channel to open on: the viewer's last pick when it is still live, else the first live one. */
export function pickChannel(list: readonly StreamChannel[], wanted?: EmbedPlatform | null): StreamChannel | null {
  const playable = orderChannels(list).filter((c) => c.live && c.embedId);
  return playable.find((c) => c.platform === wanted) ?? playable[0] ?? null;
}

/** The CSP directive the live pages send (next.config.ts): only these players, and our own pages. */
export const LIVE_FRAME_SRC = `frame-src 'self' ${FRAME_HOSTS.join(' ')}`;
