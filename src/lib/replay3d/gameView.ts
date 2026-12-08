/**
 * The player's game view as recorded: camera yaw and pitch, the projection scale (the client's
 * zoom, in viewport pixels) and the viewport size. Newer recordings carry it in the frame's
 * interface patch as `cam: [yaw, pitch, scale, viewportW, viewportH]` when it changes (the first
 * frame has it in full); older ones don't, and get the fixed-mode client's default view.
 *
 * The client projects a point at depth z to `centre + x * scale / z`, so its vertical field of view
 * is 2·atan((viewportH / 2) / scale), and it draws hitsplats, health bars and overheads 1:1 in
 * viewport pixels, whatever the zoom. A canvas `h` pixels tall showing that view draws them
 * `h / viewportH` times their sprite size, which keeps them the size they are against the models.
 */
export interface GameView {
  yaw: number;
  pitch: number;
  scale: number;
  width: number;
  height: number;
}

/** Fixed mode: the 512 x 334 viewport at the default zoom. */
export const FIXED_VIEW: GameView = { yaw: 0, pitch: 383, scale: 512, width: 512, height: 334 };

/** The `cam` patch of a frame, if it has a usable one. */
export function frameCam(f: readonly unknown[]): GameView | null {
  const ui = f[5];
  if (!ui || typeof ui !== 'object') return null;
  const c = (ui as { cam?: unknown }).cam;
  if (!Array.isArray(c) || c.length < 5 || !c.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const [yaw, pitch, scale, width, height] = c as number[];
  if (scale <= 0 || width <= 0 || height <= 0) return null;
  return { yaw, pitch, scale, width, height };
}

/** The view at each tick: the last recorded one, else the fixed-mode default. */
export function gameViews(frames: readonly (readonly unknown[])[]): GameView[] {
  let v = FIXED_VIEW;
  return frames.map((f) => (v = frameCam(f) ?? v));
}

/** Vertical field of view (degrees) of a recorded view. */
export function viewFov(v: GameView): number {
  return (2 * Math.atan(v.height / 2 / v.scale) * 180) / Math.PI;
}

/** How many canvas pixels one viewport pixel is on a canvas `h` tall showing view `v`. */
export function viewPixelScale(v: GameView, h: number): number {
  return h / v.height;
}
