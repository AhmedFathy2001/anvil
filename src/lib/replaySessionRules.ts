/**
 * Recorded sessions, the pure half (lib/replaySession holds the database side). The plugin's
 * "Record session" switch (or "Record raids", inside ToA, ToB or CoX) sends its scene tape up every
 * 45 s as a chunk: gzipped replay JSON like a clip's (lib/clipReplay), whose first tick carries the
 * whole interface as it stood, so each chunk plays on its own. The site keeps the chunks in order and
 * joins any stretch of them back into one replay. No database here: tested in tests/replay-sessions.
 */
import type { DeathOptions } from '@/lib/studio/deaths';
import { replayEvents, type ReplayEventKind } from '@/lib/studio/events';
import { LOOT_KEEP_MIN, lootShown, type LootOptions } from '@/lib/studio/loot';
import { toaModeFor } from '@/lib/tileConditions';

/** One chunk may not be bigger than a clip's replay. 45 s of a busy raid gzips to about 100 KB. */
export const SESSION_CHUNK_MAX_BYTES = 512 * 1024;
/** The longest one session runs; chunks past it are refused. */
export const SESSION_MAX_MS = 4 * 3_600_000;
/** 4 hours at one chunk per 45 s is 320; room for shorter chunks (a restart, a raid's edge). */
export const SESSION_MAX_CHUNKS = 480;
/** No chunk for this long and the session counts as stopped (the plugin's last word can be lost). */
export const SESSION_IDLE_MS = 10 * 60_000;
/** Sessions are deleted this long after they started; clips cut from them are their own and stay. */
export const SESSION_RETENTION_MS = 90 * 86_400_000;
/** What one person's sessions may hold together; past it their oldest stopped sessions make room. */
export const SESSION_USER_MAX_BYTES = 256 * 1024 * 1024;
/** New sessions one person may start a day (two clients and a raid every few minutes stay far under). */
export const SESSIONS_PER_DAY = 60;
/** The longest stretch loaded or cut at once: the studio draws it whole. */
export const SESSION_WINDOW_MAX_MS = 5 * 60_000;
/** The longest stretch one chunk may hold (the plugin cuts every 45 s from a 60 s tape). */
export const SESSION_CHUNK_MAX_SPAN_MS = 90_000;
/** Chunks read for one window: enough to cover it at the plugin's 45 s cadence, with slack. */
export const SESSION_WINDOW_MAX_CHUNKS = Math.ceil(SESSION_WINDOW_MAX_MS / 45_000) + 3;
/** And at most this many stored (compressed) bytes read for one window. */
export const SESSION_WINDOW_MAX_BYTES = 6 << 20;
/** A cut's gzipped replay may be at most this. */
export const SESSION_CUT_MAX_BYTES = 3 * 1024 * 1024;
/** Clips cut from sessions one person may keep. */
export const SESSION_CUTS_MAX = 300;
/** Marked moments kept per chunk. */
const CHUNK_MOMENTS_MAX = 60;
/** A hit worth a mark on the session's overview (smaller ones show inside a loaded window). */
const BIG_HIT = 40;

/** What the cache says of an NPC, for whether its fall is a session moment. */
export interface NpcInfo {
  name: string | null;
  combatLevel: number;
  hitpoints: number;
}

/** An NPC this strong (combat level) or this tough (hitpoints) going down is a moment: bosses, not a raid room's crowd. */
export const NOTABLE_NPC_LEVEL = 200;
export const NOTABLE_NPC_HITPOINTS = 400;

/**
 * Chambers of Xeric's room bosses (normal and Challenge Mode use the same NPCs). The game scales them
 * to the party, so the cache gives them no combat level and 1 hitpoint and the strength test above
 * would drop them all: Vanguards, Vespula and her Abyssal portal (the kill that clears the room),
 * Tekton (and enraged), Great Olm and his claws, Deathly ranger and mage, Muttadile (small and big),
 * Vasa Nistirio, Guardians, Lizardman shamans, Ice demon and Skeletal Mystics. Their rooms' crowd
 * (scavengers, Vasa's crystals, shaman spawn, Vespula's grubs and soldiers) stays off, as ToA's
 * baboons and scarabs do. 7584, the frozen Ice demon, is left out: its bar empties as it thaws.
 */
export const COX_ROOM_BOSSES: ReadonlySet<number> = new Set([
  7525, 7526, 7527, 7528, 7529, 7530, 7531, 7532, 7533, 7540, 7541, 7542, 7543, 7544, 7545, 7550, 7551, 7552, 7553, 7554, 7555, 7559,
  7560, 7561, 7562, 7563, 7566, 7567, 7569, 7570, 7571, 7572, 7573, 7574, 7585, 7604, 7605, 7606,
]);

/**
 * Whether an NPC's fall is worth a session moment: a boss or something as strong, not the dozens of
 * monsters a raid room or a slayer task brings down a minute (those stay on the studio's Kills filter).
 * A raid room boss the cache can't measure counts (COX_ROOM_BOSSES, by NPC id); so does an NPC the
 * cache can't tell about at all (better a moment too many than a boss missed).
 */
export function notableNpc(info: NpcInfo | null | undefined, id?: number | null): boolean {
  if (id != null && COX_ROOM_BOSSES.has(id)) return true;
  if (!info) return true;
  return info.combatLevel >= NOTABLE_NPC_LEVEL || info.hitpoints >= NOTABLE_NPC_HITPOINTS;
}

export const SESSION_RAIDS = {
  toa: 'Tombs of Amascut',
  'toa-entry': 'Tombs of Amascut (Entry)',
  'toa-expert': 'Tombs of Amascut (Expert)',
  cox: 'Chambers of Xeric',
  tob: 'Theatre of Blood',
  'tob-entry': 'Theatre of Blood (Entry)',
} as const;
export type SessionRaid = keyof typeof SESSION_RAIDS;
const isRaid = (v: string): v is SessionRaid => Object.prototype.hasOwnProperty.call(SESSION_RAIDS, v);

/**
 * A session's raid after a chunk naming `next` lands. Each chunk names the raid as the plugin knows
 * it then (a ToA's level, which makes it Entry or not, is only set once the raid starts), and chunks
 * land in any order, so: a session without one takes it; Entry turns into the full raid, never back.
 */
export function sessionRaidAfter(current: string | null, next: SessionRaid | null): string | null {
  if (!next) return current;
  if (!current) return next;
  return current === `${next}-entry` ? next : current;
}

/** What a session is called in a list: its raid, else "Session". */
export const sessionName = (raid: string | null | undefined): string => (raid && isRaid(raid) ? SESSION_RAIDS[raid] : 'Session');

export interface SessionToken {
  /** When the plugin started recording (epoch ms): the session's key. */
  startMs: number;
  seq: number;
  /** The plugin's last chunk of it. */
  end: boolean;
  raid: SessionRaid | null;
}

/**
 * A session chunk's X-Replay-Token, "s<start ms>.<seq>.<end 0|1>.<raid>". A clip's token is
 * base64url, which never holds a dot, so the two never mix. Null when it isn't a session token or
 * names a time that can't be (more than a day ahead of now, or older than retention).
 */
export function parseSessionToken(token: string, now: number): SessionToken | null {
  const m = /^s(\d{12,14})\.(\d{1,4})\.([01])\.([a-z-]{0,12})$/.exec(token);
  if (!m) return null;
  const startMs = Number(m[1]);
  const seq = Number(m[2]);
  if (startMs > now + 86_400_000 || startMs < now - SESSION_RETENTION_MS) return null;
  if (seq >= SESSION_MAX_CHUNKS) return null;
  if (m[4] && !isRaid(m[4])) return null;
  return { startMs, seq, end: m[3] === '1', raid: m[4] ? (m[4] as SessionRaid) : null };
}

export const isSessionToken = (token: string): boolean => token.startsWith('s') && token.includes('.');

/** A replay as the plugin writes it (lib/clipReplay Replay, loosely typed: chunks are untrusted). */
export interface LooseReplay {
  v: number;
  frames: unknown[][];
  looks?: Record<string, unknown>;
}

/** [epoch ms, kind, label, amount]: a moment of a chunk, kept for the session's overview. */
/** Loot adds a fifth, 1 when rare (lib/studio/loot): its fourth is then its value in gp. */
export type SessionMoment = [number, ReplayEventKind, string, number | null] | [number, ReplayEventKind, string, number | null, 1];

/** [epoch ms, 'area', '', map region id or -1]: where the player stood at a chunk's first tick, and at each change. */
export type AreaMark = [number, 'area', string, number];

/** [epoch ms, 'raid', raid key, raid level]: the raid a chunk shows it was (ToA: the level its own interface showed). */
export type RaidMark = [number, 'raid', string, number];

/** ToA's own interface (the raid level and timer in the corner). */
const TOA_HUD_GROUP = 'w481';
const TOA_LEVEL = /^Level: (\d{1,3})$/;

/**
 * ToA's raid level as a chunk's recorded interface shows it ("Level: 300" in the raid's corner
 * panel): the highest shown, or null when the chunk never shows it. The plugin picks a session's raid
 * when recording starts, before the level is set, so this is what tells Entry, Normal and Expert apart.
 */
export function chunkToaLevel(frames: readonly unknown[]): number | null {
  let best: number | null = null;
  for (const f of frames) {
    const ui = Array.isArray(f) ? f[5] : null;
    const items = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>)[TOA_HUD_GROUP] : null;
    if (!Array.isArray(items)) continue;
    for (const e of items.slice(0, 200)) {
      if (!Array.isArray(e) || e[0] !== 1 || typeof e[10] !== 'string') continue;
      const m = TOA_LEVEL.exec(e[10]);
      if (m && Number(m[1]) <= 600) best = Math.max(best ?? 0, Number(m[1]));
    }
  }
  return best;
}

/** The session raid key for a ToA level: Entry below 150, Normal 150 to 299, Expert from 300. */
export function toaRaidOf(level: number): SessionRaid {
  const mode = toaModeFor(level);
  return mode === 'entry' ? 'toa-entry' : mode === 'expert' ? 'toa-expert' : 'toa';
}

/**
 * The raid a session was, from its chunks' raid marks: a ToA level any chunk showed (the highest)
 * wins over the raid the plugin named when recording began; else the one it has.
 */
export function sessionRaidOf(current: string | null, chunkMoments: readonly unknown[]): SessionRaid | null {
  let level: number | null = null;
  for (const list of chunkMoments) {
    if (!Array.isArray(list)) continue;
    for (const m of list) if (Array.isArray(m) && m[1] === 'raid' && typeof m[3] === 'number' && m[3] >= 0 && m[3] <= 600) level = Math.max(level ?? 0, m[3]);
  }
  if (level != null) return toaRaidOf(level);
  return current && isRaid(current) ? current : null;
}

export interface ChunkSummary {
  fromMs: number;
  toMs: number;
  ticks: number;
  /** The overview's moments, then the chunk's area marks, its raid mark and its version mark (kept in the same column). */
  moments: (SessionMoment | AreaMark | RaidMark | MomentsMark)[];
}

/** The map region the recording player stands in on a tick (x >> 6 << 8 | y >> 6 of their tile), or -1. */
function regionOf(f: unknown[]): number {
  const actors = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
  const me = actors.find((a) => Array.isArray(a) && a[0] === 'me') as unknown[] | undefined;
  if (!me || typeof me[2] !== 'number' || typeof me[3] !== 'number' || me[2] < 0 || me[3] < 0) return -1;
  const x = Math.floor(me[2] / 128);
  const y = Math.floor(me[3] / 128);
  return ((x >> 6) << 8) | (y >> 6);
}

/** A chunk's area marks: its first tick's region, then every tick the region changes. */
export function chunkAreas(frames: readonly unknown[]): AreaMark[] {
  const out: AreaMark[] = [];
  let last: number | null = null;
  for (const f of frames) {
    if (!Array.isArray(f) || typeof f[0] !== 'number') continue;
    const r = regionOf(f);
    if (r === last) continue;
    last = r;
    out.push([f[0], 'area', '', r]);
    if (out.length >= 40) break;
  }
  return out;
}

/** A session's area changes, oldest first, as offsets from its start (repeats across chunks joined). */
export function sessionAreas(chunkMoments: readonly unknown[], startMs: number): { at: number; region: number }[] {
  const all: { at: number; region: number }[] = [];
  for (const list of chunkMoments) {
    if (!Array.isArray(list)) continue;
    for (const m of list) if (Array.isArray(m) && m[1] === 'area' && typeof m[0] === 'number' && typeof m[3] === 'number') all.push({ at: Math.max(0, m[0] - startMs), region: m[3] });
  }
  all.sort((a, b) => a.at - b.at);
  const out: typeof all = [];
  for (const a of all) if (!out.length || out[out.length - 1].region !== a.region) out.push(a);
  return out.slice(0, 2000);
}

/** Whether a stored chunk's moments already carry its area marks (chunks stored before them don't). */
export const hasAreas = (moments: unknown): boolean => Array.isArray(moments) && moments.some((m) => Array.isArray(m) && m[1] === 'area');

/**
 * How a chunk's moments were read: 2 joins every death signal (lib/studio/deaths) and names who fell;
 * 3 keeps NPC kills only for notable NPCs (notableNpc); 4 adds the raid mark (chunkToaLevel); 5 keeps
 * Chambers of Xeric's room bosses (COX_ROOM_BOSSES) and calls only clan members clanmates, not the
 * clan channel's guests (lib/studio/deaths); 6 keeps only loot (lib/studio/loot: an NPC's drop or the
 * game's loot lines, worth LOOT_KEEP_MIN or rare, named and valued), never items the player put down.
 * 7 counts only damage as hits (never a heal, a block or a drain; poison and the like never as
 * a big hit), each splat once, named by who dealt it and on whom (lib/studio/events).
 * Stored as [fromMs, 'v', '', version] beside the moments; chunks read before it are read again.
 */
export const MOMENTS_VERSION = 7;
export type MomentsMark = [number, 'v', string, number];

/** Whether a stored chunk's moments were read by this MOMENTS_VERSION (and so carry its area marks too). */
export const momentsCurrent = (moments: unknown): boolean =>
  Array.isArray(moments) && moments.some((m) => Array.isArray(m) && m[1] === 'v' && typeof m[3] === 'number' && m[3] >= MOMENTS_VERSION);

/**
 * Checks a chunk against its session and reads what the overview needs: the span of its ticks
 * (each tick's ms a number, in order) inside the session's 4 hours, and its notable moments
 * (kills, deaths, drops, level-ups, big hits). A string says why it is refused.
 */
export function chunkSummary(r: LooseReplay, startMs: number, opts: Pick<DeathOptions, 'npcName'> & Pick<LootOptions, 'item' | 'rareName'> & { npcInfo?: (id: number) => NpcInfo | null } = {}): ChunkSummary | string {
  if (!Array.isArray(r.frames) || !r.frames.length) return 'No ticks';
  let prev = -Infinity;
  for (const f of r.frames) {
    const ms = Array.isArray(f) ? f[0] : null;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < prev) return 'Ticks out of order';
    prev = ms;
  }
  const fromMs = r.frames[0][0] as number;
  const toMs = prev;
  // A minute of slack before: the tape may hold a tick from just before the switch.
  if (fromMs < startMs - 60_000 || toMs > startMs + SESSION_MAX_MS) return 'Outside the session';
  // A chunk is cut every 45 s from a 60 s tape: one claiming a longer stretch isn't one.
  if (toMs - fromMs > SESSION_CHUNK_MAX_SPAN_MS) return 'Chunk too long';
  const moments: SessionMoment[] = [];
  // A death already showing on the first tick was marked by the chunk before.
  for (const e of replayEvents(r.frames, { npcName: opts.npcName, item: opts.item, rareName: opts.rareName, countOpening: false })) {
    const keep =
      (e.kind === 'kill' && (e.npc == null || !opts.npcInfo || notableNpc(opts.npcInfo(e.npc), e.npc))) ||
      e.kind === 'death' ||
      (e.kind === 'drop' && lootShown(e.amount, e.rare, LOOT_KEEP_MIN)) ||
      e.kind === 'level' ||
      (e.kind === 'hit' && !e.dot && (e.amount ?? 0) >= BIG_HIT);
    if (!keep) continue;
    moments.push(e.rare ? [fromMs + e.at, e.kind, e.label.slice(0, 80), e.amount ?? null, 1] : [fromMs + e.at, e.kind, e.label.slice(0, 80), e.amount ?? null]);
    if (moments.length >= CHUNK_MOMENTS_MAX) break;
  }
  const level = chunkToaLevel(r.frames);
  const raid: RaidMark[] = level == null ? [] : [[fromMs, 'raid', toaRaidOf(level), level]];
  return { fromMs, toMs, ticks: r.frames.length, moments: [...moments, ...chunkAreas(r.frames), ...raid, [fromMs, 'v', '', MOMENTS_VERSION]] };
}

/**
 * Whether chunk `seq` may still be added: inside the chunk count, and not after the plugin's last
 * (chunks travel on several threads, so one sent before the last may land after it).
 */
export function chunkAllowed(seq: number, endSeq: number | null): boolean {
  return seq >= 0 && seq < SESSION_MAX_CHUNKS && (endSeq == null || seq <= endSeq);
}

/** The window asked for, as offsets from the session's start, made whole: inside it and at most SESSION_WINDOW_MAX_MS. */
export function clampWindow(from: number, to: number, durationMs: number): { from: number; to: number } | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  const f = Math.max(0, Math.min(Math.floor(from), durationMs));
  let t = Math.max(f, Math.min(Math.floor(to), durationMs));
  if (t - f > SESSION_WINDOW_MAX_MS) t = f + SESSION_WINDOW_MAX_MS;
  return t > f ? { from: f, to: t } : null;
}

/** HUD entries that belong to their own tick only, never carried into a keyframe (chat: only its last lines, below). */
const TRANSIENT = ['xp', 'chat', 'click', 'mv', 'gfx', 'af', 'sc', 'snd', 'la'];

/** Chat lines carried into a window's first tick: what the chatbox held then (the viewer keeps as many). */
export const WINDOW_CHAT_LINES = 50;

const plainObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

const sameLook = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The ticks from `fromMs` to `toMs` (epoch ms) of a session's chunks (in seq order, only those
 * that reach the window needed) as one replay. The first tick kept carries the whole interface as it
 * stood then, built from the ticks before it, so the window plays from its first frame like a clip.
 * A tick repeated across two chunks is kept once. Two chunks may name different looks by one key
 * (the plugin's tape restarted between them): the later one's is renamed and its actors point at it.
 */
export function assembleWindow(chunks: readonly LooseReplay[], fromMs: number, toMs: number): LooseReplay | null {
  const frames: unknown[][] = [];
  const looks: Record<string, unknown> = {};
  let hud: Record<string, unknown> = {};
  // The chat lines seen before the window (each tick carries only its new ones), the last few kept.
  let chat: unknown[] = [];
  let chatAt = -Infinity;
  let last = -Infinity;
  for (const c of chunks) {
    if (!Array.isArray(c.frames)) continue;
    const rename = new Map<string, string>();
    for (const f of c.frames) {
      if (!Array.isArray(f) || typeof f[0] !== 'number') continue;
      const ms = f[0];
      const ui = plainObj(f[5]);
      if (ms < fromMs || ms <= last) {
        if (ui) hud = { ...hud, ...ui };
        // Before the window (a tick two chunks both hold adds its lines once).
        if (ms < fromMs && ms > chatAt) {
          chatAt = ms;
          if (Array.isArray(ui?.chat)) chat = [...chat, ...ui.chat].slice(-WINDOW_CHAT_LINES);
        }
        continue;
      }
      if (ms > toMs) break;
      const actors = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
      const out: unknown[] = [];
      for (const a of actors) {
        if (!Array.isArray(a) || typeof a[0] !== 'string') {
          out.push(a);
          continue;
        }
        const ref = typeof a[10] === 'string' && a[10] ? a[10] : a[0];
        const look = c.looks?.[ref];
        if (look === undefined) {
          out.push(a);
          continue;
        }
        let key = rename.get(ref) ?? ref;
        if (!rename.has(ref)) {
          if (key in looks && !sameLook(looks[key], look)) {
            let n = 1;
            while (`${ref}~s${n}` in looks) n++;
            key = `${ref}~s${n}`;
          }
          rename.set(ref, key);
          looks[key] = look;
        }
        if (key === ref) out.push(a);
        else {
          const b = [...a];
          while (b.length < 11) b.push(null);
          b[10] = key;
          out.push(b);
        }
      }
      const g = [...f];
      g[2] = out;
      if (!frames.length) {
        const state = { ...hud };
        for (const k of TRANSIENT) delete state[k];
        while (g.length < 6) g.push(null);
        g[5] = { ...state, ...(ui ?? {}) };
        // The chatbox as it stood: the lines before the window, then the first tick's own.
        if (chat.length) (g[5] as Record<string, unknown>).chat = [...chat, ...(Array.isArray(ui?.chat) ? ui.chat : [])].slice(-WINDOW_CHAT_LINES);
      }
      frames.push(g);
      last = ms;
    }
  }
  return frames.length ? { v: 1, frames, looks } : null;
}

/** A session's span for its list row and overview: from its start to its last tick, at least 0. */
export const sessionDuration = (startMs: number, lastMs: number): number => Math.max(0, lastMs - startMs);

/** Whether a session is still taking chunks: not ended by the plugin, and heard from recently. */
export const sessionLive = (endSeq: number | null, updatedAt: number, now: number): boolean => endSeq == null && now - updatedAt < SESSION_IDLE_MS;

/**
 * Which of a person's sessions go to bring them under SESSION_USER_MAX_BYTES: oldest first, never
 * the one being written. Input newest or oldest first, either: it sorts.
 */
export function sessionsToEvict(sessions: readonly { id: number; startedAt: number; bytes: number }[], keepId: number, max = SESSION_USER_MAX_BYTES): number[] {
  let total = sessions.reduce((t, s) => t + s.bytes, 0);
  const out: number[] = [];
  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    if (total <= max) break;
    if (s.id === keepId) continue;
    out.push(s.id);
    total -= s.bytes;
  }
  return out;
}

/** Two chunks' marks of one death are at most this far apart. */
const EDGE_DEATH_MS = 9_000;

const MOMENT_KINDS = new Set<string>(['hit', 'kill', 'death', 'drop', 'chat', 'level', 'xp']);

/** A death or kill's words that name no one, so the same fall read with a name elsewhere wins. */
const nameless = (label: string) => label === 'A player died' || label === 'An NPC went down';

/**
 * The overview's moments: every chunk's, oldest first, as offsets from the start, capped. A death
 * on a chunk's edge can be read by both chunks (the bar empties in one, the fall plays in the next):
 * kinds kill and death from two chunks a few seconds apart with the same words, or one nameless,
 * are one moment.
 */
export function sessionMoments(chunkMoments: readonly unknown[], startMs: number, cap = 3000): { at: number; kind: ReplayEventKind; label: string; amount: number | null; rare?: true }[] {
  type Row = { at: number; kind: ReplayEventKind; label: string; amount: number | null; rare?: true; chunk: number };
  const all: Row[] = [];
  chunkMoments.forEach((list, chunk) => {
    if (!Array.isArray(list)) return;
    for (const m of list) {
      if (!Array.isArray(m) || typeof m[0] !== 'number' || typeof m[1] !== 'string' || typeof m[2] !== 'string') continue;
      if (!MOMENT_KINDS.has(m[1])) continue;
      all.push({ at: Math.max(0, m[0] - startMs), kind: m[1] as ReplayEventKind, label: m[2], amount: typeof m[3] === 'number' ? m[3] : null, ...(m[4] === 1 ? { rare: true as const } : {}), chunk });
    }
  });
  all.sort((a, b) => a.at - b.at);
  const out: Row[] = [];
  for (const m of all) {
    if (m.kind === 'death' || m.kind === 'kill') {
      let twin: Row | null = null;
      for (let j = out.length - 1; j >= 0 && m.at - out[j].at <= EDGE_DEATH_MS; j--) {
        const o = out[j];
        if (o.kind === m.kind && o.chunk !== m.chunk && (o.label === m.label || nameless(o.label) || nameless(m.label))) {
          twin = o;
          break;
        }
      }
      if (twin) {
        if (nameless(twin.label)) twin.label = m.label;
        continue;
      }
    }
    out.push(m);
  }
  return out.slice(0, cap).map(({ at, kind, label, amount, rare }) => ({ at, kind, label, amount, ...(rare ? { rare } : {}) }));
}

/** "1 h 12 min", "14 min", "40 s": a session's length in a list. */
export function sessionLength(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/**
 * Where a chunk's tape lives in the PRIVATE clips bucket (lib/replayTape, drizzle/0357): under the
 * owner, then the plugin's own name for the session (its start, epoch ms, unique per person), then
 * its seq. Known before the session row exists, so the upload writes the bucket first and a retry of
 * the same chunk lands on the same key. Voice and clip videos use their own prefixes (`clips/`, ...).
 */
export function tapeKey(userId: number, clientKey: number, seq: number): string {
  if (![userId, clientKey, seq].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('bad tape key part');
  return `replays/${userId}/${clientKey}/${seq}.gz`;
}
