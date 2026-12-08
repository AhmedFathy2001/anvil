/**
 * The minimap image of the scene a replay loaded, for the resizable-modern HUD (modern.ts): drawn once
 * per scene with the client's own rules (rs/map/MinimapRenderer), on the player's plane.
 */
import { IDX, type ReplayCache } from '../cache';
import { MinimapRenderer } from '../rs/map/MinimapRenderer';
import { SpriteLoader } from '../rs/sprite/SpriteLoader';
import type { BuiltScene } from '../three/sceneMesh';
import type { MinimapImage } from './modern';

/** The map scene icons (trees, rocks, ladders): sprite group 317. */
const MAP_SCENES = 317;

export function minimapImage(cache: ReplayCache, built: BuiltScene, plane: number): MinimapImage | null {
  try {
    const mapScenes = SpriteLoader.loadIntoIndexedSprites(cache.index(IDX.SPRITES), MAP_SCENES) ?? [];
    const r = new MinimapRenderer(cache.locTypes, mapScenes);
    const pixels = r.renderMinimap(built.scene, plane);
    return { pixels, width: built.scene.sizeX * 4, height: built.scene.sizeY * 4, baseX: built.bounds.baseX, baseY: built.bounds.baseY };
  } catch (e) {
    console.warn('[replay3d hud] minimap', e);
    return null;
  }
}
