/**
 * The live layer's stats engine: kills and kill times (with splits), loot this stream, experience an
 * hour per skill, deaths, damage a second and accuracy from hitsplats, and trips, read off a stream's
 * tape. PURE: frames in, plain numbers out, so the same code runs in the browser over the ring the
 * viewer holds and on the server over the stream's older stretches (lib/liveLayer/history).
 *
 * THE DELAY RULE. Every reader takes `toMs`, the game time on screen (the delayed playhead, never the
 * newest tick held), and counts nothing after it: a number can never tell what the picture or the
 * embedded video hasn't shown yet. `fromMs` lets a page of history start counting part way into the
 * frames it was handed (the frames before are only there so a kill that began earlier has its start).
 *
 * ONLY THE STREAMER'S OWN NUMBERS. Hits count when they are the streamer's own colour on an NPC; a
 * death counts when it is theirs; loot when it dropped for them. Nothing here names, counts or keeps
 * another player.
 */

import { ownNameIn, replayDeaths, type Death } from '@/lib/studio/deaths';
import { SKILL_NAMES } from '@/lib/studio/events';
import { replayLoot, type ItemFacts } from '@/lib/studio/loot';

/** Hitsplat types (RuneLite HitsplatID) in the streamer's own colours: damage they dealt when on an NPC. */
export const MY_DAMAGE: ReadonlySet<number> = new Set([16, 18, 20, 22, 24, 43, 44, 45, 46, 47, 53, 55]);
/** The streamer's own block (a 0): a shot that missed. */
export const MY_BLOCK = 12;
/** A fight with no hit of theirs for this long (ticks) is let go: the next hit starts a new one. */
export const FIGHT_IDLE_TICKS = 100;
/** A move this far in one tick (tiles) is a teleport (or a raid's next room): a trip may end. */
export const TELEPORT_TILES = 40;
/** Health left at which a kill's splits are taken (the fraction of the bar the game draws). */
/** The fallback when the tape marks no phases for the boss (older tapes, most NPCs). */
export const SPLIT_MARKS: readonly number[] = [0.75, 0.5, 0.25];
export const SPLIT_LABELS: readonly string[] = ['To 75%', 'To 50%', 'To 25%', 'Kill'];
const MAX_FRAMES = 40_000;

export interface Kill {
  npcId: number;
  /** As the cache names it, when the caller knows it. */
  name: string | null;
  startMs: number;
  endMs: number;
  /** endMs - startMs. */
  ms: number;
  /** Game time each split mark was reached (null: not seen), then the kill: SPLIT_LABELS order. */
  splits: (number | null)[];
  /**
   * The boss's real phases, when the tape marks them (`ph`, Anvil Reel): the game time each phase from the
   * second began (null: not seen). Absent (older tapes, or a boss without phases): the HP splits are used.
   */
  phases?: (number | null)[];
}

export interface LootEntry {
  ms: number;
  label: string;
  value: number | null;
  rare: boolean;
}

/**
 * One stretch's counts. Parts add up (mergeParts): the server sends the older stretches of the stream,
 * the browser counts the ring it holds, and the totals are the two joined.
 */
export interface StatsPart {
  fromMs: number;
  toMs: number;
  kills: Kill[];
  /** The streamer's own deaths (game time). */
  deaths: number[];
  loot: LootEntry[];
  /** Experience by RuneLite skill ordinal. */
  xp: Record<number, number>;
  /** Hits of theirs that did damage, hits that missed (their 0), and the damage. */
  hits: { landed: number; missed: number; damage: number };
  /** Time spent in fights they were dealing damage in (ms), for damage a second. */
  fightMs: number;
  /** Trips that ended (a teleport or a death after at least one kill), by the game time they ended. */
  tripEnds: number[];
  /** Kills since the last trip ended, carried into the next part. */
  openTripKills: number;
  /** Their level-ups: "Ranged level 92". */
  levels: { ms: number; label: string }[];
}

export interface StatsOptions {
  /** Count from this game time on (epoch ms); default: the first frame. */
  fromMs?: number;
  /** The delayed playhead: nothing after it is read. */
  toMs: number;
  npcName?: (id: number) => string | null | undefined;
  item?: (id: number) => ItemFacts | null | undefined;
  rareName?: (name: string) => boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const msOf = (f: readonly unknown[] | undefined): number => num(f?.[0]) ?? 0;

export function emptyPart(fromMs = 0, toMs = 0): StatsPart {
  return { fromMs, toMs, kills: [], deaths: [], loot: [], xp: {}, hits: { landed: 0, missed: 0, damage: 0 }, fightMs: 0, tripEnds: [], openTripKills: 0, levels: [] };
}

/** The frames up to and including `toMs` (they are in time order). The one cut every reader makes. */
export function framesUpTo<T extends readonly unknown[]>(frames: readonly T[], toMs: number): readonly T[] {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (msOf(frames[mid]) <= toMs) lo = mid + 1;
    else hi = mid;
  }
  return lo === frames.length ? frames : frames.slice(0, lo);
}

interface Fight {
  npcId: number;
  startTick: number;
  lastTick: number;
  splits: (number | null)[];
  /** A boss whose forms the tape marks: a new NPC id is its next phase, not a new fight. */
  boss: boolean;
  phases: (number | null)[];
}

/** A phased boss's emptied bar is its kill only if no next phase shows within this many ticks (15 s). */
export const PHASE_GAP_TICKS = 25;
/** Most phases a kill keeps. */
const MAX_PHASES = 8;

/** A tick's boss phase marks (`ph`: [key, npc id, phase]), the well-formed ones. */
function phaseMarks(ui: Record<string, unknown> | null): [string, number][] {
  const out: [string, number][] = [];
  const ph = ui?.ph;
  if (!Array.isArray(ph)) return out;
  for (const e of ph.slice(0, 16)) {
    if (!Array.isArray(e) || typeof e[0] !== 'string') continue;
    const n = num(e[2]);
    if (n != null && Number.isInteger(n) && n >= 1 && n <= MAX_PHASES + 1) out.push([e[0], n]);
  }
  return out;
}

/**
 * A loot line that is the streamer's: a raid's "<name> found something special" names whoever got it,
 * so it counts only when the name is theirs (and reads without it); anyone else's is dropped.
 */
export function ownLootLabel(label: string, me: string | null): string | null {
  const m = /^(.{1,12}?) found (.+)$/.exec(label);
  if (!m) return label;
  return me && m[1].toLowerCase() === me.toLowerCase() ? m[2] : null;
}

/** Counts one stretch of tape, up to the delayed playhead. */
export function computeStatsPart(all: readonly (readonly unknown[])[], opts: StatsOptions): StatsPart {
  const frames = framesUpTo(all.slice(0, MAX_FRAMES), opts.toMs);
  const from = opts.fromMs ?? (frames.length ? msOf(frames[0]) : opts.toMs);
  const part = emptyPart(from, opts.toMs);
  if (!frames.length) return part;
  const counts = (i: number) => msOf(frames[i]) >= from;

  const fights = new Map<string, Fight>();
  /** NPCs the tape has marked a phase for: the latest phase each showed. */
  const phased = new Map<string, number>();
  /** Phased bosses whose bar emptied, by key: a kill unless a next phase comes within PHASE_GAP_TICKS. */
  const held = new Map<string, { fg: Fight; d: Death; tick: number }>();
  const commit = (fg: Fight, d: Death, at: number) => {
    if (!counts(at)) return;
    const startMs = msOf(frames[fg.startTick]);
    const endMs = msOf(frames[at]);
    tripKills++;
    const kill: Kill = { npcId: d.npcId, name: d.name ?? opts.npcName?.(d.npcId) ?? null, startMs, endMs, ms: endMs - startMs, splits: [...fg.splits, endMs] };
    if (fg.phases.some((x) => x != null)) kill.phases = [...fg.phases];
    part.kills.push(kill);
  };
  const shown = new Set<string>();
  let me: string | null = null;
  let prevPos: [number, number] | null = null;
  let tripKills = 0;
  let fightTicks = 0;
  let levels: number[] | null = null;

  // Deaths first (they join several signals); kills are the falls of NPCs the streamer was fighting.
  const deaths: Death[] = replayDeaths(frames as unknown[][], { npcName: opts.npcName, countOpening: false });
  const deathsByTick = new Map<number, Death[]>();
  for (const d of deaths) deathsByTick.set(d.tick, [...(deathsByTick.get(d.tick) ?? []), d]);

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!Array.isArray(f)) continue;
    const ui = obj(f[5]);
    me ??= ownNameIn(ui);
    const actors = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
    const npcOf = new Map<string, number>();
    const hpOf = new Map<string, number>();
    let mePos: [number, number] | null = null;
    for (const a of actors.slice(0, 400)) {
      if (!Array.isArray(a) || typeof a[0] !== 'string') continue;
      const id = num(a[1]) ?? -1;
      if (a[0] === 'me') mePos = [(num(a[2]) ?? 0) / 128, (num(a[3]) ?? 0) / 128];
      if (id >= 0) {
        npcOf.set(a[0], id);
        const ratio = num(a[8]);
        const scale = num(a[9]);
        if (ratio != null && scale != null && scale > 0 && ratio >= 0) hpOf.set(a[0], ratio / scale);
      }
    }

    // Hits: the streamer's own colour on an NPC is theirs; their block is a miss.
    const hits = Array.isArray(f[3]) ? (f[3] as unknown[]) : [];
    for (const h of hits.slice(0, 64)) {
      if (!Array.isArray(h) || typeof h[0] !== 'string' || !h[0].startsWith('n')) continue;
      const type = num(h[2]) ?? -1;
      const mine = MY_DAMAGE.has(type);
      if (!mine && type !== MY_BLOCK) continue;
      const amount = Math.max(0, num(h[1]) ?? 0);
      const id = `${h[0]}|${amount}|${type}|${num(h[3]) ?? i}`;
      if (shown.has(id)) continue;
      if (shown.size < 50_000) shown.add(id);
      if (counts(i)) {
        if (mine && amount > 0) {
          part.hits.landed++;
          part.hits.damage += amount;
        } else part.hits.missed++;
      }
      const npcId = npcOf.get(h[0]) ?? -1;
      const cur = fights.get(h[0]);
      if (!cur || i - cur.lastTick > FIGHT_IDLE_TICKS || (cur.npcId !== npcId && !cur.boss))
        fights.set(h[0], { npcId, startTick: i, lastTick: i, splits: SPLIT_MARKS.map(() => null), boss: phased.has(h[0]), phases: [] });
      else {
        cur.lastTick = i;
        cur.npcId = npcId;
      }
    }
    if (fights.size && counts(i) && i > 0) {
      // A tick in a fight: any fight with a hit of theirs in the last few ticks.
      for (const fg of fights.values()) {
        if (i - fg.lastTick <= 8) {
          fightTicks += msOf(frames[i]) - msOf(frames[i - 1]);
          break;
        }
      }
    }
    // Real phases, where the tape marks them: the first tick each phase from the second shows.
    for (const [key, n] of phaseMarks(ui)) {
      phased.set(key, n);
      // A next phase after the bar emptied: the fight goes on.
      const h = held.get(key);
      if (h && n > h.fg.phases.length + 1) {
        held.delete(key);
        fights.set(key, h.fg);
        h.fg.lastTick = i;
      }
      const fg = fights.get(key);
      if (!fg) continue;
      fg.boss = true;
      if (n >= 2 && fg.phases[n - 2] == null) {
        while (fg.phases.length < n - 1) fg.phases.push(null);
        fg.phases[n - 2] = msOf(f);
      }
    }
    // Splits: the first tick each fight's bar is drawn at or under each mark.
    for (const [key, fg] of fights) {
      const hp = hpOf.get(key);
      if (hp == null) continue;
      SPLIT_MARKS.forEach((mark, k) => {
        if (fg.splits[k] == null && hp <= mark) fg.splits[k] = msOf(f);
      });
    }

    // Kills and their own deaths on this tick.
    for (const d of deathsByTick.get(i) ?? []) {
      if (d.me) {
        if (counts(i)) part.deaths.push(msOf(f));
        if (tripKills > 0 && counts(i)) part.tripEnds.push(msOf(f));
        tripKills = 0;
        fights.clear();
        continue;
      }
      if (d.npcId < 0 || !d.key) continue;
      const fg = fights.get(d.key);
      fights.delete(d.key);
      if (!fg) continue;
      // A boss whose bar empties between phases (Verzik): its kill waits to see that no next phase follows.
      if (fg.boss) held.set(d.key, { fg, d, tick: i });
      else commit(fg, d, i);
    }
    for (const [key, h] of held)
      if (i - h.tick >= PHASE_GAP_TICKS) {
        held.delete(key);
        commit(h.fg, h.d, h.tick);
      }

    // Experience.
    if (ui && Array.isArray(ui.xp) && counts(i)) {
      const xp = ui.xp as unknown[];
      for (let k = 0; k + 1 < xp.length && k < 48; k += 2) {
        const skill = num(xp[k]);
        const amount = num(xp[k + 1]);
        if (skill == null || skill < 0 || skill > 30 || amount == null || amount <= 0) continue;
        part.xp[skill] = (part.xp[skill] ?? 0) + amount;
      }
    }

    // Level-ups: the real levels (the list's second half) going up.
    if (ui && Array.isArray(ui.lv)) {
      const lv = (ui.lv as unknown[]).slice(0, 64).map((x) => num(x) ?? 0);
      const half = lv.length >= 2 && lv.length % 2 === 0 ? lv.length / 2 : 0;
      const real = half ? lv.slice(half) : lv;
      if (levels && counts(i)) {
        for (let k = 0; k < real.length && k < levels.length; k++) {
          if (real[k] > levels[k] && real[k] <= 99 && levels[k] > 0) part.levels.push({ ms: msOf(f), label: `${SKILL_NAMES[k] ?? 'A skill'} level ${real[k]}` });
        }
      }
      levels = real;
    }

    // Trips: a teleport after at least one kill ends one.
    if (mePos && prevPos && Math.hypot(mePos[0] - prevPos[0], mePos[1] - prevPos[1]) > TELEPORT_TILES) {
      if (tripKills > 0 && counts(i)) part.tripEnds.push(msOf(f));
      tripKills = 0;
    }
    if (mePos) prevPos = mePos;
  }
  // Held to the end of what's shown: counted (a phase that follows later is counted again then, as a fight going on).
  for (const h of held.values()) commit(h.fg, h.d, h.tick);
  part.kills.sort((a, b) => a.endMs - b.endMs);
  part.fightMs = fightTicks;
  part.openTripKills = tripKills;

  // Loot: what dropped for them, and the game's own loot lines (only theirs).
  for (const l of replayLoot(frames as unknown[][], deaths, { item: opts.item, rareName: opts.rareName })) {
    if (!counts(l.tick)) continue;
    const label = ownLootLabel(l.label, me);
    if (label) part.loot.push({ ms: msOf(frames[l.tick]), label, value: l.value, rare: l.rare });
  }
  return part;
}

/** Parts joined in time order (older first): the stream's totals so far. */
export function mergeParts(parts: readonly StatsPart[]): StatsPart {
  const sorted = [...parts].sort((a, b) => a.fromMs - b.fromMs);
  const out = emptyPart(sorted[0]?.fromMs ?? 0, sorted[sorted.length - 1]?.toMs ?? 0);
  for (const p of sorted) {
    out.kills.push(...p.kills);
    out.deaths.push(...p.deaths);
    out.loot.push(...p.loot);
    for (const [k, v] of Object.entries(p.xp)) out.xp[Number(k)] = (out.xp[Number(k)] ?? 0) + v;
    out.hits.landed += p.hits.landed;
    out.hits.missed += p.hits.missed;
    out.hits.damage += p.hits.damage;
    out.fightMs += p.fightMs;
    out.tripEnds.push(...p.tripEnds);
    out.openTripKills = p.openTripKills;
    out.levels.push(...p.levels);
  }
  return out;
}

export interface SkillRate {
  skill: number;
  xp: number;
  perHour: number;
}

/** A personal best the site tracks (member_personal_bests), by the game's activity name. */
export interface TrackedPb {
  activity: string;
  ms: number;
}

export interface KillSplitRow {
  label: string;
  /** From the kill's start. */
  now: number | null;
  /** The best kill's split, for pace. */
  best: number | null;
  diff: number | null;
}

export interface LiveStats {
  kills: number;
  /** Of the NPC fought last: its kills, best and average this stream, and the last few. */
  focus: {
    npcId: number;
    name: string | null;
    kills: number;
    bestMs: number;
    averageMs: number;
    recent: number[];
    /** The streamer's tracked personal best, when the site has one. */
    pbMs: number | null;
    /** The newest kill's splits against the best kill this stream. */
    splits: KillSplitRow[];
  } | null;
  lootGp: number;
  loot: LootEntry[];
  deaths: number[];
  /** Damage a second while fighting, and the share of shots that hit (null: no shots yet). */
  dps: number | null;
  accuracy: number | null;
  trips: number;
  killsPerTrip: number | null;
  xpRates: SkillRate[];
}

/** The game's activity name for a kill ("vorkath"), the way member_personal_bests keys PBs. */
export const activityKey = (name: string | null | undefined): string => (name ?? '').replace(/<[^>]*>/g, '').trim().toLowerCase();

/**
 * The newest kill's splits against the best: by the boss's real phases when the tape marked them ("Phase 2",
 * ..., "Kill"), else by HP (SPLIT_LABELS).
 */
function splitRows(kill: Kill, best: Kill | null): KillSplitRow[] {
  if (kill.phases?.some((x) => x != null)) {
    const at = [...kill.phases, kill.endMs];
    const bestAt = best ? [...(best.phases ?? []), best.endMs] : [];
    return at.map((a, k) => {
      const last = k === at.length - 1;
      const now = a == null ? null : a - kill.startMs;
      const b = best ? (last ? best.endMs : bestAt.length - 1 > k ? bestAt[k] : null) : null;
      const bestMs = b == null || !best ? null : b - best.startMs;
      return { label: last ? 'Kill' : `Phase ${k + 2}`, now, best: bestMs, diff: now != null && bestMs != null ? now - bestMs : null };
    });
  }
  return SPLIT_LABELS.map((label, k) => {
    const at = kill.splits[k];
    const now = at == null ? null : at - kill.startMs;
    const b = best?.splits[k];
    const bestAt = b == null || !best ? null : b - best.startMs;
    return { label, now, best: bestAt, diff: now != null && bestAt != null ? now - bestAt : null };
  });
}

/**
 * The numbers the Stats tab and the overlay draw. `startMs` is when the stream began (for rates an
 * hour), `headMs` the delayed playhead.
 */
export function summarize(part: StatsPart, opts: { startMs: number; headMs: number; pbs?: readonly TrackedPb[]; recent?: number }): LiveStats {
  const last = part.kills[part.kills.length - 1] ?? null;
  let focus: LiveStats['focus'] = null;
  if (last) {
    const same = part.kills.filter((k) => k.npcId === last.npcId);
    const best = same.reduce((b, k) => (k.ms < b.ms ? k : b), same[0]);
    const pb = opts.pbs?.find((p) => p.activity === activityKey(last.name));
    focus = {
      npcId: last.npcId,
      name: last.name,
      kills: same.length,
      bestMs: best.ms,
      averageMs: Math.round(same.reduce((n, k) => n + k.ms, 0) / same.length),
      recent: same.slice(-(opts.recent ?? 8)).map((k) => k.ms),
      pbMs: pb?.ms ?? null,
      splits: splitRows(last, best),
    };
  }
  const hours = Math.max(0, opts.headMs - opts.startMs) / 3_600_000;
  const shots = part.hits.landed + part.hits.missed;
  const trips = part.tripEnds.length + (part.openTripKills > 0 ? 1 : 0);
  return {
    kills: part.kills.length,
    focus,
    lootGp: part.loot.reduce((n, l) => n + (l.value ?? 0), 0),
    loot: part.loot,
    deaths: part.deaths,
    dps: part.fightMs >= 5_000 ? part.hits.damage / (part.fightMs / 1000) : null,
    accuracy: shots >= 5 ? part.hits.landed / shots : null,
    trips,
    killsPerTrip: trips > 0 && part.kills.length ? part.kills.length / trips : null,
    xpRates: Object.entries(part.xp)
      .map(([k, xp]) => ({ skill: Number(k), xp, perHour: hours >= 1 / 60 ? xp / hours : 0 }))
      .sort((a, b) => b.xp - a.xp),
  };
}

/** The fight on screen now, for a running kill timer: the newest fight of theirs with a hit in the last few seconds. */
export function runningFight(all: readonly (readonly unknown[])[], headMs: number): { npcId: number; key: string; startMs: number; hp: number | null } | null {
  const frames = framesUpTo(all, headMs);
  if (!frames.length) return null;
  const fights = new Map<string, { npcId: number; startTick: number; lastTick: number }>();
  const dead = new Set<string>();
  const deaths = replayDeaths(frames as unknown[][], { countOpening: false });
  const deathAt = new Map<number, Death[]>();
  for (const d of deaths) deathAt.set(d.tick, [...(deathAt.get(d.tick) ?? []), d]);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const npcOf = new Map<string, number>();
    for (const a of Array.isArray(f[2]) ? (f[2] as unknown[]) : []) if (Array.isArray(a) && typeof a[0] === 'string' && (num(a[1]) ?? -1) >= 0) npcOf.set(a[0], num(a[1])!);
    for (const h of Array.isArray(f[3]) ? (f[3] as unknown[]) : []) {
      if (!Array.isArray(h) || typeof h[0] !== 'string' || !h[0].startsWith('n')) continue;
      const type = num(h[2]) ?? -1;
      if (!MY_DAMAGE.has(type) && type !== MY_BLOCK) continue;
      const cur = fights.get(h[0]);
      if (!cur || i - cur.lastTick > FIGHT_IDLE_TICKS || dead.has(h[0])) {
        dead.delete(h[0]);
        fights.set(h[0], { npcId: npcOf.get(h[0]) ?? -1, startTick: i, lastTick: i });
      } else cur.lastTick = i;
    }
    for (const d of deathAt.get(i) ?? []) if (d.key) dead.add(d.key);
  }
  const lastIdx = frames.length - 1;
  let best: { key: string; npcId: number; startTick: number; lastTick: number } | null = null;
  for (const [key, fg] of fights) if (!dead.has(key) && lastIdx - fg.lastTick <= 16 && (!best || fg.lastTick > best.lastTick)) best = { key, ...fg };
  if (!best) return null;
  let hp: number | null = null;
  for (const a of Array.isArray(frames[lastIdx][2]) ? (frames[lastIdx][2] as unknown[]) : []) {
    if (Array.isArray(a) && a[0] === best.key) {
      const r = num(a[8]);
      const s = num(a[9]);
      if (r != null && s != null && s > 0 && r >= 0) hp = r / s;
    }
  }
  return { npcId: best.npcId, key: best.key, startMs: msOf(frames[best.startTick]), hp };
}

/** "1:24", "12:05", "1:02:09". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "+0:02", "-0:04", "0:00". */
export function signedClock(ms: number): string {
  if (Math.abs(ms) < 500) return '0:00';
  return `${ms < 0 ? '-' : '+'}${clock(Math.abs(ms))}`;
}
