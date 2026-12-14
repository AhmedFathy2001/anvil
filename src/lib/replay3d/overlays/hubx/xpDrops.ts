/**
 * Customizable XP Drops (hub): its own xp drops in place of the game's, a line per tick's gains (the
 * skills' icons, then the amount) rising from the bottom of its box at the top right and fading, and,
 * when switched on, the hit the Hitpoints xp says was dealt ("47 (12)"). Behaviour from the plugin
 * (XpDropOverlayManager, XpDropOverlay); its hit rules and NPC table are ported (xpHit.ts, xpBonus.ts).
 *
 * The game's own drops go (the HUD leaves them out while `hidesVanilla`). The drops show only while
 * the game's xp drops are switched on (varbit 4702), which the tape tells by its xp counter showing.
 */
import type { Argb } from '../parse';
import { lineHeight, measureWith, shadowText } from './draw';
import type { HubxPanel, HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, colourOr, int, num, oneOf, rgba } from './util';
import { tickTimes } from './reminderTape';
import { parseEarlyXp } from '../../hud/state';
import { ATTACK, counterOpen, DEFENCE, HITPOINTS, MAGIC, RANGED, SKILL_NAMES, SKILL_SPRITES, spriteImage, STRENGTH, uiOf, xpGains } from './xpCommon';
import { hitFromXp, npcModifier, parseUserModifiers, playerModifier, toaHud, type ToaState } from './xpHit';

type Style = 'DEFAULT' | 'MELEE' | 'MAGE' | 'RANGE';
const FONTS = ['SMALL', 'REGULAR', 'BOLD'] as const;
type FontName = (typeof FONTS)[number];
const BACKGROUNDS = ['NONE', 'SHADOW', 'OUTLINE'] as const;
const HIT_ICONS = ['NO_ICON', 'HITSPLAT', 'HITSPLAT_SKILL', 'SKILL'] as const;

export interface XpDropsSettings {
  use: boolean;
  grouped: boolean;
  /** Frames (50 a second) between drops shown together. */
  groupedDelay: number;
  ySpeed: number;
  up: boolean;
  xSpeed: number;
  left: boolean;
  /** Frames a drop lives. */
  frames: number;
  fadeOut: boolean;
  showIcons: boolean;
  colours: Record<Style, Argb>;
  font: FontName;
  background: (typeof BACKGROUNDS)[number];
  iconSize: number;
  attached: boolean;
  filtered: ReadonlySet<string>;
  prefix: string;
  suffix: string;
  showHit: boolean;
  neverGroupHit: boolean;
  hitPrefix: string;
  hitSuffix: string;
  filteredForHits: ReadonlySet<string>;
  multiplier: number;
  hitColour: Argb;
  hitColourOverride: boolean;
  hitIcon: (typeof HIT_ICONS)[number];
  modifiers: ReadonlyMap<number, number>;
  centred: boolean;
  centreOnText: boolean;
  priority: number;
  /** The game's own drops are hidden (or kept, with the hit added, when only the hit is wanted). */
  hidesVanilla: boolean;
}

/** One line in flight. */
export interface Drop {
  /** When it was put in flight (replay ms, the playback's tick times) and its frame then (below 0: it waits that many frames). */
  ms: number;
  offset: number;
  amount: number;
  /** Skill ordinals whose icons show, left to right. */
  skills: readonly number[];
  hitsplat: boolean;
  hit: number;
  style: Style;
  /** A predicted hit's own line. */
  predicted: boolean;
}

export interface XpDropsTick {
  drops: readonly Drop[];
  /** The game's xp drops are switched on. */
  open: boolean;
}

/** CustomizableXpDropsPlugin.SKILL_PRIORITY: the game's own drops' order (Skill ordinal to priority). */
export const SKILL_PRIORITY: readonly number[] = [1, 5, 2, 6, 3, 7, 4, 15, 17, 18, 0, 16, 11, 14, 13, 9, 8, 10, 19, 20, 12, 22, 21, 23];
const FPS = 50;
const FRAME_MS = 1000 / FPS;
const HITSPLAT_SPRITE = 1359;
const WHITE = rgba(255, 255, 255);
/** The widest the plugin sizes its box for. */
const XP_FORMAT_PATTERN = '###,###,###';
/** Hitsplat types the local player deals (HitsplatID *_ME). */
const MY_HITS = new Set([12, 16, 18, 20, 22, 24, 43, 44, 45, 46, 47, 53, 55]);

const csv = (v: string | undefined) =>
  new Set(
    (v ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .flatMap((s) => (s === 'runecrafting' ? [s, 'runecraft'] : [s])),
  );

export function xpDropsSettings(m: ReadonlyMap<string, string>): XpDropsSettings {
  const g = (k: string) => m.get(`CustomizableXPDrops.${k}`);
  const white = (k: string) => colourOr(g(k), WHITE);
  const use = bool(g('useCustomizableXpDrops'), true);
  const showHit = bool(g('showPredictedHit'), false);
  const hideVanilla = bool(g('xpDropsHideVanilla'), true);
  return {
    use,
    grouped: bool(g('grouped'), true),
    groupedDelay: int(g('groupedDelay'), 20, 0, 1000),
    ySpeed: int(g('yPixelsPerSecond'), 44, 0, 1000),
    up: g('yDirection') !== 'DOWN',
    xSpeed: int(g('xPixelsPerSecond'), 0, 0, 1000),
    left: g('xDirection') !== 'RIGHT',
    frames: int(g('framesPerDrop'), 100, 0, 10000),
    fadeOut: bool(g('fadeOut'), true),
    showIcons: bool(g('showIcons'), true),
    colours: { DEFAULT: white('xpDropColor'), MELEE: white('xpDropColorMelee'), MAGE: white('xpDropColorMage'), RANGE: white('xpDropColorRange') },
    font: oneOf(g('xpDropFontType'), FONTS, 'REGULAR'),
    background: oneOf(g('xpDropBackground'), BACKGROUNDS, 'SHADOW'),
    iconSize: int(g('iconSizeOverride'), 0, 0, 200),
    attached: bool(g('attachToPlayer'), false) || bool(g('attachToTarget'), false),
    filtered: csv(g('skillsToFilter')),
    prefix: (g('xpDropPrefix') ?? '').slice(0, 40),
    suffix: (g('xpDropSuffix') ?? '').slice(0, 40),
    showHit,
    neverGroupHit: bool(g('neverGroupPredictedHit'), false),
    hitPrefix: (g('predictedHitPrefix') ?? '').slice(0, 40),
    hitSuffix: (g('predictedHitSuffix') ?? '').slice(0, 40),
    filteredForHits: csv(g('skillsToFilterForPredictedHits')),
    multiplier: num(g('xpMultiplier'), 1, -1e6, 1e6),
    hitColour: white('predictedHitColor'),
    hitColourOverride: bool(g('predictedHitColorOverride'), false),
    hitIcon: oneOf(g('predictedHitIcon'), HIT_ICONS, 'HITSPLAT'),
    modifiers: parseUserModifiers((g('predictedHitModifiers') ?? '').slice(0, 20000)),
    centred: bool(g('xpDropForceCentered'), false),
    centreOnText: g('xpDropCenterOn') === 'TEXT',
    priority: num(g('xpDropOverlayPriority1'), 0.75, -10, 10),
    hidesVanilla: hideVanilla && !(showHit && !use),
  };
}

/** The prayers (varp 83 bits) XpPrayer knows, in its order, and the drop style each gives. */
const PRAYER_STYLES: readonly [number, Style][] = [
  [1, 'MELEE'], [2, 'MELEE'], [3, 'RANGE'], [4, 'MAGE'], [6, 'MELEE'], [7, 'MELEE'], [11, 'RANGE'], [12, 'MAGE'], [14, 'MELEE'], [15, 'MELEE'],
  [19, 'RANGE'], [20, 'MAGE'], [25, 'MELEE'], [26, 'MELEE'], [24, 'RANGE'], [27, 'MAGE'],
];

/** The first offensive prayer on, as XpPrayer goes through them. */
export function prayerStyle(pray: number): Style {
  for (const [bit, style] of PRAYER_STYLES) if (pray & (1 << bit)) return style;
  return 'DEFAULT';
}

/**
 * CustomizableXpDropsPlugin.matchPrayerStyle. The attack style is not on the tape; the tick's combat
 * xp says it: magic xp casting (with defence, defensively), ranged xp ranging (with defence,
 * longrange), else the melee skills that gained.
 */
export function dropStyle(skill: number, prayer: Style, gained: ReadonlySet<number>): Style {
  if (prayer === 'DEFAULT') return 'DEFAULT';
  const kind: Style = gained.has(MAGIC) ? 'MAGE' : gained.has(RANGED) ? 'RANGE' : [ATTACK, STRENGTH, DEFENCE].some((s) => gained.has(s)) ? 'MELEE' : 'DEFAULT';
  const skills = kind === 'MAGE' ? [MAGIC, DEFENCE] : kind === 'RANGE' ? [RANGED, DEFENCE] : kind === 'MELEE' ? [ATTACK, STRENGTH, DEFENCE] : [];
  if (kind === prayer && skills.includes(skill) && gained.has(skill)) return prayer;
  if (skill === MAGIC && prayer === 'MAGE') return 'MAGE';
  return 'DEFAULT';
}

/** The attack style's first skill (the predicted hit's skill icon). */
function styleSkill(gained: ReadonlySet<number>): number | null {
  for (const s of [MAGIC, RANGED, ATTACK, STRENGTH, DEFENCE]) if (gained.has(s)) return s;
  return null;
}

/** A drop's frame at `ms` (frames run at 50 a second from when it was put in flight). */
export const frameAt = (d: Drop, ms: number) => d.offset + (ms - d.ms) / FRAME_MS;

/** The lines one tick's gains put in flight (XpDropOverlayManager.pollDrops), before their frames are set. */
export function tickDrops(gains: readonly [number, number][], hit: number, prayer: Style, s: XpDropsSettings): Omit<Drop, 'ms' | 'offset'>[] {
  const gained = new Set(gains.map(([k]) => k));
  const totalHit = s.showHit ? hit : 0;
  const filteredHit = gains.some(([k]) => s.filteredForHits.has(SKILL_NAMES[k].toLowerCase()));
  let style: Style = 'DEFAULT';
  for (const [k] of gains) {
    const st = dropStyle(k, prayer, gained);
    if (st !== 'DEFAULT') style = st;
  }
  const out: Omit<Drop, 'ms' | 'offset'>[] = [];
  if (s.showHit && s.neverGroupHit && totalHit > 0 && !filteredHit) {
    const sk = styleSkill(gained);
    const withSkill = s.hitIcon === 'SKILL' || s.hitIcon === 'HITSPLAT_SKILL';
    const withSplat = s.hitIcon === 'HITSPLAT' || s.hitIcon === 'HITSPLAT_SKILL';
    out.push({ amount: totalHit, skills: withSkill && sk != null ? [sk] : [], hitsplat: withSplat, hit: 0, style, predicted: true });
  }
  const hitOnLine = s.neverGroupHit || filteredHit ? 0 : totalHit;
  const kept = gains.filter(([k]) => !s.filtered.has(SKILL_NAMES[k].toLowerCase())).sort((a, b) => SKILL_PRIORITY[a[0]] - SKILL_PRIORITY[b[0]]);
  if (s.grouped) {
    const amount = kept.reduce((n, [, a]) => n + a, 0);
    if (amount > 0) out.push({ amount, skills: s.showIcons ? [...new Set(kept.map(([k]) => k))] : [], hitsplat: false, hit: hitOnLine, style, predicted: false });
  } else {
    const bySkill = new Map<number, number>();
    for (const [k, a] of kept) bySkill.set(k, (bySkill.get(k) ?? 0) + a);
    for (const [k, a] of bySkill) out.push({ amount: a, skills: s.showIcons ? [k] : [], hitsplat: false, hit: hitOnLine, style, predicted: false });
  }
  return out;
}

/** What the plugin knows of the player's target: NPC ids by key, and its last target. */
interface Targets {
  npc: Map<string, number>;
  last: string | null;
}

/**
 * The drops in flight on each tick. A tick's lines are put in flight together, each `groupedDelay`
 * frames after the one before, and never sooner than that after the last line still flying.
 */
export function xpDropsTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => XpDropsSettings | null): XpDropsTick[] {
  const out: XpDropsTick[] = [];
  let flying: Drop[] = [];
  let open = true;
  let pray = 0;
  const toa: ToaState = { raidLevel: 0, partySize: 1, pathLevel: 0 };
  const tg: Targets = { npc: new Map(), last: null };
  const times = tickTimes(frames);
  let last: XpDropsTick = { drops: [], open };
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const ms = times[i];
    const ui = uiOf(f);
    if (ui && 'w122' in ui) open = counterOpen(ui.w122);
    if (ui && typeof ui.pray === 'number') pray = ui.pray;
    if (ui && 'w481' in ui) Object.assign(toa, toaHud(ui.w481));
    const interacting = readActors(f, tg);
    if (interacting) tg.last = interacting;
    const s = settingsAt(i);
    if (!s) {
      if (flying.length || last.drops.length || last.open !== open) last = { drops: (flying = []), open };
      out.push(last);
      continue;
    }
    let changed = last.open !== open;
    const alive = flying.filter((d) => frameAt(d, ms) <= s.frames + 1);
    if (alive.length !== flying.length) {
      flying = alive;
      changed = true;
    }
    // A window's first tick (a live viewer's buffer cut at a teleport): the drops just before it, at their time.
    const ticks: [[number, number][], number][] = i === 0 ? parseEarlyXp(f).map((e) => [e.drops.map((d) => [d.skill, d.amount] as [number, number]), ms - e.before * 600]) : [];
    ticks.push([xpGains(f), ms]);
    for (const [gains, gainMs] of ticks) {
      if (!gains.length) continue;
      const hp = gains.find(([k]) => k === HITPOINTS)?.[1] ?? 0;
      let hit = 0;
      if (s.showHit && hp > 0) {
        const target = interacting ?? tg.last ?? nextTargetByHit(frames, i, tg);
        const mod = target == null ? null : target.startsWith('p') ? playerModifier(126) : target.startsWith('n') ? npcModifier(tg.npc.get(target) ?? -1, toa, s.modifiers) : null;
        if (mod != null) hit = hitFromXp(hp, mod, s.multiplier);
      }
      const lines = tickDrops(gains, hit, prayerStyle(pray), s);
      if (lines.length) {
        const prev = flying[flying.length - 1];
        const lastFrame = Math.min(0, prev ? frameAt(prev, gainMs) - s.groupedDelay : 0);
        flying = [...flying, ...lines.map((l, k) => ({ ...l, ms: gainMs, offset: -k * s.groupedDelay + lastFrame }))];
        changed = true;
      }
    }
    // Those from before the window already done by now.
    if (i === 0 && flying.some((d) => frameAt(d, ms) > s.frames + 1)) flying = flying.filter((d) => frameAt(d, ms) <= s.frames + 1);
    if (changed) last = { drops: flying, open };
    out.push(last);
  }
  return out;
}

/** Notes the NPCs' ids; the key the player is interacting with this tick (newer tapes), or null. */
function readActors(f: TapeFrame, tg: Targets): string | null {
  const rows = f[2];
  if (!Array.isArray(rows)) return null;
  let target: string | null = null;
  for (const r of rows) {
    if (!Array.isArray(r) || typeof r[0] !== 'string') continue;
    if (r[0].startsWith('n') && Number.isInteger(r[1])) tg.npc.set(r[0], r[1] as number);
    if (r[0] === 'me' && typeof r[16] === 'string') target = r[16];
  }
  return target;
}

/** Older tapes (no interacting): the actor the player's next hitsplat lands on within 8 ticks. */
function nextTargetByHit(frames: readonly TapeFrame[], i: number, tg: Targets): string | null {
  for (let j = i; j < Math.min(frames.length, i + 9); j++) {
    const hits = frames[j][3];
    if (!Array.isArray(hits)) continue;
    for (const h of hits) {
      if (Array.isArray(h) && typeof h[0] === 'string' && h[0] !== 'me' && MY_HITS.has(Number(h[2]))) {
        readActors(frames[j], tg);
        return h[0];
      }
    }
  }
  return null;
}

/** DecimalFormat("###,###,###"). */
const format = (n: number) => Math.trunc(n).toLocaleString('en-US');

/** The line's text in coloured pieces (XpDropOverlayUtilities.getDropText). */
export function dropText(d: Drop, s: XpDropsSettings): { text: string; colour: Argb }[] {
  const colour = d.predicted && s.hitColourOverride ? s.hitColour : s.colours[d.style];
  const pieces = [{ text: d.predicted ? s.hitPrefix + format(d.amount) + s.hitSuffix : s.prefix + format(d.amount) + s.suffix, colour }];
  if (d.hit > 0) pieces.push({ text: ` (${s.hitPrefix}${d.hit}${s.hitSuffix})`, colour: s.hitColourOverride ? s.hitColour : colour });
  return pieces;
}

/** A drop's alpha at frame `frame` (fading over the last third of its life). */
export function dropAlpha(frame: number, s: XpDropsSettings): number {
  if (!s.fadeOut) return 255;
  const threshold = Math.trunc(0.66 * s.frames);
  if (frame <= threshold) return 255;
  const fade = Math.max(0, Math.min(1, (Math.trunc(frame) - threshold) / (s.frames - threshold)));
  return Math.max(0, 255 - fade * 255);
}

/** FontMetrics.getMaxAscent of RuneLite's fonts, by the game font standing in. */
const MAX_ASCENT: Record<number, number> = { 494: 11, 495: 12, 496: 12 };

function fontId(name: FontName): number {
  return name === 'SMALL' ? 494 : name === 'BOLD' ? 496 : 495;
}

/** The box (XpDropOverlay.render's dimension), game pixels. */
export function dropBox(s: XpDropsSettings, patternWidth: number, font: number): { w: number; h: number } {
  return {
    w: Math.trunc(patternWidth + Math.abs((s.frames * s.xSpeed) / FPS)),
    h: Math.trunc(lineHeight(font) + Math.abs((s.frames * s.ySpeed) / FPS)),
  };
}

function drawDrops(c: CanvasRenderingContext2D, x: HubxScene, s: XpDropsSettings, drops: readonly Drop[], px: number, py: number, font: number, box: { w: number; h: number }): void {
  const measure = measureWith(x.world, font);
  const height = lineHeight(font);
  const ascent = MAX_ASCENT[font] ?? 12;
  const iconBase = s.iconSize > 0 ? s.iconSize : height;
  for (const d of drops) {
    const frame = frameAt(d, x.ms);
    if (frame < 0 || frame > s.frames + 1) continue;
    const moved = Math.max(0, frame);
    const xStart = (s.xSpeed / FPS) * (s.left ? -1 : 1) * moved;
    const yStart = (s.ySpeed / FPS) * (s.up ? -1 : 1) * moved;
    const alpha = Math.round(dropAlpha(frame, s));
    if (alpha <= 0) continue;
    const pieces = dropText(d, s);
    const textW = pieces.reduce((n, p) => n + measure(p.text), 0);
    const textY = Math.trunc(s.up ? box.h + yStart + ascent - height : yStart + ascent);
    const icons = iconList(x, d, iconBase);
    const iconsW = icons.reduce((n, ic) => n + ic.w + 2, 0);
    let textX: number;
    let iconX: number;
    let rtl = true;
    if (s.centred) {
      textX = Math.trunc(s.centreOnText ? box.w / 2 - textW / 2 + xStart : box.w / 2 - (textW + iconsW) / 2 + iconsW + xStart);
      iconX = textX - 2;
    } else if (!s.left) {
      iconX = Math.trunc(xStart);
      textX = iconX + iconsW;
      rtl = false;
    } else {
      textX = Math.trunc(box.w + xStart - textW);
      iconX = textX - 2;
    }
    let tx = px + textX;
    for (const p of pieces) {
      const colour = (((p.colour >>> 24) === 255 ? alpha : Math.min(alpha, p.colour >>> 24)) << 24 | (p.colour & 0xffffff)) >>> 0;
      if (s.background === 'NONE') shadowTextPlain(c, x, font, p.text, tx, py + textY, colour);
      else shadowText(c, x.world, font, p.text, tx, py + textY, colour, s.background === 'OUTLINE');
      tx += measure(p.text);
    }
    const iy = py + textY - ascent;
    let ix = px + iconX;
    c.save();
    c.globalAlpha *= alpha / 255;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    for (const ic of icons) {
      const y = iy + Math.trunc(height / 2) - Math.trunc(ic.h / 2);
      c.drawImage(ic.img, rtl ? ix - ic.w : ix, y, ic.w, ic.h);
      ix += rtl ? -(ic.w + 2) : ic.w + 2;
    }
    c.restore();
  }
}

/** Text with no shadow (Background NONE). */
function shadowTextPlain(c: CanvasRenderingContext2D, x: HubxScene, font: number, text: string, px: number, py: number, colour: Argb): void {
  const img = x.world.text?.(font, text, colour & 0xffffff, true);
  if (!img) return;
  c.save();
  c.globalAlpha *= (colour >>> 24) / 255;
  c.drawImage(img.img, px, py - img.ascent);
  c.restore();
}

/** The icons in drawing order (right to left when the drop runs leftwards: highest priority first). */
function iconList(x: HubxScene, d: Drop, base: number): { img: CanvasImageSource; w: number; h: number }[] {
  const out: { img: CanvasImageSource; w: number; h: number }[] = [];
  const size = Math.max(base, 18);
  for (const k of [...d.skills].sort((a, b) => SKILL_PRIORITY[b] - SKILL_PRIORITY[a])) {
    const f = x.world.sprite?.(SKILL_SPRITES[k]);
    const img = spriteImage(f);
    if (!img || !f) continue;
    out.push({ img, w: Math.trunc((f.width * size) / 25), h: Math.trunc((f.height * size) / 25) });
  }
  if (d.hitsplat) {
    const img = spriteImage(x.world.sprite?.(HITSPLAT_SPRITE));
    const sq = Math.max(base - 4, 14);
    if (img) out.push({ img, w: sq, h: sq });
  }
  return out;
}

export const xpDrops: HubxPlugin<XpDropsSettings, XpDropsTick> = {
  id: 'xpDrops',
  label: 'Customizable XP Drops',
  hubName: 'customizable-xp-drops',
  enableKey: 'customizablexpdropsplugin',
  settings: xpDropsSettings,
  timeline: xpDropsTimeline,
  panels(x, s, t) {
    if (!s.use || s.attached) return [];
    const font = fontId(s.font);
    const box = dropBox(s, measureWith(x.world, font)(XP_FORMAT_PATTERN), font);
    const drops = t?.open ? t.drops : [];
    const panel: HubxPanel = {
      name: 'XpDropOverlay',
      position: 'TOP_RIGHT',
      priority: s.priority,
      w: box.w,
      h: box.h,
      draw(c, px, py) {
        if (drops.length) drawDrops(c, x, s, drops, px, py, font, box);
      },
    };
    return [panel];
  },
};
