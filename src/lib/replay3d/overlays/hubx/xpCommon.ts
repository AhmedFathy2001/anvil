/**
 * What XP Globes and Customizable XP Drops read off the tape: each tick's xp gains (`xp`, [skill, amount]
 * pairs in Skill order), the real levels (`lv`), the game's xp counter (interface 122: the skill shown
 * and its xp), and the skill icons as the game's sprites. Pure apart from `spriteImage`.
 */
import type { SpriteFrame } from '../../hud/sprites';
import type { TapeFrame } from './types';

/** The stats tab's skill icons (sprite ids) in Skill order: Attack, Defence, Strength, Hitpoints, ... Sailing. */
export const SKILL_SPRITES: readonly number[] = [197, 199, 198, 203, 200, 201, 202, 212, 214, 208, 211, 213, 207, 210, 209, 205, 204, 206, 216, 217, 215, 220, 221, 228];
export const SKILL_NAMES: readonly string[] = [
  'Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking',
  'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Slayer', 'Farming', 'Runecraft', 'Hunter', 'Construction', 'Sailing',
];
export const ATTACK = 0, DEFENCE = 1, STRENGTH = 2, HITPOINTS = 3, RANGED = 4, MAGIC = 6;

/** A frame's `ui` patch, or undefined. */
export function uiOf(f: TapeFrame | undefined): Record<string, unknown> | undefined {
  const ui = f?.[5];
  return ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>) : undefined;
}

/** The tick's xp gains, [skill, amount] (the recorder sends only skills whose xp went up). */
export function xpGains(f: TapeFrame | undefined): [number, number][] {
  const v = uiOf(f)?.xp;
  if (!Array.isArray(v)) return [];
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < v.length; i += 2) {
    const s = v[i], a = v[i + 1];
    if (Number.isInteger(s) && s >= 0 && s < SKILL_SPRITES.length && Number.isInteger(a) && a > 0) out.push([s, a]);
  }
  return out;
}

/** The real levels from an `lv` patch (boosted levels then real ones), or null. */
export function realLevels(f: TapeFrame | undefined): number[] | null {
  const v = uiOf(f)?.lv;
  if (!Array.isArray(v) || v.length < 2) return null;
  return v.slice(v.length >> 1).map((n) => (Number.isInteger(n) ? n : 0));
}

/** Experience.getXpForLevel for levels 1..127 (index = level). */
const XP_FOR: number[] = (() => {
  const out = [0, 0];
  let points = 0;
  for (let lvl = 1; lvl < 127; lvl++) {
    points += Math.floor(lvl + 300 * Math.pow(2, lvl / 7));
    out.push(Math.floor(points / 4));
  }
  return out;
})();
export const MAX_SKILL_XP = 200_000_000;
export const MAX_VIRT_LEVEL = 126;

export function xpForLevel(level: number): number {
  return XP_FOR[Math.max(1, Math.min(127, level))];
}

/** Experience.getLevelForXp (virtual levels to 126). */
export function levelForXp(xp: number): number {
  let lo = 1;
  for (let l = 2; l <= MAX_VIRT_LEVEL; l++) if (XP_FOR[l] <= xp) lo = l;
  return lo;
}

/**
 * The game's xp counter (interface 122) as recorded: the skill whose icon it shows and the xp it reads,
 * or null when it shows the total, nothing or a skill it can't tell.
 */
export function counterXp(parts: unknown): [number, number] | null {
  if (!Array.isArray(parts)) return null;
  let skill = -1;
  let xp = -1;
  for (const p of parts) {
    if (!Array.isArray(p)) continue;
    if (p[0] === 0 && Number.isInteger(p[5])) {
      const s = SKILL_SPRITES.indexOf(p[5] as number);
      if (s >= 0) {
        if (skill >= 0 && skill !== s) return null;
        skill = s;
      }
    } else if (p[0] === 1) {
      const t = p.find((v) => typeof v === 'string') as string | undefined;
      if (t && /^\d{1,3}(,\d{3})*$/.test(t)) xp = Number(t.replace(/,/g, ''));
    }
  }
  return skill >= 0 && xp >= 0 && xp <= MAX_SKILL_XP ? [skill, xp] : null;
}

/** Whether the xp counter shows (interface 122 has parts): the game's xp drops are switched on (varbit 4702). */
export function counterOpen(parts: unknown): boolean {
  return Array.isArray(parts) && parts.some((p) => Array.isArray(p));
}

type Img = HTMLCanvasElement | OffscreenCanvas;
const images = new WeakMap<SpriteFrame, Img | null>();

/** A sprite's trimmed pixels as an image (SpritePixels.toBufferedImage), made once. */
export function spriteImage(f: SpriteFrame | null | undefined): Img | null {
  if (!f || !f.width || !f.height) return null;
  if (images.has(f)) return images.get(f) ?? null;
  let out: Img | null = null;
  try {
    const c = typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: f.width, height: f.height }) : new OffscreenCanvas(f.width, f.height);
    const g = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (g) {
      g.putImageData(new ImageData(new Uint8ClampedArray(f.rgba), f.width, f.height), 0, 0);
      out = c;
    }
  } catch {
    out = null;
  }
  images.set(f, out);
  return out;
}
