/**
 * Keeping the Anvil layer in step with a streamer's embedded video (Twitch, Kick, YouTube). PURE.
 *
 * The video shows the game some seconds after it happened (the platform's latency, plus any delay the
 * streamer set there). The layer must never run ahead of it, nor ahead of the 3D picture, so the game
 * time the layer reads is the EARLIER of:
 *
 *   the picture's playhead (the stream's Anvil delay already applied by the server), and
 *   the video's: now minus its latency, where the latency is
 *     Twitch   the player's own reading (hlsLatencyBroadcaster), auto-sync;
 *     Kick     no reading: a default the viewer nudges by hand;
 *     YouTube  no reading: a default the viewer nudges by hand.
 *
 * The manual nudge moves the layer in half-second steps, saved per viewer (this browser) per streamer.
 * A nudge can never make the latency smaller than the platform's floor (MIN_LATENCY_MS): the fastest a
 * platform delivers, so a nudge can't pull the layer ahead of any real video.
 */

export type EmbedPlatform = 'twitch' | 'kick' | 'youtube';
export const EMBED_PLATFORMS: readonly EmbedPlatform[] = ['twitch', 'kick', 'youtube'];

export const EMBED_LABELS: Record<EmbedPlatform, string> = { twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube' };
/** The platforms' own colours, for the switcher's small swatch. */
export const EMBED_COLOURS: Record<EmbedPlatform, string> = { twitch: '#a970ff', kick: '#53fc18', youtube: '#ff5a50' };

export interface PlatformSync {
  /** The player reports its own latency (auto-sync). */
  auto: boolean;
  /** Assumed latency when there is no reading (ms). */
  defaultMs: number;
  /** The least latency the platform ever has (ms): the layer is never ahead of now minus this. */
  minMs: number;
  /** Why sync works the way it does, for the sync bar. */
  how: string;
}

export const PLATFORM_SYNC: Record<EmbedPlatform, PlatformSync> = {
  twitch: { auto: true, defaultMs: 5_000, minMs: 1_500, how: 'Matched with the Twitch player’s own latency reading' },
  kick: { auto: false, defaultMs: 8_000, minMs: 2_000, how: 'Kick’s player gives us no timing, so you line it up' },
  youtube: { auto: false, defaultMs: 10_000, minMs: 2_000, how: 'YouTube’s player gives us no timing, so you line it up' },
};

export const NUDGE_STEP_MS = 500;
/** The furthest a nudge goes either way. */
export const NUDGE_MAX_MS = 60_000;
/** Within this of the video, the bar says "Synced to stream". */
export const SYNCED_WITHIN_MS = 1_500;

/** A nudge, kept to the step and the range. */
export function clampNudge(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  const stepped = Math.round(ms / NUDGE_STEP_MS) * NUDGE_STEP_MS;
  return Math.max(-NUDGE_MAX_MS, Math.min(NUDGE_MAX_MS, stepped));
}

/**
 * The video's latency as the layer uses it (ms): the player's reading when auto-sync is on and it has
 * one, else the platform's default, plus the viewer's nudge (+ shows our data later), never under the floor.
 */
export function videoLatencyMs(p: { platform: EmbedPlatform; readingMs: number | null; auto: boolean; nudgeMs: number }): number {
  const s = PLATFORM_SYNC[p.platform];
  const reading = s.auto && p.readingMs != null && Number.isFinite(p.readingMs) && p.readingMs > 0 ? p.readingMs : null;
  // Auto: the reading alone. By hand: the last reading (or the default) moved by the nudge.
  if (p.auto && reading != null) return Math.max(s.minMs, reading);
  return Math.max(s.minMs, (reading ?? s.defaultMs) + clampNudge(p.nudgeMs));
}

/** The game time the video shows now (epoch ms). */
export const videoGameMs = (nowMs: number, latencyMs: number): number => nowMs - latencyMs;

/**
 * The game time the layer reads: the earliest of the picture's playhead and the video's, and never past
 * the newest tick held (the server sends nothing newer than the stream's delay). While the 3D picture is
 * drawn (`pictureShown`, the default) there is no head until it has one. With the streamer's video on
 * the stage instead, the video is the clock: the layer may not run ahead of it, nor past what is held.
 */
export function layerHeadMs(p: { pictureMs: number | null; videoMs?: number | null; newestMs?: number | null; pictureShown?: boolean }): number | null {
  const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
  if (p.pictureShown === false) {
    if (!fin(p.videoMs) || !fin(p.newestMs)) return null;
    return Math.min(p.videoMs, p.newestMs);
  }
  if (p.pictureMs == null) return null;
  let at = p.pictureMs;
  if (fin(p.videoMs)) at = Math.min(at, p.videoMs);
  if (fin(p.newestMs)) at = Math.min(at, p.newestMs);
  return at;
}

export type SyncState = 'synced' | 'behind' | 'manual';

/** What the sync bar says: in step, or how far our data trails the video (the stream's Anvil delay). */
export function syncReading(p: { platform: EmbedPlatform; auto: boolean; videoMs: number; layerMs: number | null }): { state: SyncState; behindMs: number } {
  const behind = p.layerMs == null ? 0 : Math.max(0, p.videoMs - p.layerMs);
  if (!PLATFORM_SYNC[p.platform].auto || !p.auto) return { state: 'manual', behindMs: behind };
  return { state: behind <= SYNCED_WITHIN_MS ? 'synced' : 'behind', behindMs: behind };
}

/** "+0.5 s", "−1.0 s", "0.0 s". */
export function nudgeLabel(ms: number): string {
  const n = clampNudge(ms);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${(Math.abs(n) / 1000).toFixed(1)} s`;
}

// ── The nudge, per viewer per streamer (this browser) ───────────────────────────────────────────

export interface KeyStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export const nudgeKey = (streamer: string, platform: EmbedPlatform): string => `anvil-live-sync:${streamer.trim().toLowerCase().replace(/[\s_-]+/g, ' ')}:${platform}`;

export function readNudge(store: KeyStore | null | undefined, streamer: string, platform: EmbedPlatform): number {
  try {
    const raw = store?.getItem(nudgeKey(streamer, platform));
    return raw == null ? 0 : clampNudge(Number(raw));
  } catch {
    return 0;
  }
}

export function writeNudge(store: KeyStore | null | undefined, streamer: string, platform: EmbedPlatform, ms: number): void {
  try {
    const n = clampNudge(ms);
    if (n === 0) store?.removeItem(nudgeKey(streamer, platform));
    else store?.setItem(nudgeKey(streamer, platform), String(n));
  } catch {
    // Private mode: the nudge lasts the visit.
  }
}
