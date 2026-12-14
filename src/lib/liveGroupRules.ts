/**
 * Group view's rules (lib/liveGroup has the database half; lib/replay3d/groupMerge the scene). Pure.
 *
 * GROUPING. Explicit, and the only source of truth: a streamer makes a group ("co-stream with…"), asks
 * players by character name, and each one accepts. Nobody is ever put in a group by detection. Detection
 * only SUGGESTS (coStreamSuggestions): two streams running at the same time, in the same map region, from
 * the same clan, get a "co-stream with them?" prompt for the streamer, which still asks and still needs the
 * other to accept. Stronger: two tapes that carried the same party or instance hash at overlapping times
 * (`grp`, signalMatch: a hash of the party's shared random nonce, never its id; a hash of the instance's
 * region) get a one-click "Join group with X" on both sides. That click asks (or accepts the other's ask); it
 * never merges by itself: an instance region can repeat across worlds, and a wrong guess would put a
 * stranger's stream on a page they never agreed to. A group is people, not streams:
 * each accepted member's newest running stream is theirs in it, so a restarted stream stays in.
 *
 * WHO SEES WHOM (groupView). Per stream, per viewer, the stream's own rules (lib/liveStreamRules canWatch),
 * one stricter: a link-only stream is for those holding ITS link, which the group's link is not, so it shows
 * only to its streamer. A member whose stream this viewer may not watch (clan only and not in the clan, link
 * only, banned or hidden by staff) is LEFT OUT: not in the switcher, not counted, and their actor taken out
 * of everyone else's tape too (lib/liveGroup), never shown "as others see them". A member not streaming is
 * shown as the others see them, with no HUD.
 *
 * DELAY. Every feed is held to the LONGEST delay among the group's running streams (shown or not), so no
 * stream's picture is ever ahead of its own delay, and the merged scene never shows one player's tick before
 * every stream's delay has passed it.
 */
import { canWatch, type LiveVisibility, type StreamAccess } from '@/lib/liveStreamRules';

export type GroupKind = 'raid' | 'cvc';
export const GROUP_KINDS: readonly GroupKind[] = ['raid', 'cvc'];
export const GROUP_KIND_LABELS: Record<GroupKind, string> = { raid: 'Raid team', cvc: 'Clan vs clan' };
export const readGroupKind = (v: unknown): GroupKind => (v === 'cvc' ? 'cvc' : 'raid');

/** Most players in one group: a raid's five, or two sides of four. */
export const GROUP_MAX_MEMBERS = 8;
/** Open groups one person may own at once. */
export const GROUP_MAX_OWNED = 10;
export const GROUP_TITLE_MAX = 60;

/** A group's title, cleaned: one line, trimmed, at most GROUP_TITLE_MAX; null when empty. */
export function cleanGroupTitle(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, GROUP_TITLE_MAX)
    .trim();
  return t || null;
}

/** A group's address: 16 random bytes, base64url (as a stream's). */
export const isGroupKey = (v: string): boolean => /^[A-Za-z0-9_-]{22}$/.test(v);
export const groupPath = (key: string): string => `/live/group/${key}`;

/** A linked channel to show beside a player (another part builds the embed; the group page only leaves room). */
export interface GroupVideo {
  platform: 'twitch' | 'youtube' | 'kick';
  url: string;
  handle: string;
  /** Live and playable here (lib/liveLayer streamChannels): the id the embedded player takes; null: a link only. */
  embedId?: string | null;
}

export interface GroupMemberIn {
  userId: number;
  /** Their character's name (their running stream's, else their newest one's, else their display name). */
  name: string;
  side: number;
  /** Banned from the platform: out of the group's page for everyone, streaming or not. */
  ownerHidden: boolean;
  /** Their newest running stream, if any (`paused`: logged out or hopping worlds, as of its delay). */
  stream: (StreamAccess & { key: string; delayMs: number; paused?: boolean }) | null;
  video: GroupVideo | null;
}

/** A member as the viewer is told of them. */
export interface GroupMemberView {
  userId: number;
  name: string;
  side: number;
  /** Their stream's key (null: not streaming, seen through the others' streams). */
  streamKey: string | null;
  visibility: LiveVisibility | null;
  delayMs: number | null;
  /** Streaming but logged out or hopping worlds (as of the delay): the member's button says Paused. */
  paused: boolean;
  video: GroupVideo | null;
}

/** Whether this viewer sees a member's stream in a group: canWatch, and a link-only stream only by its streamer. */
export function groupMayWatch(s: StreamAccess, viewer: { userId: number | null; insider: boolean }): boolean {
  if (viewer.userId != null && viewer.userId === s.ownerUserId) return true;
  if (s.visibility === 'link') return false;
  return canWatch(s, viewer);
}

export interface GroupViewOut {
  shown: GroupMemberView[];
  /** Left out for this viewer: kept on the server only, to take them out of the others' tapes. */
  hidden: { userId: number; name: string; streamKey: string | null }[];
  /** The longest delay of the group's running streams (ms): every feed is held to it. */
  holdMs: number;
}

/**
 * Who of the group this viewer sees. `insider(clanId)` answers whether they are inside that clan (asked only
 * for clan streams). A member hidden by a ban is left out even when not streaming.
 */
export function groupView(members: readonly GroupMemberIn[], viewer: { userId: number | null; insider: (clanId: number) => boolean }): GroupViewOut {
  const shown: GroupMemberView[] = [];
  const hidden: GroupViewOut['hidden'] = [];
  let holdMs = 0;
  for (const m of members) {
    const s = m.stream;
    if (s) holdMs = Math.max(holdMs, s.delayMs);
    if (m.ownerHidden && viewer.userId !== m.userId) {
      hidden.push({ userId: m.userId, name: m.name, streamKey: s?.key ?? null });
      continue;
    }
    if (!s) {
      shown.push({ userId: m.userId, name: m.name, side: m.side, streamKey: null, visibility: null, delayMs: null, paused: false, video: m.video });
      continue;
    }
    const insider = s.visibility === 'clan' && s.clanId != null ? viewer.insider(s.clanId) : false;
    if (groupMayWatch(s, { userId: viewer.userId, insider })) shown.push({ userId: m.userId, name: m.name, side: m.side, streamKey: s.key, visibility: s.visibility, delayMs: s.delayMs, paused: !!s.paused, video: m.video });
    else hidden.push({ userId: m.userId, name: m.name, streamKey: s.key });
  }
  return { shown, hidden, holdMs };
}

export interface SuggestIn {
  userId: number;
  name: string;
  key: string;
  clanId: number | null;
  /** The map region last reported as of the stream's delay (lib/reelBrowseRules), or null. */
  region: number | null;
  visibility: LiveVisibility;
  ownerHidden: boolean;
}

/**
 * Streams worth a "co-stream with them?" for `me`: running now, in the same region, started in the same clan,
 * public or clan (never a link-only stream, whose streamer chose not to be found), not already grouped with
 * them. Only ever a suggestion: the streamer asks and the other accepts.
 *
 * A stream whose tape shared a party or instance hash with `me` at overlapping times (`matches`, signalMatch)
 * comes first, marked with how it matched: the page offers it as a one-click "Join group with X" (lib/liveGroup
 * joinWith), which still only asks, or accepts the other's ask. The hashes come from the client, so a match is
 * weighed as a claim (signalMatchAllowed): it only ever surfaces a PUBLIC stream (one anyone may find on the Live
 * tab anyway), an instance match only within the same clan, and only the party hash (from a 128-bit random nonce
 * the party shares, never seen by viewers) reaches across clans. All it says is "this stream may be with you".
 */
export function coStreamSuggestions(me: SuggestIn, others: readonly SuggestIn[], grouped: ReadonlySet<number>, max = 5, matches: ReadonlyMap<number, SignalMatch> = new Map()): (SuggestIn & { match: SignalMatch | null })[] {
  const open = (o: SuggestIn) => o.userId !== me.userId && !grouped.has(o.userId) && !o.ownerHidden && o.visibility !== 'link';
  const seen = new Set<number>();
  const out: (SuggestIn & { match: SignalMatch | null })[] = [];
  for (const o of others) {
    const m = matches.get(o.userId);
    if (m && open(o) && signalMatchAllowed(me, o, m) && !seen.has(o.userId)) {
      seen.add(o.userId);
      out.push({ ...o, match: m });
    }
  }
  if (me.region != null && me.region >= 0 && me.clanId != null)
    for (const o of others)
      if (!seen.has(o.userId) && open(o) && o.clanId === me.clanId && o.region === me.region) {
        seen.add(o.userId);
        out.push({ ...o, match: null });
      }
  return out.slice(0, max);
}

/**
 * Whether a signal match may surface `o` for `me`: a public stream only (never clan- or link-only, whatever the
 * viewer's clan), and an instance match (a hash of a region id: guessable) only when both streams are in the same
 * clan. A party match (the high-entropy shared nonce) may cross clans.
 */
export function signalMatchAllowed(me: Pick<SuggestIn, 'clanId'>, o: Pick<SuggestIn, 'clanId' | 'visibility' | 'ownerHidden'>, m: SignalMatch): boolean {
  if (o.visibility !== 'public' || o.ownerHidden) return false;
  if (m === 'party') return true;
  return me.clanId != null && o.clanId === me.clanId;
}

/** At most this many distinct hashes per stream (a real stream has one party and a few instances). */
export const MAX_SIGNALS_PER_STREAM = 4;
/** At most this many new hashes a person registers per hour, across their streams. */
export const MAX_SIGNALS_PER_HOUR = 8;

/** Whether a new hash may be registered: under the per-stream cap and the person's hourly cap. */
export function mayRegisterSignal(onStream: number, userLastHour: number): boolean {
  return onStream < MAX_SIGNALS_PER_STREAM && userLastHour < MAX_SIGNALS_PER_HOUR;
}

/** How two streams were seen together: in one RuneLite party, or in one instance. */
export type SignalMatch = 'party' | 'instance';
export type SignalKind = 'party' | 'inst';
export interface StreamSignal {
  kind: SignalKind;
  hash: string;
  firstMs: number;
  lastMs: number;
}
/** Two sightings this far apart (game ms) still overlap: batches come every second or so, a room change takes a few. */
export const SIGNAL_SLACK_MS = 60_000;
const SIGNAL_HASH = /^[0-9a-f]{16}$/;

/**
 * Whether two streams' signals put them together: the same party hash, else the same instance hash, seen at
 * overlapping times (within SIGNAL_SLACK_MS). A party is the stronger signal (an instance region can repeat
 * across worlds). Null: no match.
 */
export function signalMatch(mine: readonly StreamSignal[], theirs: readonly StreamSignal[], slack = SIGNAL_SLACK_MS): SignalMatch | null {
  let found: SignalMatch | null = null;
  for (const a of mine)
    for (const b of theirs) {
      if (a.kind !== b.kind || a.hash !== b.hash || !SIGNAL_HASH.test(a.hash)) continue;
      if (a.firstMs > b.lastMs + slack || b.firstMs > a.lastMs + slack) continue;
      if (a.kind === 'party') return 'party';
      found = 'instance';
    }
  return found;
}

/**
 * A live batch's co-stream signals: the last `grp` its ticks carried ([party hash, instance hash], "" none), each
 * a 16-hex hash or null. Null when no tick carried one. Read before the viewers' scrub (which drops `grp`).
 */
export function batchSignals(frames: unknown): { party: string | null; inst: string | null } | null {
  if (!Array.isArray(frames)) return null;
  let grp: unknown = undefined;
  for (const f of frames) {
    const hud = Array.isArray(f) ? f[5] : null;
    if (hud && typeof hud === 'object' && !Array.isArray(hud) && 'grp' in hud) grp = (hud as { grp: unknown }).grp;
  }
  if (!Array.isArray(grp)) return null;
  const h = (v: unknown) => (typeof v === 'string' && SIGNAL_HASH.test(v) ? v : null);
  return { party: h(grp[0]), inst: h(grp[1]) };
}

/** The group feed's cursors: `key.seq.after` joined by `~`, one per stream, at most GROUP_MAX_MEMBERS. */
export function readGroupCursors(v: string | null): Map<string, { seq: number; after: number }> {
  const out = new Map<string, { seq: number; after: number }>();
  if (!v) return out;
  for (const part of v.split('~').slice(0, GROUP_MAX_MEMBERS)) {
    const m = /^([A-Za-z0-9_-]{22})\.(\d{1,9})\.(\d{1,15})$/.exec(part);
    if (m) out.set(m[1], { seq: Number(m[2]), after: Number(m[3]) });
  }
  return out;
}

export function writeGroupCursors(c: ReadonlyMap<string, { seq: number; after: number }>): string {
  return [...c].map(([k, v]) => `${k}.${v.seq}.${v.after}`).join('~');
}

/** The header line under the title: how many play, how many stream, the delay held. */
export function groupLine(shown: readonly Pick<GroupMemberView, 'streamKey'>[], holdMs: number, kind: GroupKind): string {
  const streaming = shown.filter((m) => m.streamKey).length;
  const delay = holdMs >= 1000 ? `held to the slowest stream, ${Math.round(holdMs / 1000)} s` : 'no delay';
  const where = kind === 'raid' ? 'in the raid' : 'playing';
  return `${shown.length} ${where}, ${streaming} streaming, ${delay}`;
}
