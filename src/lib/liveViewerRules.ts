/**
 * The live viewer's rules (components/live/LivePlayer, lib/liveClips, the /api/live/:key/clip and
 * chat routes): what a viewer may clip and how often, who owns, edits and watches a clip cut from a
 * stream, the moments marked on the seek bar, who the camera can follow, and the page's keys.
 *
 * Pure: no database, no `@/` imports, so the tests need neither.
 */

import { atLeast } from './clanRoles';

// ── Clip this ───────────────────────────────────────────────────────────────────────────────────

/** The lengths a viewer may pick, seconds: Clip this takes the first at once, the toast widens it. */
export const LIVE_CLIP_LENGTHS = [30, 45, 60] as const;
export type LiveClipLength = (typeof LIVE_CLIP_LENGTHS)[number];
export const LIVE_CLIP_DEFAULT: LiveClipLength = 30;
export const readClipLength = (v: unknown): LiveClipLength | null => ((LIVE_CLIP_LENGTHS as readonly unknown[]).includes(v) ? (v as LiveClipLength) : null);

/**
 * How far back from the delayed edge a viewer may clip (ms): the two minutes the watch page holds,
 * and a little slack for the poll. Older than this the viewer was never shown it on this page.
 */
export const LIVE_CLIP_BACK_MS = 2 * 60_000 + 15_000;

/** The one who clipped may change the length this long after (the toast's 30, 45 or 60 s). */
export const LIVE_CLIP_RECUT_MS = 3 * 60_000;

export type ClipStretch = { ok: true; from: number; to: number } | { ok: false; error: string };

/**
 * The stretch a viewer's "Clip this" keeps: `lengthS` seconds ending where their picture was
 * (`atMs`, epoch ms). Never past what the stream's delay lets anyone see now (`gateMs`: now minus
 * the delay, or the newest tick held), never from before the stream began, never further back than
 * the watch page holds. Whatever the browser sends, the cut is made here.
 */
export function clipStretch(q: { atMs: number; lengthS: number; gateMs: number; firstMs: number }): ClipStretch {
  if (!Number.isFinite(q.atMs) || !readClipLength(q.lengthS)) return { ok: false, error: 'Pick 30, 45 or 60 seconds.' };
  const to = Math.min(Math.round(q.atMs), q.gateMs);
  if (to < q.gateMs - LIVE_CLIP_BACK_MS) return { ok: false, error: 'That part of the stream has gone. Clip what is on screen now.' };
  const from = Math.max(q.firstMs, to - q.lengthS * 1000);
  if (to - from < 3_000) return { ok: false, error: 'The stream has only just started. Try again in a few seconds.' };
  return { ok: true, from, to };
}

/** Viewer clipping limits: per person on one stream, per person a day, and all viewers on one stream an hour. */
export const LIVE_CLIP_LIMITS = { perStream10Min: 6, perDay: 60, streamPerHour: 120 } as const;

export interface ClipCounts {
  /** Clips this person cut from this stream in the last 10 minutes. */
  mineHere10Min: number;
  /** Clips this person cut from any stream in the last day. */
  mineDay: number;
  /** Clips anyone cut from this stream in the last hour. */
  streamHour: number;
}

/** Whether one more clip may be cut, and why not. The streamer clipping their own stream counts too. */
export function clipQuota(c: ClipCounts, limits: typeof LIVE_CLIP_LIMITS = LIVE_CLIP_LIMITS): { ok: true } | { ok: false; error: string } {
  if (c.mineHere10Min >= limits.perStream10Min) return { ok: false, error: 'You have clipped a lot of this stream just now. Try again in a few minutes.' };
  if (c.mineDay >= limits.perDay) return { ok: false, error: 'That is the most clips for today. Try again tomorrow.' };
  if (c.streamHour >= limits.streamPerHour) return { ok: false, error: 'This stream has had a lot of clips this hour. Try again later.' };
  return { ok: true };
}

// ── Who owns, edits and watches a clip cut from a stream ────────────────────────────────────────

/** Where a clip may be seen (as a stream's): its stream's visibility when it was cut. */
export type ClipVisibility = 'public' | 'clan' | 'link';
export const readClipVisibility = (v: unknown): ClipVisibility | null => (v === 'public' || v === 'clan' || v === 'link' ? v : null);

/**
 * A streamer's mod: a moderator or higher on the streamer's creator space (clan_staff on their
 * `kind = 'creator'` clan). `role` is that row's role, null when they hold none there.
 */
export const isModRole = (role: string | null | undefined): boolean => role != null && atLeast(role, 'moderator');

export interface ClipParty {
  /** The streamer: the clip is theirs (clips.user_id). */
  ownerId: number;
  /** Who pressed Clip this (clips.clipped_by); null when the streamer did, or the clipper left. */
  clippedBy: number | null;
  visibility: ClipVisibility | null;
  removed: boolean;
  /**
   * Its streamer is banned or erased, or the clip was hidden (by them or their clan's staff): only the
   * streamer still sees it, as a live stream whose owner is hidden (lib/liveStreamRules canWatch).
   */
  ownerHidden?: boolean;
}

export interface ClipViewerFacts {
  userId: number | null;
  /** Their role on the streamer's creator space (null: none). */
  modRole: string | null;
  /** In the clip's clan (asked only for a clan clip). */
  insider: boolean;
  /** Came by the clip's own short link (the only way in to a link clip for anyone else). */
  viaCode: boolean;
}

export interface ClipRights {
  watch: boolean;
  /** Trim, rename, open in the studio: the streamer and their mods only. */
  edit: boolean;
  /** Delete: the streamer only. */
  remove: boolean;
  /** The one who clipped it (shown as theirs on their clip board, credited, never editable by them). */
  clipper: boolean;
}

const NONE: ClipRights = { watch: false, edit: false, remove: false, clipper: false };

/**
 * What this person may do with a clip cut from a stream. The streamer owns it; their mods edit it;
 * the viewer who clipped it watches, shares and downloads it; anyone else watches as its stream
 * could be watched (public, the clan, or anyone holding the link).
 */
export function clipRights(c: ClipParty, v: ClipViewerFacts): ClipRights {
  if (c.removed) return NONE;
  const owner = v.userId != null && v.userId === c.ownerId;
  if (c.ownerHidden && !owner) return NONE;
  const mod = !owner && v.userId != null && isModRole(v.modRole);
  const clipper = v.userId != null && c.clippedBy === v.userId && !owner;
  const edit = owner || mod;
  const seen = c.visibility === 'public' || (c.visibility === 'clan' && v.insider) || (c.visibility === 'link' && v.viaCode);
  return { watch: edit || clipper || seen, edit, remove: owner, clipper };
}

/**
 * May this person change a clip's length (30, 45 or 60 s)? Its editors may while the stream still
 * holds the stretch; the one who clipped it may in the few minutes after (the toast), never later.
 */
export function mayRecut(rights: ClipRights, createdAtMs: number, now: number): boolean {
  if (rights.edit) return true;
  return rights.clipper && now - createdAtMs <= LIVE_CLIP_RECUT_MS;
}

// ── Short links ─────────────────────────────────────────────────────────────────────────────────

/**
 * Clip codes, two kinds, both from a 32-letter alphabet (lower-case letters and digits, no 0, o, 1, l)
 * so `& 31` takes 5 even bits of a random byte: no modulo bias.
 *
 *   - A PUBLIC clip has a short code (6 characters) under the streamer's name, /clip/<name>/<short>:
 *     readable, for sharing about. It opens only a public clip, which anyone may watch anyway.
 *   - Any other clip ('link' unlisted, 'clan') has a long code (16 characters, 80 bits), /clip/<code>.
 *     For a link clip the code alone is the key, so it must not be guessable.
 *
 * A short code never unlocks anything that isn't public (codeUnlocks), whatever row it names.
 */
export const SHARE_CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
export const SHARE_CODE_LENGTH = 16;
export const PUBLIC_CODE_LENGTH = 6;
export const SHARE_CODE_BYTES = SHARE_CODE_LENGTH;
export const isShareCode = (v: string): boolean => /^[a-km-np-z2-9]{16}$/.test(v);
export const isPublicCode = (v: string): boolean => /^[a-km-np-z2-9]{6}$/.test(v);

/** How long a clip's code is, by who may watch it: short only for public. */
export const codeLengthFor = (visibility: ClipVisibility | null): number => (visibility === 'public' ? PUBLIC_CODE_LENGTH : SHARE_CODE_LENGTH);

/**
 * Whether holding `code` lets someone into a clip of this visibility on the code's strength alone:
 * a short code only a public clip, a long code a link clip (a clan clip still asks for the clan).
 */
export function codeUnlocks(code: string, visibility: ClipVisibility | null): boolean {
  if (isPublicCode(code)) return visibility === 'public';
  if (isShareCode(code)) return visibility === 'link';
  return false;
}

/** A code of `length` from that many random bytes (the caller brings crypto.randomBytes). */
export function shareCodeFrom(bytes: ArrayLike<number>, length: number = SHARE_CODE_LENGTH): string {
  if (bytes.length < length) throw new Error(`shareCodeFrom needs ${length} random bytes`);
  let out = '';
  for (let i = 0; i < length; i++) out += SHARE_CODE_ALPHABET[bytes[i] & 31];
  return out;
}

/** Code lookups a minute per address (the /clip pages and their API): guessing is slow as well as hopeless. */
export const SHARE_CODE_LOOKUPS_PER_MIN = 30;

// ── Readable names in addresses ─────────────────────────────────────────────────────────────────

/** A streamer's name as it goes in an address: "Iron Tavi" is iron-tavi. */
export function nameSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/** A name part of an address: what nameSlug makes of a character name. */
export const isNameRef = (v: string): boolean => /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(v);

/**
 * The streamer's name a watch page follows to their next stream, or null: only a page reached by the name
 * (/live/<name>, its embed); a link-only /live/<key> stays on that one stream.
 */
export const followNameOf = (ref: string, isKey: boolean): string | null => (!isKey && isNameRef(ref) ? ref : null);

/** While the ended card shows (and on the offline page), how often the page asks whether the streamer is live again. */
export const LIVE_NEXT_POLL_MS = 10_000;

/**
 * Whether a page on stream `cur` (null: the offline page) moves to `cand`, the streamer's newest stream found
 * by name: a different, newer stream of the same character, still running. Who may watch it is the site's
 * own check (mayWatch) before this is asked.
 */
export function nextStreamPick(cur: { key: string; accountId: number; startedAt: number } | null, cand: { key: string; accountId: number; startedAt: number; live: boolean } | null): boolean {
  if (!cand || !cand.live) return false;
  if (!cur) return true;
  return cand.key !== cur.key && cand.accountId === cur.accountId && cand.startedAt > cur.startedAt;
}

/** The game's own form of a name from its address: iron-tavi back to "iron tavi" (lib/auth normalizeRsn compares). */
export const nameFromSlug = (slug: string): string => slug.replace(/-/g, ' ');

/** A clip's address: a public clip under its streamer's name, any other by its long code alone. */
export function clipPath(code: string, name?: string | null, startS?: number | null): string {
  const t = startS != null && Number.isFinite(startS) && startS > 0 ? `?t=${Math.floor(startS)}` : '';
  const slug = name ? nameSlug(name) : '';
  return isPublicCode(code) && slug ? `/clip/${slug}/${code}${t}` : `/clip/${code}${t}`;
}

/**
 * A stream's address: a public stream at the streamer's name (/live/iron-tavi), for publicity; a clan
 * or link stream only at its unguessable key, never by name.
 */
export function livePath(s: { key: string; visibility: string; rsn: string }): string {
  const slug = nameSlug(s.rsn);
  return s.visibility === 'public' && slug ? `/live/${slug}` : `/live/${s.key}`;
}

/** `?t=` back to seconds (0 when missing or bad). */
export const readStartS = (v: string | null | undefined): number => {
  const n = v ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.min(3_600, Math.floor(n)) : 0;
};

// ── Moments on the seek bar ─────────────────────────────────────────────────────────────────────

export type LiveMomentKind = 'drop' | 'kill' | 'death' | 'level';
export const LIVE_MOMENT_KINDS: readonly LiveMomentKind[] = ['drop', 'kill', 'death', 'level'];

/** Diamond colours: drop gold, kill bone-white, death red, level green (the site's palette). */
export const LIVE_MOMENT_COLOURS: Record<LiveMomentKind, string> = { drop: '#e0aa1e', kill: '#e8dcc4', death: '#cf4a3e', level: '#3ecf62' };

/** The moment events this list needs (lib/studio/events ReplayEvent, the fields used). */
export interface MomentEventLike {
  tick: number;
  kind: string;
  label: string;
  amount?: number;
  rare?: boolean;
}

export interface LiveMoment {
  /** Game time (epoch ms, the tick's stamp). */
  ms: number;
  kind: LiveMomentKind;
  label: string;
  /** A drop's value, gp, when known. */
  amount?: number;
  rare?: boolean;
}

/** Loot worth a diamond: a rare (pet, unique, clue) or worth at least this. Small drops would carpet the bar. */
export const LIVE_DROP_MIN_GP = 50_000;
/** At most this many diamonds on the bar (the newest kept). */
export const LIVE_MOMENTS_MAX = 40;

/**
 * The moments of what the viewer holds (the live ring, ~2 minutes): kills, deaths, level-ups and
 * loot worth a mention, each at its tick's own stamp so it stays put as the ring moves. `frames`
 * are the held ticks (element 0 epoch ms); `events` what lib/studio/events found in them.
 */
export function liveMoments(frames: readonly (readonly unknown[])[], events: readonly MomentEventLike[], max = LIVE_MOMENTS_MAX): LiveMoment[] {
  const out: LiveMoment[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (!(LIVE_MOMENT_KINDS as readonly string[]).includes(e.kind)) continue;
    const kind = e.kind as LiveMomentKind;
    if (kind === 'drop' && !e.rare && !((e.amount ?? 0) >= LIVE_DROP_MIN_GP)) continue;
    const ms = frames[e.tick]?.[0];
    if (typeof ms !== 'number' || !Number.isFinite(ms)) continue;
    const key = `${kind}:${ms}:${e.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ms, kind, label: e.label.slice(0, 80), ...(e.amount != null ? { amount: e.amount } : {}), ...(e.rare ? { rare: true } : {}) });
  }
  out.sort((a, b) => a.ms - b.ms);
  return out.length > max ? out.slice(out.length - max) : out;
}

/**
 * The moments the picture has played (`headMs`: the game time on screen; null before it starts). The
 * page holds the jitter buffer's few seconds beyond the picture: a moment there is not shown (Feed or
 * bar) until the picture reaches it, or the Feed tells what is about to happen. `list` is in time order.
 */
export function momentsSeen<T extends { ms: number }>(list: readonly T[], headMs: number | null): T[] {
  if (headMs == null) return [];
  let n = 0;
  while (n < list.length && list[n].ms <= headMs) n++;
  return list.slice(0, n);
}

/** A moment's place on the bar, 0..1 of the held stretch (null: outside it). */
/**
 * The seek bar, the way live players draw it: the live edge is always the right end, and the bar is a
 * fixed two minutes wide, so it never changes scale as the held window grows and trims or a new scene
 * starts. Watching live, it is simply full.
 */
export const LIVE_BAR_MS = 120_000;

/** Where on the bar (0..1) a moment at `ms` sits; 1 while following the edge. */
export function liveBarAt(ms: number, newestMs: number, following: boolean): number {
  if (following) return 1;
  return Math.min(1, Math.max(0, 1 - (newestMs - ms) / LIVE_BAR_MS));
}

/** The moment a point on the bar (0..1) names, never before what is held. */
export function liveBarMs(frac: number, newestMs: number, firstMs: number): number {
  return Math.max(firstMs, newestMs - (1 - Math.min(1, Math.max(0, frac))) * LIVE_BAR_MS);
}

export function momentAt(ms: number, firstMs: number, newestMs: number): number | null {
  if (newestMs <= firstMs || ms < firstMs || ms > newestMs || newestMs - ms > LIVE_BAR_MS) return null;
  return liveBarAt(ms, newestMs, false);
}

/** "-0:19": how long before the newest tick a moment was, for the Feed tab. */
export function agoLabel(ms: number, newestMs: number): string {
  const s = Math.max(0, Math.round((newestMs - ms) / 1000));
  return `−${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The moment before or after `ms` (the [ and ] keys), null when none. */
export function stepMoment(list: readonly LiveMoment[], ms: number, dir: 1 | -1): LiveMoment | null {
  if (dir > 0) return list.find((m) => m.ms > ms + 500) ?? null;
  for (let i = list.length - 1; i >= 0; i--) if (list[i].ms < ms - 1_500) return list[i];
  return null;
}

// ── Camera ──────────────────────────────────────────────────────────────────────────────────────

/** Follow (orbit behind who is followed), Their camera (the streamer's recorded view), Free (stays put). */
export type LiveCamera = 'follow' | 'theirs' | 'free';
export const LIVE_CAMERAS: readonly LiveCamera[] = ['follow', 'theirs', 'free'];
export const LIVE_CAMERA_LABELS: Record<LiveCamera, string> = { follow: 'Chase cam', theirs: 'Their camera', free: 'Free' };

/** V: the next preset, skipping Their camera when the stream recorded none. */
export function nextCamera(cur: LiveCamera, hasTheirs: boolean): LiveCamera {
  const list = hasTheirs ? LIVE_CAMERAS : LIVE_CAMERAS.filter((c) => c !== 'theirs');
  const i = list.indexOf(cur);
  return list[(i + 1) % list.length];
}

export interface FollowChoice {
  key: string;
  name: string;
  /** "Streamer", or empty. */
  role: string;
  dead: boolean;
}

/** At most this many in the Who to watch list (keys 1 to 9). */
export const FOLLOW_MAX = 9;

/**
 * Who the camera may follow: the streamer first, then the other players on the newest tick, nearest
 * first. A player shows a name only where the recording had it on screen (`names`: Player Indicators'
 * names over them or on the minimap, overlays/drawnNames; a death line in the chat box), else
 * "Nearby player 1" and on, nearest first. Names are never looked up anywhere else. A player whose death is the last thing heard of them in the held stretch is dimmed, not
 * dropped. `frames`: the held ticks ([ms, plane, actors]); actors are [key, npcId (-1 a player), x, y].
 */
export function followChoices(
  frames: readonly (readonly unknown[])[],
  me: { key: string | null; name: string },
  names: ReadonlyMap<string, string>,
  deadKeys: ReadonlySet<string>,
): FollowChoice[] {
  const last = frames[frames.length - 1];
  const actors = Array.isArray(last?.[2]) ? (last[2] as unknown[]) : [];
  const players: { key: string; x: number; y: number }[] = [];
  for (const a of actors) {
    if (!Array.isArray(a) || typeof a[0] !== 'string' || a[1] !== -1) continue;
    players.push({ key: a[0], x: Number(a[2]) || 0, y: Number(a[3]) || 0 });
  }
  const meKey = me.key ?? 'me';
  const self = players.find((p) => p.key === meKey);
  const others = players
    .filter((p) => p.key !== meKey)
    .sort((a, b) => (self ? Math.hypot(a.x - self.x, a.y - self.y) - Math.hypot(b.x - self.x, b.y - self.y) : a.key.localeCompare(b.key)));
  const out: FollowChoice[] = [{ key: meKey, name: me.name, role: 'Streamer', dead: deadKeys.has(meKey) }];
  let n = 0;
  for (const p of others) {
    if (out.length >= FOLLOW_MAX) break;
    n += 1;
    out.push({ key: p.key, name: names.get(p.key) ?? `Nearby player ${n}`, role: '', dead: deadKeys.has(p.key) });
  }
  return out;
}

/** Tab: the next one in the list after `cur` (wrapping), skipping no one. */
export function nextFollow(list: readonly FollowChoice[], cur: string | null): string | null {
  if (!list.length) return null;
  const i = list.findIndex((c) => c.key === cur);
  return list[(i + 1) % list.length].key;
}

// ── The end of a stream ─────────────────────────────────────────────────────────────────────────

/** The logout tab's index in Reel's `tabs` field (its third entry is the side tab open). */
const LOGOUT_TAB = 10;

/**
 * Whether a stream stopped with the logout tab open: the streamer logged out (Reel ends its stream at
 * the login screen and sends nothing more, no marker). Read from the newest `tabs` the frames carry
 * (a joined window carries the tab open before it in its first frame). False when none says so (idle
 * timeout, lost connection, the Stop button): then the card just says the stream ended.
 */
export function endedAtLogout(frames: readonly (readonly unknown[])[]): boolean {
  for (let i = frames.length - 1; i >= 0; i--) {
    const ui = frames[i]?.[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    // Ended paused (logged out past the grace, Anvil Reel's pause tick `pz` 1).
    if ((ui as Record<string, unknown>).pz === 1) return true;
    const tabs = (ui as Record<string, unknown>).tabs;
    if (Array.isArray(tabs) && typeof tabs[2] === 'number') return tabs[2] === LOGOUT_TAB;
  }
  return false;
}

/** The ended card's line. */
export const liveEndLine = (rsn: string, loggedOut: boolean): string => (loggedOut ? `${rsn} logged out.` : `${rsn}’s stream has ended.`);

// ── Keys ────────────────────────────────────────────────────────────────────────────────────────

export type LiveKeyAction =
  | { kind: 'play' }
  | { kind: 'seek'; deltaMs: number }
  | { kind: 'live' }
  | { kind: 'moment'; dir: 1 | -1 }
  | { kind: 'clip' }
  | { kind: 'fullscreen' }
  | { kind: 'theatre' }
  | { kind: 'pip' }
  | { kind: 'mute' }
  | { kind: 'camera'; camera: LiveCamera }
  | { kind: 'nextCamera' }
  | { kind: 'follow'; index: number }
  | { kind: 'nextFollow' }
  | { kind: 'popout' }
  | { kind: 'help' }
  | { kind: 'stats' }
  | { kind: 'replay' };

/** One step of the arrows and the back button, ms. */
export const LIVE_STEP_MS = 10_000;

/**
 * What a key does on the live page. Shift with a number picks who to follow (1 to 9); a bare 1 to 3
 * picks the camera preset. Null: not ours (the browser or the stage keeps it).
 */
export function liveKeyAction(key: string, mods: { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean } = {}): LiveKeyAction | null {
  if (mods.ctrl || mods.alt || mods.meta) return null;
  const k = key.length === 1 ? key.toLowerCase() : key;
  switch (k) {
    case ' ':
    case 'k':
      return { kind: 'play' };
    case 'ArrowLeft':
      return { kind: 'seek', deltaMs: -LIVE_STEP_MS };
    case 'ArrowRight':
      return { kind: 'seek', deltaMs: LIVE_STEP_MS };
    case 'l':
    case 'End':
      return { kind: 'live' };
    case '[':
      return { kind: 'moment', dir: -1 };
    case ']':
      return { kind: 'moment', dir: 1 };
    case 'c':
      return { kind: 'clip' };
    case 'f':
      return { kind: 'fullscreen' };
    case 't':
      return { kind: 'theatre' };
    case 'p':
      return { kind: 'pip' };
    case 'm':
      return { kind: 'mute' };
    case 'v':
      return { kind: 'nextCamera' };
    case 'Tab':
      return mods.shift ? null : { kind: 'nextFollow' };
    case 'o':
      return { kind: 'popout' };
    case 'r':
      return { kind: 'replay' };
    case '?':
      return { kind: 'help' };
    case 'n':
      return { kind: 'stats' };
  }
  // Shift+digit arrives as the symbol on most layouts; the code-free digit is what we read.
  if (/^[1-9]$/.test(k)) {
    const n = Number(k);
    if (mods.shift) return { kind: 'follow', index: n - 1 };
    if (n <= 3) return { kind: 'camera', camera: LIVE_CAMERAS[n - 1] };
    return { kind: 'follow', index: n - 1 };
  }
  return null;
}

/** The list the ? key opens (the studio's Keyboard dialog look). */
export const LIVE_SHORTCUTS: readonly [string, string][] = [
  ['Space', 'Play or pause'],
  ['← →', 'Back or forward 10 s'],
  ['L', 'Back to live'],
  ['[ ]', 'Previous or next moment'],
  ['C', 'Clip this (last 30 s)'],
  ['F', 'Full screen'],
  ['T', 'Theatre'],
  ['P', 'Picture in picture'],
  ['M', 'Mute'],
  ['1 to 3', 'Follow, their camera, free'],
  ['V', 'Next camera preset'],
  ['Shift 1 to 9', 'Watch someone in the list'],
  ['Tab', 'Follow the next player'],
  ['R', 'Instant replay (the last kill or death)'],
  ['O', 'Pop out chat'],
  ['N', 'Stats for nerds (is it the link or this computer?)'],
  ['?', 'This list'],
];

// ── Stream chat ─────────────────────────────────────────────────────────────────────────────────

/** Lines a viewer loads at once. */
export const STREAM_CHAT_PAGE = 80;

/** Who moderates a stream's chat: the streamer and their mods. */
export const mayModerateStream = (viewerId: number | null, ownerId: number, modRole: string | null): boolean =>
  viewerId != null && (viewerId === ownerId || isModRole(modRole));

/** A mod may not act on the streamer, nor on another mod unless they are the streamer. */
export function mayModerateUser(actor: { userId: number; owner: boolean }, target: { userId: number; owner: boolean; mod: boolean }): boolean {
  if (target.userId === actor.userId || target.owner) return false;
  return actor.owner || !target.mod;
}
