/**
 * Projectiles, hitsplats and health bars.
 *
 * Projectiles follow the client's flight: launched a little ahead of the source (64 units toward the
 * target), at 43×4 units above the ground, landing at 31×4, rising first at the slope's angle (16 →
 * about 22°) and arcing down under a constant pull chosen so it lands on the target at the last cycle.
 * The recorder keeps only the spotanim, the two tiles (or the target actor) and the flight length, so
 * heights and slope are the client's usual ones.
 *
 * Hitsplats are drawn from the cache: the hitsplat type's config (config group 32; decoder ported
 * from RuneLite's cache library HitSplatLoader, BSD-2-Clause, see THIRD_PARTY_NOTICES.md) names its
 * sprites, text colour, how long it shows and how it fades; up to four stack on an actor in the
 * client's spots (centre, above, left, right). Health bars: overlays/health.ts.
 */
import { CYCLE_MS, TICK_MS, tickAt, type Timeline } from './actors';
import { IDX, type ReplayCache } from './cache';
import { ByteBuffer } from './rs/io/ByteBuffer';
import { Container } from './rs/cache/Container';
import { GlyphFont } from './hud/font';
import { prefetchFontMetrics } from './hud/prefetch';
import { prefetchHealthBars } from './overlays/health';
import { prefetchPlayerIndicators } from './overlays/players';
import { decodeSprites, type SpriteFrame } from './hud/sprites';
import { Surface } from './hud/surface';
import { noteProblem } from './problems';

/** Config group of hitsplat types (index 2). */
export const HITSPLAT_GROUP = 32;

// ---------------------------------------------------------------------------------------------------
// Projectiles

/**
 * A recorded shot: [spotanimId, fromKey, toKey, fromTileX, fromTileY, toTileX, toTileY, cycles]; newer
 * recordings add [startCycle, endCycle, slope, startHeight, endHeight, startPos] (game cycles, against the
 * frame's own game cycle, f[6]).
 */
export type ReplayShot = [number, string | null, string | null, number, number, number, number, number, ...number[]];

export interface ShotEvent {
  id: number;
  fromKey: string | null;
  toKey: string | null;
  /** World position, 1/128 tile. */
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** ms from replay start. */
  start: number;
  end: number;
  cycles: number;
  /** A graphic played on a tile (not a projectile): stays put and plays its animation once. */
  still?: boolean;
  /** A tile graphic's height as recorded (the client's z: ground height less its offset, up negative); unset: on the ground. */
  z?: number;
  /** When the recorder saw it spawn (ms); timeShots moves `start` on to its launch. */
  spawn?: number;
  /** Where the source stood when it was fired (world, 1/128 tile): the client never moves a projectile's start. */
  launchX?: number;
  launchY?: number;
  /** Its start and end were recorded (newer recordings): timeShots leaves its timing alone. */
  timed?: boolean;
  /** Its arc as recorded (newer recordings), else PROJECTILE's. */
  arc?: { startHeight: number; endHeight: number; slope: number; startDistance: number };
}

/** A shot's recorded timing and arc (newer recordings), checked; null when not recorded or nonsense. */
export function shotTiming(s: readonly unknown[], gc: unknown, tickMs: number): { start: number; cycles: number; arc: ShotEvent['arc'] } | null {
  const n = s.slice(8, 14);
  if (n.length < 2 || typeof gc !== 'number' || !Number.isInteger(gc) || !n.every((x) => typeof x === 'number' && Number.isInteger(x))) return null;
  const [startCycle, endCycle, slope, startHeight, endHeight, startPos] = n as number[];
  const cycles = endCycle - startCycle;
  // Launched within a few ticks either side of the frame that holds it, flying at most 20 s.
  if (cycles < 1 || cycles > 1000 || Math.abs(startCycle - gc) > 300) return null;
  const ok = (v: number | undefined, hi: number) => v !== undefined && v >= 0 && v <= hi;
  const arc = n.length >= 6 && ok(slope, 255) && ok(startPos, 255) ? { slope, startDistance: startPos, startHeight: ok(startHeight, 1024) ? startHeight : PROJECTILE.startHeight, endHeight: ok(endHeight, 1024) ? endHeight : PROJECTILE.endHeight } : undefined;
  return { start: tickMs + (startCycle - gc) * CYCLE_MS, cycles, arc };
}

/**
 * Graphics played on a tile, as recorded (`gfx`: [id, x, y (world, 1/128 tile), height (the client's z),
 * cycles until it starts]), as still shots lasting `cyclesOf(id)` (its animation's length), at their height.
 */
export function buildTileGfx(frames: unknown[][], times: number[], cyclesOf: (id: number) => number): ShotEvent[] {
  const out: ShotEvent[] = [];
  frames.forEach((f, i) => {
    const ui = f[5] as { gfx?: unknown } | null | undefined;
    if (!ui || typeof ui !== 'object' || !Array.isArray(ui.gfx)) return;
    for (const g of ui.gfx.slice(0, 100)) {
      if (!Array.isArray(g) || !g.slice(0, 5).every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
      const [id, x, y, z, delay] = g as number[];
      if (id < 0) continue;
      const cycles = Math.max(1, Math.min(1000, cyclesOf(id)));
      const start = times[i] + Math.max(0, Math.min(500, delay)) * 20;
      const ev: ShotEvent = { id, fromKey: null, toKey: null, fromX: x, fromY: y, toX: x, toY: y, start, end: start + cycles * 20, cycles, still: true };
      // 0: a height the client hadn't set (drawn on the ground as before).
      if (z !== 0 && Math.abs(z) < 8192) ev.z = z;
      out.push(ev);
    }
  });
  return out;
}

export function buildShots(frames: unknown[][], times: number[]): ShotEvent[] {
  const out: ShotEvent[] = [];
  frames.forEach((f, i) => {
    const shots = f[4];
    if (!Array.isArray(shots)) return;
    for (const s of shots as ReplayShot[]) {
      if (!Array.isArray(s) || typeof s[0] !== 'number') continue;
      const rec = shotTiming(s, f[6], times[i]);
      if (rec) {
        const [fromX, fromY, toX, toY] = [s[3] * 128 + 64, s[4] * 128 + 64, s[5] * 128 + 64, s[6] * 128 + 64];
        out.push({ id: s[0], fromKey: s[1] ?? null, toKey: s[2] ?? null, fromX, fromY, toX, toY, start: rec.start, end: rec.start + rec.cycles * CYCLE_MS, cycles: rec.cycles, timed: true, ...(rec.arc ? { arc: rec.arc } : {}) });
        continue;
      }
      const cycles = Math.max(1, s[7] | 0);
      out.push({
        id: s[0],
        fromKey: s[1] ?? null,
        toKey: s[2] ?? null,
        fromX: s[3] * 128 + 64,
        fromY: s[4] * 128 + 64,
        toX: s[5] * 128 + 64,
        toY: s[6] * 128 + 64,
        start: times[i],
        end: times[i] + cycles * CYCLE_MS,
        cycles,
      });
    }
  });
  return out;
}

/** Start height (units above the ground) from which a shot is taken to fall from overhead rather than leave an actor's hands. */
export const DROPPED_FROM = 600;
const droppedFromAbove = (sh: ShotEvent): boolean => (sh.arc?.startHeight ?? 0) >= DROPPED_FROM;

/**
 * Gives a shot recorded without its source (or target) the actor standing on or next to that end's
 * tile at the tick it was fired: the one on the tile first, then one whose action started that
 * tick (the attack that fired it), then any action. Nobody there: it stays on the tile. A shot
 * `fromLoc` says a loc fired keeps its tile. Edits the shots in place.
 *
 * A shot recorded with its timing (`timed`, newer recordings) was recorded with the client's own
 * target: no target there means it flies to a tile (Olm's falling crystals and crystal bombs land on
 * the tile marked under them), so it is never given one. One that starts high overhead
 * (DROPPED_FROM) falls from the ceiling: nobody standing by its source tile threw it.
 */
export function attachShots(shots: ShotEvent[], tl: Timeline, fromLoc?: (sh: ShotEvent) => boolean): void {
  const pick = (tx: number, ty: number, i: number, other: string | null): string | null => {
    let best: string | null = null;
    let bestScore = Infinity;
    for (const tr of tl.tracks.values()) {
      if (tr.key === other) continue;
      const s = tr.samples[i];
      if (!s) continue;
      const d = Math.max(Math.abs((s.x >> 7) - tx), Math.abs((s.y >> 7) - ty));
      if (d > 1) continue;
      const fresh = s.anim >= 0 && s.animStart > tl.times[i] - CYCLE_MS * 30;
      const score = d * 4 - (fresh ? 2 : 0) - (s.anim >= 0 ? 1 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = tr.key;
      }
    }
    return best;
  };
  for (const sh of shots) {
    const i = tickAt(tl.times, sh.start);
    if (!sh.fromKey && !fromLoc?.(sh) && !droppedFromAbove(sh)) sh.fromKey = pick(sh.fromX >> 7, sh.fromY >> 7, i, sh.toKey);
    if (!sh.toKey && !sh.timed) sh.toKey = pick(sh.toX >> 7, sh.toY >> 7, i, sh.fromKey);
  }
}

/**
 * How long after the attack a projectile leaves (cycles). The client holds every projectile until a
 * start cycle the server picks, so an arrow leaves as the bow is released (about 31 to 46 cycles into
 * the bow's attack), not as the draw starts; the recorder keeps only its flight. 41 is the delay a
 * player's arrows and bolts are usually given.
 */
export const SHOT_DELAY_CYCLES = 41;
/** How long before a shot spawned its source's animation may have started and still be the attack that fired it. */
const ATTACK_WINDOW_MS = 2 * TICK_MS;

/**
 * Times each projectile's flight. The recorder sees one when it spawns, which is the tick its
 * attack starts (or the next), and the client launches it SHOT_DELAY_CYCLES after the attack:
 * after the source's animation started when that was within ATTACK_WINDOW_MS, else after the
 * spawn. Also fixes where it leaves from: where its source stood when it spawned (the client never
 * moves a projectile's start with its source). Edits in place; running it twice changes nothing.
 */
export function timeShots(shots: ShotEvent[], tl: Timeline): void {
  for (const sh of shots) {
    if (sh.still || sh.spawn !== undefined) continue;
    if (sh.timed) {
      // Recorded: launched when the client launched it, from where its source stood then.
      const s = sh.fromKey ? tl.tracks.get(sh.fromKey)?.samples[tickAt(tl.times, sh.start)] : undefined;
      sh.spawn = sh.start;
      if (s) [sh.launchX, sh.launchY] = [s.x, s.y];
      continue;
    }
    const spawn = sh.start;
    const flight = sh.end - sh.start;
    const tr = sh.fromKey ? tl.tracks.get(sh.fromKey) : undefined;
    const s = tr?.samples[tickAt(tl.times, spawn)];
    const attack = s && s.anim >= 0 && s.animStart <= spawn && s.animStart > spawn - ATTACK_WINDOW_MS ? s.animStart : spawn;
    const launch = Math.max(spawn, attack + SHOT_DELAY_CYCLES * CYCLE_MS);
    sh.spawn = spawn;
    sh.start = launch;
    sh.end = launch + flight;
    if (s) {
      sh.launchX = s.x;
      sh.launchY = s.y;
    }
  }
}

export const PROJECTILE = { startHeight: 43 * 4, endHeight: 31 * 4, slope: 16, startDistance: 64 } as const;

/** Client angle units (2048 a turn) per radian. */
const ANGLE = 2048 / (2 * Math.PI);

export interface ProjectilePoint {
  /** World position, 1/128 tile. */
  x: number;
  y: number;
  /** Height above the source's ground, units (up is positive). */
  h: number;
  /** Client angle units: yaw 0 south, 512 west; pitch up is positive (the client's own pitch, y down, is its negative). */
  yaw: number;
  pitch: number;
}

/**
 * Where a projectile is `c` cycles into its flight of `cycles`. Heights are relative: `groundFrom`
 * and `groundTo` are the ground heights (units, up positive) under the two ends.
 */
export function projectileAt(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  groundFrom: number,
  groundTo: number,
  cycles: number,
  c: number,
  p: { startHeight: number; endHeight: number; slope: number; startDistance: number } = PROJECTILE,
): ProjectilePoint {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const d = Math.hypot(dx, dy);
  const x0 = d > 0 ? fromX + (dx * p.startDistance) / d : fromX;
  const y0 = d > 0 ? fromY + (dy * p.startDistance) / d : fromY;
  const z0 = groundFrom + p.startHeight;
  const z1 = groundTo + p.endHeight;
  const T = Math.max(1, cycles);
  const t = Math.min(T, Math.max(0, c));
  const vx = (toX - x0) / T;
  const vy = (toY - y0) / T;
  const speed = Math.hypot(vx, vy);
  const vz = speed * Math.tan(p.slope * 0.02454369);
  const a = (2 * (z1 - z0 - vz * T)) / (T * T);
  const vzNow = vz + a * t;
  return {
    x: x0 + vx * t,
    y: y0 + vy * t,
    h: z0 + vz * t + 0.5 * a * t * t,
    yaw: (Math.atan2(vx, vy) * ANGLE + 1024 + 2048) % 2048,
    pitch: Math.atan2(vzNow, speed) * ANGLE,
  };
}

/**
 * The turn (radians, three.js Euler order YXZ, scene axes x east, y up, z south) that lays a
 * projectile's model along its flight, as the client does: the model is pitched first, nose up
 * while it climbs (the client's pitch, y down, is the negative of `pitch` here), then turned to its
 * heading like an actor (0 south, 512 west).
 */
export function shotEuler(pt: Pick<ProjectilePoint, 'yaw' | 'pitch'>): { x: number; y: number } {
  return { x: (-pt.pitch / 2048) * Math.PI * 2, y: (-pt.yaw / 2048) * Math.PI * 2 };
}

// ---------------------------------------------------------------------------------------------------
// Hits

/** A recorded hit: [actorKey, amount, hitsplatType]; newer recordings add [cycle shown, cycle gone] (game cycles; the frame's own is f[6]). */
export type ReplayHit = [string, number, number, ...number[]];

export interface HitEvent {
  key: string;
  amount: number;
  type: number;
  start: number;
  /** When it goes (ms): its type's display time after it shows, or sooner when a later hit takes its slot. */
  end: number;
  /** Which of the client's four spots it takes (0 centre, 1 above, 2 left, 3 right). */
  slot: number;
}

/** What a full actor does with one more hit, by its type's opcode 12 (HitSplatDefinition.useDamage). */
export type HitReplace = (type: number) => number;

/**
 * Every hit, in its tick, slotted as the client's Actor.addHitSplat slots it. Four slots per actor,
 * each busy until its splat's end (its type's display time, `showMs`, ms or per type; the client's
 * default is 70 cycles). With every slot free the client starts over at slot 0; otherwise it goes
 * round from the slot after the last one it used, taking the first free one. With none free, the
 * type's opcode 12 (`replace`) says: -1 (default) drop the hit, 0 take the slot that ends soonest, 1
 * take the slot with the smallest amount unless that is not below this one's.
 */
export function buildHits(frames: unknown[][], times: number[], showMs: number | ((type: number) => number) = 70 * CYCLE_MS, replace: HitReplace = () => -1): HitEvent[] {
  const out: HitEvent[] = [];
  const actors = new Map<string, { ends: number[]; hits: (HitEvent | null)[]; next: number }>();
  const shown = typeof showMs === 'number' ? () => showMs : showMs;
  frames.forEach((f, i) => {
    const hits = f[3];
    if (!Array.isArray(hits)) return;
    for (const h of hits as ReplayHit[]) {
      if (!Array.isArray(h) || typeof h[0] !== 'string') continue;
      const type = h[2] | 0;
      const amount = h[1] | 0;
      const show = shown(type);
      const t = hitStart(h, f[6], times[i], show);
      let a = actors.get(h[0]);
      if (!a) actors.set(h[0], (a = { ends: [-Infinity, -Infinity, -Infinity, -Infinity], hits: [null, null, null, null], next: 0 }));
      let slot = -1;
      if (a.ends.every((e) => e > t)) {
        const mode = replace(type);
        if (mode === 0) slot = a.ends.indexOf(Math.min(...a.ends));
        else if (mode === 1) {
          const amounts = a.hits.map((x) => x?.amount ?? 0);
          const least = Math.min(...amounts);
          if (least < amount) slot = amounts.indexOf(least);
        }
      } else {
        if (a.ends.every((e) => e <= t)) a.next = 0;
        for (let k = 0; k < 4 && slot < 0; k++) {
          const s = a.next;
          a.next = (a.next + 1) % 4;
          if (a.ends[s] <= t) slot = s;
        }
      }
      if (slot < 0) continue;
      // A splat still showing in the slot it takes goes now.
      const old = a.hits[slot];
      if (old && old.end > t) old.end = t;
      const e: HitEvent = { key: h[0], amount, type, start: t, end: t + show, slot };
      a.ends[slot] = e.end;
      a.hits[slot] = e;
      out.push(e);
    }
  });
  return out;
}

/**
 * When a hit shows (ms): newer recordings say which cycle it goes (and was applied on), and it shows
 * for its type's display time before that (`showMs`), never before it was applied; else its tick's time.
 */
export function hitStart(h: readonly unknown[], gc: unknown, tickMs: number, showMs: number): number {
  const [shown, gone] = [h[3], h[4]];
  if (typeof gc !== 'number' || typeof shown !== 'number' || typeof gone !== 'number' || ![gc, shown, gone].every(Number.isInteger)) return tickMs;
  if (gone <= shown || gone - shown > 1000 || Math.abs(shown - gc) > 300) return tickMs;
  return tickMs + (Math.max(shown, gone - Math.round(showMs / CYCLE_MS)) - gc) * CYCLE_MS;
}

/**
 * Where the client puts a hitsplat about its point (half the actor's height, plus its slot's offset):
 * every sprite's top SPLAT_TOP rows above it, the number's baseline SPLAT_BASELINE rows below that top
 * (then the type's text offset). Read from the client's own hitsplat drawing, not guessed.
 */
export const SPLAT_TOP = 12;
export const SPLAT_BASELINE = 15;

/** The client's spot offsets (screen pixels, before scaling) for hitsplat slots 0-3. */
export const HITSPLAT_SLOTS: readonly [number, number][] = [
  [0, 0],
  [0, -20],
  [-15, -10],
  [15, -10],
];

// ---------------------------------------------------------------------------------------------------
// Hitsplat types (config group 32)

export interface HitsplatType {
  font: number;
  textColour: number;
  icon: number;
  left: number;
  middle: number;
  right: number;
  scrollX: number;
  scrollY: number;
  format: string;
  displayCycles: number;
  fadeStart: number;
  /** Opcode 12: what a full actor does with this hit (-1 drop it, 0 replace the soonest gone, 1 replace the smallest). */
  replace: number;
  textOffsetY: number;
  /** Varbit-chosen variants (the last entry is the default) or null. */
  multi: number[] | null;
}

/**
 * Decodes a hitsplat type. Port of RuneLite cache's HitSplatLoader, Copyright (c) 2020, Hexagon
 * <hexagon@fking.work>, BSD-2-Clause (licence text in THIRD_PARTY_NOTICES.md).
 */
export function decodeHitsplat(data: Int8Array): HitsplatType {
  const d: HitsplatType = {
    font: -1,
    textColour: 0xffffff,
    icon: -1,
    left: -1,
    middle: -1,
    right: -1,
    scrollX: 0,
    scrollY: 0,
    format: '',
    displayCycles: 70,
    fadeStart: -1,
    replace: -1,
    textOffsetY: 0,
    multi: null,
  };
  const b = new ByteBuffer(data);
  while (b.remaining > 0) {
    const op = b.readUnsignedByte();
    if (op === 0) break;
    else if (op === 1) d.font = b.readBigSmart();
    else if (op === 2) d.textColour = b.readMedium() & 0xffffff;
    else if (op === 3) d.icon = b.readBigSmart();
    else if (op === 4) d.left = b.readBigSmart();
    else if (op === 5) d.middle = b.readBigSmart();
    else if (op === 6) d.right = b.readBigSmart();
    else if (op === 7) d.scrollX = b.readShort();
    else if (op === 8) {
      b.readByte();
      d.format = b.readString();
    } else if (op === 9) d.displayCycles = b.readUnsignedShort();
    else if (op === 10) d.scrollY = b.readShort();
    else if (op === 11) d.fadeStart = 0;
    else if (op === 12) d.replace = b.readUnsignedByte();
    else if (op === 13) d.textOffsetY = b.readShort();
    else if (op === 14) d.fadeStart = b.readUnsignedShort();
    else if (op === 17 || op === 18) {
      b.readUnsignedShort();
      b.readUnsignedShort();
      let id = -1;
      if (op === 18) {
        id = b.readUnsignedShort();
        if (id === 0xffff) id = -1;
      }
      const len = b.readUnsignedByte();
      const multi: number[] = [];
      for (let i = 0; i <= len; i++) {
        const v = b.readUnsignedShort();
        multi.push(v === 0xffff ? -1 : v);
      }
      multi.push(id);
      d.multi = multi;
    } else break;
  }
  return d;
}

/** The text a hitsplat shows for an amount ("%1" is the amount). */
export function hitsplatText(t: HitsplatType, amount: number): string {
  return t.format.split('%1').join(String(amount));
}

/** Opacity of a hitsplat `c` cycles in (0 when gone). */
export function hitsplatAlpha(t: HitsplatType, c: number): number {
  if (c < 0 || c >= t.displayCycles) return 0;
  if (t.fadeStart < 0 || c < t.fadeStart) return 1;
  const span = t.displayCycles - t.fadeStart;
  return span > 0 ? Math.max(0, 1 - (c - t.fadeStart) / span) : 0;
}

// ---------------------------------------------------------------------------------------------------
// Drawing (browser only)

/** Font hitsplats without their own use (the client's plain 11). */
const HITSPLAT_FONT = 494;

/** Hitsplat types and their sprites and fonts, read from the cache (prefetchHitsplats first). */
export class HitsplatArt {
  private readonly types = new Map<number, HitsplatType | null>();
  private readonly bases = new Map<number, HitsplatType | null>();
  private readonly groups = new Map<number, SpriteFrame[] | null>();
  private readonly fonts = new Map<number, GlyphFont | null>();
  private readonly splats = new Map<string, HTMLCanvasElement | null>();

  constructor(private readonly cache: ReplayCache) {}

  type(id: number, depth = 0): HitsplatType | null {
    if (this.types.has(id)) return this.types.get(id) ?? null;
    let t: HitsplatType | null = null;
    try {
      const file = this.cache.configArchive(HITSPLAT_GROUP).getFile(id);
      if (file) t = decodeHitsplat(file.data);
      if (t?.multi && depth < 2) {
        // The variant the setting picks isn't recorded: the type's own default (the list's last entry), as
        // the client falls back to it, else the first variant there is.
        const pick = (t.multi[t.multi.length - 1] ?? -1) >= 0 ? t.multi[t.multi.length - 1] : (t.multi.find((v) => v >= 0) ?? -1);
        t = pick >= 0 ? this.type(pick, depth + 1) : t;
      }
    } catch {
      // Not fetched yet (read too soon): not kept, so it is looked up again once it has come.
      return null;
    }
    this.types.set(id, t);
    return t;
  }

  /** A type as sent, before its varbit picks a variant: Actor.addHitSplat times and slots a hit by it. */
  baseType(id: number): HitsplatType | null {
    if (!this.bases.has(id)) {
      let t: HitsplatType | null = null;
      try {
        const file = this.cache.configArchive(HITSPLAT_GROUP).getFile(id);
        if (file) t = decodeHitsplat(file.data);
      } catch {
        t = null;
      }
      this.bases.set(id, t);
    }
    return this.bases.get(id) ?? null;
  }

  /** A sprite group, decoded with its alpha plane (hud/sprites.ts): the anti-aliased rims stay soft, not speckled. */
  private frames(id: number): SpriteFrame[] | null {
    if (id < 0) return null;
    if (!this.groups.has(id)) {
      // Not fetched yet: asked again later rather than kept as missing.
      if (!this.cache.store.has(IDX.SPRITES, id)) return null;
      let out: SpriteFrame[] | null = null;
      try {
        if (this.cache.store.holds(IDX.SPRITES, id)) out = decodeSprites(Container.decode(new ByteBuffer(this.cache.store.read(IDX.SPRITES, id))).data);
      } catch {
        out = null;
      }
      this.groups.set(id, out);
    }
    return this.groups.get(id) ?? null;
  }

  sprite(id: number): SpriteFrame | null {
    return this.frames(id)?.[0] ?? null;
  }

  font(id: number): GlyphFont | null {
    const fid = id >= 0 ? id : HITSPLAT_FONT;
    if (!this.fonts.has(fid)) {
      const f = this.frames(fid);
      if (!f && !this.cache.store.has(IDX.SPRITES, fid)) return null;
      this.fonts.set(fid, f && f.length >= 256 ? new GlyphFont(f, this.cache.fontMetrics(fid)) : null);
    }
    return this.fonts.get(fid) ?? null;
  }

  /**
   * One hitsplat (sprites and number) drawn at the game's own size, pixel for pixel, as the client
   * lays it out: icon, left cap, the middle tiled under the text, right cap, on one line. The client
   * draws every sprite with its canvas top at the same row (SPLAT_TOP above the splat's point) and the
   * number's baseline SPLAT_BASELINE below that row, moved by the type's text offset; the canvas made
   * here starts at that row. Null when the type has no sprites (the caller draws a plain disc).
   */
  splat(t: HitsplatType, text: string): HTMLCanvasElement | null {
    const key = `${t.icon},${t.left},${t.middle},${t.right},${t.font},${t.textColour},${t.textOffsetY},${text}`;
    if (this.splats.has(key)) return this.splats.get(key) ?? null;
    const icon = this.sprite(t.icon);
    const left = this.sprite(t.left);
    const mid = this.sprite(t.middle);
    const right = this.sprite(t.right);
    let out: HTMLCanvasElement | null = null;
    if (icon || left || mid || right) {
      const font = this.font(t.font);
      const tw = font ? font.width(text) : text.length * 6;
      const fw = (f: SpriteFrame | null) => (f ? f.canvasWidth : 0);
      const midW = mid ? Math.max(tw, fw(mid)) : 0;
      const width = fw(icon) + fw(left) + midW + fw(right);
      const baseline = SPLAT_BASELINE + t.textOffsetY;
      const height = Math.max(...[icon, left, mid, right].map((f) => (f ? f.canvasHeight : 0)), font ? baseline + font.maxDescent + 1 : 0);
      const sf = new Surface(width, height);
      let x = 0;
      const put = (f: SpriteFrame | null) => {
        if (!f) return;
        sf.sprite(f, x, 0);
        x += f.canvasWidth;
      };
      put(icon);
      put(left);
      const textX = mid ? x + ((midW - tw) >> 1) : icon && !left && !right ? (width - tw) >> 1 : x;
      if (mid) {
        for (let px = 0; px < midW; px += mid.canvasWidth) sf.sprite(mid, x + Math.min(px, midW - mid.canvasWidth), 0);
        x += midW;
      }
      put(right);
      if (font && text) {
        // Across: the number centred on the splat's visible pixels (its sprites' canvases carry empty
        // columns). Down: on the client's baseline (centring it on the sprite put it a row or two low).
        const at = (mid ? [x - fw(right) - midW, midW] : [0, width]) as [number, number];
        const box = opaqueBox(sf, at[0], at[0] + at[1]);
        const probe = new Surface(tw + 2, font.ascent + 6);
        font.draw(probe, text, 0, font.ascent, t.textColour);
        const tb = opaqueBox(probe, 0, probe.width);
        const tx = box && tb ? Math.round((box.x0 + box.x1) / 2 - (tb.x0 + tb.x1) / 2) : textX;
        font.draw(sf, text, tx, baseline, t.textColour);
      }
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      c.getContext('2d')?.putImageData(new ImageData(sf.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
      out = c;
    }
    // Not kept when it couldn't be made: its sprites may still be on the way.
    if (out) this.splats.set(key, out);
    return out;
  }

  /** Frame `index` of a sprite group as a canvas (overhead icons), or null. */
  frame(group: number, index: number): HTMLCanvasElement | null {
    const key = `f${group},${index}`;
    if (this.splats.has(key)) return this.splats.get(key) ?? null;
    const f = index >= 0 ? this.frames(group)?.[index] : undefined;
    let out: HTMLCanvasElement | null = null;
    if (f) {
      const sf = new Surface(f.canvasWidth, f.canvasHeight);
      sf.sprite(f, 0, 0);
      out = toCanvas(sf);
    }
    this.splats.set(key, out);
    return out;
  }

  /** A line of text in a cache font, in one colour with the client's black shadow (overhead text). */
  /** `plain`: without the black shadow one pixel down-right (an outlined line, or Background NONE). */
  text(fontId: number, text: string, colour: number, plain = false): HTMLCanvasElement | null {
    const key = `t${fontId},${colour},${plain ? 1 : 0},${text}`;
    if (this.splats.has(key)) return this.splats.get(key) ?? null;
    const font = this.font(fontId);
    let out: HTMLCanvasElement | null = null;
    if (font && text) {
      // Plugins and the game put markup in overhead text (<col=...>): drawn as the client draws it.
      const sf = new Surface(Math.max(1, font.taggedWidth(text) + 1), font.ascent + 4);
      font.drawTagged(sf, text, 0, font.ascent, colour, plain ? -1 : 0x000000);
      out = toCanvas(sf);
    }
    this.splats.set(key, out);
    return out;
  }
}

/** The bounding box of a surface's drawn pixels between columns x0 and x1 (inclusive bounds), or null. */
function opaqueBox(sf: Surface, x0: number, x1: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let b: { x0: number; y0: number; x1: number; y1: number } | null = null;
  for (let y = 0; y < sf.height; y++)
    for (let x = Math.max(0, x0); x < Math.min(sf.width, x1); x++) {
      if (!sf.data[(y * sf.width + x) * 4 + 3]) continue;
      if (!b) b = { x0: x, y0: y, x1: x, y1: y };
      else {
        b.x0 = Math.min(b.x0, x);
        b.y0 = Math.min(b.y0, y);
        b.x1 = Math.max(b.x1, x);
        b.y1 = Math.max(b.y1, y);
      }
    }
  return b;
}

function toCanvas(sf: Surface): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = sf.width;
  c.height = sf.height;
  c.getContext('2d')?.putImageData(new ImageData(sf.data as Uint8ClampedArray<ArrayBuffer>, sf.width, sf.height), 0, 0);
  return c;
}

/** Sprite groups of the overhead icons (the frame is the icon's index) and the overhead text font. */
export const OVERHEAD = { SKULLS: 439, PRAYERS: 440, FONT: 496, TEXT_COLOUR: 0xffff00 } as const;

/** Whether a replay records overhead icons or text (frame actors' [14] / [15]). */
export function hasOverheads(frames: readonly (readonly unknown[])[]): boolean {
  return frames.some((f) => Array.isArray(f[2]) && (f[2] as unknown[][]).some((a) => Array.isArray(a) && (a[14] != null || a[15] != null)));
}

/** Fetches the health bars' types and sprites and RuneLite's overlay fonts, and the overhead icon groups and font when the replay has overheads. */
export async function prefetchOverheads(cache: ReplayCache, frames: readonly (readonly unknown[])[], signal?: AbortSignal): Promise<void> {
  await Promise.all([prefetchHealthBars(cache, frames, signal), prefetchPlayerIndicators(cache, frames, signal)]);
  if (!hasOverheads(frames)) return;
  await cache.store.fetchGroups([OVERHEAD.SKULLS, OVERHEAD.PRAYERS, OVERHEAD.FONT].map((s) => [IDX.SPRITES, s] as const), signal);
  await prefetchFontMetrics(cache, [OVERHEAD.FONT], signal);
}

/**
 * An actor's overheads as the client stacks them above the point at its height + 15: the skull 30
 * game pixels up, the protection prayer 25 above that, each centred (25 wide); the overhead text in
 * yellow centred at its height. `(x, y)` is the height + 15 point, `ty` the height point, in CSS
 * pixels; `s` the game-pixel scale. Text is drawn as glyphs on a canvas, never as markup.
 */
export function drawOverheads(
  ctx: CanvasRenderingContext2D,
  art: HitsplatArt,
  o: { skull: number; prayer: number; text: string | null },
  x: number,
  y: number,
  ty: number,
  s: number,
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  let up = 30;
  for (const [group, index] of [
    [OVERHEAD.SKULLS, o.skull],
    [OVERHEAD.PRAYERS, o.prayer],
  ] as const) {
    if (index < 0) continue;
    const img = art.frame(group, index);
    if (!img) continue;
    ctx.drawImage(img, Math.round(x - 12 * s), Math.round(y - up * s), img.width * s, img.height * s);
    up += 25;
  }
  if (o.text) {
    const img = art.text(OVERHEAD.FONT, o.text, OVERHEAD.TEXT_COLOUR);
    if (img) ctx.drawImage(img, Math.round(x - (img.width * s) / 2), Math.round(ty - img.height * s), img.width * s, img.height * s);
  }
  ctx.restore();
}

/** Fetches the hitsplat types and the sprites the replay's hit types draw with. */
export async function prefetchHitsplats(cache: ReplayCache, hitTypes: number[], signal?: AbortSignal): Promise<void> {
  if (!hitTypes.length) return;
  // The configs' reference table too: the types can't be read without it, and the scene's prefetch
  // fetching it alongside may not have landed yet (then no sprites were asked for, and every splat
  // fell back to a drawn circle).
  await cache.store.fetchGroups([[IDX.META, IDX.CONFIGS], [IDX.CONFIGS, HITSPLAT_GROUP]], signal);
  const art = new HitsplatArt(cache);
  const spriteIds = new Set<number>();
  for (const id of hitTypes) {
    const t = art.type(id);
    if (t) for (const s of [t.icon, t.left, t.middle, t.right]) if (s >= 0) spriteIds.add(s);
    if (t) spriteIds.add(t.font >= 0 ? t.font : HITSPLAT_FONT);
  }
  if (spriteIds.size) await cache.store.fetchGroups([...spriteIds].map((s) => [IDX.SPRITES, s] as const), signal);
  await prefetchFontMetrics(cache, [t0Font(art, hitTypes)], signal);
}

function t0Font(art: HitsplatArt, hitTypes: number[]): number {
  for (const id of hitTypes) {
    const t = art.type(id);
    if (t && t.font >= 0) return t.font;
  }
  return HITSPLAT_FONT;
}

const FALLBACK_COLOURS: Record<number, string> = { 12: '#2b5fbf', 13: '#2b5fbf', 65: '#2f8f2f', 5: '#1d6b63', 4: '#c8a000', 6: '#b04ab4' };

/**
 * Draws one hitsplat about its point (x, y) (CSS pixels: centred across, its top SPLAT_TOP game pixels above), `c` cycles in, `s` times its game size. The
 * splat is built at the game's size and scaled without smoothing, so edges stay crisp.
 */
export function drawHitsplat(ctx: CanvasRenderingContext2D, art: HitsplatArt | null, hit: HitEvent, x: number, y: number, c: number, s: number): void {
  const t = art?.type(hit.type) ?? null;
  const shown = t ?? { ...decodeHitsplat(new Int8Array([0])), format: '%1' };
  const alpha = hitsplatAlpha(shown, c);
  if (alpha <= 0) return;
  // The game's own splat could not be drawn (its type or sprites missing): a stand-in, and a problem report.
  if (!t || !art?.splat(t, hitsplatText(t, hit.amount))) noteProblem('hitsplat_fallback', `type ${hit.type}`);
  const u = shown.displayCycles > 0 ? c / shown.displayCycles : 0;
  x += shown.scrollX * u * s;
  y += shown.scrollY * u * s;
  const text = hitsplatText(shown, hit.amount);
  ctx.save();
  ctx.globalAlpha = alpha;
  const img = t && art ? art.splat(t, text) : null;
  if (img) {
    ctx.imageSmoothingEnabled = false;
    const w = img.width * s;
    const h = img.height * s;
    ctx.drawImage(img, Math.round(x - w / 2), Math.round(y - SPLAT_TOP * s), w, h);
  } else {
    // No art: a round splat in the type's colour.
    const r = 11 * s;
    ctx.fillStyle = FALLBACK_COLOURS[hit.type] ?? '#b01c1c';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1, s);
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.stroke();
    ctx.font = `bold ${Math.round(11 * s)}px Arial, sans-serif`;
    drawText(ctx, text, x, y + s, 0xffffff, s);
  }
  ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: number, s: number): void {
  if (!text) return;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000';
  ctx.fillText(text, x + s, y + s);
  ctx.fillStyle = `#${colour.toString(16).padStart(6, '0')}`;
  ctx.fillText(text, x, y);
}

/** Hits showing at `ms`. */
export function hitsAt(hits: HitEvent[], ms: number): HitEvent[] {
  return hits.filter((h) => h.start <= ms && ms < h.end);
}

/** Shots in the air at `ms`. */
export function shotsAt(shots: ShotEvent[], ms: number): ShotEvent[] {
  return shots.filter((s) => s.start <= ms && ms < s.end);
}
