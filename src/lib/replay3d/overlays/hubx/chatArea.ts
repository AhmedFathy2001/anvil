/**
 * The recorded chatbox and window layout RuneLite snaps its overlays by: whether the player closed the
 * chatbox (the recorded chatbox parts, `w162`, are then only its tab buttons' row) and whether the
 * client is in the resizable classic layout (interface 161 among the recorded ones, `wo`). The parts
 * carry no component ids, so the chat area's bounds are the layout's own (panels.ts classicSnapView).
 */
import type { TapeFrame } from './types';

/** The chatbox's tab buttons' row is 23 high; anything above it is the open chat area (or a dialogue in it). */
const BUTTON_ROW = 30;
const RESIZABLE_CLASSIC = 161;

/** Whether recorded chatbox parts are only its tab buttons' row (the chatbox closed); null when there are none. */
export function chatClosed(parts: unknown): boolean | null {
  if (!Array.isArray(parts)) return null;
  let top = Infinity;
  let bottom = -Infinity;
  for (const p of parts) {
    if (!Array.isArray(p)) continue;
    // A nested interface (a dialogue in the chatbox) keeps the chat area in use.
    if (p[0] === 6) return false;
    const y = p[2], h = p[4];
    if (typeof y !== 'number' || typeof h !== 'number') continue;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + h);
  }
  return Number.isFinite(top) ? top >= bottom - BUTTON_ROW : null;
}

/** Per tick: the resizable classic layout's chatbox, closed or not; null in other layouts (or before the tape says). */
export function classicChatByTick(frames: readonly TapeFrame[]): ({ closed: boolean } | null)[] {
  let classic = false;
  let closed = false;
  let cur: { closed: boolean } | null = null;
  return frames.map((f) => {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
      const u = ui as Record<string, unknown>;
      if (Array.isArray(u.wo)) classic = u.wo.includes(RESIZABLE_CLASSIC);
      if ('w162' in u) closed = chatClosed(u.w162) ?? closed;
    }
    if (!classic) return (cur = null);
    if (!cur || cur.closed !== closed) cur = { closed };
    return cur;
  });
}
