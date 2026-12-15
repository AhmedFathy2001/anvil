// Anvil Reel's Live and Clips tabs (lib/reelBrowse, /api/reel/live, /api/reel/clips): the pure rules.
// Touches no database, so the tests read it bare.

import { placeName } from '@/lib/studio/sessionPlayer';
import { isRecordingTip } from '@/lib/recordingSwitchRules';
import { isVoiceTip } from '@/lib/voice/voiceDropped';
import { LIVE_PAUSE_MAX_MS, LIVE_PAUSE_SLACK_MS, liveGate } from '@/lib/liveStreamRules';
import { LIVE_FOLLOW_SCOPE } from '@/lib/liveFollowRules';

export type LiveScope = 'everyone' | 'clan' | typeof LIVE_FOLLOW_SCOPE;
export type ClipScope = 'mine' | 'clan' | 'explore';

/** A page of rows (Reel asks about 15 at a time). */
export const BROWSE_PAGE = 15;
export const BROWSE_PAGE_MAX = 30;
/** A search is a name or a few words of a title. */
export const BROWSE_Q_MAX = 40;
/** Thumbnail widths Reel may ask for (2x its 64 px tile, give or take). */
export const THUMB_W_MIN = 64;
export const THUMB_W_MAX = 256;
export const THUMB_W_DEFAULT = 128;


export function liveScope(v: string | null): LiveScope | null {
  return v == null || v === '' || v === 'everyone' ? 'everyone' : v === 'clan' ? 'clan' : v === LIVE_FOLLOW_SCOPE ? LIVE_FOLLOW_SCOPE : null;
}

export function clipScope(v: string | null): ClipScope | null {
  return v == null || v === '' || v === 'explore' ? 'explore' : v === 'mine' || v === 'clan' ? v : null;
}

/** The search as typed, trimmed and capped; '' is no search. */
export function browseQuery(v: string | null): string {
  return (v ?? '').replace(/\s+/g, ' ').trim().slice(0, BROWSE_Q_MAX);
}

/** An ILIKE pattern that matches the words anywhere, with LIKE's own characters taken literally. */
export function likeAny(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function pageSize(v: string | null): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, BROWSE_PAGE_MAX) : BROWSE_PAGE;
}

/** A page's cursor: the time (epoch ms) of the last row and its id, so ties never skip or repeat. */
export function readCursor(v: string | null): { ms: number; id: number } | null {
  const m = /^(\d{1,15})\.(\d{1,10})$/.exec(v ?? '');
  return m ? { ms: Number(m[1]), id: Number(m[2]) } : null;
}

export const cursorOf = (ms: number, id: number): string => `${ms}.${id}`;

/** X-Reel-Region: a map region id (0 to 65535), else null. */
export function readRegion(v: string | null): number | null {
  if (v == null || !/^\d{1,5}$/.test(v)) return null;
  const n = Number(v);
  return n <= 65_535 ? n : null;
}

/** What a stream is doing, named from its region; null when it isn't a place Anvil names. */
export function activityName(region: number | null): string | null {
  if (region == null || region < 0) return null;
  const name = placeName(region, null);
  return name === 'Elsewhere' ? null : name;
}

/**
 * The "doing what" line of a running stream (Live now cards, Reel's Live tab): where the picture is, never
 * where the streamer is. Read from the trail as of now less the delay, so nothing before the first region
 * the delay has let through, nothing while hidden (Be right back), and nothing at all while the recording
 * module is closed to this viewer (lib/recordingSwitch).
 */
export function liveActivity(s: { trail: unknown; delayMs: number }, now: number, recording: boolean): string | null {
  if (!recording) return null;
  return activityName(trailAt(s.trail, liveGate(now, s.delayMs)));
}

/** The last few region changes a stream keeps: enough to cover any delay between them. */
export const TRAIL_MAX = 12;

/** A stream's trail with this report added: kept only when the region changed, oldest dropped past TRAIL_MAX. */
export function trailAdd(trail: unknown, region: number, atMs: number): [number, number][] {
  const t = readTrail(trail);
  const last = t[t.length - 1];
  if (last && (last[0] === region || atMs < last[1])) return t;
  return [...t, [region, atMs] as [number, number]].slice(-TRAIL_MAX);
}

/**
 * Where the stream was as of `gateMs` (now less its delay, lib/liveStreamRules liveGate): the newest region
 * reported at or before it, so the Live tab never says more than the picture shows. Null before any.
 */
export function trailAt(trail: unknown, gateMs: number): number | null {
  let out: number | null = null;
  for (const [region, at] of readTrail(trail)) if (at <= gateMs) out = region;
  return out;
}

/** A hidden stretch (Be right back) in the trail: nothing is said about where they are. */
export const TRAIL_HIDDEN = -1;
/** A paused stretch (logged out or hopping worlds, the tape's `pz`): still live, nothing said about where. */
export const TRAIL_PAUSED = -2;

/** Whether a running stream's picture is paused now, as of its delay (the Live now "Paused" tag). */
export const livePaused = (s: { trail: unknown; delayMs: number }, now: number): boolean => trailAt(s.trail, liveGate(now, s.delayMs)) === TRAIL_PAUSED;

/** Since when the stream has been paused at its newest batch (the trail's last entry), or null when it isn't. */
export function pausedSince(trail: unknown): number | null {
  const t = readTrail(trail);
  const last = t[t.length - 1];
  return last && last[0] === TRAIL_PAUSED ? last[1] : null;
}

/** Back from a pause with no region said (the player not placed yet): nothing is said about where, and it isn't paused. */
export const TRAIL_UNKNOWN = -3;

/** A stream still paused past the grace (its newest tick `atMs`): the site ends it. */
export function pauseOverdue(trail: unknown, atMs: number): boolean {
  const since = pausedSince(trail);
  return since != null && atMs - since > LIVE_PAUSE_MAX_MS + LIVE_PAUSE_SLACK_MS;
}

/** The trail after a batch: paused, hidden (Be right back), the region the Reel sent, or unchanged. */
export function trailAfter(trail: unknown, b: { paused: boolean; hidden: boolean; region: number | null }, atMs: number): [number, number][] | null {
  if (b.paused) return trailAdd(trail, TRAIL_PAUSED, atMs);
  if (b.hidden) return trailAdd(trail, TRAIL_HIDDEN, atMs);
  if (b.region != null) return trailAdd(trail, b.region, atMs);
  return pausedSince(trail) != null ? trailAdd(trail, TRAIL_UNKNOWN, atMs) : null;
}

/** Whether a batch ends paused (its last tick a pause tick: `brb` 1 with `pz`). */
export function batchPaused(frames: unknown): boolean {
  if (!Array.isArray(frames) || !frames.length) return false;
  const f = frames[frames.length - 1];
  const hud = Array.isArray(f) ? f[5] : null;
  return !!hud && typeof hud === 'object' && (hud as { brb?: unknown }).brb === 1 && ((hud as { pz?: unknown }).pz === 1 || (hud as { pz?: unknown }).pz === 2);
}

/** Whether a batch ends hidden (Be right back): the last `brb` its ticks set (0 shows, 1 hides); null when none says. */
export function batchHidden(frames: unknown): boolean | null {
  let out: boolean | null = null;
  if (!Array.isArray(frames)) return null;
  for (const f of frames) {
    const hud = Array.isArray(f) ? f[5] : null;
    if (hud && typeof hud === 'object' && 'brb' in hud) out = (hud as { brb: unknown }).brb === 1;
  }
  return out;
}

function readTrail(v: unknown): [number, number][] {
  if (!Array.isArray(v)) return [];
  return v.filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && Number.isFinite(p[1]));
}

export function thumbWidth(v: string | null): number {
  if (v == null || v === '') return THUMB_W_DEFAULT;
  const n = Number(v);
  return Number.isInteger(n) ? Math.max(THUMB_W_MIN, Math.min(THUMB_W_MAX, n)) : THUMB_W_DEFAULT;
}

/** A clip's length from its scene replay's ticks (0.6 s each); null when it has none. */
export function clipSeconds(ticks: number | null | undefined): number | null {
  return ticks != null && ticks > 0 ? Math.round(ticks * 0.6) : null;
}

export interface Tip {
  text: string;
  url: string;
}

/**
 * Reel's small Discover line on its Me tab: Anvil itself for someone without the Anvil plugin, otherwise
 * one of the site's features, a different one each day. The site decides; Reel only shows it. `recording`
 * false (lib/recordingSwitch off for the person): tips about live and voice are left out (isRecordingTip).
 */
export function discoverTip(hasAnvil: boolean, day: number, recording = true): Tip {
  if (!hasAnvil) return { text: 'Get Anvil too: search "Anvil" in the Plugin Hub to track drops, PBs and clan events.', url: '/profile' };
  const all: (Tip & { key: string })[] = [
    { key: 'profile', text: 'Your profile shows your clips, PBs and collection log.', url: '/profile' },
    { key: 'goals', text: 'Set yourself goals on a goal board and tick them off as you play.', url: '/goals' },
    { key: 'live', text: 'See who is live on Anvil right now.', url: '/live' },
    { key: 'reel-voice', text: 'Add your voice: record your mic and PC sound beside your replays.', url: '/live/voice' },
  ];
  // Voice is dropped (lib/voice/voiceDropped): its tip is never shown while it is off.
  const tips = (recording ? all : all.filter((t) => !isRecordingTip(t.key))).filter((t) => !isVoiceTip(t.key));
  const { text, url } = tips[Math.abs(Math.floor(day)) % tips.length];
  return { text, url };
}

type ClipKey = { ms: number; id: number };
const newerKey = (a: ClipKey, b: ClipKey): boolean => (a.ms !== b.ms ? a.ms > b.ms : a.id > b.id);

/**
 * Reel's Clips tab reads two sources, both newest first by (time, id): clips posted to a clan
 * (lib/clipFeed browseClips) and scene-replay clips (lib/reelClips). One page of each, merged into one
 * list. A source's `next` is how far it has read: nothing older than the newest of those is shown yet,
 * so the cursor never jumps past rows a source has not looked at. A clip both sources found shows once
 * (the first page's copy).
 */
export function mergeClipPages<T extends { id: number; at: string }>(pages: readonly { items: readonly T[]; next: string | null }[], limit: number): { items: T[]; next: string | null } {
  let floor: ClipKey | null = null;
  for (const p of pages) {
    const h = readCursor(p.next);
    if (h && (!floor || newerKey(h, floor))) floor = h;
  }
  const seen = new Set<number>();
  const all: { item: T; key: ClipKey }[] = [];
  for (const p of pages) {
    for (const item of p.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      all.push({ item, key: { ms: Date.parse(item.at), id: item.id } });
    }
  }
  all.sort((a, b) => (newerKey(a.key, b.key) ? -1 : newerKey(b.key, a.key) ? 1 : 0));
  const kept = floor ? all.filter((x) => !newerKey(floor, x.key)) : all;
  const page = kept.slice(0, limit);
  const last = page[page.length - 1];
  const next = kept.length > limit && last ? cursorOf(last.key.ms, last.key.id) : floor ? cursorOf(floor.ms, floor.id) : null;
  return { items: page.map((x) => x.item), next };
}
