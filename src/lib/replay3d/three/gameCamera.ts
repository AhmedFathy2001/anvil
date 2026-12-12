/**
 * A camera you steer like the game's: drag (left or middle button, or one finger) turns it around
 * what it looks at, within the client's pitch limits; the wheel or a pinch zooms; the arrow keys
 * turn it; right-drag or shift-drag pans, which lets go of whoever it follows. Hand-rolled (no
 * controls library): it only keeps yaw, pitch and distance around a target and places the camera
 * from those every frame, so the playback's follow (which moves the target with an actor) and the
 * user's turning never fight.
 *
 * The maths (orbitOffset, clampPitch, panOffset) is pure for tests; GameCamera wires it to a canvas.
 */
import * as THREE from 'three';

/** The client's pitch range, 128 to 383 of 2048 units: about 22.5° to 67.3° above the horizon. */
export const MIN_PITCH = (128 / 2048) * Math.PI * 2;
export const MAX_PITCH = (383 / 2048) * Math.PI * 2;
export const MIN_DISTANCE = 3;
export const MAX_DISTANCE = 45;
/** Looking from the south (the client's default), a little above its lowest pitch, a few tiles out. */
export const DEFAULT_VIEW = { yaw: 0, pitch: 0.6, distance: 14 } as const;

/** Radians per dragged CSS pixel, and per second with an arrow key held. */
const DRAG_TURN = 0.006;
/** How far (CSS pixels) a press must move before it turns or pans: a click, or a press that barely moves, never takes the camera. */
export const DRAG_THRESHOLD = 4;
const KEY_YAW = 1.6;
const KEY_PITCH = 0.9;

export const clampPitch = (p: number) => Math.min(MAX_PITCH, Math.max(MIN_PITCH, p));
export const clampDistance = (d: number) => Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, d));

/**
 * A wheel event's zoom in pixels: at least WHEEL_MIN_PX each way, so a mouse or browser that sends
 * tiny deltas (a few px a notch) still zooms all the way in and out in a few turns of the wheel.
 */
export const WHEEL_MIN_PX = 24;
export const wheelStep = (px: number) => (px === 0 ? 0 : Math.sign(px) * Math.max(WHEEL_MIN_PX, Math.abs(px)));

/**
 * Camera position relative to its target. Yaw 0 puts the camera south of the target (scene +z,
 * looking north); yaw grows anticlockwise seen from above (towards east, +x). Pitch is above the horizon.
 */
export function orbitOffset(yaw: number, pitch: number, distance: number): { x: number; y: number; z: number } {
  const flat = Math.cos(pitch) * distance;
  return { x: Math.sin(yaw) * flat, y: Math.sin(pitch) * distance, z: Math.cos(yaw) * flat };
}

/** Yaw and pitch of a camera offset (the inverse of orbitOffset). */
export function viewOf(offset: { x: number; y: number; z: number }): { yaw: number; pitch: number; distance: number } {
  const distance = Math.hypot(offset.x, offset.y, offset.z) || 1;
  return { yaw: Math.atan2(offset.x, offset.z), pitch: Math.asin(Math.max(-1, Math.min(1, offset.y / distance))), distance };
}

/**
 * How far the target moves on the ground for a drag of (dx, dy) CSS pixels on a view `h` pixels
 * tall: the ground under the pointer follows it (roughly, at the target's distance).
 */
export function panOffset(yaw: number, dx: number, dy: number, distance: number, h: number, fovDeg: number): { x: number; z: number } {
  const perPx = (2 * distance * Math.tan(((fovDeg / 2) * Math.PI) / 180)) / Math.max(1, h);
  // Screen right on the ground is (cos yaw, -sin yaw); screen up (away from the camera) is (-sin yaw, -cos yaw).
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  return { x: (-dx * rx + dy * fx) * perPx, z: (-dx * rz + dy * fz) * perPx };
}

export interface GameCameraOptions {
  /** Called when the user pans (the viewer then stops following). */
  onPan?: () => void;
  /** Called with the screen point (CSS pixels in the canvas) of a double-click or double-tap. */
  onPick?: (x: number, y: number) => void;
  /** Called when the user first turns, zooms or pans away from the recorded view. */
  onTakeOver?: () => void;
  /** Called when the camera goes back to the player's recorded one (useRecorded). */
  onRecorded?: () => void;
}

/** A camera pose in scene units: where it stands and the way it looks. */
export interface RecordedPose {
  position: THREE.Vector3;
  forward: THREE.Vector3;
}

export class GameCamera {
  yaw: number = DEFAULT_VIEW.yaw;
  pitch: number = DEFAULT_VIEW.pitch;
  distance: number = DEFAULT_VIEW.distance;
  /** The player's own camera at each moment, when the replay has it: used until the user steers. */
  recorded: ((now: number) => RecordedPose | null) | null = null;
  /** The user has steered: the orbit controls the camera, not the recording. */
  free = false;
  private readonly keys = new Set<string>();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private mode: 'turn' | 'pan' | null = null;
  /** Where the current press began (client pixels), until it has moved past DRAG_THRESHOLD; then null. */
  private pressAt: { x: number; y: number } | null = null;
  private pinch = 0;
  private lastNow = -1;
  private lastTap = 0;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    /** Shared with whoever moves it (the playback's follow moves it with the followed actor). */
    readonly target: THREE.Vector3,
    private readonly el: HTMLElement,
    private readonly opts: GameCameraOptions = {},
  ) {
    const v = viewOf(camera.position.clone().sub(target));
    this.yaw = v.yaw;
    this.pitch = clampPitch(v.pitch);
    this.distance = clampDistance(v.distance);
    if (el.tabIndex < 0) el.tabIndex = 0;
    el.style.touchAction = 'none';
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      el.addEventListener(type, fn, o);
      this.off.push(() => el.removeEventListener(type, fn, o));
    };
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e));
    on('pointercancel', (e) => this.up(e));
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => this.pick(e));
    on('keydown', (e) => this.key(e, true));
    on('keyup', (e) => this.key(e, false));
    on('blur', () => this.keys.clear());
  }

  /** Back to the default view around the current target. */
  reset(): void {
    this.yaw = DEFAULT_VIEW.yaw;
    this.pitch = DEFAULT_VIEW.pitch;
    this.distance = DEFAULT_VIEW.distance;
  }

  /** Back to the player's own recorded camera, at once (a cut: update() places it there next frame). */
  useRecorded(): void {
    this.free = false;
    this.keys.clear();
    this.opts.onRecorded?.();
  }

  /** The user steers: carry on from where the recorded camera was, then let the orbit drive it. */
  private takeOver(): void {
    if (this.free) return;
    this.free = true;
    if (this.recorded) {
      const v = viewOf(this.camera.position.clone().sub(this.target));
      this.yaw = v.yaw;
      this.pitch = clampPitch(v.pitch);
      this.distance = clampDistance(v.distance);
    }
    this.opts.onTakeOver?.();
  }

  /** Places the camera for this frame (call once per frame, after anything that moves the target). */
  update(now = performance.now()): void {
    const dt = this.lastNow < 0 ? 0 : Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    const pose = !this.free && this.recorded ? this.recorded(now) : null;
    if (pose) {
      this.camera.position.copy(pose.position);
      this.camera.lookAt(pose.position.clone().add(pose.forward));
      return;
    }
    if (this.keys.has('ArrowLeft')) this.yaw -= KEY_YAW * dt;
    if (this.keys.has('ArrowRight')) this.yaw += KEY_YAW * dt;
    if (this.keys.has('ArrowUp')) this.pitch = clampPitch(this.pitch + KEY_PITCH * dt);
    if (this.keys.has('ArrowDown')) this.pitch = clampPitch(this.pitch - KEY_PITCH * dt);
    const o = orbitOffset(this.yaw, this.pitch, this.distance);
    this.camera.position.set(this.target.x + o.x, this.target.y + o.y, this.target.z + o.z);
    this.camera.lookAt(this.target);
  }

  dispose(): void {
    for (const f of this.off) f();
    this.off.length = 0;
  }

  private down(e: PointerEvent): void {
    this.el.focus({ preventScroll: true });
    // Not yet a take-over: a click (or a focus click) leaves the recorded camera alone. It starts once the press moves.
    if (this.pointers.size === 0) this.pressAt = { x: e.clientX, y: e.clientY };
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Not an active pointer (synthetic events): the drag still works while over the canvas.
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === 'touch') {
      if (this.pointers.size === 2) {
        this.mode = null;
        this.pinch = this.spread();
        this.pressAt = null;
      } else {
        this.mode = 'turn';
        // A second tap soon after the first is a double-tap: pick.
        const now = performance.now();
        if (now - this.lastTap < 300) this.pick(e);
        this.lastTap = now;
      }
      return;
    }
    this.mode = e.button === 2 || (e.button === 0 && e.shiftKey) ? 'pan' : e.button === 0 || e.button === 1 ? 'turn' : null;
    if (e.button === 1) e.preventDefault();
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (this.pointers.size === 2 && e.pointerType === 'touch') {
      p.x = e.clientX;
      p.y = e.clientY;
      const s = this.spread();
      if (this.pinch > 0 && s > 0 && s !== this.pinch) {
        this.takeOver();
        this.distance = clampDistance((this.distance * this.pinch) / s);
      }
      this.pinch = s;
      return;
    }
    if (!this.mode) return;
    // Still within a click's wobble: nothing moves, the camera stays the player's.
    if (this.pressAt) {
      if (Math.hypot(e.clientX - this.pressAt.x, e.clientY - this.pressAt.y) < DRAG_THRESHOLD) return;
      this.pressAt = null;
      this.takeOver();
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.mode === 'turn') {
      this.yaw -= dx * DRAG_TURN;
      this.pitch = clampPitch(this.pitch + dy * DRAG_TURN);
    } else if (this.mode === 'pan' && (dx || dy)) {
      const d = panOffset(this.yaw, dx, dy, this.distance, this.el.clientHeight, this.camera.fov);
      this.target.x += d.x;
      this.target.z += d.z;
      this.opts.onPan?.();
    }
  }

  private up(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = 0;
    if (this.pointers.size === 0) {
      this.mode = null;
      this.pressAt = null;
    }
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    this.takeOver();
    const lines = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    this.distance = clampDistance(this.distance * Math.exp(wheelStep(lines) * 0.0015));
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    if (down) this.takeOver();
    if (down) this.keys.add(e.key);
    else this.keys.delete(e.key);
  }

  private pick(e: MouseEvent): void {
    const r = this.el.getBoundingClientRect();
    this.opts.onPick?.(e.clientX - r.left, e.clientY - r.top);
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}
