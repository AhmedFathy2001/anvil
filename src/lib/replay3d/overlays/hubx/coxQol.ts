/**
 * CoX QoL (Buchus's "CoX Additions", hub name cox-qol): in the Chambers of Xeric, the Vanguards'
 * health panel, the instance timer over the player's head while the party is let in, the Ice Demon's
 * health while it is still frozen, the Muttadiles' health, and the tile Olm rises on. Its other
 * features are off by default (Olm hands, highlights, potion statuses) or already on the tape (its
 * info boxes as drawn, its chat messages).
 *
 * The plugin keeps its state from game events; here it comes from the tape: the actors (ids, health
 * bars), chat lines, the graphics objects (the Ice Demon's pop, 188) and the instance (which room).
 */
import { instancesByTick } from '../../instance';
import type { Argb } from '../parse';
import { chatOf, type CoxRoom, drawThenFill, groundPoly, isRaid, meTile, overActor, planeOf, roomAt, rowsOf, standardize, textAt } from './cox';
import { drawPanel, lineHeight, measureWith, panelLayout, STANDARD_BORDER, STANDARD_WIDTH, type PanelLayout } from './draw';
import { ticksBefore } from './reminderTape';
import type { HubxPanel, HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, colourOr, oneOf, reader, rgba } from './util';

const TILE = 128;
/** RuneLite's game fonts by FontType: RS Small, Regular, Bold (a custom face draws in Regular here). */
const FONTS = { SMALL: 494, REGULAR: 495, BOLD: 496, CUSTOM: 495 } as const;
type FontType = keyof typeof FONTS;
const FONT_TYPES = Object.keys(FONTS) as FontType[];

const PRIORITY_HIGH = 0.75;
const PRIORITY_MED = 0.5;

export interface CoxQolSettings {
  olmSide: 'OFF' | 'CENTER_TILE' | 'SIZE';
  olmSideColorMode: 'COLOR' | 'PHASE';
  olmSideColor: Argb;
  instanceTimer: 'OFF' | 'OVERHEAD' | 'INFOBOX';
  iceDemonHp: boolean;
  smallMuttaHp: boolean;
  bigMuttaHp: boolean;
  vangInfobox: boolean;
  showPanel: boolean;
  overlayFont: number;
  overlayBackground: 'OFF' | 'SHADOW' | 'OUTLINE';
  panelFont: number;
}

/** Group "CoxAdditions". */
export function coxQolSettings(m: ReadonlyMap<string, string>): CoxQolSettings {
  const g = reader(m, 'CoxAdditions');
  return {
    olmSide: oneOf(g('olmSide'), ['OFF', 'CENTER_TILE', 'SIZE'] as const, 'CENTER_TILE'),
    olmSideColorMode: oneOf(g('olmSideColorMode'), ['COLOR', 'PHASE'] as const, 'COLOR'),
    olmSideColor: colourOr(g('olmSideColor'), 0xffff0000),
    instanceTimer: oneOf(g('instanceTimer'), ['OFF', 'OVERHEAD', 'INFOBOX'] as const, 'OVERHEAD'),
    iceDemonHp: bool(g('iceDemonHp'), true),
    smallMuttaHp: bool(g('smallMuttaHp'), true),
    bigMuttaHp: bool(g('bigMuttaHp'), true),
    vangInfobox: bool(g('vangInfobox'), true),
    showPanel: bool(g('showPanel'), true),
    overlayFont: FONTS[oneOf(g('overlayFontType'), FONT_TYPES, 'BOLD')],
    overlayBackground: oneOf(g('overlayFontBackground'), ['OFF', 'SHADOW', 'OUTLINE'] as const, 'SHADOW'),
    panelFont: FONTS[oneOf(g('panelFontType'), FONT_TYPES, 'REGULAR')],
  };
}

/** An NPC's health bar as the plugin last kept it. */
export interface Bar {
  key: string;
  ratio: number;
  scale: number;
}

/** What the plugin holds on one tick. */
export interface CoxQolTick {
  inRaid: boolean;
  room: CoxRoom | null;
  /** The instance timer while it runs (5 at the party's call, then 4..0, 3..0 each tick), else null. */
  timer: number | null;
  /** Vanguards' health in percent (getHealthRatio / getHealthScale * 100, truncated), while one is here. */
  vangs: { range: number; mage: number; melee: number } | null;
  overloads: number;
  /** The Ice Demon while it is frozen (until its pop). */
  iceDemon: Bar | null;
  smallMutta: Bar | null;
  bigMutta: Bar | null;
  /** Where Olm's head will rise (world 1/128 tile, its centre), between his phases. */
  olmTile: [number, number] | null;
  olmPhase: '' | 'Crystal' | 'Acid' | 'Flame';
  /** No other player in the raid (the plugin reads the party size varbit). */
  solo: boolean;
}

const VANG = { 7529: 'mage', 7528: 'range', 7527: 'melee' } as const;
const VANG_IDS = new Set([7526, 7527, 7528, 7529]);
const ICE_DEMON = 7584;
const SMALL_MUTTA = 7562;
const BIG_MUTTAS = new Set([7561, 7563]);
const OLM_RISING = 7551;
const OLM_UP = 7554;
/** The Ice Demon breaking out of its ice (GraphicsObjectCreated 188). */
const ICE_POP = 188;

/** Java's (int) ((float) ratio / (float) scale * 100): -1 / -1 (no bar) is 100. */
export function percentOf(ratio: number, scale: number): number {
  const f = Math.fround(Math.fround(Math.fround(ratio) / Math.fround(scale)) * 100);
  return Number.isFinite(f) ? Math.trunc(f) : 0;
}

const gfxOf = (f: TapeFrame): number[][] => {
  const u = f[5];
  const g = u && typeof u === 'object' && !Array.isArray(u) ? (u as { gfx?: unknown }).gfx : null;
  return Array.isArray(g) ? g.filter((e): e is number[] => Array.isArray(e) && typeof e[0] === 'number') : [];
};

const OVERLOAD_MSG = /has received: 1 x overload \(\+\)\(4\)\.$/;

/**
 * Reel's `cxt` [ms, running] on a tape's first tick: when the last message that starts (1) or stops (0) the instance
 * timer came, though the line itself came before the tape (a recording or live join begun after "Inviting party...").
 * Read as that message, timed: the first tick's own chat lines come after it and agree with it or are newer.
 */
function timerFact(f: TapeFrame): [number, string, string, number][] {
  const u = f[5];
  const c = u && typeof u === 'object' && !Array.isArray(u) ? (u as { cxt?: unknown }).cxt : null;
  if (!Array.isArray(c) || typeof c[0] !== 'number' || !Number.isFinite(c[0]) || (c[1] !== 0 && c[1] !== 1)) return [];
  return [[0, '', c[1] === 1 ? 'Inviting party...' : 'The raid has begun!', c[0]]];
}

/** The plugin's memory per tick, from the tape. */
export function coxQolTimeline(frames: readonly TapeFrame[]): CoxQolTick[] {
  const inst = instancesByTick(frames as readonly (readonly unknown[])[]);
  const out: CoxQolTick[] = [];
  let timer = 3;
  let running = false;
  let vangs: { range: number; mage: number; melee: number } = { range: -1, mage: -1, melee: -1 };
  let overloads = 0;
  let iceActive = false;
  let ice: string | null = null;
  let small: Bar | null = null;
  let smallLast = { ratio: 100, scale: 100 };
  let big: Bar | null = null;
  let bigLast = { ratio: 100, scale: 100 };
  let olmTile: [number, number] | null = null;
  let olmPhase: CoxQolTick['olmPhase'] = '';
  let wasRaid = false;
  let prev = new Map<string, number>();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const t = inst[i];
    const inRaid = isRaid(t);
    if (wasRaid && !inRaid) {
      // Left the raid: the plugin forgets the raid's state.
      overloads = 0;
      iceActive = false;
      ice = null;
      small = null;
      big = null;
      smallLast = { ratio: 100, scale: 100 };
      bigLast = { ratio: 100, scale: 100 };
      olmTile = null;
      olmPhase = '';
    }
    wasRaid = inRaid;
    for (const line of i === 0 ? [...timerFact(f), ...chatOf(f)] : chatOf(f)) {
      const m = standardize(line[2]);
      // A line from before the first frame (a window's or live viewer's buffer cut): the ticks it has run since.
      const before = i === 0 ? ticksBefore(frames, line, true) : 0;
      if (m === 'you have been kicked from the channel.' || m.includes('decided to start the raid without you. sorry.') || m === 'you are no longer eligible to lead the party.' || m === 'the raid has begun!') {
        timer = 5;
        running = false;
      } else if (m === 'inviting party...' || m === 'your party has entered the dungeons! come and join them now.') {
        timer = 5;
        running = true;
        // `before` ticks on (no loop: it comes from the tape): 5, 4..0, then 3..0 over and over.
        if (before > 0) timer = before <= 5 ? 5 - before : 3 - ((before - 6) % 4);
      } else if (m === 'the great olm rises with the power of crystal.') olmPhase = 'Crystal';
      else if (m === 'the great olm rises with the power of acid.') olmPhase = 'Acid';
      else if (m === 'the great olm rises with the power of flame.') olmPhase = 'Flame';
      else if (OVERLOAD_MSG.test(m) && inRaid) overloads++;
    }
    const rows = rowsOf(f);
    const now = new Map<string, number>();
    for (const r of rows) if (typeof r[1] === 'number' && r[1] >= 0) now.set(r[0] as string, r[1] as number);
    if (inRaid) {
      for (const g of gfxOf(f)) if (g[0] === ICE_POP) iceActive = true;
      // Spawns (a key new this tick) and changes (Olm's head going up).
      for (const r of rows) {
        const key = r[0] as string;
        const id = r[1] as number;
        const spawned = !prev.has(key);
        if (spawned) {
          if (id === ICE_DEMON) ice = key;
          else if (id === SMALL_MUTTA) small = { key, ratio: 0, scale: 0 };
          else if (BIG_MUTTAS.has(id)) big = { key, ratio: 0, scale: 0 };
          if (id === OLM_RISING) olmTile = [r[2] as number, r[3] as number];
          else if (id === OLM_UP) olmTile = null;
        } else if (prev.get(key) !== id && id === OLM_UP) olmTile = null;
      }
      // Despawns.
      for (const [key, id] of prev) {
        if (now.has(key)) continue;
        if (key === ice) ice = null;
        if (small?.key === key) {
          small = null;
          smallLast = { ratio: 0, scale: 0 };
        }
        if (big?.key === key) {
          big = null;
          bigLast = { ratio: 0, scale: 0 };
        }
        if (id === OLM_RISING) olmTile = null;
      }
    }
    prev = now;
    // The tick: the timer counts down, the vanguards' health is read.
    if (running) {
      timer--;
      if (timer < 0) timer = 3;
    }
    let inVangs = false;
    if (inRaid)
      for (const r of rows) {
        const id = r[1] as number;
        if (!VANG_IDS.has(id)) continue;
        inVangs = true;
        const role = VANG[id as keyof typeof VANG];
        if (role) vangs = { ...vangs, [role]: percentOf(r[8] as number, r[9] as number) };
      }
    const bar = (b: Bar | null, last: { ratio: number; scale: number }): [Bar | null, { ratio: number; scale: number }] => {
      if (!b) return [null, last];
      const r = rows.find((x) => x[0] === b.key);
      const ratio = typeof r?.[8] === 'number' ? (r[8] as number) : -1;
      const scale = typeof r?.[9] === 'number' ? (r[9] as number) : -1;
      // The overlay keeps the last bar seen while none shows.
      const kept = ratio > 0 ? { ratio, scale } : last;
      return [{ key: b.key, ratio: kept.ratio, scale: kept.scale }, kept];
    };
    let smallNow: Bar | null;
    let bigNow: Bar | null;
    [smallNow, smallLast] = bar(small, smallLast);
    [bigNow, bigLast] = bar(big, bigLast);
    const me = meTile(f);
    const iceRow = ice ? rows.find((x) => x[0] === ice) : null;
    out.push({
      inRaid,
      room: me && inRaid ? roomAt(t, me[0], me[1], planeOf(f)) : null,
      timer: running ? timer : null,
      vangs: inVangs ? { ...vangs } : null,
      overloads,
      iceDemon: ice && !iceActive && iceRow ? { key: ice, ratio: iceRow[8] as number, scale: iceRow[9] as number } : null,
      smallMutta: smallNow && (smallNow.ratio > 0 || (smallNow.ratio !== 0 && smallNow.scale !== 0)) ? smallNow : null,
      bigMutta: !small && bigNow && (bigNow.ratio > 0 || (bigNow.ratio !== 0 && bigNow.scale !== 0)) ? bigNow : null,
      olmTile,
      olmPhase,
      solo: !rows.some((r) => (r[0] as string).startsWith('p')),
    });
  }
  return out;
}

/** CoxHPOverlay.getHPColor: red at 0% to (125, 235, 125) at 100%. */
export function hpColour(pct: number): Argb {
  const p = Math.max(Math.min(100, pct), 0);
  const r = Math.min(255, Math.trunc(255 - (130 * p) / 100));
  const g = Math.min(255, Math.trunc((235 * p) / 100));
  const b = Math.min(255, Math.trunc((125 * p) / 100));
  return rgba(r, g, b);
}

/** CoxHPOverlay.drawHp's text: the percentage truncated, with "%" (Float.toString up to its point). */
export function hpText(ratio: number, scale: number): string {
  const f = Math.fround(Math.fround(Math.fround(ratio) / Math.fround(scale)) * 100);
  return `${Number.isFinite(f) ? Math.trunc(f) : 0}%`;
}

/** OverlayUtil.renderTextLocation after the plugin's text background (a shadow or an outline in black). */
function hpLabel(x: HubxScene, s: CoxQolSettings, text: string, at: [number, number], colour: Argb): void {
  const k = x.scale;
  const offs: [number, number][] = s.overlayBackground === 'SHADOW' ? [[1, 1]] : s.overlayBackground === 'OUTLINE' ? [[0, 1], [0, -1], [1, 0], [-1, 0]] : [];
  for (const [dx, dy] of offs) textAt(x, text, at[0] + dx * k, at[1] + dy * k, 0xff000000, s.overlayFont);
  textAt(x, text, at[0], at[1], colour, s.overlayFont);
}

/** A title and lines in a PanelComponent (TitleComponent centred over LineComponents), in `font`. */
export function titledPanel(title: string, titleColour: Argb, lines: Parameters<typeof panelLayout>[0], width: number, font: number, measure: (s: string) => number): PanelLayout {
  const body = panelLayout(lines, width, font, measure);
  const fm = lineHeight(font);
  return {
    w: body.w,
    h: body.h + fm,
    texts: [{ text: title, x: STANDARD_BORDER + Math.trunc((body.w - 2 * STANDARD_BORDER - measure(title)) / 2), y: STANDARD_BORDER + fm, colour: titleColour }, ...body.texts.map((t) => ({ ...t, y: t.y + fm }))],
  };
}

export const coxQol: HubxPlugin<CoxQolSettings, CoxQolTick> = {
  id: 'coxQol',
  label: 'CoX QoL',
  hubName: 'cox-qol',
  enableKey: 'coxadditionsplugin',
  settings: coxQolSettings,
  timeline: (frames) => coxQolTimeline(frames),
  scene(x, s, t) {
    if (!t?.inRaid) return;
    const k = x.scale;
    const me = meTile(x.frames[x.tick]);
    // OlmSideOverlay (above the scene): the tile his head rises on, 1 px border, fill at alpha 10.
    if (s.olmSide !== 'OFF' && t.olmTile && me) {
      const [ox, oy] = t.olmTile;
      if (Math.max(Math.abs(Math.floor(ox / TILE) - me[0]), Math.abs(Math.floor(oy / TILE) - me[1])) < 32) {
        let colour = s.olmSideColor;
        const a = colour >>> 24;
        if (s.olmSideColorMode === 'PHASE' && t.olmPhase) colour = ((a << 24) | (t.olmPhase === 'Crystal' ? 0xff00ff : t.olmPhase === 'Acid' ? 0x00ff00 : 0xff0000)) >>> 0;
        const half = s.olmSide === 'CENTER_TILE' ? 64 : 5 * 64;
        drawThenFill(x.c, groundPoly(x, ox - half, oy - half, ox + half, oy + half, x.plane), colour, ((10 << 24) | (colour & 0xffffff)) >>> 0, k);
      }
    }
    // CoxAdditionsOverlay: the instance timer over the player's head (logical height + 60), green on 0.
    if (s.instanceTimer === 'OVERHEAD' && t.timer != null) {
      const at = overActor(x, 'me', 60);
      if (at) textAt(x, String(t.timer), at[0], at[1], t.timer === 0 ? rgba(37, 197, 79) : rgba(224, 60, 49), s.overlayFont);
    }
    // CoxHPOverlay: health in percent at the logical height + 40.
    const hp = (b: Bar, scale: number) => {
      const text = hpText(b.ratio, scale);
      const at = overActor(x, b.key, 40);
      if (at) hpLabel(x, s, text, at, hpColour((Math.fround(b.ratio) / Math.fround(scale)) * 100));
    };
    if (t.room === 'MUTTADILES') {
      if (s.smallMuttaHp && t.smallMutta) hp(t.smallMutta, t.smallMutta.scale);
      if (s.bigMuttaHp && t.bigMutta) hp(t.bigMutta, t.bigMutta.scale);
    }
    if (s.iceDemonHp && t.iceDemon && t.room === 'ICE_DEMON') hp(t.iceDemon, t.solo ? t.iceDemon.scale : 100);
  },
  panels(x, s, t) {
    if (!t?.inRaid) return [];
    const out: HubxPanel[] = [];
    const bg = x.look.background;
    // VanguardInfoBox: while a vanguard is here.
    if (s.vangInfobox && t.vangs) {
      const v = t.vangs;
      const p = titledPanel(
        'Vanguards',
        rgba(255, 175, 175),
        [
          { left: 'Range', right: String(v.range), leftColour: 0xff00ff00 },
          { left: 'Mage', right: String(v.mage), leftColour: 0xff0000ff },
          { left: 'Melee', right: String(v.melee), leftColour: 0xffff0000 },
        ],
        STANDARD_WIDTH,
        s.panelFont,
        measureWith(x.world, s.panelFont),
      );
      out.push({ name: 'VanguardInfoBox', position: 'TOP_LEFT', priority: PRIORITY_HIGH, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, s.panelFont, p, px, py, bg) });
    }
    // VangPotsOverlay: the overloads the vanguards dropped, in their room or at the prep tables.
    if (s.showPanel && t.overloads > 0 && (t.room === 'VANGUARDS' || t.room === 'FARMING' || t.room === 'FARMING2')) {
      const m = measureWith(x.world, s.panelFont);
      const p = panelLayout([{ left: 'Overloads: ', right: String(t.overloads), leftColour: 0xffffffff }], m('Overloads: ') + 20, s.panelFont, m);
      out.push({ name: 'VangPotsOverlay', position: 'TOP_LEFT', priority: PRIORITY_MED, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, s.panelFont, p, px, py, bg) });
    }
    // InstanceTimerOverlay: the timer in a box above the chat when so set.
    if (s.instanceTimer === 'INFOBOX' && t.timer != null) {
      const m = measureWith(x.world, s.panelFont);
      const p = panelLayout([{ left: 'Tick: ', right: String(t.timer), rightColour: t.timer === 0 ? rgba(37, 197, 79) : rgba(224, 60, 49) }], m('Tick:   ') + 15, s.panelFont, m);
      out.push({ name: 'InstanceTimerOverlay', position: 'ABOVE_CHATBOX_RIGHT', priority: 0.25, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, s.panelFont, p, px, py, bg) });
    }
    return out;
  },
};
