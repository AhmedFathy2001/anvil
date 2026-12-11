/**
 * The studio's 2D post-process pieces, drawn over a rendered scene frame: the colour grade and
 * punch-in, captions, vignette and letterbox, and the transition veil. No three.js here, so the live
 * view's overlay canvas uses the very same drawing as the export (compose.ts).
 */
import { PALETTE, type OverlayFonts } from '@/lib/replay3d/overlay';

import { barsAt, flashAt, frameMatrix, GRADE_PRESETS, type CaptionShown, type Effect, type FrameMove, type Look } from './effects';
import type { BlendKind } from './sequence';

type Ctx2D = CanvasRenderingContext2D;

let filterOk: boolean | null = null;
/** Whether this browser's 2D canvas applies `ctx.filter` (Safari doesn't). */
export function canvasFilterSupported(): boolean {
  if (filterOk !== null) return filterOk;
  if (typeof document === 'undefined') return (filterOk = false);
  const c = document.createElement('canvas').getContext('2d');
  if (!c || !('filter' in c)) return (filterOk = false);
  c.filter = 'grayscale(1)';
  return (filterOk = c.filter === 'grayscale(1)');
}

/** Lays `src` (w×h) onto the frame through the frame move (punch-in, pans, tilt, shake) and the grade. */
export function drawGraded(ctx: Ctx2D, src: CanvasImageSource, w: number, h: number, move: FrameMove, look: Look): void {
  const grade = GRADE_PRESETS[look.grade];
  ctx.save();
  if (grade.filter !== 'none' && canvasFilterSupported()) ctx.filter = grade.filter;
  const [a, b, c, d, e, f] = frameMatrix(move, w, h);
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(src, 0, 0, w, h);
  ctx.restore();
  const wash = grade.wash ?? (grade.filter !== 'none' && !canvasFilterSupported() ? { colour: look.grade === 'noir' ? '#808080' : '#e0aa1e', mode: (look.grade === 'noir' ? 'saturation' : 'soft-light') as GlobalCompositeOperation, alpha: look.grade === 'noir' ? 1 : 0.15 } : null);
  if (wash) {
    ctx.save();
    ctx.globalCompositeOperation = wash.mode;
    ctx.globalAlpha = wash.alpha;
    ctx.fillStyle = wash.colour;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

/** Vignette and letterbox bars. */
export function drawLook(ctx: Ctx2D, w: number, h: number, look: Look): void {
  if (look.vignette) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.55);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  const bar = letterboxBar(w, h, look.letterbox);
  if (bar > 0) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);
  }
}

/** Frames narrower than this (tall and square videos) take no film letterbox: it would leave a thin strip. */
export const LETTERBOX_MIN_ASPECT = 1.3;

/** Height of each letterbox bar for a frame (0 when the frame is already that wide or wider, or tall or square). */
export function letterboxBar(w: number, h: number, ratio: number): number {
  if (!ratio || w < h * LETTERBOX_MIN_ASPECT) return 0;
  const inner = w / ratio;
  return inner < h ? Math.round((h - inner) / 2) : 0;
}

function wrapLines(ctx: Ctx2D, text: string, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > max) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}

/** Captions, styled as the studio's preview shows them. */
export function drawCaptions(ctx: Ctx2D, w: number, h: number, caps: readonly CaptionShown[], fonts: OverlayFonts, letterbox: number, slidingBar = 0): void {
  const u = Math.min(w, h) / 720;
  // Captions sit clear of the bars, the look's or a letterbox slide's.
  const bar = Math.max(letterboxBar(w, h, letterbox), slidingBar);
  for (const c of caps) {
    ctx.save();
    ctx.globalAlpha = c.alpha;
    ctx.textAlign = 'center';
    // Slides up into place (a top line slides down).
    if (c.slide) ctx.translate(0, (c.style === 'top' ? -1 : 1) * 46 * u * c.slide);
    // Typed: laid out for the whole text (so it doesn't jump), drawn up to the characters typed.
    const typed = (lines: string[]) => {
      if (c.chars == null) return lines;
      let left = c.chars;
      return lines.map((l) => {
        const part = l.slice(0, Math.max(0, left));
        left -= l.length + 1;
        return part;
      });
    };
    const max = w * (c.style === 'impact' ? 0.86 : 0.8);
    if (c.style === 'impact') {
      ctx.font = `800 ${74 * u}px ${fonts.display}`;
      const lines = wrapLines(ctx, c.text.toUpperCase(), max);
      const shown = typed(lines);
      let y = h / 2 - ((lines.length - 1) * 80 * u) / 2 + 26 * u;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 10 * u;
      ctx.strokeStyle = 'rgba(16,13,12,0.92)';
      for (const l of shown) {
        ctx.strokeText(l, w / 2, y);
        const g = ctx.createLinearGradient(0, y - 64 * u, 0, y);
        g.addColorStop(0, PALETTE.goldLight);
        g.addColorStop(1, PALETTE.gold);
        ctx.fillStyle = g;
        ctx.fillText(l, w / 2, y);
        y += 80 * u;
      }
    } else {
      ctx.font = `600 ${(c.style === 'center' ? 40 : 30) * u}px ${fonts.body}`;
      const lines = wrapLines(ctx, c.text, max);
      const lh = (c.style === 'center' ? 50 : 40) * u;
      const padX = 22 * u;
      const boxW = Math.min(w - 32 * u, Math.max(...lines.map((l) => ctx.measureText(l).width)) + padX * 2);
      const boxH = lines.length * lh + 18 * u;
      const y0 = c.style === 'top' ? bar + 36 * u : c.style === 'center' ? (h - boxH) / 2 : h - bar - boxH - 70 * u;
      ctx.fillStyle = 'rgba(16,13,12,0.78)';
      ctx.beginPath();
      ctx.roundRect(w / 2 - boxW / 2, y0, boxW, boxH, 10 * u);
      ctx.fill();
      ctx.fillStyle = PALETTE.gold;
      ctx.fillRect(w / 2 - boxW / 2, y0 + boxH - 3 * u, boxW, 3 * u);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      typed(lines).forEach((l, i) => ctx.fillText(l, w / 2, y0 + 9 * u + lh * (i + 0.5)));
    }
    ctx.restore();
  }
}

/** An impact flash at scene ms `s` over the picture (under the captions). */
export function drawFlash(ctx: Ctx2D, w: number, h: number, effects: readonly Effect[], s: number): void {
  const fl = flashAt(effects, s);
  if (!fl) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, fl.alpha);
  ctx.fillStyle = fl.colour;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Sliding letterbox bars at scene ms `s`, over everything. */
export function drawFx(ctx: Ctx2D, w: number, h: number, effects: readonly Effect[], s: number): void {
  const bar = slidingBar(w, h, effects, s);
  if (bar > 0) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);
  }
}

/** Height of a letterbox slide's bars at `s` (0: none). */
export function slidingBar(w: number, h: number, effects: readonly Effect[], s: number): number {
  const b = barsAt(effects, s);
  const px = b.amount > 0 ? letterboxBar(w, h, b.ratio) * b.amount : 0;
  return px > 0.5 ? px : 0;
}

/** Focus blur's soft edge: sharp inside `radius`, fully blurred by this many radii out. */
export const FOCUS_FEATHER = 1.7;

/**
 * Focus blur on what's already on ctx (w×h): everything but a round spot blurred, the spot sharp,
 * a soft edge between. `scratch` is a canvas to work in. Browsers without canvas filters skip it.
 */
export function drawFocusBlur(ctx: Ctx2D, w: number, h: number, f: { x: number; y: number; radius: number; blur: number; alpha: number }, scratch: HTMLCanvasElement): void {
  if (!canvasFilterSupported()) return;
  if (scratch.width !== w || scratch.height !== h) {
    scratch.width = w;
    scratch.height = h;
  }
  const sc = scratch.getContext('2d');
  if (!sc) return;
  sc.save();
  sc.clearRect(0, 0, w, h);
  const px = Math.max(1, f.blur * w);
  sc.filter = `blur(${px.toFixed(1)}px)`;
  // Drawn a little past the edges, so the blur doesn't fade to see-through at them.
  const m = px * 2;
  sc.drawImage(ctx.canvas, -m, -m, w + 2 * m, h + 2 * m);
  sc.filter = 'none';
  // Cut the sharp spot out of the blurred copy.
  const r = f.radius * Math.min(w, h);
  const g = sc.createRadialGradient(f.x * w, f.y * h, r, f.x * w, f.y * h, r * FOCUS_FEATHER);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  sc.globalCompositeOperation = 'destination-out';
  sc.fillStyle = g;
  sc.fillRect(0, 0, w, h);
  sc.restore();
  ctx.save();
  ctx.globalAlpha = Math.min(1, f.alpha);
  ctx.drawImage(scratch, 0, 0);
  ctx.restore();
}

export function drawVeil(ctx: Ctx2D, w: number, h: number, black: number, white: number): void {
  if (black > 0) {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, black)})`;
    ctx.fillRect(0, 0, w, h);
  }
  if (white > 0) {
    ctx.fillStyle = `rgba(255,248,232,${Math.min(1, white)})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/** Ease in and out (smoothstep), for wipes and slides. */
export const easeInOut = (p: number) => {
  const x = Math.min(1, Math.max(0, p));
  return x * x * (3 - 2 * x);
};

/** How much of the outgoing frame a blend still shows, 0..1, at progress `p` (pure: the tests read it). */
export function outgoingShare(kind: BlendKind, p: number): number {
  const e = easeInOut(p);
  switch (kind) {
    case 'crossfade':
      return 1 - Math.min(1, Math.max(0, p));
    case 'zoom':
      return 1 - e;
    case 'wipeLeft':
    case 'wipeRight':
    case 'slide':
      return 1 - e;
  }
}

/**
 * A blend: the outgoing segment's held last frame (`from`, any size, drawn to w×h) laid over the
 * incoming picture already on ctx, at progress p (0: all `from`, 1: all the new one).
 *   crossfade: dissolves. wipeLeft / wipeRight: a soft edge sweeps across. slide: the old frame slides
 *   away to the left, a shadow on its edge. zoom: the old frame rushes at you, blurring, as it fades.
 */
export function drawOutgoing(ctx: Ctx2D, w: number, h: number, kind: BlendKind, p: number, from: CanvasImageSource): void {
  const share = outgoingShare(kind, p);
  if (share <= 0) return;
  ctx.save();
  if (kind === 'crossfade') {
    ctx.globalAlpha = share;
    ctx.drawImage(from, 0, 0, w, h);
  } else if (kind === 'wipeLeft' || kind === 'wipeRight') {
    // The old picture keeps the part the edge hasn't crossed yet.
    const keep = w * share;
    const x0 = kind === 'wipeLeft' ? 0 : w - keep;
    ctx.beginPath();
    ctx.rect(x0, 0, keep, h);
    ctx.clip();
    ctx.drawImage(from, 0, 0, w, h);
    ctx.restore();
    ctx.save();
    // A soft light line on the edge.
    const edge = kind === 'wipeLeft' ? keep : w - keep;
    const g = ctx.createLinearGradient(edge - w * 0.02, 0, edge + w * 0.02, 0);
    g.addColorStop(0, 'rgba(255,240,200,0)');
    g.addColorStop(0.5, `rgba(255,240,200,${0.55 * Math.sin(Math.PI * Math.min(1, p))})`);
    g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(edge - w * 0.02, 0, w * 0.04, h);
  } else if (kind === 'slide') {
    const x = -w * (1 - share);
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = w * 0.03;
    ctx.shadowOffsetX = w * 0.008;
    ctx.drawImage(from, x, 0, w, h);
  } else {
    const s = 1 + 0.6 * (1 - share);
    if (canvasFilterSupported()) ctx.filter = `blur(${Math.round((1 - share) * Math.max(4, w / 90))}px)`;
    ctx.globalAlpha = share;
    ctx.drawImage(from, (w - w * s) / 2, (h - h * s) / 2, w * s, h * s);
  }
  ctx.restore();
}
