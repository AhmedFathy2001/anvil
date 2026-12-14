/**
 * Radius Markers (hub plugin by Skretzo, BSD-2-Clause, see THIRD_PARTY_NOTICES.md) and NPC Aggression
 * Timer's area lines (core plugin npcunaggroarea, BSD-2-Clause): the tile-edge paths they stroke on the
 * ground, worked out the way the plugins do. Pure: tiles in, segments (world tile corners) out.
 */
import type { InstanceTemplate } from '../instance';
import type { AggroArea, Argb, RadiusMarker, RadiusMarkers } from './parse';

/** A stroke from one tile corner to another (world tiles; a tile's corner is its south-west one). */
export type Segment = [x0: number, y0: number, x1: number, y1: number];

/** Radius Markers' MAX_DRAW_DISTANCE: corners this far (tiles, Chebyshev) from the player are left out. */
const MAX_DRAW_DISTANCE = 32;

/**
 * RadiusMarkerSceneOverlay.getSquare: the square `radius` tiles around a `size`-tile footprint at
 * (x, y), corner to corner; `excludeCorner` (melee attack ranges) cuts the four corners in by a tile.
 * A segment is kept only when both its corners are within draw distance of `me`.
 */
export function squareSegments(x: number, y: number, radius: number, size: number, excludeCorner: boolean, me: [number, number]): Segment[] {
  const startX = x - radius;
  const startY = y - radius;
  const diameter = 2 * radius + size;
  if (diameter <= 0 || diameter > 1000) return [];
  excludeCorner = excludeCorner && radius > 0;
  const xs = new Int32Array(4 * diameter + 1);
  const ys = new Int32Array(xs.length);
  const near = (px: number, py: number) => Math.max(Math.abs(px - me[0]), Math.abs(py - me[1])) < MAX_DRAW_DISTANCE;
  let cx = startX;
  let cy = startY;
  const out: Segment[] = [];
  for (let i = 0; i < xs.length; i++) {
    if (i < diameter) {
      xs[i] = startX + i;
      xs[diameter + i] = startX + diameter;
      xs[2 * diameter + i] = startX + diameter - i;
      xs[3 * diameter + i] = startX;
      ys[i] = startY;
      ys[diameter + i] = startY + i;
      ys[2 * diameter + i] = startY + diameter;
      ys[3 * diameter + i] = startY + diameter - i;
    } else if (i === diameter) {
      xs[xs.length - 1] = xs[0];
      ys[ys.length - 1] = ys[0];
    }
    if (excludeCorner && i === 0) {
      xs[0] += 1;
      xs[diameter] -= 1;
      xs[2 * diameter] -= 1;
      xs[3 * diameter] += 1;
      ys[0] += 1;
      ys[diameter] += 1;
      ys[2 * diameter] -= 1;
      ys[3 * diameter] -= 1;
      cx = xs[0];
      cy = ys[0];
    }
    const first = near(cx, cy);
    const [px, py] = [cx, cy];
    cx = xs[i];
    cy = ys[i];
    if (first && near(cx, cy) && (px !== cx || py !== cy)) out.push([px, py, cx, cy]);
  }
  return out;
}

/** WorldPoint.toLocalInstance: where a template tile lands in the instance (none, one or more); the tile itself outside one. */
export function instancePoints(t: InstanceTemplate | null, x: number, y: number, plane: number): [number, number, number][] {
  if (!t) return [[x, y, plane]];
  const out: [number, number, number][] = [];
  // Overlays ask this for every marked tile on every frame: the template's chunks are looked up by
  // where they come from (made once per template) rather than all 676 of them searched each time.
  if (x < 0 || y < 0 || x >> 3 > 0x3ff || y >> 3 > 0x7ff || !(plane >= 0 && plane <= 3)) return out;
  const hits = chunksFrom(t).get(chunkKey(plane, x >> 3, y >> 3));
  if (!hits) return out;
  const lx = x & 7;
  const ly = y & 7;
  for (let h = 0; h < hits.length; h += 3) {
    const z = hits[h];
    const i = hits[h + 1];
    const rot = hits[h + 2];
    const bx = t.baseX + Math.floor(i / 13) * 8;
    const by = t.baseY + (i % 13) * 8;
    const [rx, ry] = rot === 1 ? [ly, 7 - lx] : rot === 2 ? [7 - lx, 7 - ly] : rot === 3 ? [7 - ly, lx] : [lx, ly];
    out.push([bx + rx, by + ry, z]);
  }
  return out;
}

const chunkKey = (plane: number, cx: number, cy: number) => (plane * 0x400 + cx) * 0x800 + cy;
const chunkIndex = new WeakMap<InstanceTemplate, Map<number, number[]>>();

/** A template's chunks by the world chunk each is copied from: [instance plane, chunk index, quarter turns], in the template's order. */
function chunksFrom(t: InstanceTemplate): Map<number, number[]> {
  let m = chunkIndex.get(t);
  if (m) return m;
  m = new Map();
  for (let z = 0; z < t.chunks.length; z++)
    for (let i = 0; i < t.chunks[z].length; i++) {
      const c = t.chunks[z][i];
      if (c < 0) continue;
      const k = chunkKey((c >> 24) & 3, (c >> 14) & 0x3ff, (c >> 3) & 0x7ff);
      const list = m.get(k);
      if (list) list.push(z, i, (c >> 1) & 3);
      else m.set(k, [z, i, (c >> 1) & 3]);
    }
  chunkIndex.set(t, m);
  return m;
}

export interface RadiusStroke {
  colour: Argb;
  segments: Segment[];
}

/** An NPC as the radius painter needs it: id, true (south-west) tile, size and name. */
export interface RadiusNpc {
  id: number;
  tile: [number, number];
  plane: number;
  size: number;
  name: string | null;
}

/**
 * Everything Radius Markers strokes this frame, in its order: per visible marker, at each place its
 * spawn tile lands on the player's plane: retreat, aggression, max, wander, spawn; then around each NPC
 * of its id: interaction, hunt, attack.
 */
export function radiusStrokes(r: RadiusMarkers, plane: number, me: [number, number], npcs: readonly RadiusNpc[], instance: InstanceTemplate | null, sizeOf: (npcId: number) => number): RadiusStroke[] {
  const out: RadiusStroke[] = [];
  const add = (colour: Argb, segments: Segment[]) => segments.length && out.push({ colour, segments });
  for (const m of r.markers) {
    if (!m.visible) continue;
    const melee = m.attackType === 'MELEE';
    for (const [x, y, z] of instancePoints(instance, m.spawnX, m.spawnY, m.plane)) {
      if (z !== plane) continue;
      if (r.include.retreat && m.retreat.visible) add(m.retreat.colour, squareSegments(x, y, m.retreat.radius, 1, false, me));
      if (r.include.aggression && m.aggression.visible) add(m.aggression.colour, squareSegments(x, y, m.aggression.radius, sizeOf(m.npcId), melee, me));
      if (r.include.max && m.max.visible) add(m.max.colour, squareSegments(x, y, m.max.radius, 1, false, me));
      if (r.include.wander && m.wander.visible) add(m.wander.colour, squareSegments(x, y, m.wander.radius, 1, false, me));
      if (m.spawn.visible) add(m.spawn.colour, squareSegments(x, y, 0, 1, false, me));
    }
    for (const n of npcs) {
      if (n.id !== m.npcId || !n.name || n.name === 'null') continue;
      const [x, y] = n.tile;
      if (r.include.interaction && m.interaction.visible) add(m.interaction.colour, squareSegments(x, y, m.interaction.radius, n.size, false, me));
      if (r.include.hunt && m.hunt.visible) add(m.hunt.colour, squareSegments(x, y, m.hunt.radius, 1, false, me));
      if (r.include.attack && m.attack.visible) add(m.attack.colour, squareSegments(x, y, m.attack.radius, n.size, melee, me));
    }
  }
  return out;
}

/** The plugin's safe-area radius around each centre. */
const SAFE_AREA_RADIUS = 10;

/**
 * NPC Aggression Timer's lines: the outline of the union of the 21×21 squares around the safe centres,
 * one tile edge a segment (Geometry.splitIntoSegments); the plugin draws the same lines on every plane.
 * Edges between two covered tiles are inside the area and not drawn.
 */
export function aggroSegments(centres: AggroArea['centres']): Segment[] {
  if (!centres.length) return [];
  const inside = (x: number, y: number) => centres.some((c) => x >= c.x - SAFE_AREA_RADIUS && x <= c.x + SAFE_AREA_RADIUS && y >= c.y - SAFE_AREA_RADIUS && y <= c.y + SAFE_AREA_RADIUS);
  const out: Segment[] = [];
  const x0 = Math.min(...centres.map((c) => c.x)) - SAFE_AREA_RADIUS - 1;
  const x1 = Math.max(...centres.map((c) => c.x)) + SAFE_AREA_RADIUS + 1;
  const y0 = Math.min(...centres.map((c) => c.y)) - SAFE_AREA_RADIUS - 1;
  const y1 = Math.max(...centres.map((c) => c.y)) + SAFE_AREA_RADIUS + 1;
  if (x1 - x0 > 400 || y1 - y0 > 400) return [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) {
      const a = inside(x, y);
      // West edge of tile (x, y) and south edge.
      if (a !== inside(x - 1, y)) out.push([x, y, x, y + 1]);
      if (a !== inside(x, y - 1)) out.push([x, y, x + 1, y]);
    }
  return out;
}

/** Whether the aggression plugin's lines show: always-active, or an NPC it watches is about (names, and the level rule). */
export function aggroActive(a: AggroArea, npcs: readonly { name: string | null; combatLevel: number }[], myLevel: number | null, inWilderness: boolean): boolean {
  if (a.alwaysActive) return true;
  return npcs.some((n) => {
    if (!n.name || n.name === 'null') return false;
    if (n.combatLevel > 0 && myLevel != null && myLevel > n.combatLevel * 2 && !inWilderness) return false;
    const name = n.name.toLowerCase();
    return a.patterns.some((p) => p.test(name));
  });
}

export type { RadiusMarker };
