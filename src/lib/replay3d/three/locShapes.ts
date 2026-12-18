/**
 * The map's locs of given ids as the scene draws them, for overlays that outline an object's model the way
 * RuneLite's clickboxes do (TileObject.getClickbox): each loc's world place and plane, and its model's
 * vertices and faces in three.js scene coordinates (the merged map mesh's own: sceneMesh.ts addModel),
 * plus its axis-aligned box. Walls, wall decorations, floor decorations and scenery alike, each once.
 *
 * Found once per built map and set of ids (a scan of the scene's tiles), so drawing reads them per frame
 * for nothing. Locs that come and go mid-play (the tape's dynamic locs) aren't among them.
 */
import type { ReplayCache } from '../cache';
import { Model } from '../rs/model/Model';
import type { Entity } from '../rs/scene/entity/Entity';
import { getIdFromTag } from '../rs/scene/entity/EntityTag';
import { LocEntity } from '../rs/scene/entity/LocEntity';
import type { BuiltScene } from './sceneMesh';
import { mapLocModel } from './sceneMesh';
import { UNITS_PER_TILE } from './geometry';

export interface LocShape {
  id: number;
  /** Its centre (world, 1/128 tile) and the world tile that centre is on. */
  x: number;
  y: number;
  tileX: number;
  tileY: number;
  /** The plane its tile is on. */
  plane: number;
  /** Its model(s): vertices (x, y, z three.js scene units, three per vertex) and visible triangles (vertex indices). */
  verts: Float32Array;
  faces: Uint32Array;
  /** Its box's corners (min and max x, y, z, three.js scene units). */
  box: readonly [number, number, number, number, number, number];
}

/** Most locs of the asked ids kept per map (a crafted map can't make the scan keep without end). */
const MAX_SHAPES = 2000;

/** Locs with these ids in a built map, every plane. */
export function locShapes(cache: ReplayCache, built: BuiltScene, ids: ReadonlySet<number>): LocShape[] {
  const { scene, bounds } = built;
  const out: LocShape[] = [];
  const add = (id: number, level: number, entities: (Entity | undefined)[], px: number, py: number, height: number, offX = 0, offY = 0) => {
    if (out.length >= MAX_SHAPES) return;
    const vs: number[] = [];
    const fs: number[] = [];
    for (const e of entities) {
      let m: Model | undefined;
      let h = height;
      try {
        if (e instanceof Model) m = e;
        else if (e instanceof LocEntity) {
          const placed = mapLocModel(cache, scene, e, -1);
          if (placed) [m, h] = [placed.model, placed.height];
        }
      } catch {
        m = undefined;
      }
      if (!m) continue;
      const base = vs.length / 3;
      const vy = m.contourVerticesY ?? m.verticesY;
      const ox = px + offX;
      const oz = py + offY;
      for (let i = 0; i < m.verticesCount; i++) vs.push((ox + m.verticesX[i]) / UNITS_PER_TILE, -(h + vy[i]) / UNITS_PER_TILE, -(oz + m.verticesZ[i]) / UNITS_PER_TILE);
      // Faces the client doesn't draw (colour -2) have no part in a clickbox.
      for (let f = 0; f < m.faceCount; f++) if (m.faceColors3[f] !== -2) fs.push(base + m.indices1[f], base + m.indices2[f], base + m.indices3[f]);
    }
    if (!fs.length) return;
    const verts = new Float32Array(vs);
    const box: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < verts.length; i += 3)
      for (let k = 0; k < 3; k++) {
        box[k] = Math.min(box[k], verts[i + k]);
        box[k + 3] = Math.max(box[k + 3], verts[i + k]);
      }
    const x = bounds.baseX * UNITS_PER_TILE + px;
    const y = bounds.baseY * UNITS_PER_TILE + py;
    out.push({ id, x, y, tileX: Math.floor(x / UNITS_PER_TILE), tileY: Math.floor(y / UNITS_PER_TILE), plane: level, verts, faces: new Uint32Array(fs), box });
  };
  for (let level = 0; level < scene.levels; level++)
    for (let tx = 0; tx < scene.sizeX; tx++)
      for (let ty = 0; ty < scene.sizeY; ty++) {
        const tile = scene.tiles[level]?.[tx]?.[ty];
        if (!tile) continue;
        const fd = tile.floorDecoration;
        if (fd && ids.has(getIdFromTag(fd.tag))) add(getIdFromTag(fd.tag), level, [fd.entity], fd.x, fd.y, fd.height);
        const wall = tile.wall;
        if (wall && ids.has(getIdFromTag(wall.tag))) add(getIdFromTag(wall.tag), level, [wall.entity0, wall.entity1], wall.x, wall.y, wall.height);
        const wd = tile.wallDecoration;
        if (wd && ids.has(getIdFromTag(wd.tag))) add(getIdFromTag(wd.tag), level, [wd.entity0], wd.x, wd.y, wd.height, wd.offsetX, wd.offsetY);
        for (const loc of tile.locs) {
          if (loc.startX !== tx || loc.startY !== ty) continue;
          const id = getIdFromTag(loc.tag);
          if (ids.has(id)) add(id, level, [loc.entity], loc.x, loc.y, loc.height);
        }
      }
  return out;
}
