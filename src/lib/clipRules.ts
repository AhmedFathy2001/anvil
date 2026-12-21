/**
 * OBS clips: which moments make one, how close moments fold into one clip, and where it posts.
 *
 * The plugin only keeps a replay buffer running and saves it when told to. Everything else is
 * decided here: the member's own switches (a ticked kind clips whatever the clan feed keeps), the
 * site's judgement of a drop (rare enough or over the clan's value floor, lib/moments clanDropKind),
 * the fold window, the allowance, and the destination.
 *
 * Pure: no database. The store is lib/clipStore.
 */

import { clanDropKind, DEFAULT_CLAN_SCOPE, momentFields, momentSentence, type ClanScope, type Observation } from '@/lib/moments';
import { normalizeChatChoices, type ChatChoices } from '@/lib/chatShowRules';
import { LIVE_DELAY_DEFAULT, readLiveDelay, readLiveVisibility, type LiveVisibility } from '@/lib/liveStreamRules';
import type { SupporterTierId } from '@/lib/supporterTiers';
import { normalizeHide, type HideChoice } from '@/lib/replay3d/privacy';
import { checkTitle } from '@/lib/replayTitleRules';

/** The moment kinds a member can clip, as POST /api/plugin/moments names them. */
export const CLIP_KINDS = ['pet', 'drop', 'chest', 'pk', 'death', 'ally', 'ca', 'level', 'clog', 'diary', 'quest', 'kill', 'pb', 'raid', 'lootkey'] as const;
/** 'manual': the player's clip hotkey. Always clipped while Clips is on; never a tick box. */
export type ClipKind = (typeof CLIP_KINDS)[number] | 'manual';
export const isClipKind = (v: unknown): v is ClipKind => v === 'manual' || (typeof v === 'string' && (CLIP_KINDS as readonly string[]).includes(v));

export const CLIP_KIND_LABELS: Record<(typeof CLIP_KINDS)[number], string> = {
  pet: 'Pets',
  drop: 'Notable drops',
  chest: 'Chest loot (raids, Barrows, clues)',
  pk: 'Player kills',
  ally: 'Clanmate or friend deaths',
  death: 'Deaths',
  ca: 'Combat tasks',
  level: 'Levels',
  clog: 'Collection log slots',
  diary: 'Diaries',
  quest: 'Quests',
  // Anvil Reel only (lib/pluginEventRules): the Anvil plugin never reports these.
  kill: 'Boss kills (Anvil Reel)',
  pb: 'Personal bests (Anvil Reel)',
  raid: 'Raid rooms, completions and wipes (Anvil Reel)',
  lootkey: 'Loot keys opened (Anvil Reel)',
};

/** How long after the moment the plugin saves the buffer, so the reaction is in the clip too. */
export const CLIP_WAIT_MS = 3_000;
/** A moment whose clip would save within this of another clip's joins that clip. */
export const CLIP_FOLD_MS = 20_000;
/** Older than this, the replay buffer no longer holds the moment. */
export const CLIP_MAX_AGE_MS = 60_000;
/** The allowance's window: clips older than this are neither counted nor folded into. */
export const CLIP_WINDOW_MS = 10 * 60_000;
/** One clip's worth of allowance comes back this often. */
export const CLIP_REFILL_MS = 2 * 60_000;
/** A pending clip whose upload hasn't come this long after it was ordered no longer counts. */
export const CLIP_PENDING_GRACE_MS = 2 * 60_000;
/** An upload token is good for this long after it is handed out. */
export const CLIP_TOKEN_TTL_MS = 10 * 60_000;

export interface ClipPrefs {
  /** The member's Clips switch: scene replays (the site redraws the moment from game data). On by default. */
  on: boolean;
  /** Also save a video from OBS's replay buffer. Off by default; on for anyone who had Clips on before it existed. */
  obs: boolean;
  /** Record the player's voice too. Stored only: nothing records it yet. */
  voice: boolean;
  kinds: ClipKind[];
  /** Post to the clan's clips channel when it has one. */
  share: boolean;
  /** Plays on more than one client: each client clips its own window (OBS Source Record), never another's. */
  perWindow: boolean;
  /** A scene replay's window: seconds before the moment and after it (an OBS clip keeps its own buffer). */
  before: number;
  after: number;
  /** Record session: the plugin records all play as one long replay (Start and Stop in the plugin panel flip it). Off by default. */
  session: boolean;
  /** Record raids: each ToA, ToB and CoX run records as a session on its own. Off by default. */
  raids: boolean;
  /**
   * Retired: the old "Sound in my replays" setting. Nothing reads it any more (replays and videos play as the player
   * heard it, lib/replay3d/audio); kept as stored so saved prefs round-trip unchanged, with no migration.
   */
  sound: ReplaySoundMode;
  /** Live streams (lib/liveStreamRules): who may watch, and how far behind the game they are (seconds). Read when a stream starts. */
  liveVis: LiveVisibility;
  liveDelay: number;
  /** The title each new stream starts with (Your studio, Live settings; lib/replayTitleRules): '' for none, so the default name shows. A stream's own page changes it for that one stream. */
  liveTitle: string;
  /** Also go live when I record: starting a recording starts a stream too, and stopping it ends that stream. Off by default. */
  liveWithRec: boolean;
  /** Keep a replay of every stream from its start (the live page's switch on when it opens: lib/liveKeep). Off by default. */
  liveKeep: boolean;
  /**
   * Low latency: at No delay only, Reel sends every tick and viewers play about a second behind (a
   * bigger buffer only as the link needs it). Off by default; a delay always wins (liveLowLatencyOn).
   */
  liveLowLatency: boolean;
  /** Long recordings: a session runs up to 12 hours before carrying on in the next (lib/replaySessionRules SESSION_EXTENDED_MS), not 6. Off by default. */
  longSessions: boolean;
  /** Interfaces kept from live viewers (lib/replay3d/privacy HIDE_CHOICES): taken out on the server before a batch is kept. None by default. */
  liveHide: HideChoice[];
  /** What chat shows on my live streams and in my recordings (lib/chatShowRules): only the kinds the person switched; the rest follow the defaults. */
  liveChat: ChatChoices;
  recChat: ChatChoices;
}

/** The retired "Sound in my replays" value (ClipPrefs.sound): stored, never read. */
export type ReplaySoundMode = 'full' | 'heard';
export const readReplaySoundMode = (v: unknown): ReplaySoundMode => (v === 'heard' ? 'heard' : 'full');

/** The replay window's bounds, in seconds: the plugin keeps a minute and caps what it sends at 55 s. */
export const REPLAY_BEFORE = { min: 5, max: 45 } as const;
export const REPLAY_AFTER = { min: 0, max: 10 } as const;
const secs = (v: unknown, b: { min: number; max: number }, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b.max, Math.max(b.min, Math.round(v))) : d);

/** Where a clip's scene replay ends and how far back it reaches, from the moment it shows. OBS clips save at
 * the moment + CLIP_WAIT_MS (the buffer's own timing), so their replay ends there too. */
export function replayWindow(prefs: Pick<ClipPrefs, 'before' | 'after'>, momentAt: number, obs: boolean): { saveAt: number; back: number } {
  const saveAt = obs ? momentAt + CLIP_WAIT_MS : momentAt + prefs.after * 1000;
  return { saveAt, back: saveAt - (momentAt - prefs.before * 1000) };
}

export const CLIP_DEFAULTS: ClipPrefs = { on: true, obs: false, voice: false, kinds: ['pet', 'drop', 'clog', 'ca'], share: true, perWindow: false, before: 25, after: 5, session: false, raids: false, sound: 'full', liveVis: 'public', liveDelay: LIVE_DELAY_DEFAULT, liveTitle: '', liveWithRec: false, liveKeep: false, liveLowLatency: false, longSessions: false, liveHide: [], liveChat: {}, recChat: {} };

/** The public guide for clips (/guide/clips), and its Source Record install section. */
export const CLIPS_GUIDE_HREF = '/guide/clips';
export const SOURCE_RECORD_GUIDE_HREF = '/guide/clips#install';

/**
 * Turning "I play on more than one client" ON asks first: it only works with Source Record installed
 * in OBS, and a player who skips that gets a warning and no clips from a hidden window. Turning it
 * off never asks.
 */
export const perWindowNeedsConfirm = (current: boolean, next: boolean): boolean => !current && next;

/** The words of that confirmation (settings/EmissionPanels). */
export const PER_WINDOW_CONFIRM = {
  title: 'Turn on clips for more than one client?',
  body: 'This needs the free Source Record plugin installed in OBS, by Exeldro.',
  points: [
    'Anvil adds an "Anvil clips" filter to each RuneLite capture in OBS, with its replay buffer on and recording off.',
    'Each client needs its own capture source in OBS, showing its window titled "RuneLite - <your name>". On Windows, Anvil adds the capture for you.',
    'Without Source Record, a client only clips while its window is on screen.',
  ],
  guideLabel: 'How to install Source Record',
  confirmLabel: 'Turn on',
  cancelLabel: 'Cancel',
} as const;

/**
 * Anything (stored JSON, a PATCH body, nothing) → complete ClipPrefs. Prefs stored before `obs`
 * existed meant OBS video by Clips on, so a stored `on: true` with no `obs` keeps OBS on.
 */
export function normalizeClipPrefs(raw: unknown): ClipPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kinds: ClipKind[] = Array.isArray(o.kinds) ? CLIP_KINDS.filter((k) => (o.kinds as unknown[]).includes(k)) : [...CLIP_DEFAULTS.kinds];
  return {
    // Prefs saved before `obs` existed (2026-12) stored Clips OFF by default, not by choice: they read as ON
    // (scene replays), with OBS kept only for people who had switched Clips on. Saving again stores `obs`,
    // and from then on the stored `on` is a real choice.
    on: typeof o.obs !== 'boolean' ? true : typeof o.on === 'boolean' ? o.on : CLIP_DEFAULTS.on,
    obs: typeof o.obs === 'boolean' ? o.obs : o.on === true,
    voice: typeof o.voice === 'boolean' ? o.voice : CLIP_DEFAULTS.voice,
    kinds,
    share: typeof o.share === 'boolean' ? o.share : CLIP_DEFAULTS.share,
    perWindow: typeof o.perWindow === 'boolean' ? o.perWindow : CLIP_DEFAULTS.perWindow,
    before: secs(o.before, REPLAY_BEFORE, CLIP_DEFAULTS.before),
    after: secs(o.after, REPLAY_AFTER, CLIP_DEFAULTS.after),
    session: o.session === true,
    raids: o.raids === true,
    sound: readReplaySoundMode(o.sound),
    liveVis: readLiveVisibility(o.liveVis),
    liveDelay: readLiveDelay(o.liveDelay),
    liveTitle: readLiveTitle(o.liveTitle),
    liveWithRec: o.liveWithRec === true,
    liveKeep: o.liveKeep === true,
    liveLowLatency: o.liveLowLatency === true,
    longSessions: o.longSessions === true,
    liveHide: normalizeHide(o.liveHide),
    liveChat: normalizeChatChoices(o.liveChat),
    recChat: normalizeChatChoices(o.recChat),
  };
}

/** A saved default stream title: as a stream's own title may be stored (checked, cleaned, at most TITLE_MAX); anything else is none. */
export function readLiveTitle(v: unknown): string {
  const t = checkTitle(v);
  return t.ok ? (t.title ?? '') : '';
}

/** Low latency is in force: switched on, and the stream has no delay (a delay always wins). */
export const liveLowLatencyOn = (clips: Pick<ClipPrefs, 'liveLowLatency' | 'liveDelay'>): boolean => clips.liveLowLatency && clips.liveDelay === 0;

/** One moment a clip shows, as stored on the clip and read for its caption. */
export interface ClipMoment {
  /** The moment's own key from the plugin's request. */
  key: string;
  kind: ClipKind;
  /** The feed sentence, e.g. "got Baby mole from Giant Mole". */
  text: string;
  /** Epoch ms the plugin says it happened. */
  at: number;
  eventId: number | null;
  /** The character it happened to. Clips group per person, so one clip can show two characters. */
  who?: string | null;
  /** A loot key's value, for the person's loot key floor (lib/momentsIngest). Never stored on the clip. */
  valueGp?: number;
}

/** A Reel loot key clips only at or over the person's loot key value (their notify prefs' keyMin), the drop floor of loot keys. */
export const lootKeyClips = (m: ClipMoment, keyMin: number): boolean => m.kind !== 'lootkey' || (m.valueGp != null && m.valueGp >= keyMin);

/** One observation of a push, with the plugin's own key and time for it. */
export interface ObservedForClip {
  obs: Observation;
  key: string;
  at: number;
}

/** The feed kinds a member ticks to clip, as they are (drops are judged instead). */
const TICKED_KINDS: ReadonlySet<string> = new Set(['pet', 'death', 'ca', 'level', 'clog', 'diary', 'quest']);

/**
 * The clip-worthy moments of one push, from what the member's plugin saw rather than what the clan
 * feed kept: a ticked kind clips whatever the clan's floors say (a death in a clan that hides
 * deaths, a Hard combat task under a Master floor). A drop is still judged, by the clan's scope or,
 * with no clan, the site's defaults (lib/moments clanDropKind). Captions are the feed's own sentence.
 * Whether a kind is ticked is planClips' call.
 */
export function observedClipCandidates(observed: ObservedForClip[], clan: ClanScope | null, boards?: ReadonlyMap<string, number>): ClipMoment[] {
  const out = new Map<string, ClipMoment>();
  for (const { obs, key, at } of observed) {
    if (!key || out.has(key)) continue;
    let kind: ClipKind;
    let rowKind: string = obs.kind;
    if (obs.kind === 'drop') {
      const judged = clanDropKind(obs, clan ?? DEFAULT_CLAN_SCOPE);
      if (!judged) continue;
      // A chest's loot (a raid chest, Barrows, a casket: the plugin's 'event' loot) is its own tick box, off by default.
      kind = obs.sourceKind === 'event' ? 'chest' : 'drop';
      rowKind = judged;
    } else if (TICKED_KINDS.has(obs.kind)) {
      kind = obs.kind as ClipKind;
    } else continue;
    out.set(key, { key, kind, text: momentSentence({ ...momentFields(obs), kind: rowKind }), at, eventId: boards?.get(key) ?? null });
  }
  return [...out.values()];
}

/** The scope suffix lib/moments classifyObservation puts on a stored key. */
const SCOPE_SUFFIX = /:(clan|w\d+|e\d+)$/;

/**
 * The board each clipped moment was filed on, by the plugin's key: read off the rows this push just
 * stored (`sent`: observation key → what the plugin sent), so a clip names its board and a hidden
 * board's clip stays hidden (lib/clipFeedRules).
 */
export function clipBoardsOf(stored: { eventId: number | null; dedupKey?: string }[], sent: ReadonlyMap<string, { key: string }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of stored) {
    if (row.eventId == null || !row.dedupKey) continue;
    const from = sent.get(row.dedupKey.replace(SCOPE_SUFFIX, ''));
    if (from && !out.has(from.key)) out.set(from.key, row.eventId);
  }
  return out;
}

/**
 * Player kills and clip-hotkey presses ('clip') from a push, as clip moments. Never stored as feed moments (the kills channel and PvP
 * tiles have their own paths): a `pk` report exists only so a member can clip it. `source` is the
 * victim's name.
 */
export function pkCandidates(pushed: unknown[]): ClipMoment[] {
  const out: ClipMoment[] = [];
  for (const raw of pushed) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if ((r.kind !== 'pk' && r.kind !== 'clip' && r.kind !== 'ally') || typeof r.key !== 'string' || !r.key || r.key.length > 64) continue;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    // The clip hotkey: the player asked for this one. Captioned with what they were doing, when the
    // plugin knew: the raid they stood in, else who they were fighting.
    if (r.kind === 'clip') {
      out.push({ key: r.key, kind: 'manual', text: `clipped this${clipContext(r)}`, at, eventId: null });
      continue;
    }
    // A clanmate or friend died near the player. The plugin sends no name (nothing about other players
    // leaves the client); the video shows who.
    if (r.kind === 'ally') {
      out.push({ key: r.key, kind: 'ally', text: r.sourceKind === 'friend' ? 'saw a friend die' : 'saw a clanmate die', at, eventId: null });
      continue;
    }
    const victim = typeof r.source === 'string' ? r.source.replace(/<[^>]*>/g, '').trim().slice(0, 12) : '';
    out.push({ key: r.key, kind: 'pk', text: victim ? `killed ${victim}` : 'killed a player', at, eventId: null });
  }
  return out;
}

const RAID_NAMES: Record<string, string> = { cox: 'the Chambers of Xeric', tob: 'the Theatre of Blood', toa: 'the Tombs of Amascut' };
const RAID_MODES: Record<string, string> = { entry: 'Entry', hard: 'Hard', cm: 'Challenge Mode', expert: 'Expert' };

/** " in the Theatre of Blood (Hard)" / " fighting Vorkath" / "", from a hotkey report's raid and source. */
export function clipContext(r: Record<string, unknown>): string {
  const raid = typeof r.raid === 'string' ? RAID_NAMES[r.raid.replace(/-entry$/, '')] : undefined;
  if (raid) {
    const mode = typeof r.raidMode === 'string' ? RAID_MODES[r.raidMode] : typeof r.raid === 'string' && r.raid.endsWith('-entry') ? 'Entry' : undefined;
    return ` in ${raid}${mode ? ` (${mode})` : ''}`;
  }
  const foe = typeof r.source === 'string' ? r.source.replace(/<[^>]*>/g, '').trim().slice(0, 40) : '';
  return foe ? ` fighting ${foe}` : '';
}

/** A clip already held for this person (in this clan scope), for folding and the allowance. */
export interface RecentClip {
  id: number;
  saveAt: number;
  createdAt: number;
  /** Its status (lib/clipStore). Absent reads as a real clip. */
  status?: string;
  /** Its first moment's kind, for the per-kind surge rules. */
  kind?: string;
  /** Gone from Discord (drizzle/0311): still counts toward the limit, takes no folds. */
  removed?: boolean;
}

/** Clanmate/friend deaths come in waves (a wipe): within this of a clip they join it, not the usual 20 s... */
export const ALLY_FOLD_MS = 60_000;
/** ...and one ally-death clip per this long at most, whatever the allowance. */
export const ALLY_COOLDOWN_MS = 2 * 60_000;

/** Who gets which allowance: everyone free, more for the PERSON's own Supporter tier. */
export type ClipLimitTier = 'free' | SupporterTierId;

/** A clip allowance: a bucket of `capacity` that refills one per `refillMs`, never more than `ceiling` per `windowMs`. */
export interface ClipLimits {
  capacity: number;
  ceiling: number;
  refillMs: number;
  windowMs: number;
}

/**
 * The allowance per tier (the one table to change). Paid tiers buy MORE clips, nothing else:
 * `capacity` is the burst, `ceiling` the most per {@link CLIP_WINDOW_MS}.
 */
export const CLIP_LIMITS: Record<ClipLimitTier, { capacity: number; ceiling: number; refillMs: number }> = {
  // Ceilings equal what the burst + one-per-2-minutes refill can reach in 10 minutes (no dead caps).
  free: { capacity: 5, ceiling: 9, refillMs: CLIP_REFILL_MS },
  supporter: { capacity: 8, ceiling: 12, refillMs: CLIP_REFILL_MS },
  champion: { capacity: 12, ceiling: 16, refillMs: CLIP_REFILL_MS },
  patron: { capacity: 20, ceiling: 24, refillMs: CLIP_REFILL_MS },
};

/** The top tier: nothing more to buy, so no "Supporters get more." line. */
export const CLIP_TOP_TIER: SupporterTierId = 'patron';

/** The limits for a tier; no tier (or one we don't know) is free. */
export function clipLimitsFor(tier: SupporterTierId | null | undefined): ClipLimits {
  const row = (tier && CLIP_LIMITS[tier]) || CLIP_LIMITS.free;
  return { ...row, windowMs: CLIP_WINDOW_MS };
}

/**
 * The most clips any one window can actually hold under these limits, for "Up to N clips per 10
 * minutes.": the full burst, then one per refill while the burst is still inside the window, capped
 * by the ceiling.
 */
export function clipsPerWindow(l: ClipLimits): number {
  return Math.min(l.ceiling, l.capacity + Math.ceil(l.windowMs / l.refillMs) - 1);
}

/** Whether a held clip uses up allowance: a real clip, or one ordered so recently its upload may still come. */
export function countsTowardLimit(c: { status?: string; createdAt: number }, now: number): boolean {
  if (c.status == null || c.status === 'posting' || c.status === 'posted' || c.status === 'kept' || c.status === 'local' || c.status === 'replay') return true;
  return c.status === 'pending' && now - c.createdAt < CLIP_PENDING_GRACE_MS;
}

/**
 * May one more clip start now, given the creation times of the clips that count? A token bucket
 * (full at the window's first clip, one back per refill) plus the hard ceiling per window. When not,
 * `retryInSec` is how long until it may (whole seconds, at least 1).
 */
export function clipAllowance(times: readonly number[], now: number, limits: ClipLimits): { ok: boolean; retryInSec: number } {
  const inWindow = times
    .filter((t) => Number.isFinite(t) && now - t < limits.windowMs)
    .map((t) => Math.min(t, now))
    .sort((a, b) => a - b);
  let tokens = limits.capacity;
  let last: number | null = null;
  for (const t of inWindow) {
    if (last != null) tokens = Math.min(limits.capacity, tokens + (t - last) / limits.refillMs);
    tokens -= 1;
    last = t;
  }
  if (last != null) tokens = Math.min(limits.capacity, tokens + (now - last) / limits.refillMs);
  let waitMs = tokens >= 1 ? 0 : (1 - tokens) * limits.refillMs;
  // At the ceiling: wait for enough of the oldest to leave the window.
  if (inWindow.length >= limits.ceiling) waitMs = Math.max(waitMs, inWindow[inWindow.length - limits.ceiling] + limits.windowMs - now);
  return waitMs <= 0 ? { ok: true, retryInSec: 0 } : { ok: false, retryInSec: Math.max(1, Math.ceil(waitMs / 1000)) };
}

/** Why a candidate moment got no new clip: it rides on another clip, or the allowance is spent. */
export interface ClipSkip {
  key: string;
  why: 'limit' | 'joined';
  /** 'limit' only: seconds until a clip may start again. */
  retryIn?: number;
}

export interface ClipPlan {
  /** New clips, each anchored on its first moment's key. */
  fresh: { key: string; saveAt: number; moments: ClipMoment[] }[];
  /** Moments folded into clips already held. */
  folds: { clipId: number; moments: ClipMoment[] }[];
  /** The wanted moments that started no clip, and why. */
  skips: ClipSkip[];
}

/**
 * Which of a push's moments make a clip, given the member's switches and the clips already held.
 * Moments are taken in time order: one already on a held clip (`taken`: a retried push) or within
 * {@link CLIP_FOLD_MS} of a clip (held or new in this push) joins it; otherwise it starts a new
 * clip if the allowance ({@link clipAllowance}) has room. Pending clips whose upload never came
 * still take folds but don't use allowance ({@link countsTowardLimit}).
 */
export function planClips(
  candidates: ClipMoment[],
  recent: RecentClip[],
  prefs: ClipPrefs,
  now: number,
  opts: { limits?: ClipLimits; taken?: ReadonlySet<string> } = {},
): ClipPlan {
  const plan: ClipPlan = { fresh: [], folds: [], skips: [] };
  if (!prefs.on) return plan;
  const limits = opts.limits ?? clipLimitsFor(null);
  const wanted = candidates
    .filter((m) => (m.kind === 'manual' || prefs.kinds.includes(m.kind)) && Number.isFinite(m.at) && m.at <= now + 5_000 && now - m.at <= CLIP_MAX_AGE_MS)
    .sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const counted = recent.filter((c) => countsTowardLimit(c, now)).map((c) => c.createdAt);
  for (const m of wanted) {
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    if (opts.taken?.has(m.key)) {
      plan.skips.push({ key: m.key, why: 'joined' });
      continue;
    }
    const saveAt = m.at + CLIP_WAIT_MS;
    const ally = m.kind === 'ally';
    const near = (s: number) => Math.abs(s - saveAt) <= (ally ? ALLY_FOLD_MS : CLIP_FOLD_MS);
    const fresh = plan.fresh.find((c) => near(c.saveAt));
    if (fresh) {
      fresh.moments.push(m);
      plan.skips.push({ key: m.key, why: 'joined' });
      continue;
    }
    // A clip gone from Discord (drizzle/0311) still counts toward the limit but takes no new moments.
    const held = recent.find((c) => !c.removed && near(c.saveAt));
    if (held) {
      const fold = plan.folds.find((f) => f.clipId === held.id);
      if (fold) fold.moments.push(m);
      else plan.folds.push({ clipId: held.id, moments: [m] });
      plan.skips.push({ key: m.key, why: 'joined' });
      continue;
    }
    if (ally) {
      const last = Math.max(0, ...recent.filter((c) => c.kind === 'ally' && countsTowardLimit(c, now)).map((c) => c.createdAt), ...plan.fresh.filter((c) => c.moments[0].kind === 'ally').map(() => now));
      if (now - last < ALLY_COOLDOWN_MS) {
        plan.skips.push({ key: m.key, why: 'limit', retryIn: Math.ceil((last + ALLY_COOLDOWN_MS - now) / 1000) });
        continue;
      }
    }
    const allowed = clipAllowance(counted, now, limits);
    if (!allowed.ok) {
      plan.skips.push({ key: m.key, why: 'limit', retryIn: allowed.retryInSec });
      continue;
    }
    counted.push(now);
    plan.fresh.push({ key: m.key, saveAt, moments: [m] });
  }
  return plan;
}

/**
 * How a new clip is kept. OBS off: a scene replay only ('replay', no upload token), never shown as
 * a video kept on the player's computer. OBS on: an upload token ('pending'). With somewhere to post,
 * the upload posts there; with nowhere, the site keeps the video on the player's profile (Your clips)
 * and posts it nowhere ('kept'). Only a site with no clip storage (`canKeep` false) and nowhere to post
 * leaves it 'local': no token, OBS keeps the file on the player's PC.
 */
export function newClipStatus(prefs: Pick<ClipPrefs, 'obs'>, hasDestination: boolean, canKeep = true): 'pending' | 'local' | 'replay' {
  if (!prefs.obs) return 'replay';
  return hasDestination || canKeep ? 'pending' : 'local';
}

export type ClipDestination = { kind: 'clan'; clanId: number } | { kind: 'personal'; hookIds: number[] } | null;

/**
 * Where a clip posts: the clan's clips channel when the member shares and the clan has one, else
 * the member's own webhooks that take clips, else nowhere (the site keeps it on their profile, lib/clipStore).
 */
export function clipDestination(opts: { share: boolean; clanId: number | null; clanHasChannel: boolean; personalHookIds: number[] }): ClipDestination {
  if (opts.share && opts.clanId != null && opts.clanHasChannel) return { kind: 'clan', clanId: opts.clanId };
  if (opts.personalHookIds.length) return { kind: 'personal', hookIds: [...opts.personalHookIds] };
  return null;
}

const CLIP_EMOJI: Record<ClipKind, string> = {
  pet: '🐾',
  drop: '✨',
  chest: '📦',
  pk: '🗡️',
  ally: '🪦',
  manual: '🎬',
  death: '💀',
  ca: '⚔️',
  level: '📈',
  clog: '📖',
  diary: '📜',
  quest: '🗺️',
  kill: '⚔️',
  pb: '⏱️',
  raid: '🏰',
  lootkey: '🔑',
};

/** The clip's caption lines for clipEmbed: the anchor moment first (the headline), the rest after. */
export function clipCaption(rsn: string | null, moments: ClipMoment[]): string {
  return moments
    .slice(0, 8)
    .map((m) => {
      const name = m.who || rsn;
      return `${CLIP_EMOJI[m.kind] ?? '🎬'} ${name ? `${name} ` : ''}${m.text}`.slice(0, 200);
    })
    .join('\n');
}

/** The longest label the plugin is handed for a clip. */
export const CLIP_LABEL_MAX = 80;

/** A new clip's label: its anchor moment's text as the caption reads it, without the player's name. */
export function clipLabel(moments: ClipMoment[]): string {
  const text = (moments[0]?.text ?? '').replace(/\s+/g, ' ').trim();
  return text.length > CLIP_LABEL_MAX ? `${text.slice(0, CLIP_LABEL_MAX - 1).trimEnd()}…` : text;
}

/** A stored clip's moments column → ClipMoments, junk dropped. */
export function parseClipMoments(raw: unknown): ClipMoment[] {
  if (!Array.isArray(raw)) return [];
  const out: ClipMoment[] = [];
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    if (typeof o.key !== 'string' || !isClipKind(o.kind) || typeof o.text !== 'string') continue;
    out.push({
      key: o.key,
      kind: o.kind,
      text: o.text,
      at: typeof o.at === 'number' ? o.at : 0,
      eventId: typeof o.eventId === 'number' ? o.eventId : null,
      ...(typeof o.who === 'string' ? { who: o.who.slice(0, 12) } : {}),
    });
  }
  return out;
}
