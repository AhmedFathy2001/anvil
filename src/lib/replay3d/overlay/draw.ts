/**
 * The branding compositor: draws the corner mark, title card, end card and moment lower-thirds onto a
 * 2D canvas over an already-drawn scene frame. Used for every exported frame and for the Director's
 * preview, so what you see is what you export. Sizes scale with the frame's short side (720 = 1).
 */
import { ease } from '../camera/shots';
import { JAGEX_NOTICE, momentAt, phaseAt, type Branding, type MomentCard } from './timeline';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The site palette (globals.css). */
export const PALETTE = {
  gold: '#e0aa1e',
  goldLight: '#ffd35c',
  goldDark: '#7a5f18',
  cardBg: '#1c1714',
  cardBorder: '#332a22',
  brownDark: '#100d0c',
};

export interface OverlayFonts {
  /** Display face (the site's Fraunces), for titles and the wordmark. */
  display: string;
  /** Body face. */
  body: string;
}

/** The page's own fonts when on the site (next/font sets CSS variables), else close stand-ins. */
export function pageFonts(): OverlayFonts {
  const fallback = { display: 'Georgia, "Times New Roman", serif', body: 'Arial, Helvetica, sans-serif' };
  if (typeof document === 'undefined') return fallback;
  const css = getComputedStyle(document.documentElement);
  const display = css.getPropertyValue('--font-fraunces').trim();
  const body = css.getPropertyValue('--font-geist-sans').trim();
  return { display: display ? `${display}, ${fallback.display}` : fallback.display, body: body ? `${body}, ${fallback.body}` : fallback.body };
}

/** The anvil, the same geometry as components/AnvilMark.tsx (100×100 box). */
const ANVIL_PATHS = ['M14 20 h72 l6 7 v9 h-84 v-9 z', 'M38 36 h24 v26 h-24 z', 'M22 62 h56 l6 8 v10 h-68 v-10 z'];
let anvilPaths: Path2D[] | null = null;

function drawAnvil(ctx: Ctx2D, x: number, y: number, size: number, fill: string | CanvasGradient): void {
  anvilPaths ??= ANVIL_PATHS.map((d) => new Path2D(d));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = fill;
  for (const p of anvilPaths) ctx.fill(p);
  ctx.restore();
}

function setSpacing(ctx: Ctx2D, px: number): void {
  if ('letterSpacing' in ctx) (ctx as { letterSpacing: string }).letterSpacing = `${px}px`;
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Splits `text` into lines no wider than `max`. */
function wrap(ctx: Ctx2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const tryLine = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(tryLine).width > max) {
      lines.push(line);
      line = word;
    } else line = tryLine;
  }
  if (line) lines.push(line);
  return lines;
}

/** Shortens `text` with an ellipsis to fit `max`. */
function fit(ctx: Ctx2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function goldGradient(ctx: Ctx2D, y0: number, y1: number): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, PALETTE.goldLight);
  g.addColorStop(0.5, PALETTE.gold);
  g.addColorStop(1, '#b8860b');
  return g;
}

/** A frame corner: top or bottom, left or right. */
export type MarkCorner = 'tl' | 'tr' | 'bl' | 'br';
/** A box (frame pixels) the mark goes in the bottom right of instead (the game view beside the player's interface). */
export interface MarkBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * "Made with Anvil", small and see-through, in a corner: bottom right, or top left on tall frames (clear
 * of phone app UI) and when the player's interface fills the right side, unless a corner is given.
 */
function drawCornerMark(ctx: Ctx2D, w: number, h: number, u: number, alpha: number, fonts: OverlayFonts, corner: MarkCorner, box?: MarkBox | null): void {
  if (alpha <= 0 || box === null) return;
  ctx.save();
  ctx.globalAlpha = alpha * 0.62;
  const pad = 16 * u;
  const icon = 15 * u;
  ctx.font = `600 ${10.5 * u}px ${fonts.body}`;
  setSpacing(ctx, 0.3 * u);
  const label = 'Made with Anvil';
  const tw = ctx.measureText(label).width;
  const bw = icon + 7 * u + tw + 18 * u;
  const bh = 25 * u;
  const left = corner === 'tl' || corner === 'bl';
  const top = corner === 'tl' || corner === 'tr';
  // Tall frames keep clear of a phone app's own bars at the top and bottom; in a box, its bottom right.
  const edge = h > w ? pad * 2.6 : pad;
  const x = box ? box.x + box.w - pad * 0.6 - bw : left ? pad : w - pad - bw;
  const y = box ? box.y + box.h - pad * 0.6 - bh : top ? edge : h - edge - bh;
  ctx.fillStyle = 'rgba(16,13,12,0.55)';
  roundRect(ctx, x, y, bw, bh, bh / 2);
  ctx.fill();
  drawAnvil(ctx, x + 9 * u, y + (bh - icon) / 2, icon, PALETTE.gold);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 9 * u + icon + 7 * u, y + bh / 2 + 0.5 * u);
  ctx.restore();
}

/** The mark's corner by default: see drawCornerMark. */
export const defaultMarkCorner = (w: number, h: number, interfaceShown?: boolean): MarkCorner => (h > w || interfaceShown ? 'tl' : 'br');

/** Just the corner mark, at full strength (the studio's live preview, where no cards are drawn). */
export function drawMark(ctx: Ctx2D, w: number, h: number, corner: MarkCorner, fonts?: OverlayFonts, box?: MarkBox | null): void {
  drawCornerMark(ctx, w, h, Math.min(w, h) / 720, 1, fonts ?? pageFonts(), corner, box);
}

function drawTitleCard(ctx: Ctx2D, w: number, h: number, u: number, a: number, b: Branding, fonts: OverlayFonts): void {
  if (a <= 0 || !b.title) return;
  ctx.save();
  ctx.globalAlpha = a;
  const g = ctx.createLinearGradient(0, h * 0.25, 0, h);
  g.addColorStop(0, 'rgba(16,13,12,0)');
  g.addColorStop(0.55, 'rgba(16,13,12,0.78)');
  g.addColorStop(1, 'rgba(16,13,12,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const drift = (1 - ease(a)) * 12 * u;
  const left = w > h ? 64 * u : 40 * u;
  const max = w - left * 2;
  let y = h - (w > h ? 96 : 220) * u + drift;
  ctx.textBaseline = 'alphabetic';
  if (b.subtitle) {
    ctx.font = `500 ${22 * u}px ${fonts.body}`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(fit(ctx, b.subtitle, max), left, y);
    y -= 38 * u;
  }
  ctx.font = `700 ${54 * u}px ${fonts.display}`;
  const lines = wrap(ctx, b.title, max).slice(0, 2);
  ctx.fillStyle = goldGradient(ctx, y - 54 * u * lines.length, y);
  for (let i = lines.length - 1; i >= 0; i--) {
    ctx.fillText(lines[i], left, y);
    y -= 60 * u;
  }
  ctx.fillStyle = PALETTE.gold;
  ctx.fillRect(left, y - 2 * u, 56 * u, 4 * u);
  ctx.restore();
}

function drawEndCard(ctx: Ctx2D, w: number, h: number, u: number, a: number, b: Branding, fonts: OverlayFonts): void {
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(16,13,12,0.9)';
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, Math.max(w, h) * 0.5);
  glow.addColorStop(0, 'rgba(224,170,30,0.16)');
  glow.addColorStop(1, 'rgba(224,170,30,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const rise = (1 - ease(a)) * 16 * u;
  let y = h * 0.42 - 120 * u + rise;
  const icon = 112 * u;
  drawAnvil(ctx, cx - icon / 2, y, icon, goldGradient(ctx, y, y + icon));
  y += icon + 64 * u;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${72 * u}px ${fonts.display}`;
  setSpacing(ctx, 10 * u);
  ctx.fillStyle = goldGradient(ctx, y - 64 * u, y);
  ctx.fillText('ANVIL', cx + 5 * u, y);
  setSpacing(ctx, 0.5 * u);
  y += 46 * u;
  ctx.font = `500 ${26 * u}px ${fonts.body}`;
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText('anvilosrs.com', cx, y);

  const names = [b.eventName, b.clanName].filter((s): s is string => !!s?.trim());
  if (names.length) {
    y += 58 * u;
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(cx - 28 * u, y - 30 * u, 56 * u, 3 * u);
    ctx.font = `600 ${24 * u}px ${fonts.body}`;
    ctx.fillStyle = PALETTE.goldLight;
    for (const n of names) {
      ctx.fillText(fit(ctx, n, w - 80 * u), cx, y + 4 * u);
      y += 34 * u;
    }
  }

  ctx.font = `400 ${16 * u}px ${fonts.body}`;
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  const lines = wrap(ctx, JAGEX_NOTICE, w - 80 * u);
  let ny = h - 36 * u - (lines.length - 1) * 22 * u;
  for (const l of lines) {
    ctx.fillText(l, cx, ny);
    ny += 22 * u;
  }
  ctx.restore();
}

function drawMoment(ctx: Ctx2D, w: number, h: number, u: number, card: MomentCard, shown: number, fonts: OverlayFonts): void {
  if (shown <= 0) return;
  const k = ease(shown);
  ctx.save();
  ctx.globalAlpha = k;
  const tall = h > w;
  const left = (tall ? 32 : 48) * u;
  const maxW = Math.min(w - left * 2, 560 * u);
  ctx.font = `700 ${26 * u}px ${fonts.display}`;
  const title = fit(ctx, card.title, maxW - 56 * u);
  const tw = ctx.measureText(title).width;
  ctx.font = `500 ${18 * u}px ${fonts.body}`;
  const sub = card.sub ? fit(ctx, card.sub, maxW - 56 * u) : '';
  const sw = sub ? ctx.measureText(sub).width : 0;
  const cw = Math.min(maxW, Math.max(tw, sw) + 56 * u);
  const ch = (sub ? 86 : 58) * u;
  const x = left - (1 - k) * (cw * 0.35);
  const y = h - (tall ? h * 0.24 : 64 * u) - ch;
  ctx.fillStyle = 'rgba(28,23,20,0.93)';
  roundRect(ctx, x, y, cw, ch, 12 * u);
  ctx.fill();
  ctx.strokeStyle = PALETTE.cardBorder;
  ctx.lineWidth = Math.max(1, 1.5 * u);
  ctx.stroke();
  ctx.fillStyle = card.accent ?? PALETTE.gold;
  roundRect(ctx, x + 14 * u, y + 14 * u, 5 * u, ch - 28 * u, 2.5 * u);
  ctx.fill();
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${26 * u}px ${fonts.display}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(title, x + 34 * u, y + (sub ? 38 : 38) * u);
  if (sub) {
    ctx.font = `500 ${18 * u}px ${fonts.body}`;
    ctx.fillStyle = PALETTE.goldLight;
    ctx.fillText(sub, x + 34 * u, y + 68 * u);
  }
  ctx.restore();
}

export interface OverlayFrame {
  /** Output time, ms from the export's start. */
  t: number;
  /** Trimmed clip length (before the end card). */
  clipMs: number;
  /** Clip time of the trim in-point (moment cards are in clip time). */
  inMs: number;
  branding: Branding;
  moments?: readonly MomentCard[];
  fonts?: OverlayFonts;
  /** The player's interface is drawn on the right: keep the corner mark top left. */
  interfaceShown?: boolean;
  /** Where the corner mark goes (default: defaultMarkCorner). */
  markCorner?: MarkCorner;
  /** Put the mark in the bottom right of this box instead; null: no mark over the picture (the end card carries it). */
  markBox?: MarkBox | null;
}

/** Draws every branding layer for output time `f.t` on a w×h frame. */
export function drawOverlay(ctx: Ctx2D, w: number, h: number, f: OverlayFrame): void {
  const u = Math.min(w, h) / 720;
  const fonts = f.fonts ?? pageFonts();
  const ph = phaseAt(f.t, f.clipMs, f.branding);
  if (f.moments?.length && ph.end < 1) {
    const m = momentAt(f.moments, f.inMs + ph.sceneMs);
    if (m) drawMoment(ctx, w, h, u, m.card, m.shown * (1 - ph.end) * (1 - ph.title), fonts);
  }
  drawCornerMark(ctx, w, h, u, ph.mark, fonts, f.markCorner ?? defaultMarkCorner(w, h, f.interfaceShown), f.markBox);
  drawTitleCard(ctx, w, h, u, ph.title, f.branding, fonts);
  drawEndCard(ctx, w, h, u, ph.end, f.branding, fonts);
}
