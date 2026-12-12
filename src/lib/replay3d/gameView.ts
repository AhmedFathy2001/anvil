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
  // A spot at the world's corner is the client before it placed its camera (logging in): no spot.
  if (c.length >= 8 && (camX !== 0 || camY !== 0)) Object.assign(v, { camX, camY, camZ });
  return v;
}

/**
 * The view at each tick: the last recorded one (before the first, the first: a recording can start
 * before the client has placed its camera), else the fixed-mode default. Newer clients report yaw and
 * pitch at 8x the precision (yaw 0-16383): a replay with any yaw over 2047 or pitch over 511 is in
 * those units throughout, and comes back in 2048 units.
 */
export function gameViews(frames: readonly (readonly unknown[])[]): GameView[] {
  const raw = frames.map(frameCam);
  const fine = raw.some((v) => v && (v.yaw > 2047 || v.pitch > 511));
  const norm = (c: GameView) => (fine ? { ...c, yaw: c.yaw / 8, pitch: c.pitch / 8 } : c);
  const first = raw.find((c) => c);
  let v = first ? norm(first) : FIXED_VIEW;
  return raw.map((c) => (v = c ? norm(c) : v));
}

/** The furthest the client moves an actor between two frames by walking (two tiles): further, it puts them there at once. */
export const CLIENT_JUMP = 256;
/** The camera moved further than this between two samples (world units, 16 tiles): it cut (a teleport, a new instance), it didn't travel. */
const CAMERA_CUT = 16 * 128;
/**
 * The client glides its camera after the player, except when the player lands more than 500 units
 * (about 4 tiles) away on either axis: then it snaps there in one frame (a short teleport, an
 * agility jump, a raid's puzzle moving you). A move that far a turn can't explain is such a snap.
 */
export const CAMERA_SNAP = 500;
/** How far (world units per radian of turn) turning may swing the camera round what it looks at: more than any zoom's distance. */
const ORBIT_REACH = 4096;

/** Whether the camera jumped between two views (a teleport, a new room, a snap): cut, never slid or smoothed across. */
export function viewCut(a: GameView, b: GameView): boolean {
  if ((a.camX != null) !== (b.camX != null)) return true;
  if (a.camX == null) return false;
  const moved = Math.max(Math.abs(b.camX! - a.camX), Math.abs(b.camY! - a.camY!));
  if (moved > CAMERA_CUT) return true;
  let dYaw = Math.abs((((b.yaw - a.yaw) % 2048) + 2048) % 2048);
  if (dYaw > 1024) dYaw = 2048 - dYaw;
  const turn = ((dYaw + Math.abs(b.pitch - a.pitch)) / 2048) * Math.PI * 2;
  return moved > CAMERA_SNAP + turn * ORBIT_REACH;
}

/** Between two ticks' views (`f` 0-1): angles the short way round, the rest straight; a cut is not slid across. */

export function viewBetween(a: GameView, b: GameView, f: number): GameView {
  if (a === b || f <= 0) return a;
  if (viewCut(a, b)) return f < 1 ? a : b;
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

/**
 * The field of view that shows the whole recorded window on a canvas of `aspect`: the recorded one,
 * widened when the canvas is narrower than the player's window (it fits by width then, with more
 * scene above and below instead of losing the sides).
 */
export function fitFov(v: GameView, aspect: number): number {
  const fov = viewFov(v);
  const rec = v.height > 0 ? v.width / v.height : aspect;
  if (!(aspect > 0) || aspect >= rec) return fov;
  return (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * (rec / aspect)) * 180) / Math.PI;
}

/**
 * How many canvas pixels one viewport pixel is on a canvas w x h showing view `v` (the client fitted
 * whole, clientFrame.ts): the scene, its hitsplats and the interface all scale alike.
 */
export function viewPixelScale(v: GameView, h: number, w?: number): number {
  return w && v.width > 0 ? Math.min(h / v.height, w / v.width) : h / v.height;
}

/** The camera at a moment on the replay's timeline (ms). */
export interface ViewSample {
  t: number;
  v: GameView;
  /** A client frame's own camera (newer recordings): when the frame before it was drawn (see markFrames). */
  from?: number;
  /** `from` as the tape timed it (mv version 2), not guessed. */
  exact?: boolean;
}

/**
 * Client frames (`mv`) are recorded only when something changed, each exactly as the client had it,
 * at the time it was read. The replay shows each at that time and goes straight from one to the next
 * only across one client frame: between two frames recorded back to back (the camera moving), the
 * whole gap; after a still spell (nothing recorded), only the last frame's worth (the gap to the
 * frame after it, at most FRAME_MAX_MS), so a camera still for a second and then cut to another room
 * or turned changes on its frame, never eased across the second. No smoothing: checked against
 * frames captured from the client (session 6, 525 frames), within 0.4 degrees and 7 units (1/128
 * tile) of the camera it drew, the middle one exact.
 */
export const FRAME_MAX_MS = 50;

/**
 * Marks each client frame of a track (sorted) with when the frame before it was drawn. Newer tapes
 * (`mv` version 2) carry it (`exact`): only older ones are guessed from the samples around.
 */
function markFrames<T extends { t: number; from?: number; exact?: boolean }>(s: T[]): void {
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    if (x.from === undefined || x.exact) continue;
    const before = i > 0 ? x.t - s[i - 1].t : Infinity;
    const after = i + 1 < s.length && s[i + 1].from !== undefined ? s[i + 1].t - x.t : Infinity;
    const frame = before <= FRAME_MAX_MS ? before : Math.min(after, FRAME_MAX_MS);
    x.from = x.t - frame;
  }
}

/** How far from `a` to `b` (0-1) at `ms`: straight from when the frame before `b` was drawn (`b.from`, a client frame), else across the whole gap. */
function between(a: { t: number }, b: { t: number; from?: number }, ms: number): number {
  if (ms >= b.t) return 1;
  const from = Math.max(a.t, b.from ?? a.t);
  return ms <= from ? 0 : (ms - from) / (b.t - from);
}

/** Where the mouse was on the game canvas (interface pixels). */
export interface PointerSample {
  t: number;
  x: number;
  y: number;
}

/** A click: where, when, and whether it was an action (red cross) or a walk (yellow). */
export interface ClickMark {
  t: number;
  x: number;
  y: number;
  red: boolean;
}

/** The client draws a click's cross for 400 ms, four frames of 100 ms each. */
export const CROSS_MS = 400;

/**
 * The camera, mouse and clicks between ticks, on the timeline `times` (one per frame). Newer recordings
 * carry each client frame's camera and mouse (`mv`, ms after the previous tick) and each click's time,
 * so the replay turns and points as smoothly as the game did; older ones have the tick's camera only.
 * Wall-clock offsets are fitted into the tick's span on the timeline.
 */
/** Where the player was drawn on one client frame (newer recordings): world 1/128 tile, facing. */
export interface OwnSample {
  t: number;
  x: number;
  y: number;
  orientation: number;
  /** The pose (idle/walk/run) seq and frame the client drew them in (newer clips). */
  pose?: number;
  poseFrame?: number;
  /** The action animation's frame (others' samples). */
  animFrame?: number;
  /** Our own client frame (newer recordings): when the frame before it was drawn (see markFrames). */
  from?: number;
  /** `from` as the tape timed it (mv version 2), not guessed. */
  exact?: boolean;
}

/** The longest wait between two of the others' samples still drawn as one move (they are taken every 50 ms at most, and only when the actor changed). */
const OTHERS_GAP_MS = 600;

/**
 * An actor's position between `ms`'s two nearest client frames, or null where none were recorded
 * close by (older clips, a long gap). The client never walks anyone more than two tiles (256 units)
 * in one go: a longer move is a jump (a teleport, a raid's next room) shown on the frame it was
 * drawn, never slid across.
 */
export function ownAt(own: readonly OwnSample[], ms: number): OwnSample | null {
  if (own.length < 2 || ms < own[0].t || ms > own[own.length - 1].t) return null;
  const i = sampleAt(own, ms);
  const a = own[i];
  const b = own[Math.min(i + 1, own.length - 1)];
  const jump = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) > CLIENT_JUMP;
  // Our own frames are each one the client drew (held since the last change, markFrames); the
  // others' are taken every few frames, and a long gap is a hole in the recording.
  if (b.from === undefined && b.t - a.t > OTHERS_GAP_MS) return ms - a.t <= 120 ? a : null;
  if (jump) return ms < b.t ? a : b;
  const k = between(a, b, ms);
  const turn = ((((b.orientation - a.orientation) % 2048) + 3072) % 2048) - 1024;
  return { t: ms, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, orientation: (a.orientation + turn * k + 2048) % 2048, pose: a.pose, poseFrame: a.poseFrame, ...(a.animFrame !== undefined ? { animFrame: a.animFrame } : {}) };
}

/** One client frame of a tick's `mv`: its 14 fields (s[8]: ms after the tick before) and, on newer tapes, how long it was on screen (ms). */
export interface ClientFrame {
  s: number[];
  frameMs?: number;
}

/** The fields a version 2 `mv` record may carry, by mask bit (8 is the time, sent on its own). */
const MV_FIELDS = 14;
/** Longest frame length trusted (the first frame after a login is timed from nothing). */
const MV_FRAME_MAX_MS = 1_000;

/**
 * A tick's client frames, from either tape format. Version 1: [[yaw, pitch, scale, camX, camY, camZ,
 * mouseX, mouseY, ms, ourX, ourY, facing, pose, poseFrame]..], each whole, timed by when the recorder
 * read it. Version 2 (flat): [2, then per frame: mask, time after the tick and time since the frame
 * before (both 0.1 ms, off the client's nano clock), then each field in the mask (bit = field index)
 * as the change from the tick's frame before (the first: from 0)].
 */
export function clientFrames(mv: unknown): ClientFrame[] {
  if (!Array.isArray(mv) || !mv.length) return [];
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (mv[0] !== 2) return mv.filter((s): s is number[] => Array.isArray(s) && s.length >= 9 && s.every(num)).map((s) => ({ s }));
  const out: ClientFrame[] = [];
  const v = new Array<number>(MV_FIELDS).fill(0);
  let i = 1;
  while (i + 2 < mv.length && num(mv[i]) && num(mv[i + 1]) && num(mv[i + 2])) {
    const mask = mv[i] as number;
    const t = (mv[i + 1] as number) / 10;
    const len = (mv[i + 2] as number) / 10;
    i += 3;
    for (let k = 0; k < MV_FIELDS; k++) {
      if (k === 8 || !(mask & (1 << k))) continue;
      const d = mv[i++];
      if (!num(d)) return out;
      v[k] += d;
    }
    const s = v.slice();
    s[8] = t;
    out.push(len > 0 && len <= MV_FRAME_MAX_MS ? { s, frameMs: len } : { s });
  }
  return out;
}

/** The offset of a frame's last client frame (its `mv`), 0 without any. */
function lastDtOf(f: readonly unknown[]): number {
  let m = 0;
  for (const { s } of clientFrames((f[5] as { mv?: unknown } | null)?.mv)) if (s[8] > m) m = s[8];
  return m;
}

export function motionTracks(
  frames: readonly (readonly unknown[])[],
  times: readonly number[],
): { views: ViewSample[]; pointer: PointerSample[]; clicks: ClickMark[]; own: OwnSample[] } {
  const ticks = gameViews(frames);
  const rawMv: { i: number; s: number[]; frameMs?: number }[] = [];
  const clicks: ClickMark[] = [];
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  frames.forEach((f, i) => {
    const ui = f[5] as { mv?: unknown; click?: unknown } | null;
    if (!ui || typeof ui !== 'object') return;
    for (const c of clientFrames(ui.mv)) rawMv.push({ i, ...c });
    if (Array.isArray(ui.click))
      for (const c of ui.click) if (Array.isArray(c) && c.length >= 3 && c.every(num)) clicks.push({ t: at(i, c.length >= 4 ? c[3] : null), x: c[1], y: c[2], red: c[0] === 1 });
  });
  // The time on the timeline of `dt` ms after the tick before frame i (or frame i itself, without dt).
  // A frame's client frames all came before its tick: the last one's offset is about when the tick fell.
  function at(i: number, dt: number | null): number {
    if (dt == null) return times[i] ?? 0;
    const wall = i > 0 ? Number(frames[i][0]) - Number(frames[i - 1][0]) : 0;
    // No tick before it (a stretch's first frame) or no clock to go by: back from this tick, as long
    // before it as they came before the last one (piled on the tick, they would play out of order).
    if (!(wall > 0)) return (times[i] ?? 0) - Math.max(0, Math.max(600, lastDtOf(frames[i])) - dt);
    const span = times[i] - times[i - 1];
    return times[i - 1] + Math.min(1, Math.max(0, dt / wall)) * span;
  }
  const fine = ticks.some((v) => v.yaw > 2047) || rawMv.some(({ s }) => s[0] > 2047 || s[1] > 511) || frames.some((f) => {
    const c = frameCam(f);
    return !!c && (c.yaw > 2047 || c.pitch > 511);
  });
  // Frames carry `cam` only when it changed; the ticks between hold the one before (gameViews), and a
  // stretch that starts on such a tick has only the first one after it. With the client frames to go
  // by, only the ticks that recorded their camera are samples: a held one is stale next to the frames
  // around it (the camera would step back to it on each tick).
  const views: ViewSample[] = ticks.flatMap((v, i) => (!rawMv.length || frameCam(frames[i]) ? [{ t: times[i] ?? 0, v }] : []));
  const pointer: PointerSample[] = [];
  const own: OwnSample[] = [];
  for (const { i, s, frameMs } of rawMv) {
    const t = at(i, s[8]);
    // Newer tapes time the frame itself: it went on screen when the one before it was drawn.
    const timed = frameMs !== undefined ? { from: at(i, s[8] - frameMs), exact: true } : { from: t };
    const base = ticks[i - 1] ?? ticks[i];
    const k = fine ? 8 : 1;
    // A client frame before the camera was placed (logging in: no zoom, no spot) says nothing.
    if (s[2] > 0) {
      const v: GameView = { yaw: s[0] / k, pitch: s[1] / k, scale: s[2], width: base.width, height: base.height };
      if (s[3] !== 0 || s[4] !== 0) Object.assign(v, { camX: s[3], camY: s[4], camZ: s[5] });
      views.push({ t, v, ...timed });
    }
    if (s[6] >= 0 && s[7] >= 0) pointer.push({ t, x: s[6], y: s[7] });
    if (s.length >= 12 && s[9] >= 0 && s[10] >= 0)
      own.push({ t, x: s[9], y: s[10], orientation: s[11] & 2047, ...timed, ...(s.length >= 14 ? { pose: s[12], poseFrame: s[13] } : {}) });
  }
  // The ticks' own recorded spots anchor it too.
  if (own.length)
    frames.forEach((f, i) => {
      const me = (f[2] as unknown[][] | undefined)?.find((a) => a[0] === 'me');
      if (me && num(me[2]) && num(me[3])) own.push({ t: times[i] ?? 0, x: (me[2] as number) & 0x7fffffff, y: me[3] as number, orientation: ((me[4] as number) ?? 0) & 2047 });
    });
  own.sort((a, b) => a.t - b.t);
  // The tick anchors carry no pose: they keep the one drawn just before (or, before any, just after).
  for (let i = 1; i < own.length; i++) if (own[i].pose === undefined && own[i - 1].pose !== undefined) own[i] = { ...own[i], pose: own[i - 1].pose, poseFrame: own[i - 1].poseFrame };
  for (let i = own.length - 2; i >= 0; i--) if (own[i].pose === undefined && own[i + 1].pose !== undefined) own[i] = { ...own[i], pose: own[i + 1].pose, poseFrame: own[i + 1].poseFrame };
  views.sort((a, b) => a.t - b.t);
  markFrames(own);
  markFrames(views);
  pointer.sort((a, b) => a.t - b.t);
  clicks.sort((a, b) => a.t - b.t);
  return { views, pointer, clicks, own };
}


/** Others' samples kept per frame, and actors per sample (the plugin sends at most 15 and 64). */
const MAX_AF_SAMPLES = 30;
const MAX_AF_ACTORS = 200;

/**
 * Where everyone else was drawn on the client frames between ticks (newer recordings: `af`, carried by
 * the frame after the tick, [[ms after the tick, [index into that tick's actors, x, y, facing, pose,
 * poseFrame, animFrame]...]...], listing only those that moved, turned or changed pose), by actor key,
 * with each tick's own recorded spot as an anchor, sorted by time. Actors with no samples are left out
 * (they keep the movement simulation); `ownAt` reads a track as it reads the player's own.
 */
export function othersTracks(frames: readonly (readonly unknown[])[], times: readonly number[]): Map<string, OwnSample[]> {
  const out = new Map<string, OwnSample[]>();
  const int = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  for (let i = 1; i < frames.length; i++) {
    const ui = frames[i][5] as { af?: unknown } | null;
    const before = frames[i - 1][2];
    if (!ui || typeof ui !== 'object' || !Array.isArray(ui.af) || !Array.isArray(before)) continue;
    const wall = Number(frames[i][0]) - Number(frames[i - 1][0]);
    const span = (times[i] ?? 0) - (times[i - 1] ?? 0);
    for (const sample of ui.af.slice(0, MAX_AF_SAMPLES)) {
      if (!Array.isArray(sample) || !int(sample[0])) continue;
      const t = times[i - 1] + (wall > 0 ? Math.min(1, Math.max(0, (sample[0] as number) / wall)) : 1) * span;
      for (const e of sample.slice(1, 1 + MAX_AF_ACTORS)) {
        if (!Array.isArray(e) || e.length < 5 || !e.slice(0, 7).every(int)) continue;
        const a = before[e[0] as number] as unknown[] | undefined;
        if (!Array.isArray(a) || typeof a[0] !== 'string' || a[0] === 'me') continue;
        const [, x, y, o, pose, poseFrame, animFrame] = e as number[];
        // Never further than a long run (a few tiles) from where the tick had it: anything else is a broken or forged sample.
        if (!(typeof a[2] === 'number' && typeof a[3] === 'number') || Math.max(Math.abs(x - a[2]), Math.abs(y - a[3])) > 8 * 128) continue;
        let tr = out.get(a[0]);
        if (!tr) out.set(a[0], (tr = []));
        tr.push({ t, x, y, orientation: o & 2047, ...(pose >= 0 && poseFrame >= 0 && poseFrame < 1024 ? { pose, poseFrame } : {}), ...(e.length >= 7 && animFrame >= 0 && animFrame < 1024 ? { animFrame } : {}) });
      }
    }
  }
  // The ticks' own recorded spots anchor each track, with the tick's own pose: the samples are only taken
  // when something changed and at most 10 a tick (Reel stops sampling ~500 ms in), so a stop late in a tick
  // is often never sampled. Holding the last sample's pose there walked a standing NPC in place until it
  // next moved. Ticks without a pose keep the one drawn around them.
  frames.forEach((f, i) => {
    if (!Array.isArray(f[2])) return;
    for (const a of f[2] as unknown[][]) {
      const tr = Array.isArray(a) && typeof a[0] === 'string' ? out.get(a[0]) : undefined;
      if (!tr || typeof a[2] !== 'number' || typeof a[3] !== 'number') continue;
      const pose = typeof a[6] === 'number' && Number.isInteger(a[6]) && a[6] >= 0 ? a[6] : undefined;
      tr.push({ t: times[i] ?? 0, x: a[2], y: a[3], orientation: (typeof a[4] === 'number' ? a[4] : 0) & 2047, ...(pose !== undefined ? { pose } : {}) });
    }
  });
  for (const tr of out.values()) {
    tr.sort((a, b) => a.t - b.t);
    for (let i = 1; i < tr.length; i++) if (tr[i].pose === undefined && tr[i - 1].pose !== undefined) tr[i] = { ...tr[i], pose: tr[i - 1].pose, poseFrame: tr[i - 1].poseFrame };
  }
  return out;
}

/** The last index whose `t` is at or before `ms` (0 when none is). */
export function sampleAt<T extends { t: number }>(s: readonly T[], ms: number): number {
  let lo = 0;
  let hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid].t <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The camera at `ms`, between the samples either side. */
export function viewOnTrack(s: readonly ViewSample[], ms: number): GameView {
  if (!s.length) return FIXED_VIEW;
  const i = sampleAt(s, ms);
  const a = s[i];
  const b = s[i + 1];
  if (!b || ms <= a.t) return a.v;
  return viewBetween(a.v, b.v, between(a, b, ms));
}

/**
 * The mouse at `ms` (held between samples, as the cursor is) and the click cross showing then. The client
 * has one cross (its mouseCross place, state and colour): each click restarts it where it landed, so spam
 * clicks show only the newest, never one cross per click.
 */
export function pointerAt(p: readonly PointerSample[], clicks: readonly ClickMark[], ms: number): { x: number; y: number; crosses: { x: number; y: number; red: boolean; age: number }[] } | null {
  let last: ClickMark | null = null;
  for (const c of clicks) if (c.t <= ms && (!last || c.t >= last.t)) last = c;
  const crosses = last && ms - last.t < CROSS_MS ? [{ x: last.x, y: last.y, red: last.red, age: ms - last.t }] : [];
  if (!p.length || ms < p[0].t) return crosses.length ? { x: -1, y: -1, crosses } : null;
  const s = p[sampleAt(p, ms)];
  return { x: s.x, y: s.y, crosses };
}
