/**
 * Camera direction for 3D replays: shared types. Everything here is in scene units (tiles, three's
 * axes: x east, y up, z south; see three/geometry.ts) and clip time (ms from the replay's first tick).
 * No three.js import, so the maths stays pure and testable.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Where the camera is, what it looks at and its vertical field of view (degrees). */
export interface CameraPose {
  position: Vec3;
  target: Vec3;
  fov: number;
}

/** One actor at one moment: scene position (feet) and facing as a unit vector on the ground (x, z). */
export interface ActorPoint {
  key: string;
  pos: Vec3;
  facing: { x: number; z: number };
}

/** Actor positions at a clip time. Must be pure (same ms, same answer) so exports are repeatable. */
export type ActorsAt = (ms: number) => ActorPoint[];

export const PRESETS = ['follow', 'shoulder', 'wide', 'topDown', 'orbit', 'boss', 'low', 'pullOut', 'pushIn', 'free', 'yourView'] as const;
export type PresetId = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<PresetId, string> = {
  follow: 'Follow',
  shoulder: 'Over the shoulder',
  topDown: 'Top down',
  boss: 'Boss cam',
  low: 'Low angle',
  pullOut: 'Pull out',
  wide: 'Wide',
  pushIn: 'Push in',
  orbit: 'Orbit',
  free: 'Free',
  yourView: 'Your view',
};

/**
 * A saved shot: from `at` the camera uses `preset` (blending in from the shot before). A free shot
 * carries its pose; two free shots in a row glide from one pose to the next.
 */
export interface Shot {
  id: string;
  at: number;
  preset: PresetId;
  pose?: CameraPose;
}

/** What a preset needs to compute a pose. */
export interface ShotContext {
  /** Clip time now. */
  t: number;
  /** When this shot started (pull out, push in and orbit move relative to it). */
  start: number;
  actorsAt: ActorsAt;
  /** The actor the camera is about ("me" by default). */
  subject: string;
  /** Output width / height (wide shots fit to it). */
  aspect: number;
  /** Pose for free shots (and the fallback when there are no actors). */
  freePose?: CameraPose;
  /** Who the subject fights at a moment (an actor key), when known: shots keep them in frame. */
  opponentAt?: (ms: number) => string | null;
  /** Whether the map (ground, walls, scenery) blocks the straight line between two points: shots rise or pull in to see past it. */
  blocked?: (from: Vec3, to: Vec3) => boolean;
  /** One object per loaded replay (its playback): the shots keep their worked-out steps on it. */
  memo?: object;
  /** An NPC's size in tiles (its footprint's side), for big ones standing in the view; absent: none counted. */
  bulkOf?: (key: string) => number;
  /** The player's own recorded camera at a moment ("Your view"), when the replay has it; absent or null: Your view follows them. */
  eyeAt?: (ms: number) => CameraPose | null;
}
