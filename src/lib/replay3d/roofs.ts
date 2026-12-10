/**
 * Which levels of the map the client draws: roofs and upper floors over the player go, the way the
 * client decides it each frame. Every tile of the scene has a lowest level it is drawn from (its
 * `minLevel`: its own level, one lower for a bridge's, 0 for flag 8), and the client draws a tile only
 * while that is at or below its draw level:
 *  - "Hide roofs" on (the game setting): the player's own level, everywhere.
 *  - Off: all levels (3), unless the player stands on a tile flagged as under a roof (flag 4 of its
 *    level's tile settings) or, with the camera lower than pitch 310, any tile on the line from the
 *    camera's tile to the player's is: then the player's level again.
 *
 * Ported from the client's draw-level choice as the 317-era client has it (method120, with
 * WorldController.method313 drawing tiles whose minLevel is at or below it), unchanged in today's
 * client as far as RuneLite's API shows it (WorldView.TILE_FLAG_UNDER_ROOF). Pure.
 */

/** The tile setting that puts a tile under a roof (RuneLite's WorldView.TILE_FLAG_UNDER_ROOF). */
export const UNDER_ROOF = 4;
/** Below this camera pitch (2048 units: lower, more sideways) the camera's line to the player counts too. */
export const ROOF_LINE_PITCH = 310;
/** The top level: every level drawn. */
export const ALL_LEVELS = 3;

export interface RoofScene {
  sizeX: number;
  sizeY: number;
  /** [level][x][y] tile settings (the scene's tileRenderFlags). */
  tileRenderFlags: ArrayLike<ArrayLike<ArrayLike<number>>>;
}

/**
 * The highest level drawn (tiles whose minLevel is above it are left out). `plane` is the player's
 * level, `player` and `camera` their scene tiles (x east, y north from the scene's south-west
 * corner), `pitch` the camera's in 2048 units, `roofsHidden` the game's "Hide roofs" setting.
 */
export function drawLevel(scene: RoofScene, plane: number, player: readonly [number, number], camera: readonly [number, number], pitch: number, roofsHidden: boolean): number {
  if (roofsHidden) return plane;
  const flags = scene.tileRenderFlags[plane];
  if (!flags) return plane;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.sizeX && y < scene.sizeY;
  const roofed = (x: number, y: number) => (flags[x][y] & UNDER_ROOF) !== 0;
  const [px, py] = player;
  let level = ALL_LEVELS;
  if (pitch < ROOF_LINE_PITCH) {
    let [cx, cy] = camera;
    if (!inside(cx, cy) || !inside(px, py)) return plane;
    if (roofed(cx, cy)) level = plane;
    // Walk the line from the camera's tile to the player's, one tile a step along its longer axis.
    const dx = Math.abs(px - cx);
    const dy = Math.abs(py - cy);
    if (dx > dy) {
      const slope = Math.trunc((dy * 65536) / dx);
      let acc = 32768;
      while (cx !== px) {
        cx += cx < px ? 1 : -1;
        if (roofed(cx, cy)) level = plane;
        acc += slope;
        if (acc >= 65536) {
          acc -= 65536;
          cy += cy < py ? 1 : cy > py ? -1 : 0;
          if (roofed(cx, cy)) level = plane;
        }
      }
    } else if (dy > 0) {
      const slope = Math.trunc((dx * 65536) / dy);
      let acc = 32768;
      while (cy !== py) {
        cy += cy < py ? 1 : -1;
        if (roofed(cx, cy)) level = plane;
        acc += slope;
        if (acc >= 65536) {
          acc -= 65536;
          cx += cx < px ? 1 : cx > px ? -1 : 0;
          if (roofed(cx, cy)) level = plane;
        }
      }
    }
  }
  if (!inside(px, py)) return plane;
  return roofed(px, py) ? plane : level;
}

/**
 * The "Hide roofs" setting at each tick: from the interface patch's `rf` ([the game's Hide roofs
 * varbit 12378, its override varbit 17775], when the recorder sends it: either on hides them), held
 * between ticks. Recordings without it get `fallback`.
 */
export function roofsHiddenByTick(frames: readonly (readonly unknown[])[], fallback = true): boolean[] {
  let hidden = fallback;
  return frames.map((f) => {
    const ui = f[5] as { rf?: unknown } | null | undefined;
    const rf = ui && typeof ui === 'object' ? ui.rf : undefined;
    if (Array.isArray(rf) && rf.length >= 1 && rf.every((v) => typeof v === 'number')) hidden = rf.some((v) => v !== 0);
    return hidden;
  });
}
