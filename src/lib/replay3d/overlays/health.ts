/**
 * NPC health as the client and RuneLite show it.
 *
 * Health bars: the client draws each actor's bar from its health bar type (config group 33; opcodes
 * as RuneLite's cache library HealthBarLoader, BSD-2-Clause, see THIRD_PARTY_NOTICES.md): the back
 * sprite whole, the front sprite cut to the health, centred on the actor above its model's height + 15,
 * stacked upward 2 px apart; a type without sprites is the old 5 px green over red; the bar fades over
 * its last (duration - fadeAt) cycles. The recorder keeps each tick's ratio and scale (Actor
 * getHealthRatio/getHealthScale; -1 while no bar shows) but not the bar's type: the type is the game's
 * standard bar of that scale (StandardHealth30 to 160), which is what ordinary NPCs and most bosses use.
 *
 * Opponent Information (core plugin opponentinfo, BSD-2-Clause): the panel at the game view's top left
 * with the opponent's name and health (hitpoints worked back from the ratio, a percentage, or both),
 * hidden while the game's own boss health hud shows the same NPC.
 *
 * Monster HP Percentage (hub plugin by lejeffe/xines, BSD-2-Clause): each listed NPC's health as a
 * percentage (or hitpoints) at its feet or above its bar, coloured by health.
 */
import { IDX, type ReplayCache } from '../cache';
import { prefetchFontMetrics } from '../hud/prefetch';
import type { Argb, MonsterHp, OpponentInfo } from './parse';

/** Config group of health bar types (index 2). */
export const HEALTHBAR_GROUP = 33;

export interface HealthBarType {
  front: number;
  back: number;
  /** The health scale (ratio's maximum), and the bar's width when it has no sprites. */
  scale: number;
  /** Cycle the fade starts at (-1: none) and how many cycles the bar shows. */
  fadeAt: number;
  duration: number;
  pad: number;
}

/** A health bar type from its config file (HealthBarLoader's opcodes; unknown ones end the read). */
export function decodeHealthBar(data: Int8Array | Uint8Array): HealthBarType {
  const t: HealthBarType = { front: -1, back: -1, scale: 30, fadeAt: -1, duration: 70, pad: 0 };
  const b = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let p = 0;
  const u8 = () => b[p++] ?? 0;
  const u16 = () => ((u8() << 8) | u8()) >>> 0;
  const big = () => {
    if ((b[p] ?? 0) & 0x80) return ((u16() << 16) | u16()) & 0x7fffffff;
    const v = u16();
    return v === 32767 ? -1 : v;
  };
  while (p < b.length) {
    const op = u8();
    if (op === 0) break;
    if (op === 1) u16();
    else if (op === 2 || op === 3 || op === 6) u8();
    else if (op === 4) t.fadeAt = 0;
    else if (op === 5) t.duration = u16();
    else if (op === 7) t.front = big();
    else if (op === 8) t.back = big();
    else if (op === 11) t.fadeAt = u16();
    else if (op === 14) t.scale = u8();
    else if (op === 15) t.pad = u8();
    else break;
  }
  return t;
}

/** The game's standard bar of each scale (SpriteID.StandardHealth30 to 160): its health bar type. */
export const STANDARD_BARS: Readonly<Record<number, number>> = { 30: 0, 40: 2, 50: 16, 60: 17, 70: 12, 80: 18, 90: 66, 100: 19, 120: 20, 140: 21, 160: 22 };

/**
 * NPCs the server gives a bar of their own (not the standard one of their scale), by NPC id: the bar's
 * type, and `chargeMs` when the server sends it charging (the client runs the fill from empty to the
 * recorded ratio over that time from the bar's first showing; the recorder keeps only the ratio it ends
 * at). The recorder can't read an actor's bar type (RuneLite has no API for it): these are matched to
 * the client's frames.
 * - Royal Titans' charging orb (14154, nameless): type 78, brown over orange, charging over the 7 ticks
 *   it stands (a frame 3.6 s in shows 0.86 of the bar brown).
 */
export const NPC_BARS: Readonly<Record<number, { type: number; chargeMs?: number }>> = {
  14154: { type: 78, chargeMs: 7 * 600 },
};

/** The ratio a bar shows `sinceMs` after it first showed: the recorded one, or a charging bar's part of it. */
export function chargedRatio(ratio: number, chargeMs: number | undefined, sinceMs: number | null): number {
  if (!chargeMs || sinceMs == null) return ratio;
  return Math.trunc((ratio * Math.max(0, Math.min(chargeMs, sinceMs))) / chargeMs);
}

/**
 * When an actor's bar first showed in its current showing, at or before tick `i` (epoch ms), looking back
 * at most `maxTicks` ticks: for charging bars, which only stand a few ticks.
 */
export function barShownSince(frames: readonly (readonly unknown[])[], times: readonly number[], key: string, i: number, maxTicks = 20): number | null {
  let since: number | null = null;
  for (let j = Math.min(i, frames.length - 1); j >= 0 && i - j <= maxTicks; j--) {
    const actors = frames[j]?.[2];
    const a = Array.isArray(actors) ? (actors as unknown[]).find((x) => Array.isArray(x) && x[0] === key) : undefined;
    if (!Array.isArray(a) || typeof a[8] !== 'number' || a[8] < 0) break;
    since = times[j] ?? since;
  }
  return since;
}

/** The health bar type a scale is drawn with, or null when the scale has no standard bar (drawn as rectangles). */
export function barTypeOf(scale: number, load: (id: number) => HealthBarType | null, npcId = -1): HealthBarType | null {
  const own = NPC_BARS[npcId];
  if (own) {
    const t = load(own.type);
    if (t && t.scale === scale) return t;
  }
  const id = STANDARD_BARS[scale];
  if (id == null) return null;
  const t = load(id);
  return t && t.scale === scale ? t : null;
}

/**
 * The client's widths for one bar: `full` the bar (the back sprite less its padding, or the scale), and
 * `filled` the health part (at least 1 px while above 0), padding added as the client adds it.
 */
export function barWidths(t: HealthBarType | null, frontWidth: number | null, ratio: number, scale: number): { full: number; filled: number; pad: number } {
  let pad = 0;
  let full = scale;
  if (t && frontWidth != null) {
    if (t.pad * 2 < frontWidth) pad = t.pad;
    full = frontWidth - pad * 2;
  }
  let filled = Math.trunc((full * Math.min(ratio, scale)) / scale);
  if (ratio > 0 && filled < 1) filled = 1;
  if (t && frontWidth != null) filled += filled === full ? pad * 2 : pad;
  return { full, filled, pad };
}

/** The bar's alpha (0-255) `elapsed` cycles after its update: opaque, then fading over its last (duration - fadeAt) cycles. */
export function barAlpha(t: HealthBarType | null, elapsed: number | null): number {
  if (!t || elapsed == null || t.fadeAt < 0 || t.duration <= t.fadeAt) return 255;
  const left = t.duration - elapsed;
  return Math.max(0, Math.min(255, Math.trunc((left * 256) / (t.duration - t.fadeAt))));
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Img = HTMLCanvasElement | OffscreenCanvas;

/** Health bar types and their sprites from the cache (prefetchHealthBars first). */
export class HealthBars {
  private readonly types = new Map<number, HealthBarType | null>();
  constructor(
    private readonly cache: ReplayCache,
    /** A sprite group's first frame as a canvas at its own size (HitsplatArt.frame). */
    private readonly sprite: (id: number) => Img | null,
  ) {}

  type(id: number): HealthBarType | null {
    if (!this.types.has(id)) {
      let t: HealthBarType | null = null;
      // The configs not fetched yet (a live stream's first bar after it was joined): asked again next frame.
      if (!this.cache.store.holds(IDX.META, IDX.CONFIGS) || !this.cache.store.holds(IDX.CONFIGS, HEALTHBAR_GROUP)) return null;
      try {
        const f = this.cache.configArchive(HEALTHBAR_GROUP).getFile(id);
        if (f) t = decodeHealthBar(f.data);
      } catch {
        return null;
      }
      this.types.set(id, t);
    }
    return this.types.get(id) ?? null;
  }

  /**
   * Draws one bar centred on x with its bottom `stack` game pixels above y (the height + 15 point), and
   * returns the new stack (the client's running offset). `elapsed`: cycles since the update, if known.
   */
  draw(c: Ctx2D, ratio: number, scale: number, x: number, y: number, s: number, stack: number, elapsed: number | null, npcId = -1): number {
    if (ratio < 0 || scale <= 0) return stack;
    const t = barTypeOf(scale, (id) => this.type(id), npcId);
    // A sprite not fetched yet isn't asked for (its drawer would keep the miss): rectangles till it is.
    const held = (id: number) => id >= 0 && this.cache.store.holds(IDX.SPRITES, id);
    const front = t && held(t.front) ? this.sprite(t.front) : null;
    const back = t && held(t.back) ? this.sprite(t.back) : null;
    const sprites = !!(front && back);
    const { full, filled, pad } = barWidths(sprites ? t : null, sprites ? front!.width : null, ratio, scale);
    const alpha = barAlpha(t, elapsed);
    c.save();
    c.imageSmoothingEnabled = false;
    c.globalAlpha = alpha / 255;
    if (sprites) {
      const h = back!.height;
      stack += h;
      const x0 = Math.round(x) - (full >> 1) * s - pad * s;
      const y0 = Math.round(y) - stack * s;
      c.drawImage(back!, x0, y0, back!.width * s, h * s);
      if (filled > 0) c.drawImage(front!, 0, 0, filled, front!.height, x0, y0, filled * s, front!.height * s);
      stack += 2;
    } else {
      stack += 5;
      const x0 = Math.round(x) - (full >> 1) * s;
      const y0 = Math.round(y) - stack * s;
      c.fillStyle = '#00ff00';
      c.fillRect(x0, y0, filled * s, 5 * s);
      c.fillStyle = '#ff0000';
      c.fillRect(x0 + filled * s, y0, (full - filled) * s, 5 * s);
      stack += 2;
    }
    c.restore();
    return stack;
  }
}

/** The fonts RuneLite's overlays use, as the game's own: RuneScape Small (p11) for scene text, RuneScape (p12) for panels. */
export const FONT_SMALL = 494;
export const FONT_REGULAR = 495;
/** RuneScape Bold (b12), RuneLite's BOLD font type. */
export const FONT_BOLD = 496;

/** The health scales a replay's actors show (frame actors' [9]). */
export function healthScalesOf(frames: readonly (readonly unknown[])[]): number[] {
  const scales = new Set<number>();
  for (const f of frames) if (Array.isArray(f[2])) for (const a of f[2] as unknown[][]) if (Array.isArray(a) && typeof a[9] === 'number' && a[9] > 0) scales.add(a[9]);
  return [...scales];
}

/** Fetches the health bar types, the standard bars' sprites for the scales a replay shows, and the overlay fonts. */
export async function prefetchHealthBars(cache: ReplayCache, frames: readonly (readonly unknown[])[], signal?: AbortSignal): Promise<void> {
  const scales = new Set<number>();
  const npcs = new Set<number>();
  let plugins = false;
  for (const f of frames) {
    if (Array.isArray(f[2]))
      for (const a of f[2] as unknown[][])
        if (Array.isArray(a) && typeof a[9] === 'number' && a[9] > 0) {
          scales.add(a[9]);
          if (typeof a[1] === 'number' && NPC_BARS[a[1]]) npcs.add(a[1]);
        }
    const ui = f[5];
    if (!plugins && ui && typeof ui === 'object' && 'rl' in (ui as object)) plugins = true;
  }
  if (scales.size) {
    await cache.store.fetchGroups([[IDX.META, IDX.CONFIGS], [IDX.CONFIGS, HEALTHBAR_GROUP]], signal);
    const sprites = new Set<number>();
    for (const id of [...[...scales].map((sc) => STANDARD_BARS[sc]), ...(npcs.size ? [...npcs].map((n) => NPC_BARS[n].type) : [])]) {
      if (id == null) continue;
      try {
        const f = cache.configArchive(HEALTHBAR_GROUP).getFile(id);
        const t = f ? decodeHealthBar(f.data) : null;
        if (t) for (const s of [t.front, t.back]) if (s >= 0) sprites.add(s);
      } catch {
        /* drawn as rectangles */
      }
    }
    if (sprites.size) await cache.store.fetchGroups([...sprites].map((s) => [IDX.SPRITES, s] as const), signal);
  }
  if (plugins) {
    await cache.store.fetchGroups([FONT_SMALL, FONT_REGULAR, FONT_BOLD].map((s) => [IDX.SPRITES, s] as const), signal);
    await prefetchFontMetrics(cache, [FONT_SMALL, FONT_REGULAR, FONT_BOLD], signal);
  }
}

// ---------------------------------------------------------------------------------------------------
// Opponent Information

/** Hitsplats the local player dealt (HitsplatID *_ME): who they land on is who we fight. */
const MY_HITS = new Set([12, 16, 18, 20, 22, 24, 43, 44, 45, 46, 47, 53, 55]);
/** How long the opponent stays after our last hit on it: the plugin's 5 s after we stop, plus a slow weapon's attack (6 ticks). */
const OPPONENT_HOLD_MS = 5000 + 6 * 600;

/**
 * Who Opponent Information shows at `ms`: the plugin follows what we interact with, which the recording
 * doesn't keep, so the NPC our own hits last landed on, until we have stopped hitting it a while.
 */
export function opponentAt(hits: readonly { key: string; type: number; start: number }[], ms: number): string | null {
  let best: { key: string; start: number } | null = null;
  for (const h of hits) {
    if (h.start > ms || !MY_HITS.has(h.type) || h.key === 'me' || h.key[0] !== 'n') continue;
    if (!best || h.start >= best.start) best = h;
  }
  return best && ms - best.start <= OPPONENT_HOLD_MS ? best.key : null;
}

let npcHealth: Promise<ReadonlyMap<number, number>> | null = null;
/**
 * The hitpoints RuneLite's NpcManager knows (its npcs.min.json from static.runelite.net, as vendored in
 * npcHealthData.json: NPC id -> hitpoints). Opponent Information shows "hp/max (pct)" only for these;
 * NPCs it has none for (the raids' scaling bosses, Araxxor) show the percentage alone.
 */
export function runeLiteNpcHealth(): Promise<ReadonlyMap<number, number>> {
  npcHealth ??= import('./npcHealthData.json').then((m) => {
    const d = (m.default ?? m) as unknown as Record<string, number>;
    return new Map(Object.entries(d).map(([k, v]) => [Number(k), v]));
  });
  return npcHealth;
}

/** The actor key our player interacts with in a frame (the "me" row's 17th element), or null. */
export function interactingAt(f: readonly unknown[] | undefined): string | null {
  const me = Array.isArray(f?.[2]) ? (f[2] as unknown[]).find((a): a is unknown[] => Array.isArray(a) && a[0] === 'me') : undefined;
  const t = me?.[16];
  return typeof t === 'string' && t.length <= 40 ? t : null;
}

/** OpponentInfoPlugin.WAIT: how long the last opponent stays after we stop interacting. */
const OPPONENT_WAIT_MS = 5000;

/**
 * Who Opponent Information shows on each tick, from what the local player interacts with (the "me"
 * row's interacting actor key, index 16, in newer recordings; any actor row that long marks the
 * recording as carrying it), as OpponentInfoPlugin follows it: a new target becomes the opponent; once
 * we interact with nothing, the opponent stays until a game tick finds it over 5 s since then. Null when
 * the recording doesn't carry it (who our hits land on stands in: opponentAt).
 */
export function opponentsByTick(frames: readonly (readonly unknown[])[]): (string | null)[] | null {
  if (!frames.some((f) => Array.isArray(f[2]) && (f[2] as unknown[]).some((a) => Array.isArray(a) && a.length > 16))) return null;
  const out: (string | null)[] = [];
  let last: string | null = null;
  let lastTime: number | null = null;
  let interacting: string | null = null;
  for (const f of frames) {
    const ms = typeof f[0] === 'number' ? f[0] : 0;
    const me = Array.isArray(f[2]) ? (f[2] as unknown[]).find((a): a is unknown[] => Array.isArray(a) && a[0] === 'me') : undefined;
    const t = me?.[16];
    const tg = typeof t === 'string' && t.length <= 40 ? t : null;
    if (tg !== interacting) {
      interacting = tg;
      if (tg == null) lastTime = ms;
      else last = tg;
    }
    if (last != null && lastTime != null && interacting == null && ms - lastTime > OPPONENT_WAIT_MS) last = null;
    out.push(last);
  }
  return out;
}

/** What Opponent Information's box holds: the NPC and health bar it last read off its opponent. */
export interface OpponentBox {
  /** The opponent the box shows now (the one it follows, whatever the box still reads). */
  key: string;
  /** The NPC id it read the name and hitpoints from (that NPC's, while the box hasn't read another's). */
  npcId: number;
  ratio: number;
  scale: number;
}

/**
 * Opponent Information's box on each tick (OpponentInfoOverlay): it reads its opponent's name and health
 * bar only while that opponent shows a bar (getHealthScale > 0), and otherwise keeps what it read last, so
 * after a kill it shows "0.0%" until it stops following, and a new opponent without a bar yet shows the
 * one before. It empties when the plugin follows no one. `keyAt`: whom it follows on tick i.
 */
export function opponentBoxes(frames: readonly (readonly unknown[])[], keyAt: (i: number) => string | null): (OpponentBox | null)[] {
  const rows = new Map<string, [number, number, number]>();
  const out: (OpponentBox | null)[] = [];
  let box: OpponentBox | null = null;
  for (let i = 0; i < frames.length; i++) {
    const acts = frames[i][2];
    if (Array.isArray(acts))
      for (const a of acts)
        if (Array.isArray(a) && typeof a[0] === 'string' && a[0][0] === 'n' && typeof a[1] === 'number' && typeof a[8] === 'number' && typeof a[9] === 'number') rows.set(a[0], [a[1], a[8], a[9]]);
    const key = keyAt(i);
    if (!key) box = null;
    else {
      const r = rows.get(key);
      if (r && r[0] >= 0 && r[2] > 0) box = { key, npcId: r[0], ratio: r[1], scale: r[2] };
      else if (box && box.key !== key) box = { key, npcId: box.npcId, ratio: box.ratio, scale: box.scale };
    }
    out.push(box);
  }
  return out;
}

/** OpponentInfoOverlay.hasHpHud's varp (HPBAR_HUD_NPC: the NPC the game's health hud shows) and its switch (varbit 12389: 0 on). */
export const HP_HUD_NPC_VARP = 1683;
export const BOSS_HEALTH_OVERLAY_VARBIT = 12389;

/**
 * hasHpHud from the recorded vars (newer tapes): the hud is on and names this NPC id. Undefined when the
 * tape doesn't carry varp 1683 (the boss hud's text stands in).
 */
export function hudShowsNpc(vars: readonly (readonly [number, number])[] | null | undefined, npcId: number): boolean | undefined {
  if (!vars) return undefined;
  let npc: number | undefined;
  let off = 0;
  for (const [k, v] of vars) {
    if (k === ~HP_HUD_NPC_VARP) npc = v;
    else if (k === BOSS_HEALTH_OVERLAY_VARBIT) off = v;
  }
  if (npc === undefined) return undefined;
  return off === 0 && npc !== -1 && npc === npcId;
}

/**
 * The hitpoints the plugin shows from a ratio: the server's ratio = 1 + (scale - 1) * hp / max (0 at
 * 0 hp), turned back into the middle of the hitpoints it can stand for (OpponentInfoOverlay).
 */
export function healthFromRatio(ratio: number, scale: number, max: number): number {
  if (ratio <= 0) return 0;
  let min = 1;
  let hi: number;
  if (scale > 1) {
    if (ratio > 1) min = Math.trunc((max * (ratio - 1) + scale - 2) / (scale - 1));
    hi = Math.min(max, Math.trunc((max * ratio - 1) / (scale - 1)));
  } else hi = max;
  return Math.trunc((min + hi + 1) / 2);
}

/**
 * Java's DecimalFormat, HALF_EVEN on the double's exact value: `decimals` places, the integer part
 * dropped when 0 unless `leadingZero` ("0.0" keeps it; "#", "#.0", "#.00" don't).
 */
export function javaFormat(v: number, decimals: number, leadingZero: boolean): string {
  if (!Number.isFinite(v)) return String(v);
  const exact = Math.abs(v).toFixed(Math.min(100, decimals + 40));
  const [ip, fp = ''] = exact.split('.');
  const rest = fp.slice(decimals);
  let n = BigInt(ip + fp.slice(0, decimals));
  const over = rest.replace(/0+$/, '');
  if (over > '5' || (over.startsWith('5') && over.length > 1) || (over === '5' && n % BigInt(2) === BigInt(1))) n += BigInt(1);
  const digits = n.toString().padStart(decimals + 1, '0');
  const int = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals);
  const head = int === '0' && !leadingZero && decimals ? '' : int;
  return (v < 0 && n !== BigInt(0) ? '-' : '') + head + (decimals ? '.' + frac : '');
}

/** The progress bar's label and fill (0-1) for the plugin's display style. */
export function opponentHealth(style: OpponentInfo['style'], ratio: number, scale: number, max: number | null): { text: string; fill: number } {
  const pct = (p: number) => javaFormat(p * 100, 1, true) + '%';
  if ((style === 'HITPOINTS' || style === 'BOTH') && max != null) {
    const hp = healthFromRatio(ratio, scale, max);
    const full = `${javaFormat(Math.floor(hp), 0, true)}/${max}`;
    const p = hp / max;
    return { text: style === 'BOTH' ? `${full} (${pct(p)})` : full, fill: Math.min(1, p) };
  }
  const p = ratio / scale;
  return { text: pct(p), fill: Math.min(1, p) };
}

/**
 * The game's boss health hud (interface 303) at each tick, from its recorded text: the NPC's name and
 * "hp / max", or null while closed (Theatre of Blood's bar: no name, hp and max -1). Opponent Information
 * hides itself for the NPC a named hud shows; Monster HP takes a boss's exact health from it.
 */
export function hpHudTimeline(frames: readonly (readonly unknown[])[]): ({ name: string; hp: number; max: number } | null)[] {
  const out: ({ name: string; hp: number; max: number } | null)[] = [];
  let cur: { name: string; hp: number; max: number } | null = null;
  for (const f of frames) {
    const ui = f[5] as Record<string, unknown> | null | undefined;
    const w = ui && typeof ui === 'object' && !Array.isArray(ui) ? ui.w303 : undefined;
    // Theatre of Blood's party hud (28) carries the boss's bar, a percentage and no name. It isn't the
    // game's health hud (varp HPBAR_HUD_NPC stays unset), so Opponent Information still shows there.
    const tob = ui && typeof ui === 'object' && !Array.isArray(ui) ? ui.w28 : undefined;
    if (Array.isArray(tob) && !Array.isArray(w)) {
      const bar = tob.some((p) => Array.isArray(p) && p[0] === 1 && typeof p[10] === 'string' && /^\d{1,3}(\.\d)?%$/.test(p[10].replace(/<[^>]*>/g, '')));
      if (bar) cur = { name: '', hp: -1, max: -1 };
      else if (cur?.name === '') cur = null;
    } else if (Array.isArray(w)) {
      cur = null;
      const texts = w.map((p) => (Array.isArray(p) ? p.find((v) => typeof v === 'string') : undefined)).filter((t): t is string => typeof t === 'string');
      const hp = texts.map((t) => /(\d+)\s*\/\s*(\d+)/.exec(t)).find(Boolean);
      const name = texts.find((t) => !/\d+\s*\/\s*\d+/.test(t));
      if (hp && name) cur = { name: name.replace(/<[^>]*>/g, ''), hp: Number(hp[1]), max: Number(hp[2]) };
    }
    out.push(cur);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Monster HP Percentage

/**
 * Each tick, each NPC's health as the plugin keeps it (WanderingNPC.healthRatio): 100 when it appears,
 * then each tick its bar shows and isn't full (integer ratio / scale != 1) its ratio as a percentage,
 * 0 once dead (ratio 0); it keeps the last value while no bar shows.
 */
export function monsterHpTimeline(frames: readonly (readonly unknown[])[]): Map<string, number>[] {
  const out: Map<string, number>[] = [];
  let prev = new Map<string, number>();
  for (const f of frames) {
    const now = new Map<string, number>();
    if (Array.isArray(f[2]))
      for (const a of f[2] as unknown[][]) {
        if (!Array.isArray(a) || typeof a[0] !== 'string' || typeof a[1] !== 'number' || a[1] < 0) continue;
        const ratio = typeof a[8] === 'number' ? a[8] : -1;
        const scale = typeof a[9] === 'number' ? a[9] : -1;
        let v = prev.get(a[0]) ?? 100;
        const dead = scale > 0 && ratio === 0;
        if (!dead && scale !== 0 && Math.trunc(ratio / scale) !== 1) v = (ratio / scale) * 100;
        else if (dead) v = 0;
        now.set(a[0], v);
      }
    out.push(now);
    prev = now;
  }
  return out;
}

/** Ids the plugin never tracks under a name (isNpcIdBlacklisted): name -> the ids allowed (+) or refused (-). */
const ID_RULES: Record<string, { allow?: number[]; refuse?: number[] }> = {
  'Duke Sucellus': { allow: [12191, 12167] },
  Vardorvis: { refuse: [12426] },
  Akkha: { refuse: [11789] },
  Muttadile: { refuse: [7561] },
  Yama: { allow: [14176] },
};

/** Whether the plugin follows this NPC, and with which rule. */
export function monsterHpRule(m: MonsterHp, npcId: number, name: string | null): { display: MonsterHp['names'][number]['display']; threshold: number | null } | null {
  if (name != null) {
    const r = ID_RULES[name];
    if (r && ((r.allow && !r.allow.includes(npcId)) || r.refuse?.includes(npcId))) return null;
  }
  const lower = name?.toLowerCase() ?? null;
  const byName = lower != null ? m.names.find((n) => n.pattern.test(lower)) : undefined;
  const byId = m.ids.find((n) => n.id === npcId);
  if (byName || byId) {
    const r = byName ?? byId!;
    return { display: r.display, threshold: r.threshold };
  }
  if (!m.showAll) return null;
  if (lower != null && m.blacklist.some((b) => b.test(lower))) return null;
  return { display: 'DEFAULT', threshold: null };
}

/** The text and colour Monster HP draws for one NPC at `pct` (null: not drawn). */
export function monsterHpLabel(m: MonsterHp, pct: number, rule: { display: string; threshold: number | null }, maxHp: number | null, boss: { hp: number; max: number } | null): { text: string; colour: Argb } | null {
  if (m.hideFull && pct === 100) return null;
  if (boss && boss.max > 0) maxHp = boss.max;
  const supportsNumeric = maxHp != null;
  const numericWanted = rule.display === 'NUMERIC' || (rule.display === 'DEFAULT' && m.numeric);
  const usingNumeric = numericWanted && supportsNumeric;
  // WanderingNPC.currentHp: 100 until worked out from a known maximum.
  const current = usingNumeric && maxHp != null ? Math.round((pct / 100) * maxHp) : 100;
  let colour = m.normalColour;
  if (m.useLow && pct < m.lowThreshold) colour = m.lowColour;
  if (m.gradient) {
    const [cur, max] = maxHp != null && maxHp > 1 ? [Math.round((pct / 100) * maxHp), maxHp] : [Math.round(pct), 100];
    const p = Math.min(max, Math.max(0, cur)) / max;
    const ch = (sh: number) => Math.trunc(((m.gradientB >> sh) & 0xff) + (((m.gradientA >> sh) & 0xff) - ((m.gradientB >> sh) & 0xff)) * p);
    colour = (0xff000000 | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
  }
  if (rule.threshold != null && rule.threshold > 0 && (usingNumeric ? current < rule.threshold : pct < rule.threshold)) colour = m.lowColour;
  let text: string;
  if (numericWanted && !(!supportsNumeric && pct < 100)) text = boss ? String(boss.hp) : String(Math.trunc(current));
  else if (m.decimals === 1) text = javaFormat(pct, 1, false);
  else if (m.decimals === 2) text = javaFormat(pct, 2, false);
  else text = pct >= 1 ? javaFormat(pct, 0, false) : javaFormat(pct, 2, false);
  if (m.percent && !usingNumeric) text += '%';
  return { text, colour };
}

/** The wardens' first phase (statues): not read from the boss hud (BossUtil.isNpcBossFromTOA). */
export const NOT_HUD_BOSSES = new Set([11748, 11749]);
