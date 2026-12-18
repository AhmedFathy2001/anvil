// Picture settings (canvas B4, B6a): how ONE viewer's browser draws a spectated game or a replay. Only
// for them, on this device (localStorage): the player's game and every other viewer stay as they are,
// and nothing is sent anywhere. Pure: no DOM, no database (components/spectate/usePicture applies it).
//
// The tape carries the player's own look (lib/replay3d/sceneLook: draw distance, fog, brightness), so
// "Normal" is always how they saw it and Reset goes back there. Draw distance is CAPPED at what the
// player's client had loaded: a viewer never sees scenery the player's client never loaded, however far
// they turn it up (the cache has the whole world; the tape only vouches for the loaded scene).

/** How far the scene is drawn. Normal: as the player's client drew it. */
export type DrawChoice = 'near' | 'normal' | 'far' | 'max';
/** Brightness against the player's own. */
export type BrightChoice = 'darker' | 'normal' | 'brighter' | 'brightest';
/** The picture's cost: Auto picks (and steps down when frames drop), Full like a computer, Plain lightest. */
export type QualityChoice = 'auto' | 'full' | 'plain';
/** Colours of tile markers, hit splats and Anvil's own overlays. */
export type ColourChoice = 'standard' | 'red-green' | 'blue-yellow';
/** Anvil's own interface size, per cent. */
export type SizeChoice = 90 | 100 | 125 | 150;
/** The game interface: all of it, only the pack and orbs (chat and lists hidden), or none. */
export type HudChoice = 'show' | 'pack' | 'hide';

export interface PictureSettings {
  draw: DrawChoice;
  bright: BrightChoice;
  quality: QualityChoice;
  colour: ColourChoice;
  size: SizeChoice;
  hud: HudChoice;
}

export const DEFAULT_PICTURE: PictureSettings = Object.freeze({ draw: 'normal', bright: 'normal', quality: 'auto', colour: 'standard', size: 100, hud: 'show' });

/** Where this browser keeps them. */
export const PICTURE_KEY = 'anvil.picture.v1';

export const DRAW_CHOICES: readonly { id: DrawChoice; label: string }[] = [
  { id: 'near', label: 'Near' },
  { id: 'normal', label: 'Normal' },
  { id: 'far', label: 'Far' },
  { id: 'max', label: 'Max' },
];
export const BRIGHT_CHOICES: readonly { id: BrightChoice; label: string }[] = [
  { id: 'darker', label: 'Darker' },
  { id: 'normal', label: 'Normal' },
  { id: 'brighter', label: 'Brighter' },
  { id: 'brightest', label: 'Brightest' },
];
export const COLOUR_CHOICES: readonly { id: ColourChoice; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'red-green', label: 'Red-green' },
  { id: 'blue-yellow', label: 'Blue-yellow' },
];
export const SIZE_CHOICES: readonly { id: SizeChoice; label: string }[] = [
  { id: 90, label: '90%' },
  { id: 100, label: '100%' },
  { id: 125, label: '125%' },
  { id: 150, label: '150%' },
];
export const HUD_CHOICES: readonly { id: HudChoice; label: string }[] = [
  { id: 'show', label: 'Show' },
  { id: 'pack', label: 'Pack and orbs' },
  { id: 'hide', label: 'Hide' },
];

const pick = <T>(v: unknown, list: readonly { id: T }[], fallback: T): T => (list.some((c) => c.id === v) ? (v as T) : fallback);

/** Settings from untrusted JSON (localStorage): each field kept only when it is one of its choices. */
export function parsePicture(raw: unknown): PictureSettings {
  let o: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const j = JSON.parse(raw) as unknown;
      if (j && typeof j === 'object' && !Array.isArray(j)) o = j as Record<string, unknown>;
    } catch {
      o = {};
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) o = raw as Record<string, unknown>;
  return {
    draw: pick(o.draw, DRAW_CHOICES, DEFAULT_PICTURE.draw),
    bright: pick(o.bright, BRIGHT_CHOICES, DEFAULT_PICTURE.bright),
    quality: o.quality === 'auto' || o.quality === 'full' || o.quality === 'plain' ? o.quality : DEFAULT_PICTURE.quality,
    colour: pick(o.colour, COLOUR_CHOICES, DEFAULT_PICTURE.colour),
    size: pick(o.size, SIZE_CHOICES, DEFAULT_PICTURE.size),
    hud: pick(o.hud, HUD_CHOICES, DEFAULT_PICTURE.hud),
  };
}

/** Whether anything differs from the player's own look (Reset shows then). */
export function isDefaultPicture(p: PictureSettings): boolean {
  return (Object.keys(DEFAULT_PICTURE) as (keyof PictureSettings)[]).every((k) => p[k] === DEFAULT_PICTURE[k]);
}

// ── Draw distance ────────────────────────────────────────────────────────────────────────────────

/**
 * Tiles the game's own client always has loaded around the player: its scene is 104 tiles across and
 * moves on before the player is within 16 of its edge, so at least this far in every direction.
 */
export const CLIENT_LOADED_TILES = 32;
/** The farthest drawn, whatever the player had (lib/replay3d/sceneLook MAX_DISTANCE). */
export const MAX_DRAW_TILES = 100;
/** Near: about the fixed-mode client's own reach. */
export const NEAR_TILES = 15;
/** Far: twice the game's default 25. */
export const FAR_TILES = 50;

/**
 * How far the player's client had the scene loaded, in tiles, from their own draw distance as the tape
 * gives it (`theirs`): the client's loaded scene, or further when they drew further (an extended scene,
 * RuneLite's GPU plugin), never past MAX_DRAW_TILES.
 */
export function loadedTiles(theirs: number): number {
  const t = Number.isFinite(theirs) && theirs > 0 ? theirs : 25;
  return Math.min(MAX_DRAW_TILES, Math.max(CLIENT_LOADED_TILES, t));
}

/**
 * The draw distance to use, in tiles: Normal is the player's own; Near and Far are fixed reaches; Max
 * is everything their client had loaded. Every choice is capped at what their client had loaded.
 */
export function drawTiles(choice: DrawChoice, theirs: number): number {
  const own = Number.isFinite(theirs) && theirs > 0 ? Math.min(theirs, MAX_DRAW_TILES) : 25;
  const cap = loadedTiles(own);
  const want = choice === 'near' ? Math.min(NEAR_TILES, own) : choice === 'normal' ? own : choice === 'far' ? FAR_TILES : cap;
  return Math.max(1, Math.min(cap, want));
}

// ── Brightness ───────────────────────────────────────────────────────────────────────────────────

/** The client's palette brightness steps: 0.6 brightest to 0.9 darkest (lib/replay3d/hud/itemIcon). */
export const BRIGHT_MIN = 0.6;
export const BRIGHT_MAX = 0.9;

/** The palette brightness to draw in: the player's own moved a step or two, within the client's range. */
export function brightnessFor(choice: BrightChoice, theirs: number): number {
  const own = Number.isFinite(theirs) ? theirs : 0.8;
  const step = choice === 'darker' ? 0.1 : choice === 'brighter' ? -0.1 : choice === 'brightest' ? -0.2 : 0;
  return Math.round(Math.max(BRIGHT_MIN, Math.min(BRIGHT_MAX, own + step)) * 100) / 100;
}

// ── Quality ──────────────────────────────────────────────────────────────────────────────────────

/** What the renderer is told: a share of the screen's pixels, a frame rate cap (0 none), and whether MSAA and the far reach stay. */
export interface QualityLevel {
  id: 'full' | 'light' | 'plain';
  /** Render scale against the screen's pixel ratio. */
  scale: number;
  /** Frames a second at most (0: as many as the screen shows). */
  fps: number;
  /** Anti-aliasing beyond the canvas's own (the GPU plugin's MSAA) kept. */
  msaa: boolean;
  /** The most of the player's MSAA kept (samples a pixel). */
  msaaMax: number;
  /**
   * The 4x anti-aliasing every frame had from the canvas whatever the recording said (ReplayRenderer
   * CANVAS_SAMPLES). Off below Full: the client draws its view without it (only the GPU plugin's MSAA
   * smooths its edges), and 4 samples a pixel is most of what a weak graphics chip spends a frame.
   */
  baseAa: boolean;
  /**
   * Drawn at the game's own pixels: the client's view size, stretched by the page where it is shown
   * bigger (ReplayRenderer setNativeView). The picture the player saw, pixel for pixel; `scale` is used
   * only until the recording's view size is known.
   */
  native: boolean;
  /** Draw distance at most (tiles), whatever the choice. */
  reach: number;
  /** See-through faces put in paint order again at most this often (ms; 0 every frame: three/actorMesh faceSorting). */
  sortMs: number;
  /** A changed recorded interface composed again at most this often (ms; 0 on every change: hud/draw hudPace). */
  hudMs: number;
  label: string;
}

export const QUALITY_LEVELS: Record<QualityLevel['id'], QualityLevel> = {
  full: { id: 'full', scale: 1, fps: 0, msaa: true, msaaMax: 16, baseAa: true, native: false, reach: MAX_DRAW_TILES, sortMs: 0, hudMs: 0, label: 'Full' },
  light: { id: 'light', scale: 0.6, fps: 60, msaa: true, msaaMax: 4, baseAa: false, native: true, reach: 40, sortMs: 50, hudMs: 50, label: 'Light' },
  plain: { id: 'plain', scale: 0.5, fps: 30, msaa: false, msaaMax: 0, baseAa: false, native: false, reach: 20, sortMs: 100, hudMs: 100, label: 'Plain' },
};

/** Mean frame times (ms) that step Auto down, and that let it step back up. */
export const AUTO_SLOW_MS = 30;
export const AUTO_FAST_MS = 14;
/** Slower than this (under 18 frames a second) with each frame's drawing over AUTO_BUSY_WORK_MS: straight to Plain, not a step at a time. */
export const AUTO_VERY_SLOW_MS = 55;
export const AUTO_BUSY_WORK_MS = 20;
/**
 * A 60 Hz screen never shows a frame sooner than 16.7 ms, so the frame time alone can't say there's room
 * to spare: frames at the screen's pace (under AUTO_PACED_MS, past any cap) whose own work (the drawing's
 * time on the page's thread, ReplayRenderer pacing.workMs) is under AUTO_IDLE_WORK_MS count as fast too.
 */
export const AUTO_PACED_MS = 18;
export const AUTO_IDLE_WORK_MS = 6;
/** After a step down, the level left is not tried again for this long, doubled each time it is left again (at most AUTO_HOLD_MAX_MS). */
export const AUTO_HOLD_MS = 30_000;
export const AUTO_HOLD_MAX_MS = 5 * 60_000;

/** Auto's state: where it is now, and why it went there (said in the badge). */
export interface AutoState {
  level: QualityLevel['id'];
  /** Checks in a row that ran fast (stepping up waits for a few). */
  fast: number;
  reason: 'start' | 'slow' | 'smooth';
  /** The level last stepped down from: not stepped back up to before `until` (autoStep's clock), so it settles rather than see-saws. */
  hold?: { level: QualityLevel['id']; until: number; ms: number };
}

/**
 * Where Auto starts: Light on a phone (a small screen or little memory) or a computer with few cores
 * (navigator.hardwareConcurrency: a low-end laptop's 2 to 4), Full elsewhere.
 */
export function autoStart(device: { phone: boolean; memoryGb?: number | null; cores?: number | null }): AutoState {
  const weak = device.phone || (device.memoryGb != null && device.memoryGb > 0 && device.memoryGb <= 4) || (device.cores != null && device.cores > 0 && device.cores <= 4);
  return { level: weak ? 'light' : 'full', fast: 0, reason: 'start' };
}

const ORDER: QualityLevel['id'][] = ['plain', 'light', 'full'];

/**
 * Whether a new 3D canvas is made with the browser's own antialiasing (lib/replay3d ReplayRenderer):
 * where the picture starts at Full (as everywhere off the spectate pages, which never pick a level),
 * the canvas's own is the cheapest way to Full's look; where it starts at Light or Plain (Auto on a weak
 * device, or Plain picked), none, so those levels don't pay for samples they drop. A canvas can't change
 * it later: one made with it keeps it if Auto steps down, as every canvas did before the levels.
 */
export function canvasAntialiasAtStart(settings: PictureSettings, device: { phone: boolean; memoryGb?: number | null; cores?: number | null }): boolean {
  if (settings.quality === 'plain') return false;
  if (settings.quality === 'full') return true;
  return autoStart(device).level === 'full';
}

/**
 * One check of Auto (a mean frame time over a second or so, past any frame cap): down a level when
 * frames run slow (straight to Plain when very slow); up one after a few fast checks in a row, but
 * NEVER mid-fight (a jump in the picture while it matters most), and not back to a level it just left
 * until that level's hold is over. `now`: a clock in ms; `workMs`: the drawing's own time a frame.
 */
export function autoStep(s: AutoState, meanMs: number, inFight: boolean, now = 0, workMs: number | null = null): AutoState {
  const i = ORDER.indexOf(s.level);
  const down = (to: QualityLevel['id']): AutoState => {
    const ms = s.hold?.level === s.level ? Math.min(AUTO_HOLD_MAX_MS, s.hold.ms * 2) : AUTO_HOLD_MS;
    return { level: to, fast: 0, reason: 'slow', hold: { level: s.level, until: now + ms, ms } };
  };
  // Very slow with the drawing itself the cost (not a moment's other work, a new place being built): straight down.
  if (meanMs > AUTO_VERY_SLOW_MS && i > 0 && (workMs == null || workMs > AUTO_BUSY_WORK_MS)) return down('plain');
  if (meanMs > AUTO_SLOW_MS) return i > 0 ? down(ORDER[i - 1]) : { ...s, fast: 0 };
  if (meanMs < AUTO_FAST_MS || (workMs != null && workMs < AUTO_IDLE_WORK_MS && meanMs < AUTO_PACED_MS)) {
    const fast = s.fast + 1;
    const up = ORDER[i + 1];
    const held = !!up && s.hold?.level === up && now < s.hold.until;
    if (fast >= 4 && !inFight && up && !held) return { level: up, fast: 0, reason: 'smooth', hold: s.hold };
    return { ...s, fast };
  }
  return { ...s, fast: 0 };
}

/** The level a choice draws at (Auto: where Auto is). */
export function qualityLevel(choice: QualityChoice, auto: AutoState): QualityLevel {
  return QUALITY_LEVELS[choice === 'auto' ? auto.level : choice];
}

/**
 * The badge: "Light, 540p" (the picture's height in drawn pixels, rounded to a common step). `drawn`: the
 * height the renderer draws at now, when known (a native picture's follows the recording's view size).
 */
export function qualityBadge(level: QualityLevel, cssHeight: number, pixelRatio: number, drawn: number | null = null): string {
  const px = Math.max(1, level.native && drawn ? drawn : cssHeight * pixelRatio * level.scale);
  const steps = [240, 360, 480, 540, 720, 900, 1080, 1440, 2160];
  const p = steps.reduce((best, s) => (Math.abs(s - px) < Math.abs(best - px) ? s : best), steps[0]);
  return `${level.label}, ${p}p`;
}

/** Auto's line in the quality sheet: what it picked, and why. */
export function autoLine(s: AutoState, level: QualityLevel, cssHeight: number, pixelRatio: number, fps: number | null, drawn: number | null = null): string {
  const now = `Now ${qualityBadge(level, cssHeight, pixelRatio, drawn)}`;
  const rate = fps != null && fps > 0 ? `: ${Math.round(fps)} frames a second` : '';
  const why = s.reason === 'slow' ? '. Stepped down when frames dropped.' : '';
  return `${now}${rate}${why}`;
}

// ── Colours ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The colour matrix (feColorMatrix, 4x5 row-major) laid over tile markers, hit splats and Anvil's own
 * overlays for a colour choice, or null for Standard. Daltonize-style: the colour a red-green (or
 * blue-yellow) eye loses is moved into channels it keeps. Every row sums to 1, so white stays white.
 */
export function colourMatrix(c: ColourChoice): number[] | null {
  if (c === 'red-green') return [1, 0, 0, 0, 0, -0.4375, 1.4375, 0, 0, 0, 0.2625, -0.5625, 1.3, 0, 0, 0, 0, 0, 1, 0];
  if (c === 'blue-yellow') return [1.05, -0.3825, 0.3325, 0, 0, 0, 1.2345, -0.2345, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  return null;
}

/** Anvil's own overlay colours (orbs, the follow ring) for a colour choice: bad, good and a highlight that every eye tells apart. */
export function overlayPalette(c: ColourChoice): { bad: string; good: string; mark: string } {
  if (c === 'red-green') return { bad: '#e66100', good: '#3b82f6', mark: '#3b82f6' };
  if (c === 'blue-yellow') return { bad: '#ff4fa3', good: '#2bb3a0', mark: '#ff4fa3' };
  return { bad: '#cf4a3e', good: '#57b05a', mark: '#e0aa1e' };
}

// ── The game interface ───────────────────────────────────────────────────────────────────────────

/** Interface groups "Pack and orbs" leaves out: the chat box and the friends and clan lists (lib/replay3d/privacy). */
export const PACK_ONLY_HIDDEN: readonly number[] = [162, 7, 429, 432, 701, 702, 707];

/** The groups a HUD choice hides on top of the viewer's own Hide choices (Hide draws no interface at all). */
export function hudHiddenGroups(h: HudChoice): readonly number[] {
  return h === 'pack' ? PACK_ONLY_HIDDEN : [];
}

/** The short line under the Picture button: what differs from the player's own. */
export function pictureSummary(p: PictureSettings): string {
  if (isDefaultPicture(p)) return 'As the player sees it';
  const parts: string[] = [];
  if (p.quality === 'plain') parts.push('Plain');
  if (p.quality === 'full') parts.push('Full quality');
  if (p.draw !== 'normal') parts.push(`draw ${p.draw}`);
  if (p.bright !== 'normal') parts.push(p.bright);
  if (p.colour !== 'standard') parts.push(`${p.colour} colours`);
  if (p.size !== 100) parts.push(`interface ${p.size}%`);
  if (p.hud !== 'show') parts.push(p.hud === 'hide' ? 'no interface' : 'pack and orbs only');
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
