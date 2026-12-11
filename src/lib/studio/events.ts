/**
 * The moments worth marking on a replay's timeline, read straight off the tape (lib/clipReplay has
 * the frame layout): hits taken and dealt, kills and deaths (lib/studio/deaths), items landing on
 * the ground, chat lines, xp drops and level-ups. Pure: frames in, a sorted list out. Replays are
 * untrusted, so every field is checked and the list is capped.
 */

import { type DeathOptions, deathLabel, replayDeaths } from './deaths';

export type ReplayEventKind = 'hit' | 'kill' | 'death' | 'drop' | 'chat' | 'level' | 'xp';

export interface ReplayEvent {
  /** Replay time, ms from the first tick (the playback's clock). */
  at: number;
  tick: number;
  kind: ReplayEventKind;
  /** Short words for a tooltip or a list row. */
  label: string;
  /** For hits: the biggest splat that tick. For xp: the amount. */
  amount?: number;
  /** For kills: the NPC's id. */
  npc?: number;
  /** For kills and deaths: who (an actor's key), when known. */
  actor?: string;
}

export const EVENT_KINDS: readonly ReplayEventKind[] = ['kill', 'death', 'hit', 'drop', 'level', 'xp', 'chat'];

export const EVENT_LABELS: Record<ReplayEventKind, string> = {
  kill: 'Kills',
  death: 'Deaths',
  hit: 'Hits',
  drop: 'Drops',
  level: 'Level-ups',
  xp: 'Xp drops',
  chat: 'Chat',
};

/** Marker colours (site palette plus a red for damage and a teal for chat). */
export const EVENT_COLOURS: Record<ReplayEventKind, string> = {
  kill: '#ffd35c',
  death: '#e5484d',
  hit: '#c2410c',
  drop: '#a3e635',
  level: '#e0aa1e',
  xp: '#94a3b8',
  chat: '#5eead4',
};

/** RuneLite Skill ordinals (what the tape's xp and lv lists index). */
export const SKILL_NAMES = [
  'Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking',
  'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Slayer', 'Farming', 'Runecraft', 'Hunter', 'Construction', 'Sailing',
];

const MAX_EVENTS = 2000;
/** Order inside one tick: hits, then kills and deaths, then the rest as read. */
const PHASE: Record<ReplayEventKind, number> = { hit: 0, kill: 1, death: 1, drop: 2, xp: 3, level: 4, chat: 5 };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * Anvil's own chatbox lines: the plugin prints them as nameless game messages led by its tag,
 * "[Anvil] Clip posted", "[Anvil · Feed] Your trial ends in 2 days", "[Anvil Ladder] …" (the tape
 * keeps them with their colour tags stripped). They stay in the replay's chatbox, as they were on
 * screen, but are never moments.
 */
export function isAnvilLine(name: unknown, text: string): boolean {
  return (name == null || name === '') && /^\s*\[Anvil(?:[ \u00b7][^\]]*)?\]/.test(text.replace(/<[^>]*>/g, ''));
}

/** Ground items of a frame's `gi` list ([id, qty, x, y, plane] flattened) as "id@x,y" keys. */
function groundKeys(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (let i = 0; i + 4 < v.length && out.length < 500; i += 5) {
    const id = num(v[i]);
    if (id == null || id < 0) continue;
    out.push(`${id}@${num(v[i + 2]) ?? 0},${num(v[i + 3]) ?? 0}`);
  }
  return out;
}

export interface EventOptions extends DeathOptions {
  /** Replay time of each tick (the playback's tickTime); default: frame ms minus the first frame's. */
  times?: readonly number[];
}

/** Every marked moment of a replay, oldest first. */
export function replayEvents(frames: readonly (readonly unknown[])[], opts: EventOptions = {}): ReplayEvent[] {
  const out: ReplayEvent[] = [];
  if (!Array.isArray(frames) || !frames.length) return out;
  const t0 = num(frames[0]?.[0]) ?? 0;
  const timeOf = (i: number) => opts.times?.[i] ?? Math.max(0, (num(frames[i]?.[0]) ?? t0) - t0);
  let ground: Set<string> | null = null;
  let levels: number[] | null = null;
  const push = (e: ReplayEvent) => {
    if (out.length < MAX_EVENTS) out.push(e);
  };

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!Array.isArray(f)) continue;
    const at = timeOf(i);

    // Hits: one marker per tick, the biggest splat named.
    const hits = Array.isArray(f[3]) ? (f[3] as unknown[]) : [];
    let best = -1;
    let bestKey = '';
    let count = 0;
    for (const h of hits.slice(0, 64)) {
      if (!Array.isArray(h) || typeof h[0] !== 'string') continue;
      const amount = num(h[1]) ?? 0;
      count++;
      if (amount > best) {
        best = amount;
        bestKey = h[0];
      }
    }
    if (count) {
      const target = bestKey === 'me' ? 'on you' : bestKey.startsWith('n') ? 'on an NPC' : 'on a player';
      push({ at, tick: i, kind: 'hit', amount: best, label: `${count > 1 ? `${count} hits, biggest ` : 'Hit '}${best} ${target}` });
    }

    const ui = obj(f[5]);
    if (!ui) continue;

    // Drops: ground items that weren't there the tick before (the first list is the scene as found).
    if ('gi' in ui) {
      const now = new Set(groundKeys(ui.gi));
      if (ground) {
        let fresh = 0;
        for (const k of now) if (!ground.has(k)) fresh++;
        if (fresh) push({ at, tick: i, kind: 'drop', amount: fresh, label: fresh > 1 ? `${fresh} items dropped` : 'An item dropped' });
      }
      ground = now;
    }

    // Xp drops.
    if (Array.isArray(ui.xp)) {
      const xp = ui.xp as unknown[];
      let total = 0;
      const skills: string[] = [];
      for (let k = 0; k + 1 < xp.length && k < 48; k += 2) {
        const skill = num(xp[k]);
        const amount = num(xp[k + 1]);
        if (skill == null || amount == null || amount <= 0) continue;
        total += amount;
        const name = SKILL_NAMES[skill];
        if (name && !skills.includes(name)) skills.push(name);
      }
      if (total > 0) push({ at, tick: i, kind: 'xp', amount: total, label: `+${Math.round(total).toLocaleString('en-US')} xp${skills.length ? ` ${skills.slice(0, 3).join(', ')}` : ''}` });
    }

    // Level-ups: the real levels (the list's second half) going up.
    if (Array.isArray(ui.lv)) {
      const lv = (ui.lv as unknown[]).slice(0, 64).map((x) => num(x) ?? 0);
      const half = lv.length >= 2 && lv.length % 2 === 0 ? lv.length / 2 : 0;
      const real = half ? lv.slice(half) : lv;
      if (levels) {
        for (let s = 0; s < real.length && s < levels.length; s++) {
          if (real[s] > levels[s] && real[s] <= 99 && levels[s] > 0) push({ at, tick: i, kind: 'level', amount: real[s], label: `${SKILL_NAMES[s] ?? 'A skill'} level ${real[s]}` });
        }
      }
      levels = real;
    }

    // Chat: each new line (the first frame's lines are what was already there).
    if (Array.isArray(ui.chat) && i > 0) {
      for (const l of (ui.chat as unknown[]).slice(0, 20)) {
        if (!Array.isArray(l) || typeof l[2] !== 'string') continue;
        if (isAnvilLine(l[1], l[2])) continue;
        const name = typeof l[1] === 'string' && l[1] ? `${l[1].replace(/<[^>]*>/g, '').slice(0, 20)}: ` : '';
        const text = l[2].replace(/<[^>]*>|@[a-z_]+@/g, '').trim().slice(0, 80);
        if (text) push({ at, tick: i, kind: 'chat', label: `${name}${text}` });
      }
    }
  }
  // Kills and deaths (lib/studio/deaths reads them, joining every signal into one per actor).
  for (const d of replayDeaths(frames, opts)) out.push({ at: timeOf(d.tick), tick: d.tick, kind: d.me || d.npcId < 0 ? 'death' : 'kill', label: deathLabel(d), ...(d.me || d.npcId < 0 ? {} : { npc: d.npcId }), ...(d.key ? { actor: d.key } : {}) });
  return out.sort((a, b) => a.at - b.at || a.tick - b.tick || PHASE[a.kind] - PHASE[b.kind]);
}

/** The next (dir 1) or previous (dir -1) event from `ms`, among `kinds` (all when empty). */
export function nearestEvent(events: readonly ReplayEvent[], ms: number, dir: 1 | -1, kinds?: ReadonlySet<ReplayEventKind>): ReplayEvent | null {
  const pick = (e: ReplayEvent) => !kinds || kinds.size === 0 || kinds.has(e.kind);
  if (dir > 0) {
    for (const e of events) if (e.at > ms + 1 && pick(e)) return e;
    return null;
  }
  for (let i = events.length - 1; i >= 0; i--) if (events[i].at < ms - 1 && pick(events[i])) return events[i];
  return null;
}

/** How many of each kind a replay has (for the filter chips). */
export function eventCounts(events: readonly ReplayEvent[]): Record<ReplayEventKind, number> {
  const c = { hit: 0, kill: 0, death: 0, drop: 0, chat: 0, level: 0, xp: 0 };
  for (const e of events) c[e.kind]++;
  return c;
}

/**
 * A suggested highlight: the busiest stretch of `lengthMs` (kills and deaths count most, then
 * level-ups and drops, then hits by size), as an in/out pair inside the replay.
 */
export function suggestHighlight(events: readonly ReplayEvent[], duration: number, lengthMs = 8000): { inMs: number; outMs: number } | null {
  if (!events.length || duration <= 0) return null;
  const len = Math.min(lengthMs, duration);
  const weight = (e: ReplayEvent) => (e.kind === 'kill' || e.kind === 'death' ? 10 : e.kind === 'level' ? 6 : e.kind === 'drop' ? 4 : e.kind === 'hit' ? 1 + Math.min(4, (e.amount ?? 0) / 15) : 0.3);
  let bestStart = 0;
  let bestScore = -1;
  for (const e of events) {
    // Windows that put each event a third of the way in.
    const start = Math.max(0, Math.min(duration - len, e.at - len / 3));
    let score = 0;
    for (const x of events) if (x.at >= start && x.at <= start + len) score += weight(x);
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }
  return { inMs: Math.round(bestStart), outMs: Math.round(bestStart + len) };
}
