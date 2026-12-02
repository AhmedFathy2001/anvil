// The clip archive's rules (lib/clipArchive does the work). Pure on purpose: no `@/` imports, so the
// size ladder, the channel turn, the playback fallback and the webhook plan run under the pure tests.
//
// A posted clip gets a second copy in Anvil's own private archive server: two channels, each with a
// pool of webhooks the bot made. The clan's (or personal) copy plays first; the archive copy plays
// when that one is gone. The archive never holds a file on our box either: only Discord message refs.

const MB = 1024 * 1024;

/** Discord refused 21 MB and took 19 MB on an unboosted server (413 code 40005): a file this size or under is sent as it is. */
export const CLIP_SEND_AS_IS_BYTES = 19.5 * MB;
/** A clip over {@link CLIP_SEND_AS_IS_BYTES} is cut and shrunk to land under this. */
export const CLIP_FIT_BYTES = 19 * MB;
/** The smaller targets tried, in order, when a clan's server still says 413 (an older or odd limit). */
export const CLIP_SMALLER_TARGETS = [CLIP_FIT_BYTES, 9.5 * MB] as const;

/** Is this upload sent untouched? Only an MP4 at or under the as-is size; anything else goes through the fitter. */
export function sendsAsIs(bytes: number, isMp4: boolean): boolean {
  return isMp4 && bytes <= CLIP_SEND_AS_IS_BYTES;
}

/**
 * After a 413 on a file of `sentBytes`, the next target to fit to: the first of
 * {@link CLIP_SMALLER_TARGETS} clearly under what was sent. Null when there is nothing smaller to try.
 */
export function nextSmallerTarget(sentBytes: number): number | null {
  return CLIP_SMALLER_TARGETS.find((t) => t < sentBytes * 0.97) ?? null;
}

// ── Transcode resolution ─────────────────────────────────────────────────────────────────────────

/**
 * The least video kbps that still looks fine at a height. Under it, the encode scales down to 720p
 * rather than smearing a big frame.
 */
export function minKbpsForHeight(height: number): number {
  if (height <= 720) return 0;
  if (height <= 1080) return 3000;
  if (height <= 1440) return 5000;
  return 7000;
}

/** The output height: the source's own when the bitrate carries it, else 720p (never upscaled). */
export function encodeHeight(sourceHeight: number | null, videoKbps: number): number | null {
  if (sourceHeight == null || !(sourceHeight > 0)) return 720;
  if (sourceHeight <= 720) return null;
  return videoKbps >= minKbpsForHeight(sourceHeight) ? null : 720;
}

// ── Which archive channel takes the next clip ────────────────────────────────────────────────────

/**
 * Channel indexes in the order to try for the `turn`-th archive post: round-robin across the
 * channels (so both carry the load), the others after it as failover. Empty channels are skipped.
 */
export function archiveChannelOrder(hookCounts: number[], turn: number): number[] {
  const live = hookCounts.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0);
  if (live.length === 0) return [];
  const start = ((turn % live.length) + live.length) % live.length;
  return [...live.slice(start), ...live.slice(0, start)];
}

// ── Playing a clip: which copy ───────────────────────────────────────────────────────────────────

export type CopyKind = 'primary' | 'archive';
export type CopyState = 'ok' | 'gone' | 'error';

/**
 * The copies a clip has, in the order they are tried: its clan or personal copy, then the archive's.
 * A clip the clan's staff took down on the site never falls back to the archive: only a message
 * deleted on Discord's side does.
 */
export function clipCopies(clip: { messageId: string | null; archiveMessageId: string | null; clanHiddenAt?: Date | string | null }): CopyKind[] {
  const out: CopyKind[] = [];
  if (clip.messageId) out.push('primary');
  if (clip.archiveMessageId && clip.clanHiddenAt == null) out.push('archive');
  return out;
}

/**
 * What the copies' answers add up to, read in order: the first 'ok' wins. Gone only when every copy
 * is gone (that is the only answer that removes a clip); any Discord error otherwise means "try again".
 */
export function copiesOutcome(states: CopyState[]): CopyState {
  if (states.includes('ok')) return 'ok';
  if (states.length === 0) return 'gone';
  return states.every((s) => s === 'gone') ? 'gone' : 'error';
}

// ── The archive's webhooks ───────────────────────────────────────────────────────────────────────

/** Webhooks Anvil keeps in each archive channel. Discord allows 15 per channel. */
export const ARCHIVE_HOOKS_PER_CHANNEL = 10;
export const DISCORD_HOOKS_PER_CHANNEL = 15;
export const ARCHIVE_HOOK_PREFIX = 'Anvil archive';

export const archiveHookName = (n: number) => `${ARCHIVE_HOOK_PREFIX} ${n}`;

/** Is this one of ours (by name), so a second "Create webhooks" reuses it rather than making another? */
export function isArchiveHookName(name: string | null | undefined): boolean {
  return !!name && new RegExp(`^${ARCHIVE_HOOK_PREFIX} \\d+$`).test(name.trim());
}

export interface ChannelHook {
  id: string;
  name: string | null;
  token?: string | null;
  /** 1 = incoming (the kind that posts with a token). */
  type?: number;
}

/**
 * Which of a channel's webhooks to keep, and the names to create, to reach `want` of ours without
 * passing Discord's per-channel limit. Ours: incoming, named "Anvil archive N", with a token.
 */
export function planArchiveHooks(existing: ChannelHook[], want = ARCHIVE_HOOKS_PER_CHANNEL): { keep: ChannelHook[]; create: string[] } {
  const keep = existing.filter((h) => (h.type ?? 1) === 1 && !!h.token && isArchiveHookName(h.name)).slice(0, want);
  const room = Math.max(0, DISCORD_HOOKS_PER_CHANNEL - existing.length);
  const taken = new Set(keep.map((h) => h.name?.trim()));
  const create: string[] = [];
  for (let n = 1; create.length < Math.min(want - keep.length, room) && n <= DISCORD_HOOKS_PER_CHANNEL * 2; n++) {
    const name = archiveHookName(n);
    if (!taken.has(name)) create.push(name);
  }
  return { keep, create };
}

/** The stored pools: one entry per archive channel. */
export interface ArchivePools {
  channels: { channelId: string; urls: string[] }[];
}

export function parseArchivePools(raw: string | null | undefined): ArchivePools {
  if (!raw) return { channels: [] };
  try {
    const v = JSON.parse(raw) as { channels?: unknown };
    if (!Array.isArray(v.channels)) return { channels: [] };
    const channels = v.channels
      .map((c) => c as { channelId?: unknown; urls?: unknown })
      .filter((c) => typeof c.channelId === 'string' && Array.isArray(c.urls))
      .map((c) => ({ channelId: c.channelId as string, urls: (c.urls as unknown[]).filter((u): u is string => typeof u === 'string') }));
    return { channels };
  } catch {
    return { channels: [] };
  }
}

/** A Discord snowflake (server, channel). */
export const isSnowflake = (s: string) => /^\d{15,22}$/.test(s);

/** What a Discord error on making webhooks means, in plain words for the staff page. */
export function archiveSetupError(status: number, code: number | null, channelId: string): string {
  if (status === 403 && code === 50013) return `The bot is missing Manage Webhooks in channel ${channelId}.`;
  if (status === 403 && code === 50001) return `The bot can't see channel ${channelId}. Give it View Channel there.`;
  if (status === 403 && code === 30007) return `Channel ${channelId} already has 15 webhooks. Delete some first.`;
  if (status === 404) return `No channel ${channelId}, or the bot isn't in that server.`;
  if (status === 401) return 'The bot token was refused. Check DISCORD_BOT_TOKEN.';
  if (status === 400 && code === 30007) return `Channel ${channelId} already has 15 webhooks. Delete some first.`;
  return `Discord said ${status}${code ? ` (code ${code})` : ''} for channel ${channelId}.`;
}

/** How long a fresh attachment link is kept: Discord signs them for about a day. */
export const FRESH_LINK_MS = 20 * 60 * 60_000;

// ── Retry ────────────────────────────────────────────────────────────────────────────────────────

export const ARCHIVE_MAX_TRIES = 5;
/** A clip older than this isn't backfilled into the archive (its first copy may already be gone). */
export const ARCHIVE_RETRY_WINDOW_MS = 3 * 24 * 60 * 60_000;
/** The wait after a failed archive post before the next try: 15 min, doubling. */
export function archiveRetryDelayMs(tries: number): number {
  return 15 * 60_000 * 2 ** Math.max(0, Math.min(tries - 1, 6));
}

/** Is a clip due another archive try? */
export function archiveRetryDue(c: { tries: number; triedAt: number | null; postedAt: number | null }, now: number): boolean {
  if (c.tries >= ARCHIVE_MAX_TRIES || c.postedAt == null) return false;
  if (now - c.postedAt > ARCHIVE_RETRY_WINDOW_MS) return false;
  if (c.triedAt == null) return now - c.postedAt > 2 * 60_000;
  return now - c.triedAt >= archiveRetryDelayMs(c.tries);
}
