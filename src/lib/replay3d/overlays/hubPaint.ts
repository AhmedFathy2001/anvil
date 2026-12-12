/**
 * Draws the Plugin Hub plugins' overlays (hub.ts) as they draw over the game, on the playback's 2D
 * layer with RuneLite's core ones: Tile Packs under everything (its overlay is PRIORITY_LOW), then
 * Target True Tile, Better NPC Highlight and CoX Vanguards over the NPCs.
 */
import * as THREE from 'three';

import { type BetterNpcHighlight, bnhColours, BNH_STYLES, type HubSettings, type HubTick, type PackTile, type TargetTrueTile, type Vanguards } from './hub';
import { drawOutline, isDying, MAX_MODEL_SHAPES, projectedTriangles, trianglesHull } from './npcs';
import { areaPoly, borderThenFill, label, project, strokePoly, type OverlayActor, type OverlayFrame, type OverlayWorld } from './paint';
import { css, type Argb } from './parse';
import { instancePoints } from './radius';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const TILE = 128;
/** GroundMarkerOverlay.MAX_DRAW_DISTANCE (Tile Packs keeps RuneLite's). */
const DRAW_DISTANCE = 32;
const MAX_NPC_SIZE = 32;

/** What a frame's hub overlays need beyond the settings: the memory (hub.ts hubTimeline) and the packs' tiles. */
export interface HubFrame extends HubTick {
  packs: readonly PackTile[] | null;
}

/** A point on the ground (world 1/128 tile) on screen, or null off the map or behind the camera. */
function ground(world: OverlayWorld, cam: THREE.Camera, w: number, h: number, x: number, y: number, plane: number): [number, number] | null {
  const cx = Math.round(x);
  const cy = Math.round(y);
  if (!world.inBounds(cx, cy)) return null;
  return project(cam, world.worldToScene(cx, cy, plane), w, h);
}

/** Lines from each corner a share of the way along both its sides (Target True Tile's CORNERS, Better NPC Highlight's CORNER). */
function corners(c: Ctx2D, poly: readonly [number, number][], colour: Argb, width: number, share: number): void {
  if (poly.length < 3 || width <= 0 || !(colour >>> 24)) return;
  c.beginPath();
  for (let i = 0; i < poly.length; i++) {
    const [x, y] = poly[i];
    for (const [nx, ny] of [poly[(i + poly.length - 1) % poly.length], poly[(i + 1) % poly.length]]) {
      c.moveTo(x, y);
      c.lineTo(x + Math.round((nx - x) * share), y + Math.round((ny - y) * share));
    }
  }
  c.lineWidth = width;
  c.strokeStyle = css(colour);
  c.stroke();
}

/** OverlayUtil.renderTextLocation in a plain bold face of a given size: a black shadow one pixel down-right, then the colour. */
function boldText(c: Ctx2D, s: string, x: number, y: number, colour: Argb, px: number, scale: number): void {
  c.font = `bold ${Math.max(6, Math.round(px * scale))}px Arial, Helvetica, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const d = Math.max(1, Math.round(scale));
  c.fillStyle = '#000';
  c.fillText(s, x + d, y + d);
  c.fillStyle = css(colour, 255);
  c.fillText(s, x, y);
}

/** Tile Packs: each tile of the packs on within 32 tiles, its border in the tile's colour, its fill black at the set opacity, then its label. */
export function paintTilePacks(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, hub: HubSettings, f: HubFrame | undefined, plane: number, meTile: [number, number] | null, world: OverlayWorld, frame: OverlayFrame): void {
  const p = hub.packs;
  if (!p || !f?.packs?.length || !meTile) return;
  for (const [x, y, z, colour, text] of f.packs)
    for (const [mx, my, mz] of instancePoints(frame.instance, x, y, z)) {
      if (mz !== plane || Math.max(Math.abs(mx - meTile[0]), Math.abs(my - meTile[1])) >= DRAW_DISTANCE) continue;
      const base = p.override ?? colour;
      const border = p.opacity != null ? (((p.opacity << 24) | (base & 0xffffff)) >>> 0) : base;
      const poly = areaPoly(world, cam, w, h, mx * TILE, my * TILE, (mx + 1) * TILE, (my + 1) * TILE, plane);
      if (poly) strokePoly(c, poly, border, (p.fillAlpha << 24) >>> 0, p.border * scale);
      if (p.labels && text && world.inBounds(mx * TILE + 64, my * TILE + 64)) {
        const at = project(cam, world.worldToScene(mx * TILE + 64, my * TILE + 64, plane), w, h);
        if (at) label(c, world, text, at[0], at[1], colour, scale);
      }
    }
}

/** Target True Tile: the true tile of each remembered target (and NPC Indicators' tagged NPCs), its south-west corner mark first. */
function paintTargets(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, t: TargetTrueTile, f: HubFrame, npcs: readonly OverlayActor[], plane: number, world: OverlayWorld): void {
  const keys = new Set(f.targets);
  for (const a of npcs) {
    if (keys.has(a.key)) continue;
    const name = world.npc(a.npcId)?.name;
    if (name && t.tagged.some((r) => r.test(name.replace(/ /g, ' ')))) keys.add(a.key);
  }
  for (const a of npcs) {
    if (!keys.has(a.key) || !a.trueTile) continue;
    const info = world.npc(a.npcId);
    // isValidTarget: only NPCs with an attack option ("Highlight friendlies" off).
    if (!info || !info.attack) continue;
    const size = Math.max(1, Math.min(MAX_NPC_SIZE, info.size));
    const [tx, ty] = a.trueTile;
    const width = t.border * scale;
    if (t.showCorner && (!t.cornerLargeOnly || size > 1)) {
      const len = t.cornerLength * size;
      const x0 = tx * TILE;
      const y0 = ty * TILE;
      const tri = [ground(world, cam, w, h, x0, y0, plane), ground(world, cam, w, h, x0 + len, y0, plane), ground(world, cam, w, h, x0, y0 + len, plane)];
      if (tri.every(Boolean)) strokePoly(c, tri as [number, number][], t.cornerColour, t.cornerColour, width);
    }
    const poly = areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + size) * TILE, (ty + size) * TILE, plane);
    if (!poly) continue;
    if (t.style === 'OUTLINE') strokePoly(c, poly, t.colour, t.fill, width);
    else {
      strokePoly(c, poly, 0, t.fill, 0);
      corners(c, poly, t.colour, width, t.cornerShare);
    }
  }
}

/** Better NPC Highlight: each NPC its lists name or number, in each style that has it, in the plugin's order. */
function paintBnh(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, b: BetterNpcHighlight, npcs: readonly OverlayActor[], plane: number, world: OverlayWorld, budget: { n: number }): void {
  for (const a of npcs) {
    const info = world.npc(a.npcId);
    if (!info) continue;
    const dead = isDying(a.npcId, info, a.hpRatio, a.hpScale);
    if (info.follower ? !b.pets : dead && b.ignoreDead) continue;
    const size = Math.max(1, Math.min(MAX_NPC_SIZE, info.size));
    const half = (size * TILE) / 2;
    let tris: Float32Array | null | undefined;
    const model = () => {
      if (tris === undefined) {
        const m = budget.n++ < MAX_MODEL_SHAPES ? a.model() : null;
        tris = m ? projectedTriangles(cam, m.object, w, h) : null;
      }
      return tris;
    };
    for (const s of BNH_STYLES) {
      const l = b.styles[s];
      if (!l) continue;
      const col = bnhColours(b, l, a.npcId, info.name);
      if (!col) continue;
      const width = l.width * scale;
      let poly: [number, number][] | null = null;
      if (s === 'tile') poly = areaPoly(world, cam, w, h, a.x - half, a.y - half, a.x + half, a.y + half, plane);
      else if (s === 'swTile') poly = areaPoly(world, cam, w, h, a.x - half, a.y - half, a.x - half + TILE, a.y - half + TILE, plane);
      else if ((s === 'trueTile' || s === 'swTrueTile') && a.trueTile) {
        const [tx, ty] = a.trueTile;
        const n = s === 'trueTile' ? size : 1;
        poly = areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + n) * TILE, (ty + n) * TILE, plane);
      } else if (s === 'hull') {
        const t = model();
        poly = t ? trianglesHull(t) : null;
      } else if (s === 'outline') {
        const t = model();
        if (t) drawOutline(c, t, scale, l.width, b.outlineFeather, col.line);
        continue;
      }
      if (!poly) continue;
      if (l.lines === 'CORNER') {
        strokePoly(c, poly, 0, col.fill, 0);
        corners(c, poly, col.line, width, 0.25);
      } else {
        c.save();
        if (l.lines === 'DASH') c.setLineDash([10 * scale, 10 * scale]);
        borderThenFill(c, poly, col.line, col.fill, width);
        c.restore();
      }
    }
  }
}

/** CoX Vanguards: each vanguard's hull filled in its role's colour (alpha 50) and its health in percent above it. */
function paintVanguards(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, v: Vanguards, f: HubFrame, npcs: readonly OverlayActor[], budget: { n: number }): void {
  for (const a of npcs) {
    const vg = f.vanguards.get(a.key);
    if (!vg || a.npcId < 7525 || a.npcId > 7529) continue;
    const colour = v[vg.role];
    const m = (v.hull || v.hp) && budget.n++ < MAX_MODEL_SHAPES ? a.model() : null;
    if (!m) continue;
    if (v.hull) {
      const hull = trianglesHull(projectedTriangles(cam, m.object, w, h));
      if (hull) strokePoly(c, hull, 0, ((50 << 24) | (colour & 0xffffff)) >>> 0, 0);
    }
    if (v.hp) {
      // npc.getCanvasTextLocation at its logical height, then 20 down less the height offset.
      const p = m.feet.clone();
      p.y += m.height;
      const at = project(cam, p, w, h);
      if (at) boldText(c, String(Math.trunc((vg.hp * 100) / 30)), at[0], at[1] + (20 - v.heightOffset) * scale, colour, v.fontSize, scale);
    }
  }
}

/** The hub plugins that draw over the NPCs, in their overlays' order. */
export function paintHubOverNpcs(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, hub: HubSettings, f: HubFrame | undefined, npcs: readonly OverlayActor[], plane: number, world: OverlayWorld): void {
  const budget = { n: 0 };
  if (hub.ttt && f) paintTargets(c, cam, w, h, scale, hub.ttt, f, npcs, plane, world);
  if (hub.bnh) paintBnh(c, cam, w, h, scale, hub.bnh, npcs, plane, world, budget);
  if (hub.vanguards && f) paintVanguards(c, cam, w, h, scale, hub.vanguards, f, npcs, budget);
}
