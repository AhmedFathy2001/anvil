/**
 * Chambers of Xeric as the CoX plugins see it from the tape: which room the player stands in (the
 * instance chunk under them, matched against the rooms' template areas as RuneLite's InstanceTemplates
 * lists them), whether the instance is a raid, and the actor rows of a frame. Then the drawing the CoX
 * modules share, kept here rather than taken from ../paint (whose imports come back round to the registry).
 */
import * as THREE from 'three';

import { chunkAt, instancesByTick, packChunk, type InstanceTemplate } from '../../instance';
import type { HubxScene, TapeFrame } from './types';

export type CoxRoom =
  | 'LOBBY'
  | 'START'
  | 'END'
  | 'SCAVENGERS'
  | 'SHAMANS'
  | 'VASA'
  | 'VANGUARDS'
  | 'ICE_DEMON'
  | 'THIEVING'
  | 'FARMING'
  | 'SCAVENGERS2'
  | 'MUTTADILES'
  | 'MYSTICS'
  | 'TEKTON'
  | 'TIGHTROPE'
  | 'FARMING2'
  | 'GUARDIANS'
  | 'VESPULA'
  | 'CRABS';

/** InstanceTemplates' raid rooms: name, template x, y, plane, width, height (world tiles). */
const ROOMS: readonly (readonly [CoxRoom, number, number, number, number, number])[] = [
  ['LOBBY', 3264, 5184, 0, 96, 32],
  ['START', 3264, 5696, 0, 96, 32],
  ['END', 3264, 5152, 0, 64, 32],
  ['SCAVENGERS', 3264, 5216, 0, 96, 32],
  ['SHAMANS', 3264, 5248, 0, 96, 32],
  ['VASA', 3264, 5280, 0, 96, 32],
  ['VANGUARDS', 3264, 5312, 0, 96, 32],
  ['ICE_DEMON', 3264, 5344, 0, 96, 32],
  ['THIEVING', 3264, 5376, 0, 96, 32],
  ['FARMING', 3264, 5440, 0, 96, 32],
  ['SCAVENGERS2', 3264, 5216, 1, 96, 32],
  ['MUTTADILES', 3264, 5312, 1, 96, 32],
  ['MYSTICS', 3264, 5248, 1, 96, 32],
  ['TEKTON', 3264, 5280, 1, 96, 32],
  ['TIGHTROPE', 3264, 5344, 1, 96, 32],
  ['FARMING2', 3264, 5440, 1, 96, 32],
  ['GUARDIANS', 3264, 5248, 2, 96, 32],
  ['VESPULA', 3264, 5280, 2, 96, 32],
  ['CRABS', 3264, 5344, 2, 96, 32],
];

/** InstanceTemplates.findMatch: the room a packed template chunk is copied from, or null. */
export function roomOfChunk(c: number): CoxRoom | null {
  if (!Number.isInteger(c) || c < 0) return null;
  const x = ((c >> 14) & 0x3ff) * 8;
  const y = ((c >> 3) & 0x7ff) * 8;
  const plane = (c >> 24) & 3;
  for (const [name, bx, by, p, w, h] of ROOMS) if (plane === p && x >= bx && x < bx + w && y >= by && y < by + h) return name;
  return null;
}

/** The room the instance chunk at a world tile is copied from (the plugins' room()), or null. */
export function roomAt(t: InstanceTemplate | null, x: number, y: number, plane: number): CoxRoom | null {
  if (!t) return null;
  const c = chunkAt(t, plane, (x - t.baseX) >> 3, (y - t.baseY) >> 3);
  if (!c) return null;
  return roomOfChunk(packChunk(c));
}

/** The raid's map area (Mount Quidamortem's chambers): template chunks copied from it make a raid instance. */
const CHAMBERS = { x0: 3200, x1: 3392, y0: 5120, y1: 5760 };

/**
 * Whether an instance is a CoX raid (the game's IN_RAID varbit 5432, which the tape doesn't carry):
 * some chunk of it is copied from the chambers.
 */
export function isRaid(t: InstanceTemplate | null): boolean {
  if (!t) return false;
  for (const plane of t.chunks)
    for (const c of plane) {
      if (c < 0) continue;
      const x = ((c >> 14) & 0x3ff) * 8;
      const y = ((c >> 3) & 0x7ff) * 8;
      if (x >= CHAMBERS.x0 && x < CHAMBERS.x1 && y >= CHAMBERS.y0 && y < CHAMBERS.y1) return true;
    }
  return false;
}

/** A frame's actor rows ([key, npcId, x, y, ...]), each a list with a string key. */
export function rowsOf(f: TapeFrame | undefined): unknown[][] {
  const a = f?.[2];
  return Array.isArray(a) ? a.filter((r): r is unknown[] => Array.isArray(r) && typeof r[0] === 'string') : [];
}

/** The recording player's tile (world tiles) on a frame, or null. */
export function meTile(f: TapeFrame | undefined): [number, number] | null {
  const me = rowsOf(f).find((r) => r[0] === 'me');
  return me && typeof me[2] === 'number' && typeof me[3] === 'number' ? [Math.floor(me[2] / 128), Math.floor(me[3] / 128)] : null;
}

/** A frame's plane (index 1). */
export const planeOf = (f: TapeFrame | undefined) => (typeof f?.[1] === 'number' ? (f[1] as number) : 0);

/** A frame's chat lines this tick ([type, name, text]), from its ui patch. */
export function chatOf(f: TapeFrame | undefined): [number, string, string][] {
  const u = f?.[5];
  const c = u && typeof u === 'object' && !Array.isArray(u) ? (u as { chat?: unknown }).chat : null;
  if (!Array.isArray(c)) return [];
  return c.filter((l): l is [number, string, string] => Array.isArray(l) && typeof l[0] === 'number' && typeof l[2] === 'string');
}

/** RuneLite's Text.standardize: tags gone, no-break spaces plain, trimmed, lower case. */
export const standardize = (s: string) => s.replace(/<[^>]*>/g, '').replace(/ /g, ' ').trim().toLowerCase();

/** Per frame: the instance in force, and the room the player stands in. */
export function roomsByTick(frames: readonly TapeFrame[]): { inst: (InstanceTemplate | null)[]; room: (CoxRoom | null)[] } {
  const inst = instancesByTick(frames as readonly (readonly unknown[])[]);
  const room = frames.map((f, i) => {
    const me = meTile(f);
    return me ? roomAt(inst[i], me[0], me[1], planeOf(f)) : null;
  });
  return { inst, room };
}

/** A loc that came after the map loaded (a frame's `dl`: [id, x, y, plane, config] flattened), at most 500. */
export interface DlLoc {
  id: number;
  x: number;
  y: number;
  plane: number;
  rotation: number;
}

/** planner.parseDynamicLocs, kept here (the planner pulls in more than an overlay module may). */
export function dynamicLocs(v: unknown): DlLoc[] {
  if (!Array.isArray(v)) return [];
  const out: DlLoc[] = [];
  for (let i = 0; i + 4 < v.length && out.length < 500; i += 5) {
    const [id, x, y, plane, config] = v.slice(i, i + 5);
    if (![id, x, y, plane, config].every((n) => typeof n === 'number' && Number.isInteger(n))) continue;
    if (id < 0 || plane < 0 || plane > 3) continue;
    out.push({ id, x, y, plane, rotation: (config >> 6) & 3 });
  }
  return out;
}

/** WorldPoint.toLocalInstance: where a template tile lands in the instance (none, one or more). */
export function toInstance(t: InstanceTemplate | null, x: number, y: number, plane: number): [number, number, number][] {
  if (!t) return [];
  const out: [number, number, number][] = [];
  for (let z = 0; z < t.chunks.length; z++)
    for (let i = 0; i < t.chunks[z].length; i++) {
      const c = t.chunks[z][i];
      if (c < 0 || ((c >> 24) & 3) !== plane) continue;
      const tx = ((c >> 14) & 0x3ff) * 8;
      const ty = ((c >> 3) & 0x7ff) * 8;
      if (x < tx || x >= tx + 8 || y < ty || y >= ty + 8) continue;
      const rot = (c >> 1) & 3;
      const lx = x & 7;
      const ly = y & 7;
      const [rx, ry] = rot === 1 ? [ly, 7 - lx] : rot === 2 ? [7 - lx, 7 - ly] : rot === 3 ? [7 - ly, lx] : [lx, ly];
      out.push([t.baseX + Math.floor(i / 13) * 8 + rx, t.baseY + (i % 13) * 8 + ry, z]);
    }
  return out;
}

const v3 = new THREE.Vector3();

/** A scene point on the layer, or null behind the camera. */
export function toScreen(x: Pick<HubxScene, 'cam' | 'w' | 'h'>, p: THREE.Vector3): [number, number] | null {
  v3.copy(p).project(x.cam);
  if (v3.z > 1 || v3.z < -1) return null;
  return [(v3.x * 0.5 + 0.5) * x.w, (-v3.y * 0.5 + 0.5) * x.h];
}

/** Perspective.localToCanvas at the ground (world 1/128 tile), less `up` (1/128 tile); null off the map. */
export function groundPoint(x: HubxScene, wx: number, wy: number, plane: number, up = 0): [number, number] | null {
  const cx = Math.round(wx);
  const cy = Math.round(wy);
  if (!x.world.inBounds(cx, cy)) return null;
  const p = x.world.worldToScene(cx, cy, plane).clone();
  p.y += up / 128;
  return toScreen(x, p);
}

/** Perspective.getCanvasTileAreaPoly over a box of the ground (world 1/128 tile), each corner at its own height. */
export function groundPoly(x: HubxScene, x0: number, y0: number, x1: number, y1: number, plane: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (const [px, py] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    const cx = Math.min(px, x1 - 1);
    const cy = Math.min(py, y1 - 1);
    if (!x.world.inBounds(cx, cy)) return null;
    const p = x.world.worldToScene(cx, cy, plane).clone();
    p.x += (px - cx) / 128;
    p.z -= (py - cy) / 128;
    const s = toScreen(x, p);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

const rgbaCss = (c: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${(c >>> 24) / 255})`;

/** Graphics2D draw then fill (OverlayUtil.renderPolygon): the border, then the fill over it. */
export function drawThenFill(c: CanvasRenderingContext2D, poly: readonly [number, number][] | null, border: number, fill: number, width: number): void {
  if (!poly || poly.length < 2) return;
  c.beginPath();
  c.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
  c.closePath();
  if (width > 0 && border >>> 24) {
    c.lineWidth = width;
    c.strokeStyle = rgbaCss(border);
    c.stroke();
  }
  if (fill >>> 24) {
    c.fillStyle = rgbaCss(fill);
    c.fill();
  }
}

/** A disc (Graphics2D.fillOval of `d` game pixels) centred on a point. */
export function fillDisc(c: CanvasRenderingContext2D, at: [number, number], d: number, colour: number, scale: number): void {
  c.fillStyle = rgbaCss(colour);
  c.beginPath();
  c.ellipse(at[0], at[1], (d / 2) * scale, (d / 2) * scale, 0, 0, Math.PI * 2);
  c.fill();
}

/** Andrew's monotone chain: the convex hull of points, counter-clockwise. */
export function hullOf(pts: readonly [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: [number, number][] = [];
  for (const q of [...p].reverse()) {
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/**
 * OverlayUtil.renderTextLocation at a point getCanvasTextLocation gave (centred on x, baseline y): the
 * game font's line with its black shadow, as the client draws it; a plain bold face before the fonts load.
 */
export function textAt(x: HubxScene, s: string, px: number, py: number, colour: number, font: number): void {
  const k = x.scale;
  const c = x.c;
  const t = x.world.text?.(font, s, colour & 0xffffff);
  if (t) {
    c.save();
    c.imageSmoothingEnabled = false;
    c.globalAlpha = (colour >>> 24) / 255;
    c.drawImage(t.img, Math.round(px - Math.trunc(t.width / 2) * k), Math.round(py - t.ascent * k), t.img.width * k, t.img.height * k);
    c.restore();
    return;
  }
  c.save();
  c.font = `bold ${Math.max(9, Math.round((font === 494 ? 11 : 13) * k))}px Arial, Helvetica, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const d = Math.max(1, Math.round(k));
  c.fillStyle = '#000';
  c.fillText(s, px + d, py + d);
  c.fillStyle = rgbaCss(colour | 0xff000000);
  c.fillText(s, px, py);
  c.restore();
}

/** The point over an actor at its logical height plus `up` (1/128 tile), on screen (Actor.getCanvasTextLocation). */
export function overActor(x: HubxScene, key: string, up: number): [number, number] | null {
  const m = x.actors.find((a) => a.key === key)?.model();
  if (!m) return null;
  const p = (m.feet as THREE.Vector3).clone();
  p.y += m.height + up / 128;
  return toScreen(x, p);
}
