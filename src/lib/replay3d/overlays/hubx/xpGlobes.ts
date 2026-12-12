/**
 * XP Globes (RuneLite's own, off unless switched on): a round globe per skill that gained xp, in a row
 * at the top centre of the game view, each showing the skill's icon and a ring of progress to the
 * next level in the skill's colour. A globe stays the plugin's duration (10 s) after the skill's last
 * gain; at most five show, ordered by skill, the oldest going when a sixth comes.
 *
 * The tape has the gains and the real levels, not the xp itself: a skill's xp is read off the game's
 * xp counter when it shows that skill, else taken as the middle of what its levels allow (newer tapes
 * could carry it; see the report).
 */
import type { Argb } from '../parse';
import { colourOr, int, bool, rgba } from './util';
import type { HubxPanel, HubxPlugin, HubxScene, TapeFrame } from './types';
import { tickTimes } from './reminderTape';
import { counterXp, levelForXp, MAX_SKILL_XP, MAX_VIRT_LEVEL, realLevels, SKILL_SPRITES, spriteImage, uiOf, xpForLevel, xpGains } from './xpCommon';

export interface XpGlobesSettings {
  hideMaxed: boolean;
  customArc: boolean;
  arcColour: Argb;
  outline: Argb;
  background: Argb;
  arcWidth: number;
  size: number;
  /** Seconds a globe stays after its skill's last gain. */
  duration: number;
  vertical: boolean;
}

export interface Globe {
  skill: number;
  /** When the skill last gained (replay ms: the playback's tick times). */
  time: number;
  /** Its xp then (read off the counter, or the middle of what its level allows). */
  xp: number;
  /** Whether `xp` was read rather than guessed. */
  known: boolean;
}

export interface XpGlobesTick {
  globes: readonly Globe[];
}

/** SkillColor, in Skill order (Sailing has none in RuneLite: the custom arc colour's default stands in). */
const SKILL_COLOURS: readonly Argb[] = [
  rgba(155, 32, 7), rgba(98, 119, 190), rgba(4, 149, 90), rgba(131, 126, 126), rgba(109, 144, 23), rgba(159, 147, 35), rgba(50, 80, 193),
  rgba(112, 35, 134), rgba(52, 140, 37), rgba(3, 141, 125), rgba(106, 132, 164), rgba(189, 120, 25), rgba(151, 110, 77), rgba(108, 107, 82),
  rgba(93, 143, 167), rgba(7, 133, 9), rgba(58, 60, 137), rgba(108, 52, 87), rgba(100, 100, 100), rgba(101, 152, 63), rgba(170, 141, 26),
  rgba(92, 89, 65), rgba(130, 116, 95), rgba(255, 200, 0),
];
const MAXIMUM_SHOWN_GLOBES = 5;
const MINIMUM_STEP = 10;
const PROGRESS_BACKGROUND_SIZE = 5;
const GLOBE_ICON_RATIO = 0.65;
/** The plugin drops expired globes on a one-second schedule: half a second late on average. */
const EXPIRY_SLACK_MS = 500;
const MAX_REAL_LEVEL = 99;

export function xpGlobesSettings(m: ReadonlyMap<string, string>): XpGlobesSettings {
  const g = (k: string) => m.get(`xpglobes.${k}`);
  return {
    hideMaxed: bool(g('hideMaxed'), false),
    customArc: bool(g('enableCustomArcColor'), false),
    arcColour: colourOr(g('Progress arc color'), rgba(255, 200, 0)),
    outline: colourOr(g('Progress orb outline color'), rgba(0, 0, 0)),
    background: colourOr(g('Progress orb background color'), rgba(128, 128, 128, 127)),
    arcWidth: int(g('Progress arc width'), 2, 0, 64),
    size: int(g('Orb size'), 40, 1, 400),
    duration: int(g('Orb duration'), 10, 0, 3600),
    vertical: bool(g('alignOrbsVertically'), false),
  };
}

/**
 * Each skill's xp before the tape starts: the counter's reading less what was gained up to it, else
 * the middle of what every recorded real level allows (99s: the middle of the virtual level it would
 * then be in).
 */
export function startXp(frames: readonly TapeFrame[]): { xp: number[]; known: boolean[] } {
  const n = SKILL_SPRITES.length;
  const gained = new Array<number>(n).fill(0);
  const lo = new Array<number>(n).fill(0);
  const hi = new Array<number>(n).fill(Infinity);
  const read = new Array<number>(n).fill(NaN);
  let levels: number[] | null = null;
  const bound = (s: number) => {
    const l = levels?.[s] ?? 0;
    if (l <= 0) return;
    lo[s] = Math.max(lo[s], xpForLevel(l) - gained[s]);
    if (l < MAX_REAL_LEVEL) hi[s] = Math.min(hi[s], xpForLevel(l + 1) - 1 - gained[s]);
  };
  for (const f of frames) {
    for (const [s, a] of xpGains(f)) gained[s] += a;
    const lv = realLevels(f);
    if (lv) levels = lv;
    for (let s = 0; s < n; s++) bound(s);
    const c = counterXp(uiOf(f)?.w122);
    if (c && Number.isNaN(read[c[0]])) read[c[0]] = c[1] - gained[c[0]];
  }
  const xp: number[] = [];
  const known: boolean[] = [];
  for (let s = 0; s < n; s++) {
    if (!Number.isNaN(read[s])) {
      xp.push(Math.max(0, read[s]));
      known.push(true);
      continue;
    }
    const a = lo[s];
    // Past 99 the level says nothing more: the band of the virtual level the lowest xp is in.
    const b = Number.isFinite(hi[s]) && hi[s] >= a ? hi[s] : xpForLevel(levelForXp(a) + 1) - 1;
    xp.push(Math.floor((a + Math.max(a, b)) / 2));
    known.push(false);
  }
  return { xp, known };
}

/** The globes showing on each tick (XpGlobesPlugin.onStatChanged, addXpGlobe, removeExpiredXpGlobes). */
export function xpGlobesTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => XpGlobesSettings | null): XpGlobesTick[] {
  const start = startXp(frames);
  const times = tickTimes(frames);
  const xp = start.xp.slice();
  let levels: number[] | null = null;
  let list: Globe[] = [];
  const out: XpGlobesTick[] = [];
  const none: XpGlobesTick = { globes: [] };
  let last: XpGlobesTick = none;
  frames.forEach((f, i) => {
    const ms = times[i];
    const lv = realLevels(f);
    if (lv) levels = lv;
    const gains = xpGains(f);
    for (const [s, a] of gains) xp[s] += a;
    const set = settingsAt(i);
    if (!set) {
      // Off: its list empties (shutDown keeps it, but nothing draws; starting again begins afresh).
      if (list.length) list = [];
      out.push((last = none));
      return;
    }
    let changed = false;
    const expiry = set.duration * 1000 + EXPIRY_SLACK_MS;
    if (list.some((g) => g.time + expiry <= ms)) {
      list = list.filter((g) => g.time + expiry > ms);
      changed = true;
    }
    for (const [s] of gains) {
      if (set.hideMaxed && (levels?.[s] ?? 0) >= MAX_REAL_LEVEL) continue;
      const globe: Globe = { skill: s, time: ms, xp: Math.min(MAX_SKILL_XP, xp[s]), known: start.known[s] };
      const at = list.findIndex((g) => g.skill >= s);
      if (at >= 0 && list[at].skill === s) list = list.map((g, k) => (k === at ? globe : g));
      else {
        list = [...list];
        list.splice(at < 0 ? list.length : at, 0, globe);
        if (list.length > MAXIMUM_SHOWN_GLOBES) {
          let oldest = 0;
          for (let k = 1; k < list.length; k++) if (list[k].time < list[oldest].time) oldest = k;
          list.splice(oldest, 1);
        }
      }
      changed = true;
    }
    if (changed) last = { globes: list };
    out.push(last);
  });
  return out;
}

/** Progress to the next level, 0..1 (XpStateSingle's goals without a set goal: the virtual level's band). */
export function levelProgress(xp: number): number {
  const level = levelForXp(xp);
  const startXp = xpForLevel(level);
  const endXp = level + 1 <= MAX_VIRT_LEVEL ? xpForLevel(level + 1) : MAX_SKILL_XP;
  return endXp > startXp ? (xp - startXp) / (endXp - startXp) : 1;
}

/** XpGlobesOverlay's size for `n` globes (its odd sum kept: one arc offset per globe, gaps between). */
export function globesSize(n: number, s: XpGlobesSettings): { w: number; h: number; offset: number } {
  const offset = Math.ceil(Math.max(PROGRESS_BACKGROUND_SIZE, s.arcWidth) / 2);
  const length = n * (s.size + offset) + MINIMUM_STEP * (n - 1);
  const across = s.size + offset * 2;
  return s.vertical ? { w: across, h: length, offset } : { w: length, h: across, offset };
}

/** The icon's size in the globe (ImageUtil.resizeImage keeping the aspect: the longer side to the size). */
export function iconSize(w: number, h: number, s: XpGlobesSettings): [number, number] {
  const size = Math.trunc((s.size - s.arcWidth) * GLOBE_ICON_RATIO);
  if (size <= 0 || w <= 0 || h <= 0) return [0, 0];
  return w > h ? [size, Math.max(1, Math.trunc((h * size) / w))] : [Math.max(1, Math.trunc((w * size) / h)), size];
}

const css = (c: Argb) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${(c >>> 24) / 255})`;

function drawGlobe(c: CanvasRenderingContext2D, x: HubxScene, s: XpGlobesSettings, g: Globe, gx: number, gy: number): void {
  const d = s.size;
  const r = d / 2;
  const cx = gx + r;
  const cy = gy + r;
  // The background, filled and drawn round with the default 1 px stroke.
  c.beginPath();
  c.ellipse(cx, cy, r, r, 0, 0, Math.PI * 2);
  c.fillStyle = css(s.background);
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = css(s.background);
  c.stroke();
  const frame = x.world.sprite?.(SKILL_SPRITES[g.skill]);
  const img = spriteImage(frame);
  if (img && frame) {
    const [iw, ih] = iconSize(frame.width, frame.height, s);
    if (iw > 0) {
      c.save();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(img, gx + Math.trunc(d / 2) - Math.trunc(iw / 2), gy + Math.trunc(d / 2) - Math.trunc(ih / 2), iw, ih);
      c.restore();
    }
  }
  // The outline all round, then the progress from the top, clockwise (Arc2D from 90 degrees, extent negative).
  c.lineCap = 'butt';
  c.lineWidth = PROGRESS_BACKGROUND_SIZE;
  c.strokeStyle = css(s.outline);
  c.beginPath();
  c.ellipse(cx, cy, r, r, 0, 0, Math.PI * 2);
  c.stroke();
  const p = Math.max(0, Math.min(1, levelProgress(g.xp)));
  if (p > 0 && s.arcWidth > 0) {
    c.lineWidth = s.arcWidth;
    c.strokeStyle = css(s.customArc ? s.arcColour : SKILL_COLOURS[g.skill]);
    c.beginPath();
    c.ellipse(cx, cy, r, r, 0, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    c.stroke();
  }
}

export const xpGlobes: HubxPlugin<XpGlobesSettings, XpGlobesTick> = {
  id: 'xpGlobes',
  label: 'XP Globes',
  hubName: null,
  enableKey: 'xpglobesplugin',
  enabledByDefault: false,
  settings: xpGlobesSettings,
  timeline: xpGlobesTimeline,
  panels(x, s, t) {
    const expiry = s.duration * 1000 + EXPIRY_SLACK_MS;
    const shown = (t?.globes ?? []).filter((g) => g.time <= x.ms && x.ms < g.time + expiry);
    if (!shown.length) return [];
    const { w, h, offset } = globesSize(shown.length, s);
    const panel: HubxPanel = {
      name: 'XpGlobesOverlay',
      position: 'TOP_CENTER',
      priority: 0.25,
      w,
      h,
      draw(c, px, py) {
        let at = offset;
        for (const g of shown) {
          c.save();
          drawGlobe(c, x, s, g, px + (s.vertical ? offset : at), py + (s.vertical ? at : offset));
          c.restore();
          at += MINIMUM_STEP + s.size;
        }
      },
    };
    return [panel];
  },
};
