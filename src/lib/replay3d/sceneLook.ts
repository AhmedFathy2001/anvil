/**
 * How the player's client showed the scene, tick by tick (newer recordings): how far it drew and
 * where its fog started (RuneLite's GPU plugin, while on: `rl` gpu.*), and the brightness it was set
 * to (`cv`'s fifth number, x100). Older recordings, or the GPU plugin off: the client's own 25 tiles
 * with the viewer's soft edge, and the default brightness. Pure.
 */
import { DRAW_DISTANCE, FOG_TILES } from './three/culling';
import { DEFAULT_ANISOTROPIC } from './three/materials';
import { PALETTE_BRIGHTNESS, snapBrightness } from './hud/itemIcon';
import { pluginTimeline } from './overlays/parse';

export interface SceneLook {
  /** Tiles drawn around the camera's focus. */
  distance: number;
  /** Tiles over which the edge fades out (0: a hard edge). */
  fog: number;
  /** Palette brightness (0.6 brightest to 0.9 darkest; the scene was built at 0.8). */
  brightness: number;
  /** Texture filtering: the GPU plugin's anisotropic level (0 nearest, 1 mipmaps, more: anisotropic). */
  anisotropic: number;
  /** MSAA samples the GPU plugin drew with (antiAliasingMode MSAA_n; 0 off or unknown). */
  msaa: number;
}

/** The furthest drawn here, whatever the player had (the scene costs grow with its square). */
export const MAX_DISTANCE = 100;

export const DEFAULT_LOOK: SceneLook = { distance: DRAW_DISTANCE, fog: FOG_TILES, brightness: PALETTE_BRIGHTNESS, anisotropic: DEFAULT_ANISOTROPIC, msaa: 0 };

/** Samples of a GPU plugin antiAliasingMode (MSAA_2 to MSAA_16; anything else none). */
export function msaaSamples(mode: string): number {
  const m = /^MSAA_(2|4|8|16)$/.exec(mode);
  return m ? Number(m[1]) : 0;
}

export function sceneLooks(frames: readonly (readonly unknown[])[]): SceneLook[] {
  const plugins = pluginTimeline(frames);
  let brightness = PALETTE_BRIGHTNESS;
  return frames.map((f, i) => {
    const ui = f[5] as { cv?: unknown } | null | undefined;
    const b = ui && typeof ui === 'object' && Array.isArray(ui.cv) ? ui.cv[4] : undefined;
    if (typeof b === 'number' && b >= 40 && b <= 120) brightness = snapBrightness(b / 100);
    const gpu = plugins?.[i]?.settings.gpu;
    if (!gpu) return brightness === PALETTE_BRIGHTNESS ? DEFAULT_LOOK : { ...DEFAULT_LOOK, brightness };
    const distance = Math.min(MAX_DISTANCE, gpu.drawDistance);
    return { distance, fog: Math.min(distance, gpu.fogDepth), brightness, anisotropic: gpu.anisotropic, msaa: msaaSamples(gpu.antiAliasing) };
  });
}
