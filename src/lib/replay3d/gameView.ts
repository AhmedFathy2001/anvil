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
  /** Camera yaw and pitch in the client's 2048 units (yaw 0 looks north, 512 west; pitch 128-383). */
  yaw: number;
  pitch: number;
  scale: number;
  width: number;
  height: number;
  /** Where the camera stood (world 1/128 tile, and height: down is +), in recordings that carry it. */
  camX?: number;
  camY?: number;
  camZ?: number;
}

/** Fixed mode: the 512 x 334 viewport at the default zoom. */
export const FIXED_VIEW: GameView = { yaw: 0, pitch: 383, scale: 512, width: 512, height: 334 };

/** The `cam` patch of a frame, if it has a usable one. */
export function frameCam(f: readonly unknown[]): GameView | null {
  const ui = f[5];
  if (!ui || typeof ui !== 'object') return null;
  const c = (ui as { cam?: unknown }).cam;
  if (!Array.isArray(c) || c.length < 5 || !c.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const [yaw, pitch, scale, width, height, camX, camY, camZ] = c as number[];
  if (scale <= 0 || width <= 0 || height <= 0) return null;
  const v: GameView = { yaw, pitch, scale, width, height };
  if (c.length >= 8) Object.assign(v, { camX, camY, camZ });
  return v;
}

/**
 * The view at each tick: the last recorded one, else the fixed-mode default. Newer clients report
 * yaw and pitch at 8x the precision (yaw 0-16383): a replay with any yaw over 2047 or pitch over 511
 * is in those units throughout, and comes back in 2048 units.
 */
export function gameViews(frames: readonly (readonly unknown[])[]): GameView[] {
  const raw = frames.map(frameCam);
  const fine = raw.some((v) => v && (v.yaw > 2047 || v.pitch > 511));
  let v = FIXED_VIEW;
  return raw.map((c) => (v = c ? (fine ? { ...c, yaw: c.yaw / 8, pitch: c.pitch / 8 } : c) : v));
}

/** Between two ticks' views (`f` 0-1): angles the short way round, the rest straight. */
export function viewBetween(a: GameView, b: GameView, f: number): GameView {
  if (a === b || f <= 0) return a;
  let dy = (((b.yaw - a.yaw) % 2048) + 2048) % 2048;
  if (dy > 1024) dy -= 2048;
  const l = (x: number, y: number) => x + (y - x) * f;
  const v: GameView = { yaw: (a.yaw + dy * f + 2048) % 2048, pitch: l(a.pitch, b.pitch), scale: l(a.scale, b.scale), width: b.width, height: b.height };
  if (a.camX != null && b.camX != null) Object.assign(v, { camX: l(a.camX, b.camX), camY: l(a.camY!, b.camY!), camZ: l(a.camZ!, b.camZ!) });
  return v;
}

/** The client keeps its camera this far (1/128 tile) from what it follows, by pitch (2048 units). */
export const cameraDistance = (pitch: number) => pitch * 3 + 600;
/** And looks at a point this far above the followed player's tile. */
export const FOCAL_HEIGHT = 50;

/**
 * Where the client's camera stood and which way it looked, in world units (x east, y north, h
 * height with down +): the recorded spot when there is one, else back from the focal point (the
 * followed player, `focal`) along the view by the client's own distance. `forward` is the unit view
 * direction: the client's projection (RuneLite's Perspective) turns world points by yaw (0 north,
 * 512 west) then pitch (down from level).
 */
export function clientCamera(v: GameView, focal: { x: number; y: number; h: number }): { x: number; y: number; h: number; forward: { x: number; y: number; h: number } } {
  const yaw = (v.yaw / 2048) * Math.PI * 2;
  const pitch = (v.pitch / 2048) * Math.PI * 2;
  const forward = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.cos(yaw) * Math.cos(pitch), h: Math.sin(pitch) };
  if (v.camX != null && v.camY != null && v.camZ != null) return { x: v.camX, y: v.camY, h: v.camZ, forward };
  const d = cameraDistance(v.pitch);
  return { x: focal.x - forward.x * d, y: focal.y - forward.y * d, h: focal.h - FOCAL_HEIGHT - forward.h * d, forward };
}

/** Vertical field of view (degrees) of a recorded view. */
export function viewFov(v: GameView): number {
  return (2 * Math.atan(v.height / 2 / v.scale) * 180) / Math.PI;
}

/** How many canvas pixels one viewport pixel is on a canvas `h` tall showing view `v`. */
export function viewPixelScale(v: GameView, h: number): number {
  return h / v.height;
}
