/**
 * The recorded mouse and click crosses sit in the game window's own screen pixels, so they only land
 * on the right spot while the picture is the player's own view: their recorded camera, not steered,
 * not pushed in. Under any other camera they would float in the wrong place, so they are hidden.
 */
import type { SegmentCamera } from './sequence';

export interface PointerContext {
  /** The person wants the mouse and clicks shown at all. */
  mouse: boolean;
  camera: SegmentCamera;
  /** The replay carries the player's recorded camera. */
  recorded: boolean;
  /** The viewer has been steered off the recorded camera. */
  free: boolean;
  /** The punch-in's scale at this moment (1: none). */
  zoom: number;
}

export function pointerShown(c: PointerContext): boolean {
  return c.mouse && c.camera === 'game' && c.recorded && !c.free && c.zoom <= 1.001;
}
