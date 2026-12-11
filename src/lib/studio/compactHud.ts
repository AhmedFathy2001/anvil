/**
 * The compact interface for videos whose frame is not the game window's (a filled reel, a studio
 * shot): the hitpoints, prayer and special attack orbs in a top corner and the boss's health bar
 * along the top, laid out for the output frame rather than at the client's recorded places. Drawn the
 * same in the studio's preview and its export. Pure canvas drawing.
 */

export interface CompactHudState {
  orbs: { hp: number; maxHp: number; prayer: number; maxPrayer: number; spec: number; poison?: number } | null;
  boss: { name: string; hp: number; max: number } | null;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FONT = '600 {px}px system-ui, -apple-system, "Segoe UI", sans-serif';
const font = (px: number) => FONT.replace('{px}', String(Math.round(px)));

/** The unit the layout is drawn in: about 1/400th of the frame's shorter side. */
export function compactUnit(w: number, h: number): number {
  return Math.min(w, h) / 400;
}

/** The space the compact interface takes at the top of the frame (output pixels): what a mark there must stay clear of. */
export function compactTop(w: number, h: number): number {
  const u = compactUnit(w, h);
  return Math.round(u * 64 + h * 0.03);
}

function orb(ctx: Ctx, x: number, y: number, r: number, value: number, max: number, colour: string, label: string, u: number) {
  const f = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(12, 10, 8, 0.72)';
  ctx.fill();
  // The fill rises from the bottom, as the game's orbs do.
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r - 2 * u, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = colour;
  const top = y + (r - 2 * u) - 2 * (r - 2 * u) * f;
  ctx.fillRect(x - r, top, r * 2, y + r - top);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.lineWidth = 1.5 * u;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();
  ctx.font = font(r * 0.8);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.strokeText(label, x, y + u);
  ctx.fillStyle = '#fff';
  ctx.fillText(label, x, y + u);
}

/** Draws the compact interface onto a w×h frame. */
export function drawCompactHud(ctx: Ctx, w: number, h: number, s: CompactHudState): void {
  const u = compactUnit(w, h);
  const top = Math.round(h * 0.03);
  ctx.save();
  if (s.orbs) {
    const r = 17 * u;
    const y = top + 14 * u + r;
    let x = 14 * u + r;
    const o = s.orbs;
    const hpColour = o.poison && o.poison >= 1_000_000 ? '#2f6b3a' : o.poison && o.poison > 0 ? '#4f9a2f' : '#b3261e';
    orb(ctx, x, y, r, o.hp, o.maxHp, hpColour, String(o.hp), u);
    x += r * 2 + 8 * u;
    orb(ctx, x, y, r, o.prayer, o.maxPrayer, '#2c8fc4', String(o.prayer), u);
    x += r * 2 + 8 * u;
    orb(ctx, x, y, r, o.spec, 100, '#c9a227', String(o.spec), u);
  }
  if (s.boss && s.boss.max > 0) {
    // Right of the orbs (or centred when there are none), as wide as is left.
    const left = s.orbs ? 14 * u + 3 * (34 * u) + 2 * 8 * u + 14 * u : w * 0.15;
    const right = s.orbs ? w - 14 * u : w * 0.85;
    const bw = Math.max(60 * u, right - left);
    const bh = 12 * u;
    const y = top + 30 * u;
    const f = Math.max(0, Math.min(1, s.boss.hp / s.boss.max));
    ctx.font = font(11 * u);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3 * u;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(s.boss.name, left, y - 3 * u);
    ctx.fillStyle = '#ffd25a';
    ctx.fillText(s.boss.name, left, y - 3 * u);
    ctx.fillStyle = 'rgba(12, 10, 8, 0.72)';
    ctx.fillRect(left, y, bw, bh);
    ctx.fillStyle = '#8f1d16';
    ctx.fillRect(left + u, y + u, bw - 2 * u, bh - 2 * u);
    ctx.fillStyle = '#2e9e3a';
    ctx.fillRect(left + u, y + u, (bw - 2 * u) * f, bh - 2 * u);
    ctx.font = font(9 * u);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const t = `${s.boss.hp} / ${s.boss.max}`;
    ctx.strokeText(t, left + bw / 2, y + bh / 2 + 0.5 * u);
    ctx.fillStyle = '#fff';
    ctx.fillText(t, left + bw / 2, y + bh / 2 + 0.5 * u);
  }
  ctx.restore();
}
