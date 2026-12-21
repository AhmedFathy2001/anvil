/**
 * Clips in public (lib/clipFeed reads, this decides). The owner's rule:
 *
 *   A clip posted to a CLAN's clips channel shows on that clan's feed and on the member's profile,
 *   to whoever may read that clan. A clip that went to a member's PERSONAL webhook is theirs alone:
 *   it shows in their own locker (app/profile/YourClips) and nowhere else, ever.
 *
 * "May read that clan" is the clan pages' own gate (lib/clanAccess canSeeClan) with the platform's
 * hiding on top, the way lib/clanAddress holds it: a public, unhidden clan is open to anyone; a
 * members-only clan, or one the platform hid (/staff/clans), only to a seat or a staff grant there.
 * A host that never posts (the tile lab, a friends host) shows none. Inside that, the clan feed's own
 * rules (lib/momentsStore momentsForClan, lib/rosterVisibility) still apply: a platform-banned owner's
 * character is not named to outsiders, a moment on a board with hidden standings stays off the feed,
 * and a practice board never reaches it.
 *
 * Pure: no database. Tested in tests/clip-feed.
 */

import { parseStamp } from '@/lib/dbTime';
import { clipCaption, type ClipKind, type ClipMoment } from '@/lib/clipRules';

/** The clan a clip posted to, as far as who may see it goes. */
export interface ClipClan {
  visibility: string | null | undefined;
  platformHidden: boolean | null | undefined;
  /** The tile lab or a friends host (lib/friendEventsSql isHiddenHost): never posts, never shows. */
  hiddenHost: boolean;
}

/** Open to anyone, signed in or not: a public clan the platform has not hidden. */
export function clipClanOpenToAll(clan: ClipClan): boolean {
  return !clan.hiddenHost && clan.visibility === 'public' && !clan.platformHidden;
}

/**
 * May this viewer see this clan's clips at all? `seatOrGrant`: they hold a seat or a staff grant
 * there (lib/clanAccess canSeeClan asked as members-only). Asked only when the clan isn't open.
 */
export function clipClanViewable(clan: ClipClan, seatOrGrant: boolean): boolean {
  if (clan.hiddenHost) return false;
  return clipClanOpenToAll(clan) || seatOrGrant;
}

/** A stored clip, as much of it as decides whether it is a public one. */
export interface ClipRowFacts {
  status: string;
  destKind: string | null;
  clanId: number | null;
  messageId: string | null;
}

/** Posted, to a clan's channel, with a message to play it from. Personal clips never qualify. */
export function isPublicClip(c: ClipRowFacts): c is ClipRowFacts & { clanId: number; messageId: string } {
  return c.status === 'posted' && c.destKind === 'clan' && c.clanId != null && !!c.messageId;
}

/**
 * A clip kept on Anvil with no Discord destination (status 'kept'). It belongs to its player, not to a
 * clan: anyone may see it unless its owner hid it (the owner still does) or it was removed. Clan access
 * gates never apply to it, and it never appears on a clan's feed.
 */
export function isKeptClip(c: Pick<ClipRowFacts, 'status'>): boolean {
  return c.status === 'kept';
}

/** May clan staff act (clanHide/clanShow) on this clip? Never on a kept clip or one with no clan: not the clan's to moderate. */
export function clanStaffMayAct(c: { status: string; clanId: number | null }): boolean {
  return !isKeptClip(c) && c.clanId != null;
}

/**
 * Should this one clip show to this viewer? A kept clip (isKeptClip) is the player's own: shown when
 * it is not removed and either not hidden or the viewer is its owner, with no clan check at all. A moment on a hidden-standings or practice board keeps it from everyone but its owner.
 * Every other input is already answered for the viewer:
 * `clanViewable` (clipClanViewable), `ownerHidden` (the character's owner is banned from the platform
 * or it was left by a deleted account, and the viewer is outside the clan: lib/clanInsider),
 * `clanBanned` (the clan has barred its owner: lib/clanBans), `hiddenBoard` (one of its moments is on
 * a board whose standings are hidden right now, or on a practice board).
 */
export function clipShown(opts: {
  clip: ClipRowFacts;
  clanViewable: boolean;
  ownerHidden: boolean;
  clanBanned: boolean;
  hiddenBoard: boolean;
  /** Kept clips only: removed, hidden by its owner, and whether the viewer is that owner. */
  kept?: { removed: boolean; hidden: boolean; viewerIsOwner: boolean };
}): boolean {
  if (isKeptClip(opts.clip)) {
    const k = opts.kept;
    return !!k && !k.removed && (!k.hidden || k.viewerIsOwner) && (!opts.hiddenBoard || k.viewerIsOwner);
  }
  return isPublicClip(opts.clip) && opts.clanViewable && !opts.ownerHidden && !opts.clanBanned && !opts.hiddenBoard;
}

/** The boards a clip's moments were filed on, to ask which of them hide their standings. */
export function clipEventIds(moments: readonly ClipMoment[]): number[] {
  return [...new Set(moments.map((m) => m.eventId).filter((e): e is number => e != null))];
}

/** True when any of the clip's moments sits on a board in `hidden`. */
export function clipOnHiddenBoard(moments: readonly ClipMoment[], hidden: ReadonlySet<number>): boolean {
  return hidden.size > 0 && moments.some((m) => m.eventId != null && hidden.has(m.eventId));
}

/**
 * The moments a public clip is captioned with (lib/clipRules clipCaption). A clip groups per PERSON,
 * so one can hold two of their characters' moments, each with its own `who`. Naming both on a public
 * page would tell a stranger those two characters are one person, which is exactly what the persona
 * keeps to the clan (components/character). So an outsider sees only the moments of the character
 * the clip is filed under, named as that character; an insider sees them all, each under its own name.
 */
export function publicClipMoments(moments: readonly ClipMoment[], rsn: string, insider: boolean): ClipMoment[] {
  const key = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  const own = key(rsn);
  return moments
    .filter((m) => insider || !m.who || key(m.who) === own)
    .map((m) => (insider ? m : { ...m, who: rsn }));
}

/** The caption's lines for a public clip: clipCaption over the moments this viewer may see. */
export function publicClipCaption(moments: readonly ClipMoment[], rsn: string, insider: boolean): string[] {
  const shown = publicClipMoments(moments, rsn, insider);
  return shown.length ? clipCaption(rsn, shown).split('\n') : [];
}

/**
 * The feed kind a clip files under, for the Lately filters (lib/pluginUi/feedLists KINDS_OF) and the
 * feed's own chips (lib/momentFilter): its anchor moment's kind, in the moments table's words.
 * A player kill or a hotkey press is 'clip', which only the unfiltered feed shows.
 */
export function clipFeedKind(anchor: ClipKind | undefined): string {
  switch (anchor) {
    case 'drop':
    case 'chest':
      return 'unique';
    case 'pet':
    case 'death':
    case 'ca':
    case 'level':
    case 'clog':
    case 'diary':
    case 'quest':
      return anchor;
    default:
      return 'clip';
  }
}

/**
 * The span of time one page of the clan feed covers, for the clips that go on it. The page's moments
 * run from `before` (exclusive; null on the newest page) down to `older` (inclusive: the next page
 * starts strictly below it; null on the last page, which takes everything older).
 */
export function clipPageWindow(before: string | null, older: string | null): { before: Date | null; from: Date | null } {
  const b = parseStamp(before);
  const o = parseStamp(older);
  return { before: b == null ? null : new Date(b), from: o == null ? null : new Date(o) };
}

/**
 * Moments and clips in one list, newest first. Moments carry the feed's text stamp (either stored
 * format: lib/dbTime), clips an ISO time. A tie keeps the moment first. Unparseable stamps sink.
 */
export function interleaveByTime<M, C>(
  moments: readonly M[],
  momentAt: (m: M) => string,
  clips: readonly C[],
  clipAt: (c: C) => string,
): ({ m: M; c?: undefined } | { c: C; m?: undefined })[] {
  const items = [
    ...moments.map((m, i) => ({ at: parseStamp(momentAt(m)) ?? -Infinity, order: 0, i, item: { m } as { m: M; c?: undefined } })),
    ...clips.map((c, i) => ({ at: parseStamp(clipAt(c)) ?? -Infinity, order: 1, i, item: { c } as { c: C; m?: undefined } })),
  ];
  items.sort((a, b) => (a.at === b.at ? 0 : b.at > a.at ? 1 : -1) || a.order - b.order || a.i - b.i);
  return items.map((x) => x.item);
}

// ── A profile's Clips tab ────────────────────────────────────────────────────────────────────────
//
// The tab lists a character's public clips a page at a time, newest first, with a text search over
// what the viewer can read of each caption and a filter on the clip's anchor kind. The database
// narrows by a pattern on the stored moments; the final word is the caption THIS viewer sees
// (publicClipCaption), so a search never finds a clip by a line it would not show them.

/** Clips per page in the tab. */
export const PROFILE_CLIPS_PAGE = 12;
/** Clips a character may pin to the top of their profile's Clips (drizzle/0332). */
export const CLIP_PIN_MAX = 3;
/** The longest title an owner can give a clip. */
export const CLIP_TITLE_MAX = 80;

/** An owner's title as stored: one line, trimmed, capped; empty is null (the caption leads again). */
export function cleanClipTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CLIP_TITLE_MAX).trim();
  return t || null;
}
/** The most a profile counts for its tab label; past it the label says "N+". */
export const PROFILE_CLIPS_COUNT_CAP = 200;
const SEARCH_MAX = 60;

/** The tab's kind filter: the anchor kinds a clip can file under, in the settings' own words. */
export const PROFILE_CLIP_FILTERS: readonly { value: ClipKind; label: string }[] = [
  { value: 'death', label: 'Deaths' },
  { value: 'drop', label: 'Notable drops' },
  { value: 'chest', label: 'Chest loot' },
  { value: 'pet', label: 'Pets' },
  { value: 'pk', label: 'Player kills' },
  { value: 'lootkey', label: 'Loot keys' },
  { value: 'ally', label: 'Clanmate or friend deaths' },
  { value: 'manual', label: 'Hotkey clips' },
  { value: 'ca', label: 'Combat tasks' },
  { value: 'level', label: 'Levels' },
  { value: 'clog', label: 'Collection log' },
  { value: 'diary', label: 'Diaries' },
  { value: 'quest', label: 'Quests' },
];

export interface ProfileClipQuery {
  q: string | null;
  kind: ClipKind | null;
  /** Only clips saved strictly before this (the last card's time): the next page. */
  before: Date | null;
  /** 'popular': most viewed first (one page of up to PROFILE_CLIPS_COUNT_CAP, no cursor). Default newest first. */
  sort: 'latest' | 'popular';
}

/** The tab's query string → a query, anything unknown dropped. */
export function parseProfileClipQuery(sp: { get(name: string): string | null }): ProfileClipQuery {
  const q = (sp.get('q') ?? '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_MAX);
  const kind = sp.get('kind');
  const before = Date.parse(sp.get('before') ?? '');
  return {
    q: q.length >= 2 ? q : null,
    kind: PROFILE_CLIP_FILTERS.some((f) => f.value === kind) ? (kind as ClipKind) : null,
    before: Number.isFinite(before) ? new Date(before) : null,
    sort: sp.get('sort') === 'popular' ? 'popular' : 'latest',
  };
}

/** An ILIKE pattern for `q`: its own %, _ and \ taken literally. */
export function clipLikePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Does the caption this viewer sees mention `q` (any case)? No query matches everything. */
export function clipCaptionMatches(caption: readonly string[], q: string | null): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return caption.some((line) => line.toLowerCase().includes(needle));
}

/**
 * A still of the video, from Discord's media proxy: an attachment's `proxy_url` asked for a JPEG
 * frame at a card's width. Null when the link isn't the proxy's (nothing else turns video into a frame).
 */
export function clipPosterUrl(proxyUrl: string | null | undefined, width = 480): string | null {
  if (!proxyUrl) return null;
  let u: URL;
  try {
    u = new URL(proxyUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'media.discordapp.net') return null;
  u.searchParams.set('format', 'jpeg');
  u.searchParams.set('width', String(width));
  return u.toString();
}

// ── Gone, hidden, removed (drizzle/0311) ─────────────────────────────────────────────────────────

/**
 * What a read of a clip's Discord message says about the clip. Only a definite answer from Discord
 * removes a clip: 404 (Unknown Message 10008, Unknown Webhook 10015) or a webhook token Discord no
 * longer takes (401, 50027). Anything else (5xx, 429, a timeout, no answer) is 'error', and the clip
 * stays: a Discord outage must never empty everyone's clips.
 */
export type ClipReadState = 'ok' | 'gone' | 'error';
export function clipReadState(status: number, code?: number | null): ClipReadState {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404) return 'gone';
  if (status === 401 && code === 50027) return 'gone';
  return 'error';
}

/** A clip's own visibility facts. */
export interface ClipVisibility {
  removed: boolean;
  /** Its owner hid it. */
  hidden: boolean;
  /** The clan's staff hid it from the clan's feed. */
  clanHidden: boolean;
}

/**
 * Does this clip show in a list for this viewer? Removed: never. On the clan feed a hidden or
 * clan-hidden clip shows to nobody (the feed is the clan's page). On a profile its owner still sees
 * their own hidden and clan-hidden clips, marked, so they can show them again; everyone else doesn't.
 */
export function clipVisibleTo(v: ClipVisibility, where: 'feed' | 'profile', viewerIsOwner: boolean): boolean {
  if (v.removed) return false;
  if (!v.hidden && !v.clanHidden) return true;
  return where === 'profile' && viewerIsOwner;
}

/** What each viewer may do to a clip from its card. */
export function clipActions(o: { viewerIsOwner: boolean; viewerIsClanStaff: boolean; where: 'feed' | 'profile'; hidden: boolean; clanHidden: boolean }) {
  return {
    hide: o.viewerIsOwner && !o.hidden,
    show: o.viewerIsOwner && o.hidden,
    remove: o.viewerIsOwner,
    clanHide: o.viewerIsClanStaff && o.where === 'feed' && !o.clanHidden,
    clanShow: o.viewerIsClanStaff && o.clanHidden,
  };
}

/** The sweep re-asks Discord about a posted clip at most this often. */
export const CLIP_RECHECK_MS = 7 * 24 * 60 * 60_000;
/** Clips one sweep run asks about, and the gap between asks (Discord's webhook limits are per route). */
export const CLIP_SWEEP_BATCH = 40;
export const CLIP_SWEEP_GAP_MS = 500;
