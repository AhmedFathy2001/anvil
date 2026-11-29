/**
 * OBS clips: which moments make one, how close moments fold into one clip, and where it posts.
 *
 * The plugin only keeps a replay buffer running and saves it when told to. Everything else is
 * decided here: the member's own switches, the site's existing judgement of a moment (a drop is
 * clip-worthy only when lib/moments already kept it as a unique or as over the clan's floor), the
 * fold window, the rate cap, and the destination.
 *
 * Pure: no database. The store is lib/clipStore.
 */

import { isClanWorthy, momentSentence, type ClanScope } from '@/lib/moments';

/** The moment kinds a member can clip, as POST /api/plugin/moments names them. */
export const CLIP_KINDS = ['pet', 'drop', 'pk', 'death', 'ca', 'level', 'clog', 'diary', 'quest'] as const;
/** 'manual': the player's clip hotkey. Always clipped while Clips is on; never a tick box. */
export type ClipKind = (typeof CLIP_KINDS)[number] | 'manual';
export const isClipKind = (v: unknown): v is ClipKind => v === 'manual' || (typeof v === 'string' && (CLIP_KINDS as readonly string[]).includes(v));

export const CLIP_KIND_LABELS: Record<(typeof CLIP_KINDS)[number], string> = {
  pet: 'Pets',
  drop: 'Notable drops',
  pk: 'Player kills',
  death: 'Deaths',
  ca: 'Combat tasks',
  level: 'Levels',
  clog: 'Collection log slots',
  diary: 'Diaries',
  quest: 'Quests',
};

/** How long after the moment the plugin saves the buffer, so the reaction is in the clip too. */
export const CLIP_WAIT_MS = 3_000;
/** A moment whose clip would save within this of another clip's joins that clip. */
export const CLIP_FOLD_MS = 20_000;
/** Older than this, the replay buffer no longer holds the moment. */
export const CLIP_MAX_AGE_MS = 60_000;
/** Clips per account per window. */
export const CLIP_RATE = { limit: 6, windowMs: 10 * 60_000 } as const;
/** An upload token is good for this long after it is handed out. */
export const CLIP_TOKEN_TTL_MS = 10 * 60_000;

export interface ClipPrefs {
  /** The member's Clips switch. Off by default. */
  on: boolean;
  kinds: ClipKind[];
  /** Post to the clan's clips channel when it has one. */
  share: boolean;
  /** Plays on more than one client: each client clips its own window (OBS Source Record), never another's. */
  perWindow: boolean;
}

export const CLIP_DEFAULTS: ClipPrefs = { on: false, kinds: ['pet', 'drop', 'clog', 'ca'], share: true, perWindow: false };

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

/** Anything (stored JSON, a PATCH body, nothing) → complete ClipPrefs. */
export function normalizeClipPrefs(raw: unknown): ClipPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kinds: ClipKind[] = Array.isArray(o.kinds) ? CLIP_KINDS.filter((k) => (o.kinds as unknown[]).includes(k)) : [...CLIP_DEFAULTS.kinds];
  return {
    on: typeof o.on === 'boolean' ? o.on : CLIP_DEFAULTS.on,
    kinds,
    share: typeof o.share === 'boolean' ? o.share : CLIP_DEFAULTS.share,
    perWindow: typeof o.perWindow === 'boolean' ? o.perWindow : CLIP_DEFAULTS.perWindow,
  };
}

/**
 * The clip kind of a moment the site has just stored, or null when it doesn't make a clip.
 * 'unique' and 'loot' are both drops; loot (kept for a board's sake) also has to clear the clan's
 * own bar (lib/moments isClanWorthy), so a board-only drop under the floor is never clipped.
 */
export function clipKindOfMoment(
  row: { kind: string; tier?: string | null; itemId?: number | null; itemName?: string | null; source?: string | null; sourceKind?: string | null; quantity?: number | null; valueGp?: number | null },
  clan: ClanScope,
): ClipKind | null {
  if (row.kind === 'unique') return 'drop';
  if (row.kind === 'loot') return isClanWorthy(row, clan) ? 'drop' : null;
  return isClipKind(row.kind) && row.kind !== 'drop' && row.kind !== 'pk' && row.kind !== 'manual' ? row.kind : null;
}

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
}

/** A moment as lib/momentsStore just stored it (StoredMoment), with the scoped key it went under. */
export interface StoredForClip {
  kind: string;
  itemId: number | null;
  itemName: string | null;
  quantity: number;
  valueGp: number | null;
  source: string | null;
  sourceKind: string | null;
  tier: string | null;
  eventId: number | null;
  dedupKey?: string;
}

/** The scope suffix lib/moments classifyObservation puts on a stored key. */
const SCOPE_SUFFIX = /:(clan|w\d+|e\d+)$/;

/**
 * The clip-worthy moments of one push: each newly stored row, mapped back to the plugin's own key
 * and time through the observation key it was stored under (`sent`: observation key → what the
 * plugin sent). A moment stored on several scopes (the clan's copy and a board's) is one moment.
 */
export function clipCandidates(stored: StoredForClip[], sent: Map<string, { key: string; at: number }>, clan: ClanScope): ClipMoment[] {
  const out = new Map<string, ClipMoment>();
  for (const row of stored) {
    if (!row.dedupKey) continue;
    const from = sent.get(row.dedupKey.replace(SCOPE_SUFFIX, ''));
    if (!from) continue;
    const kind = clipKindOfMoment(row, clan);
    if (!kind) continue;
    const prior = out.get(from.key);
    // A board's copy names the board; keep it over the clan copy's null.
    if (prior) {
      if (prior.eventId == null && row.eventId != null) prior.eventId = row.eventId;
      continue;
    }
    out.set(from.key, { key: from.key, kind, text: momentSentence(row), at: from.at, eventId: row.eventId });
  }
  return [...out.values()];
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
    if ((r.kind !== 'pk' && r.kind !== 'clip') || typeof r.key !== 'string' || !r.key || r.key.length > 64) continue;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    // The clip hotkey: the player asked for this one. Captioned with what they were doing, when the
    // plugin knew: the raid they stood in, else who they were fighting.
    if (r.kind === 'clip') {
      out.push({ key: r.key, kind: 'manual', text: `clipped this${clipContext(r)}`, at, eventId: null });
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

/** A clip already held for this account (pending, posted or local), for folding and the rate cap. */
export interface RecentClip {
  id: number;
  saveAt: number;
  createdAt: number;
}

export interface ClipPlan {
  /** New clips, each anchored on its first moment's key. */
  fresh: { key: string; saveAt: number; moments: ClipMoment[] }[];
  /** Moments folded into clips already held. */
  folds: { clipId: number; moments: ClipMoment[] }[];
}

/**
 * Which of a push's moments make a clip, given the member's switches and the clips already held.
 * Moments are taken in time order: one within {@link CLIP_FOLD_MS} of a clip (held or new in this
 * push) joins it; otherwise it starts a new clip if the rate cap allows.
 */
export function planClips(candidates: ClipMoment[], recent: RecentClip[], prefs: ClipPrefs, now: number): ClipPlan {
  const plan: ClipPlan = { fresh: [], folds: [] };
  if (!prefs.on) return plan;
  const wanted = candidates
    .filter((m) => (m.kind === 'manual' || prefs.kinds.includes(m.kind)) && Number.isFinite(m.at) && m.at <= now + 5_000 && now - m.at <= CLIP_MAX_AGE_MS)
    .sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  let created = recent.filter((c) => now - c.createdAt < CLIP_RATE.windowMs).length;
  for (const m of wanted) {
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    const saveAt = m.at + CLIP_WAIT_MS;
    const near = (s: number) => Math.abs(s - saveAt) <= CLIP_FOLD_MS;
    const fresh = plan.fresh.find((c) => near(c.saveAt));
    if (fresh) {
      fresh.moments.push(m);
      continue;
    }
    const held = recent.find((c) => near(c.saveAt));
    if (held) {
      const fold = plan.folds.find((f) => f.clipId === held.id);
      if (fold) fold.moments.push(m);
      else plan.folds.push({ clipId: held.id, moments: [m] });
      continue;
    }
    if (created >= CLIP_RATE.limit) continue;
    created++;
    plan.fresh.push({ key: m.key, saveAt, moments: [m] });
  }
  return plan;
}

export type ClipDestination = { kind: 'clan'; clanId: number } | { kind: 'personal'; hookIds: number[] } | null;

/**
 * Where a clip posts: the clan's clips channel when the member shares and the clan has one, else
 * the member's own webhooks that take clips, else nowhere (the plugin keeps it).
 */
export function clipDestination(opts: { share: boolean; clanId: number | null; clanHasChannel: boolean; personalHookIds: number[] }): ClipDestination {
  if (opts.share && opts.clanId != null && opts.clanHasChannel) return { kind: 'clan', clanId: opts.clanId };
  if (opts.personalHookIds.length) return { kind: 'personal', hookIds: [...opts.personalHookIds] };
  return null;
}

const CLIP_EMOJI: Record<ClipKind, string> = {
  pet: '🐾',
  drop: '✨',
  pk: '🗡️',
  manual: '🎬',
  death: '💀',
  ca: '⚔️',
  level: '📈',
  clog: '📖',
  diary: '📜',
  quest: '🗺️',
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
