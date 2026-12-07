// Prepared creator spaces: the pure rules (the database half is lib/spaceHandovers).
//
// Anvil staff build a creator space for a creator and hand it over with a single-use claim link.
// A claim moves the space at once when the claimant's VERIFIED link on the platform is the channel
// it was prepared for; otherwise it waits for staff to approve the account.

export type HandoverPlatform = 'twitch' | 'kick' | 'youtube';
export type HandoverStatus = 'open' | 'pending' | 'claimed' | 'revoked';

export const HANDOVER_PLATFORMS: readonly HandoverPlatform[] = ['twitch', 'kick', 'youtube'];
export const PLATFORM_LABELS: Record<HandoverPlatform, string> = { twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube' };

/** How long a claim link works. Long enough for an email to be read; a new link can be made any time. */
export const CLAIM_LINK_DAYS = 30;

/** A claim link still inside its expiry. */
export function claimLinkLive(expiresAt: string | null, nowMs = Date.now()): boolean {
  return !!expiresAt && Date.parse(expiresAt) > nowMs;
}

export function isHandoverPlatform(v: unknown): v is HandoverPlatform {
  return v === 'twitch' || v === 'kick' || v === 'youtube';
}

const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/;
const KICK_SLUG = /^[a-z0-9_-]{1,40}$/;
const YT_HANDLE = /^@[a-z0-9._-]{1,100}$/;
const YT_CHANNEL_ID = /^UC[A-Za-z0-9_-]{10,40}$/;

/**
 * The channel staff typed, as the platform knows it: a name, an @handle, or a channel URL
 * ("https://twitch.tv/Odablock" → "odablock"). Null when it does not look like that platform's name.
 */
export function cleanChannel(platform: HandoverPlatform, raw: string): string | null {
  let v = raw.trim();
  if (!v) return null;
  v = v.replace(/^https?:\/\//i, '').replace(/^(www\.|m\.)/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (platform === 'twitch') {
    v = v.replace(/^twitch\.tv\//i, '').replace(/^@/, '').toLowerCase();
    return TWITCH_LOGIN.test(v) ? v : null;
  }
  if (platform === 'kick') {
    v = v.replace(/^kick\.com\//i, '').replace(/^@/, '').toLowerCase();
    return KICK_SLUG.test(v) ? v : null;
  }
  v = v.replace(/^youtube\.com\//i, '').replace(/^channel\//i, '');
  if (YT_CHANNEL_ID.test(v)) return v;
  const handle = (v.startsWith('@') ? v : `@${v}`).toLowerCase();
  return YT_HANDLE.test(handle) ? handle : null;
}

/** The claimant's verified links, as the link tables hold them. */
export interface ClaimantLinks {
  twitchLogin?: string | null;
  kickUsername?: string | null;
  youtubeChannelId?: string | null;
}

/**
 * Does the claimant's verified link prove the channel? A YouTube @handle never does: the YouTube link
 * keeps the channel id and title, not the handle, so such a space always goes to staff.
 */
export function channelProven(platform: HandoverPlatform | null, channel: string | null, links: ClaimantLinks): boolean {
  if (!platform || !channel) return false;
  if (platform === 'twitch') return !!links.twitchLogin && links.twitchLogin.toLowerCase() === channel;
  if (platform === 'kick') return !!links.kickUsername && links.kickUsername.toLowerCase() === channel;
  return YT_CHANNEL_ID.test(channel) && links.youtubeChannelId === channel;
}

/** A link to the channel, for staff and for the claim page. */
export function channelUrl(platform: HandoverPlatform, channel: string): string {
  if (platform === 'twitch') return `https://www.twitch.tv/${channel}`;
  if (platform === 'kick') return `https://kick.com/${channel}`;
  return channel.startsWith('@') ? `https://www.youtube.com/${channel}` : `https://www.youtube.com/channel/${channel}`;
}

/** A token as it arrives in a URL: the shape newClaimToken makes, or nothing. */
export function cleanClaimToken(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(raw) ? raw : null;
}

export type ClaimVerdict =
  | { ok: true; now: 'move' | 'wait' }
  | { ok: false; error: string };

/** What a claim does, given the handover's state and who is claiming. */
export function claimVerdict(h: {
  status: string;
  expiresAt: string | null;
  claimantUserId: number | null;
  platform: HandoverPlatform | null;
  channel: string | null;
}, claimant: { userId: number; ownsCreatorSpace: boolean; isPreparer: boolean; links: ClaimantLinks }, nowMs: number): ClaimVerdict {
  if (h.status === 'claimed') return { ok: false, error: 'This space has already been handed over.' };
  if (h.status === 'revoked') return { ok: false, error: 'This link is no longer in use. Ask Anvil for a new one.' };
  if (!claimLinkLive(h.expiresAt, nowMs)) return { ok: false, error: 'This link has expired. Ask Anvil for a new one.' };
  if (h.status === 'pending' && h.claimantUserId !== claimant.userId) {
    return { ok: false, error: 'Someone has already asked for this space. Anvil will check who it belongs to.' };
  }
  if (claimant.isPreparer) return { ok: false, error: 'You prepared this space. Send the link to the creator.' };
  if (claimant.ownsCreatorSpace) return { ok: false, error: 'You already have a creator space. Ask Anvil to move this board into it instead.' };
  return { ok: true, now: channelProven(h.platform, h.channel, claimant.links) ? 'move' : 'wait' };
}
