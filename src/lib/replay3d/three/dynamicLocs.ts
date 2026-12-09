/**
 * Locs that came after the map loaded (fires, opened doors, things players build), as the plugin
 * records them (planner.ts DynamicLoc): built and placed the way the map places its own locs
 * (sceneMesh.ts), on the ground they stand on.
 */
import * as THREE from 'three';

import type { ReplayCache } from '../cache';
import type { ContourGroundInfo } from '../rs/config/loctype/LocModelLoader';
import { iconModel, iconSpec } from '../hud/itemIcon';
import type { DynamicLoc, GroundItem } from '../planner';
import type { ReplayRenderer } from './ReplayRenderer';

/** The loc as a placed object in scene units, or null when it can't be built or lies off the map. */
/** `frame`: the frame of its own animation to pose it in (-1 for its resting model). */
export function dynamicLocObject(cache: ReplayCache, renderer: ReplayRenderer, l: DynamicLoc, frame = -1): THREE.Group | null {
  const built = renderer.builtScene;
  if (!built) return null;
  const { scene, bounds } = built;
  let locType;
  try {
    locType = cache.locTypes.load(l.id);
    if (locType.transforms) locType = locType.transform(cache.varManager, cache.locTypes);
  } catch {
    return null;
  }
  if (!locType) return null;
  let sizeX = locType.sizeX;
  let sizeY = locType.sizeY;
  if (l.rotation === 1 || l.rotation === 3) [sizeX, sizeY] = [sizeY, sizeX];
  const tileX = l.x - bounds.baseX;
  const tileY = l.y - bounds.baseY;
  if (tileX < 0 || tileY < 0 || tileX >= scene.sizeX || tileY >= scene.sizeY || l.plane >= scene.levels) return null;
  const hm = scene.tileHeights[l.plane];
  const cx = (v: number) => Math.min(v, scene.sizeX);
  const cy = (v: number) => Math.min(v, scene.sizeY);
  const startX = (sizeX >> 1) + tileX;
  const endX = ((sizeX + 1) >> 1) + tileX;
  const startY = (sizeY >> 1) + tileY;
  const endY = ((sizeY + 1) >> 1) + tileY;
  const height = (hm[cx(endX)][cy(endY)] + hm[cx(startX)][cy(endY)] + hm[cx(startX)][cy(startY)] + hm[cx(endX)][cy(startY)]) >> 2;
  const entityX = (tileX << 7) + (sizeX << 6);
  const entityZ = (tileY << 7) + (sizeY << 6);
  const contour: ContourGroundInfo = {
    type: locType.contourGroundType,
    param: locType.contourGroundParam,
    heightMap: hm,
    heightMapAbove: l.plane < scene.levels - 1 ? scene.tileHeights[l.plane + 1] : undefined,
    entityX,
    entityY: height,
    entityZ,
  };
  let model;
  try {
    model = cache.locModels.getModelAnimated(locType, l.type, l.rotation, frame >= 0 ? locType.seqId : -1, frame, contour);
  } catch {
    return null;
  }
  if (!model) return null;
  const g = renderer.modelGroup(model);
  if (!g) return null;
  // On the floor it stands on, as actors stand (a bridge's floor included).
  const at = renderer.worldToScene((bounds.baseX << 7) + entityX, (bounds.baseY << 7) + entityZ, l.plane);
  g.position.copy(at);
  return g;
}

/** The animation a loc plays on its own (fires flicker), else -1. */
export function dynamicLocSeq(cache: ReplayCache, id: number): number {
  try {
    let t = cache.locTypes.load(id);
    if (t.transforms) t = t.transform(cache.varManager, cache.locTypes) ?? t;
    return t.seqId;
  } catch {
    return -1;
  }
}

/**
 * The items on each tile as the client shows them: up to three, stacked, each raised by the
 * height of the one under it. `items` in the order they came; the newest on top.
 */
export function groundItemObjects(cache: ReplayCache, renderer: ReplayRenderer, items: readonly GroundItem[]): Map<string, THREE.Group> {
  const out = new Map<string, THREE.Group>();
  const built = renderer.builtScene;
  if (!built) return out;
  const tiles = new Map<string, GroundItem[]>();
  for (const it of items) {
    const k = `${it.x},${it.y},${it.plane}`;
    const l = tiles.get(k) ?? [];
    l.push(it);
    tiles.set(k, l);
  }
  for (const [k, list] of tiles) {
    let lift = 0;
    for (const it of list.slice(-3)) {
      let model;
      try {
        model = iconModel(cache, iconSpec(cache, it.id, it.qty));
      } catch {
        continue;
      }
      if (!model) continue;
      const g = renderer.modelGroup(model);
      if (!g) continue;
      const at = renderer.worldToScene((it.x << 7) + 64, (it.y << 7) + 64, it.plane);
      g.position.copy(at);
      g.position.y += lift / 128;
      model.calculateBoundsCylinder();
      lift += model.height;
      out.set(`${k},${it.id},${it.qty},${lift}`, g);
    }
  }
  return out;
}

/** A recorded loc's identity (the same loc at the same spot, turned the same way). */
export const dynamicLocKey = (l: DynamicLoc) => `${l.id},${l.x},${l.y},${l.plane},${l.type},${l.rotation}`;
