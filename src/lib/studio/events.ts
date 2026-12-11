/**
 * The moments worth marking on a replay's timeline, read straight off the tape (lib/clipReplay has
 * the frame layout): hits taken and dealt, kills and deaths (lib/studio/deaths), loot (lib/studio/loot:
 * an NPC's drop or the game's loot lines, never items the player puts down), chat lines, xp drops and level-ups. Pure: frames in, a sorted list out. Replays are
 * untrusted, so every field is checked and the list is capped.
 */

import { type DeathOptions, deathLabel, ownNameIn, replayDeaths } from './deaths';
import { type LootOptions, replayLoot } from './loot';

export type ReplayEventKind = 'hit' | 'kill' | 'death' | 'drop' | 'chat' | 'level' | 'xp';

export interface ReplayEvent {
  /** Replay time, ms from the first tick (the playback's clock). */
  at: number;
  tick: number;
  kind: ReplayEventKind;
  /** Short words for a tooltip or a list row. */
  label: string;
  /** For hits: the biggest splat that tick. For xp: the amount. For loot: its value in gp, when known. */
  amount?: number;
  /** For loot: a pet, raid unique, collection log item or clue scroll (a moment whatever its value). */
  rare?: boolean;
  /** For hits: only damage over time (poison, venom, burn...) that tick: never a big hit. */
  dot?: boolean;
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
  drop: 'Loot',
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

/** Hitsplat types (RuneLite HitsplatID) in the player's own colours (max hits included): what they deal, or take. */
const MY_DAMAGE: ReadonlySet<number> = new Set([16, 18, 20, 22, 24, 43, 44, 45, 46, 47, 53, 55]);
/** Damage over time: counts as damage, never as a big hit. */
const DOT_NAMES: Record<number, string> = { 0: 'Corruption', 4: 'Disease', 5: 'Venom', 65: 'Poison', 67: 'Bleed', 73: 'Doom', 74: 'Burn' };
/** No damage at all: disease blocked, a heal, a shield going up, a block's 0, a prayer drain, sanity drain and restore. */
const NO_DAMAGE: ReadonlySet<number> = new Set([3, 6, 11, 12, 13, 60, 71, 72]);

/** What a hitsplat is (its RuneLite HitsplatID): direct damage, damage over time, or no damage at all. */
export function splatKind(type: number): 'damage' | 'dot' | 'none' {
  if (NO_DAMAGE.has(type)) return 'none';
  if (type in DOT_NAMES) return 'dot';
  return 'damage';
}

const npcLabel = (id: number | undefined, name: DeathOptions['npcName']): string | null => {
  if (id == null) return null;
  const n = name?.(id);
  return n && n !== 'null' ? n.replace(/<[^>]*>/g, '').trim().slice(0, 40) || null : null;
};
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

export interface EventOptions extends DeathOptions, LootOptions {
  /** Replay time of each tick (the playback's tickTime); default: frame ms minus the first frame's. */
  times?: readonly number[];
}

/** Every marked moment of a replay, oldest first. */
export function replayEvents(frames: readonly (readonly unknown[])[], opts: EventOptions = {}): ReplayEvent[] {
  const out: ReplayEvent[] = [];
  if (!Array.isArray(frames) || !frames.length) return out;
  const t0 = num(frames[0]?.[0]) ?? 0;
  const timeOf = (i: number) => opts.times?.[i] ?? Math.max(0, (num(frames[i]?.[0]) ?? t0) - t0);
  let levels: number[] | null = null;
  /** Splats already marked (one stays on screen a tick or two): actor, amount, type, cycle shown. */
  const shown = new Set<string>();
  // Your name, for "Zezima hit 56 on Tekton": the chatbox's input line on any tick.
  let me: string | null = null;
  for (let k = 0; k < frames.length && !me && k < 20_000; k++) me = ownNameIn(obj(frames[k]?.[5]));
  const push = (e: ReplayEvent) => {
    if (out.length < MAX_EVENTS) out.push(e);
  };

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!Array.isArray(f)) continue;
    const at = timeOf(i);

    // Hits: one marker per tick, damage only (a heal, a block or a prayer drain is no hit), the
    // biggest direct splat named by who dealt it and on whom. Poison, venom and the like count
    // towards the tick but never make it a big hit. A splat still on screen next tick is not new.
    const hits = Array.isArray(f[3]) ? (f[3] as unknown[]) : [];
    let best: { amount: number; key: string; type: number } | null = null;
    let dot: { amount: number; key: string; type: number } | null = null;
    let count = 0;
    const npcOf = new Map<string, number>();
    if (Array.isArray(f[2])) for (const a of (f[2] as unknown[]).slice(0, 400)) if (Array.isArray(a) && typeof a[0] === 'string' && (num(a[1]) ?? -1) >= 0) npcOf.set(a[0], num(a[1])!);
    for (const h of hits.slice(0, 64)) {
      if (!Array.isArray(h) || typeof h[0] !== 'string') continue;
      const amount = num(h[1]) ?? 0;
      const type = num(h[2]) ?? -1;
      const kind = splatKind(type);
      if (kind === 'none') continue;
      const id = `${h[0]}|${amount}|${type}|${num(h[3]) ?? i}`;
      if (shown.has(id)) continue;
      if (shown.size < 20_000) shown.add(id);
      count++;
      if (kind === 'dot') {
        if (!dot || amount > dot.amount) dot = { amount, key: h[0], type };
      } else if (!best || amount > best.amount) best = { amount, key: h[0], type };
    }
    if (count) {
      const lead = best ?? dot!;
      const target = lead.key === 'me' ? 'you' : lead.key.startsWith('n') ? (npcLabel(npcOf.get(lead.key), opts.npcName) ?? 'an NPC') : 'a player';
      // Your own colour on someone else is your hit; on you it is damage taken (the same colour).
      const by = best && best.key !== 'me' && MY_DAMAGE.has(best.type) ? `${me ?? 'You'} hit` : best ? 'Hit' : DOT_NAMES[lead.type] ?? 'Damage';
      const words = `${by} ${lead.amount} on ${target}`;
      push({ at, tick: i, kind: 'hit', amount: lead.amount, label: count > 1 ? `${words} (${count} hits)` : words, ...(best ? {} : { dot: true }) });
    }

    const ui = obj(f[5]);
    if (!ui) continue;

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
  const deaths = replayDeaths(frames, opts);
  for (const d of deaths) out.push({ at: timeOf(d.tick), tick: d.tick, kind: d.me || d.npcId < 0 ? 'death' : 'kill', label: deathLabel(d), ...(d.me || d.npcId < 0 ? {} : { npc: d.npcId }), ...(d.key ? { actor: d.key } : {}) });
  // Loot: an NPC's drop or the game's loot lines.
  // A session chunk leaves out a fall already showing on its first tick (the chunk before marked it), but its drop may land in this one.
  const falls = opts.countOpening === false ? replayDeaths(frames, { ...opts, countOpening: true }) : deaths;
  for (const l of replayLoot(frames, falls, opts)) push({ at: timeOf(l.tick), tick: l.tick, kind: 'drop', label: l.label, ...(l.value != null ? { amount: l.value } : {}), ...(l.rare ? { rare: true } : {}) });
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
