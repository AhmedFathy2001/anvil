/**
 * ToB QoL (damencs): of its many features, Maiden's crab health. Each Nylocas Matomenos starts at
 * its party size's health (75 in trios or fewer, 87 in fours, 100 in fives; 16 a player in Entry
 * mode) and loses each hitsplat a player dealt; its health is written at its feet in the plugin's
 * font, as hitpoints or a percentage, and crabs on the same tile are stacked a line apart upwards.
 * It is off by default ("Display Crabs Health": Off).
 *
 * The party size is the plugin's count of the ToB party orbs (varbits 6442-6446, not on the tape):
 * here, the players seen in the raid so far.
 */
import { project, textAt } from './ground';
import type { Argb } from '../parse';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, colourOr, oneOf, reader } from './util';

const GROUP = 'tobqol';
const WHITE: Argb = 0xffffffff;
/** The game's fonts (health.ts FONT_*; literal here, as the overlays' modules import each other). */
const FONT_SMALL = 494;
const FONT_REGULAR = 495;
const FONT_BOLD = 496;

export type HpDisplay = 'OFF' | 'PERCENT' | 'HITPOINTS';
export type FontType = 'REGULAR' | 'BOLD' | 'SMALL' | 'ARIAL' | 'CAMBRIA' | 'ROCKWELL' | 'SEGOE_UI' | 'TIMES_NEW_ROMAN' | 'VERDANA';

export interface TobQolSettings {
  crabHp: HpDisplay;
  crabProc: boolean;
  colour70s: Argb;
  colour50s: Argb;
  colour30s: Argb;
  fontType: FontType;
  fontSize: number;
}

export function tobQolSettings(m: ReadonlyMap<string, string>): TobQolSettings {
  const g = reader(m, GROUP);
  const size = Number(g('fontSize'));
  return {
    crabHp: oneOf(g('maidenCrabHPDisplayType'), ['OFF', 'PERCENT', 'HITPOINTS'] as const, 'OFF'),
    crabProc: bool(g('maidenCrabProcDisplay'), false),
    colour70s: colourOr(g('maiden70sColor'), WHITE),
    colour50s: colourOr(g('maiden50sColor'), WHITE),
    colour30s: colourOr(g('maiden30sColor'), WHITE),
    fontType: oneOf(g('fontType'), ['REGULAR', 'BOLD', 'SMALL', 'ARIAL', 'CAMBRIA', 'ROCKWELL', 'SEGOE_UI', 'TIMES_NEW_ROMAN', 'VERDANA'] as const, 'REGULAR'),
    fontSize: Number.isFinite(size) && size > 0 ? Math.min(40, size) : 16,
  };
}

/** Maiden's ids per mode (Entry, Normal, Hard), by her phase: before 70s, after 70s, after 50s, after 30s, dying. */
const MAIDEN: Record<'sm' | 'rg' | 'hm', number[]> = {
  sm: [10814, 10815, 10816, 10817, 10818, 10819],
  rg: [8360, 8361, 8362, 8363, 8364, 8365],
  hm: [10822, 10823, 10824, 10825, 10826, 10827],
};
const CRABS = new Set([10820, 8366, 10828]);
/** MaidenPhase: the crabs that spawn while she is in each form are the 70s, 50s or 30s. */
const PHASE_KEYS = ['70s', '50s', '30s'] as const;
export type PhaseKey = (typeof PHASE_KEYS)[number] | '*';

/** Hitsplat.isMine / isOthers: the damage (and blocks) players dealt. */
const PLAYER_HITS = new Set([12, 16, 18, 20, 22, 24, 43, 44, 45, 46, 47, 53, 55, 13, 17, 19, 21, 23, 25, 54]);

/** Hitpoints.MAIDEN_MATOMENOS for a mode and party size. */
export function crabBaseHp(mode: 'sm' | 'rg' | 'hm', party: number): number {
  if (party <= 0) return 0;
  if (mode === 'sm') return 16 * party;
  return party >= 5 ? 100 : party === 4 ? 87 : 75;
}

/** Health.truncatedPercent: one decimal (DecimalFormat "#.0", half-even), as Double.toString writes it. */
export function truncatedPercent(current: number, base: number): string {
  const v = (current / base) * 1000;
  const f = Math.floor(v);
  const r = v - f > 0.5 || (v - f === 0.5 && f % 2 === 1) ? f + 1 : f;
  const n = r / 10;
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

export interface Crab {
  key: string;
  /** NPC index, for the order crabs on one tile are listed in. */
  index: number;
  base: number;
  hp: number;
  phase: PhaseKey;
}

export interface TobQolTick {
  crabs: readonly Crab[];
}

type Row = readonly unknown[];

/** The crabs' health, tick by tick: made at full when they first show, less each player's hitsplat, gone when they go. */
export function tobQolTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => TobQolSettings | null): TobQolTick[] {
  const out: TobQolTick[] = [];
  let crabs = new Map<string, Crab>();
  const raiders = new Set<string>();
  let mode: 'sm' | 'rg' | 'hm' | null = null;
  let phase: PhaseKey = '*';
  let inRaid = false;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const rows = (Array.isArray(f[2]) ? f[2] : []) as Row[];
    let maiden: number | null = null;
    for (const a of rows) if (Array.isArray(a) && typeof a[1] === 'number' && Object.values(MAIDEN).some((ids) => ids.includes(a[1] as number))) maiden = a[1] as number;
    if (maiden != null) {
      if (!inRaid) raiders.clear();
      inRaid = true;
      // Instance.lazySetMode: the mode is taken from Maiden once; her form gives the crabs' phase.
      for (const k of ['sm', 'rg', 'hm'] as const) {
        const at = MAIDEN[k].indexOf(maiden);
        if (at < 0) continue;
        mode ??= k;
        phase = at < 3 ? PHASE_KEYS[at] : '*';
      }
      for (const a of rows) if (Array.isArray(a) && (a[0] === 'me' || String(a[0]).startsWith('p'))) raiders.add(String(a[0]));
    }
    const next = new Map<string, Crab>();
    for (const a of rows) {
      if (!Array.isArray(a) || !CRABS.has(a[1] as number)) continue;
      const key = String(a[0]);
      const had = crabs.get(key);
      if (had) next.set(key, had);
      else if (mode) {
        const base = crabBaseHp(mode, Math.min(5, raiders.size));
        next.set(key, { key, index: Number(key.slice(1)) || 0, base, hp: base, phase });
      }
    }
    for (const h of (Array.isArray(f[3]) ? f[3] : []) as Row[]) {
      if (!Array.isArray(h) || !PLAYER_HITS.has((h[2] as number) | 0)) continue;
      const c = next.get(String(h[0]));
      if (c) next.set(c.key, { ...c, hp: Math.max(0, c.hp - ((h[1] as number) | 0)) });
    }
    crabs = next;
    if (maiden == null && !crabs.size) {
      inRaid = false;
      mode = null;
      phase = '*';
    }
    out.push({ crabs: settingsAt(i) ? [...crabs.values()] : [] });
  }
  return out;
}

/** The plugin's font as the game's fonts have it (RS Regular, Bold, Small; a system font falls back to RS Regular). */
function fontOf(s: TobQolSettings): number {
  return s.fontType === 'BOLD' ? FONT_BOLD : s.fontType === 'SMALL' ? FONT_SMALL : FONT_REGULAR;
}
/** FontMetrics.getHeight of the RS fonts at 16 (the step between stacked crabs). */
const LINE = { [FONT_SMALL]: 12, [FONT_REGULAR]: 16, [FONT_BOLD]: 16 } as Record<number, number>;

/** One crab's text: its health and, with "Display Crab Proc", its phase, joined by " | ". */
export function crabText(s: TobQolSettings, c: Crab): string | null {
  const parts: string[] = [];
  if (s.crabHp !== 'OFF') parts.push(s.crabHp === 'PERCENT' ? truncatedPercent(c.hp, c.base) : String(c.hp));
  if (s.crabProc) parts.push(c.phase);
  return parts.length ? parts.join(' | ') : null;
}

export const tobQol: HubxPlugin<TobQolSettings, TobQolTick> = {
  id: 'tobQol',
  label: 'ToB QoL',
  hubName: 'tobqol',
  enableKey: 'theatreqolplugin',
  settings: tobQolSettings,
  timeline: tobQolTimeline,
  scene(x, s, tick) {
    if (!tick || s.crabHp === 'OFF' || !tick.crabs.length) return;
    const font = fontOf(s);
    const step = LINE[font] ?? 16;
    // Crabs grouped by their true tile (NPC.getWorldLocation), each group's lines stacked upwards;
    // each written at Actor.getCanvasTextLocation(text, 0): the ground under where it is drawn.
    const groups = new Map<string, { crab: Crab; at: [number, number] }[]>();
    for (const c of tick.crabs.filter((q) => q.hp > 0).sort((p, q) => p.index - q.index)) {
      const a = x.actors.find((q) => q.key === c.key);
      if (!a || a.plane !== x.plane || !x.world.inBounds(a.x, a.y)) continue;
      const at = project(x.cam, x.world.worldToScene(a.x, a.y, x.plane), x.w, x.h);
      if (!at) continue;
      const tile = a.trueTile ? a.trueTile.join(',') : `${Math.floor(a.x / 128)},${Math.floor(a.y / 128)}`;
      groups.set(tile, [...(groups.get(tile) ?? []), { crab: c, at }]);
    }
    for (const g of groups.values())
      g.forEach(({ crab: c, at }, k) => {
        const text = crabText(s, c);
        if (!text) return;
        const colour = c.phase === '70s' ? s.colour70s : c.phase === '50s' ? s.colour50s : c.phase === '30s' ? s.colour30s : WHITE;
        // renderTextLocation draws the colour opaque.
        textAt(x.c, x.world, text, at[0], at[1] - k * step * x.scale, (colour | 0xff000000) >>> 0, x.scale, font);
      });
  },
};
