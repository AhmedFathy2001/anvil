/**
 * Draws RuneLite's plugin overlays over a replay frame the way the plugins draw them over the game:
 * ground markers, object markers, tile indicators, NPC indicators (the model's hull or outline as posed
 * this frame, tiles, names), Radius Markers, NPC Aggression Timer's lines and Monster HP; and
 * Opponent Information's panel (paintOpponentInfo). The scene ones are drawn on the playback's 2D
 * layer under the health bars and hitsplats (RuneLite's ABOVE_SCENE layer), so the live view and an
 * export draw the same.
 */
import { despawnTimer, groundItemLabel, ownershipShown, MAX_DISTANCE as GROUND_ITEMS_REACH, OFFSET_Z as GROUND_ITEMS_LIFT, STRING_GAP as GROUND_ITEMS_GAP, type GroundEntry, type GroundItemsSettings, type GroundItemType } from './groundItems';
import * as THREE from 'three';

import type { InstanceTemplate } from '../instance';
import type { SpriteFrame } from '../hud/sprites';
import type { LocShape } from '../three/locShapes';
import { FONT_REGULAR, FONT_SMALL, monsterHpLabel, monsterHpRule, NOT_HUD_BOSSES, opponentHealth } from './health';
import { convexHull, drawOutline, isDying, MAX_MODEL_SHAPES, projectedTriangles, trianglesHull, type NpcInfo } from './npcs';
import { clickColour, hoveredNpc, type HoverEntry } from './interactHighlight';
import { css, npcHighlight, type Argb, type PlayerIndicators, type MonsterHp, type OpponentInfo, type PluginTick, type TileStyle } from './parse';
import { decorations, nameHeight, nameLayout, sanitizeName, type PlayersTick } from './players';
import { paintHubOverNpcs, paintTilePacks, type HubFrame } from './hubPaint';
import { aggroActive, aggroSegments, instancePoints, radiusStrokes, type Segment } from './radius';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** An actor as the playback has it now. */
export interface OverlayActor {
  key: string;
  npcId: number;
  /** Where it is drawn (world, 1/128 tile, its centre). */
  x: number;
  y: number;
  plane: number;
  /** Its true (server) tile, south-west corner, when recorded. */
  trueTile: [number, number] | null;
  hpRatio: number;
  hpScale: number;
  /**
   * The posed model (asked for only when needed: it poses the frame): its height in tiles (the
   * client's logical height), the actor with its spot animations (`object`, what the hull and outline
   * are taken from), where its feet are; null when not drawn.
   */
  model: () => { height: number; object: THREE.Object3D; feet: THREE.Vector3 } | null;
}

export interface OverlayWorld {
  worldToScene(x: number, y: number, plane: number): THREE.Vector3;
  inBounds(x: number, y: number): boolean;
  npc(id: number): NpcInfo | null;
  loc(id: number): { sizeX: number; sizeY: number } | null;
  /** A line of text in a game font (fonts prefetched), or null: a plain face stands in. Its black shadow is in the image; `plain`: without it. */
  text?(font: number, text: string, rgb: number, plain?: boolean): TextImage | null;
  /** A friends chat rank (`fc`, FriendsChatRank value) or clan title icon, 11 x 11, or null. */
  rankIcon?(kind: 'fc' | 'clan', id: number): HTMLCanvasElement | OffscreenCanvas | null;
  /** What Ground Items knows of an item type (name, values), or null. */
  obj?(id: number): GroundItemType | null;
  /** An item pile's height (ItemLayer.getHeight: the tallest loc it lies on, 1/128 tile) on a world tile. */
  pileHeight?(x: number, y: number, plane: number): number;
  /** A game sprite's first frame (trimmed, with its place on the group's canvas), or null until its file is here. */
  sprite?(id: number): SpriteFrame | null;
  /** The map's locs with these ids as the scene draws them (three/locShapes), found once per map and id set. */
  locShapes?(ids: ReadonlySet<number>): readonly LocShape[];
  /**
   * The type a multiloc shows with the vars in force now (ObjectComposition.getImpostor: -1 when it shows none), the id
   * itself for a plain loc, or null when the recording doesn't carry the var it is picked by (not known).
   */
  variant?(id: number): number | null;
}

/** What else a frame's overlays need: the instance in force, Monster HP's health per NPC, the boss hud. */
export interface OverlayFrame {
  instance: InstanceTemplate | null;
  monsterHp: ReadonlyMap<string, number> | null;
  hud: { name: string; hp: number; max: number } | null;
  /** Player Indicators' players this tick (recorded while it was on). */
  players?: PlayersTick | null;
  /** The hub plugins' memory and Tile Packs' tiles this tick (hub.ts). */
  hub?: HubFrame;
  /** Ground Items' entries this tick (groundItems.ts), oldest first. */
  items?: readonly GroundEntry[] | null;
  /** Replay ms now (what counts down between ticks: Ground Items' despawn timers). */
  ms?: number;
  /** The actor key our player interacts with this tick (recorded in newer recordings), for Interact Highlight. */
  interacting?: string | null;
  /**
   * Interact Highlight as the plugin holds it (interactHighlight.ts), when the clicks and menu are recorded:
   * its target, whether attacked, client cycles since the click, and the NPC the hovered menu entry names
   * with the mouse in this layer's pixels.
   */
  interactHl?: { target: string | null; attacked: boolean; cycles: number; hover: HoverEntry | null; mouse: readonly [number, number] | null } | null;
}

const TILE = 128;
/** The largest NPC size drawn as such (the cache stores it in a byte; the biggest in game are about 9). */
const MAX_NPC_SIZE = 32;
/** GroundMarkerOverlay.MAX_DRAW_DISTANCE. */
const GROUND_DRAW_DISTANCE = 32;
const v = new THREE.Vector3();

export function project(cam: THREE.Camera, p: THREE.Vector3, w: number, h: number): [number, number] | null {
  v.copy(p).project(cam);
  if (v.z > 1 || v.z < -1) return null;
  return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
}

/** The corners of a box of tiles on the ground (world 1/128 tile), on screen; null if any is off the map or behind. */
export function areaPoly(world: OverlayWorld, cam: THREE.Camera, w: number, h: number, x0: number, y0: number, x1: number, y1: number, plane: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    // The far edges sit on the next tile's corner: take its height from just inside.
    const cx = Math.min(x, x1 - 1);
    const cy = Math.min(y, y1 - 1);
    if (!world.inBounds(cx, cy)) return null;
    const p = world.worldToScene(cx, cy, plane);
    p.x = (x - cx) / TILE + p.x;
    p.z = -(y - cy) / TILE + p.z;
    const s = project(cam, p, w, h);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

export function strokePoly(c: Ctx2D, poly: readonly [number, number][], border: Argb, fill: Argb | null, width: number): void {
  if (poly.length < 2) return;
  c.beginPath();
  c.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
  c.closePath();
  if (fill != null && fill >>> 24) {
    c.fillStyle = css(fill);
    c.fill();
  }
  if (width > 0 && border >>> 24) {
    c.lineWidth = width;
    c.strokeStyle = css(border);
    c.stroke();
  }
}

/** A line of text in one of the game's fonts, drawn with RuneLite's black shadow one pixel down-right (OverlayWorld.text). */
export interface TextImage {
  img: HTMLCanvasElement | OffscreenCanvas;
  /** Rows from the image's top to the baseline, and the text's advance width (game pixels). */
  ascent: number;
  width: number;
}

/**
 * Text the way RuneLite's overlays write it (OverlayUtil.renderTextLocation): its left at x - width / 2,
 * its baseline at y, a black shadow one pixel down-right, then the colour; in RuneScape Small when the
 * game's font is at hand, else a plain bold face.
 */
export function label(c: Ctx2D, world: OverlayWorld, s: string, x: number, y: number, colour: Argb, scale: number, font = FONT_SMALL): void {
  const t = world.text?.(font, s, colour & 0xffffff);
  if (t) {
    c.save();
    c.imageSmoothingEnabled = false;
    c.globalAlpha = (colour >>> 24) / 255;
    c.drawImage(t.img, Math.round(x - Math.trunc(t.width / 2) * scale), Math.round(y - t.ascent * scale), t.img.width * scale, t.img.height * scale);
    c.restore();
    return;
  }
  const px = Math.max(9, Math.round(11 * scale));
  c.font = `bold ${px}px Arial, Helvetica, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const d = Math.max(1, Math.round(scale));
  c.fillStyle = '#000';
  c.fillText(s, x + d, y + d);
  c.fillStyle = css(colour, 255);
  c.fillText(s, x, y);
}

export { convexHull };

/** RuneLite's NpcOverlay.renderPoly: the border first, then the fill over it. */
export function borderThenFill(c: Ctx2D, poly: readonly [number, number][] | null, border: Argb, fill: Argb, width: number): void {
  if (!poly || poly.length < 2) return;
  c.beginPath();
  c.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
  c.closePath();
  if (width > 0 && border >>> 24) {
    c.lineWidth = width;
    c.lineCap = 'square';
    c.strokeStyle = css(border);
    c.stroke();
  }
  if (fill >>> 24) {
    c.fillStyle = css(fill);
    c.fill();
  }
}

/** A tile corner (world tiles) on screen, at the ground's height there; null off the map or behind. */
function corner(world: OverlayWorld, cam: THREE.Camera, w: number, h: number, x: number, y: number, plane: number): [number, number] | null {
  const cx = x * TILE;
  const cy = y * TILE;
  const ix = world.inBounds(cx, cy) ? cx : cx - 1;
  const iy = world.inBounds(ix, cy) ? cy : cy - 1;
  if (!world.inBounds(ix, iy)) return null;
  const p = world.worldToScene(ix, iy, plane);
  p.x += (cx - ix) / TILE;
  p.z -= (cy - iy) / TILE;
  return project(cam, p, w, h);
}

/** Tile-edge segments (radius markers, aggression lines) stroked as one path; a segment with a corner off screen is left out. */
function strokeSegments(c: Ctx2D, world: OverlayWorld, cam: THREE.Camera, w: number, h: number, segs: readonly Segment[], plane: number, colour: Argb, width: number): void {
  if (!segs.length || width <= 0 || !(colour >>> 24)) return;
  c.beginPath();
  for (const [x0, y0, x1, y1] of segs) {
    const a = corner(world, cam, w, h, x0, y0, plane);
    const b = a && corner(world, cam, w, h, x1, y1, plane);
    if (!a || !b) continue;
    c.moveTo(a[0], a[1]);
    c.lineTo(b[0], b[1]);
  }
  c.lineWidth = width;
  c.lineCap = 'square';
  c.lineJoin = 'miter';
  c.strokeStyle = css(colour);
  c.stroke();
}

function tileStyle(c: Ctx2D, world: OverlayWorld, cam: THREE.Camera, w: number, h: number, t: [number, number] | null, plane: number, st: TileStyle | null, scale: number): void {
  if (!t || !st) return;
  const poly = areaPoly(world, cam, w, h, t[0] * TILE, t[1] * TILE, (t[0] + 1) * TILE, (t[1] + 1) * TILE, plane);
  if (poly) strokePoly(c, poly, st.colour, st.fill, st.border * scale);
}

/**
 * Everything the plugins showed on this tick, through `cam` onto a w×h area. `scale` is the game's
 * pixel size here (line widths and text follow it), `plane` the level the player is on.
 */
export function paintPluginOverlays(
  c: Ctx2D,
  cam: THREE.Camera,
  w: number,
  h: number,
  scale: number,
  tick: PluginTick,
  plane: number,
  actors: readonly OverlayActor[],
  world: OverlayWorld,
  frame: OverlayFrame = { instance: null, monsterHp: null, hud: null },
): void {
  const { settings: st } = tick;
  c.save();
  c.lineJoin = 'miter';
  const me = actors.find((a) => a.key === 'me');
  const meTile: [number, number] | null = me ? (me.trueTile ?? [Math.floor(me.x / TILE), Math.floor(me.y / TILE)]) : null;
  const npcs = actors.filter((a) => a.npcId >= 0 && a.plane === plane);
  // Tile Packs: under every other overlay (PRIORITY_LOW).
  paintTilePacks(c, cam, w, h, scale, st.hub, frame.hub, plane, meTile, world, frame);
  // Radius Markers: per marker, the spawn-based squares then the ones around its NPCs.
  if (st.radius && meTile) {
    const list = npcs.map((a) => {
      const info = world.npc(a.npcId);
      const tile: [number, number] = a.trueTile ?? [Math.floor(a.x / TILE), Math.floor(a.y / TILE)];
      return { id: a.npcId, tile, plane: a.plane, size: Math.max(1, info?.size ?? 1), name: info?.name ?? null };
    });
    for (const s of radiusStrokes(st.radius, plane, meTile, list, frame.instance, (id) => Math.max(1, world.npc(id)?.size ?? 1)))
      strokeSegments(c, world, cam, w, h, s.segments, plane, s.colour, st.radius.border * scale);
  }
  // NPC Aggression Timer's lines: while an NPC it watches is about, within 20 tiles of the player.
  if (st.aggro && st.aggro.lines && st.aggro.centres.length && meTile && !(st.aggro.hideOutOfCombat && (me?.hpScale ?? -1) === -1)) {
    const about = npcs.map((a) => {
      const info = world.npc(a.npcId);
      return { name: info?.name ?? null, combatLevel: info?.combatLevel ?? -1 };
    });
    if (aggroActive(st.aggro, about, null, false)) {
      const near = aggroSegments(st.aggro.centres).filter((sg) => Math.max(Math.abs(sg[0] - meTile[0]), Math.abs(sg[1] - meTile[1]), Math.abs(sg[2] - meTile[0]), Math.abs(sg[3] - meTile[1])) <= 20);
      strokeSegments(c, world, cam, w, h, near, plane, st.aggro.unaggroColour ?? st.aggro.aggroColour, scale);
    }
  }
  // Object markers: the tiles the object stands on (its model's hull isn't separable from the map's).
  // In an instance, a mark is stored at its template tile and drawn wherever the instance copies it.
  if (st.objects) {
    const o = st.objects;
    for (const m of st.objects.marks)
      for (const [mx, my, mz] of instancePoints(frame.instance, m.x, m.y, m.plane)) {
        if (mz !== plane) continue;
        const size = world.loc(m.id);
        const sx = Math.max(1, Math.min(5, size?.sizeX ?? 1));
        const sy = Math.max(1, Math.min(5, size?.sizeY ?? 1));
        const poly = areaPoly(world, cam, w, h, mx * TILE, my * TILE, (mx + sx) * TILE, (my + sy) * TILE, plane);
        if (!poly) continue;
        const border = m.border ?? o.colour;
        const flags = m.flags || o.flags;
        const fill = m.fill ?? ((flags & 1) !== 0 ? 0x32000000 : ((Math.floor((border >>> 24) / 12) << 24) | (border & 0xffffff)) >>> 0);
        strokePoly(c, poly, border, fill, o.border * scale);
      }
  }
  // Ground markers (GroundMarkerOverlay): each marked tile within 32 tiles of the player, its fill black
  // at the set opacity, then its label in its colour (each label right after its tile, as RuneLite does).
  // Inside an instance the plugin keeps marks per template region: they show wherever the instance
  // copies their chunk (WorldPoint.toLocalInstance), on the plane the chunk is copied to.
  if (st.ground && meTile) {
    const g = st.ground;
    for (const m of g.marks)
      for (const [mx, my, mz] of instancePoints(frame.instance, m.x, m.y, m.plane)) {
        if (mz !== plane || Math.max(Math.abs(mx - meTile[0]), Math.abs(my - meTile[1])) >= GROUND_DRAW_DISTANCE) continue;
        const poly = areaPoly(world, cam, w, h, mx * TILE, my * TILE, (mx + 1) * TILE, (my + 1) * TILE, plane);
        if (poly) strokePoly(c, poly, m.colour, (g.fillAlpha << 24) >>> 0, g.border * scale);
        if (m.label && world.inBounds(mx * TILE + 64, my * TILE + 64)) {
          const at = project(cam, world.worldToScene(mx * TILE + 64, my * TILE + 64, plane), w, h);
          if (at) label(c, world, m.label, at[0], at[1], m.colour, scale, st.look.font);
        }
      }
  }
  // Tile indicators: under the mouse, where we walk to, where we truly stand.
  if (st.tiles) {
    tileStyle(c, world, cam, w, h, tick.hovered, plane, st.tiles.hovered, scale);
    tileStyle(c, world, cam, w, h, tick.destination, plane, st.tiles.destination, scale);
    tileStyle(c, world, cam, w, h, me?.trueTile ?? null, plane, st.tiles.current, scale);
  }
  // Interact Highlight (InteractHighlightOverlay): the NPC the hovered menu entry names in its hover colour
  // (attack-hover for Attack), unless it is the target; then the target, fading from the hover colour
  // through white to its interact colour (attack colour once attacked) over the 10 cycles after the click.
  if (st.interact) {
    const ih = st.interact;
    const hl = frame.interactHl;
    const target = hl ? hl.target : (frame.interacting ?? null);
    // Each NPC's triangles projected once, shared by the hover pick and the outlines.
    const projected = new Map<OverlayActor, Float32Array | null>();
    const trisOf = (n: OverlayActor) => {
      let t = projected.get(n);
      if (t === undefined) {
        const m = n.model();
        projected.set(n, (t = m ? projectedTriangles(cam, m.object, w, h) : null));
      }
      return t;
    };
    const outline = (a: OverlayActor | undefined, colour: (info: NpcInfo) => number) => {
      const info = a && world.npc(a.npcId);
      const tris = a && info ? trisOf(a) : null;
      if (info && tris) drawOutline(c, tris, scale, ih.border, ih.feather, colour(info));
    };
    if (ih.npcHover && hl?.hover) {
      const hover = hl.hover;
      const a = hoveredNpc(npcs, hover.name, hl.mouse, (n) => world.npc(n.npcId)?.name ?? null, trisOf, (n) => n.key === target);
      if (a && (a.key !== target || !ih.npcInteract)) outline(a, () => (hover.attack ? ih.attackHover : ih.hover));
    }
    if (ih.npcInteract && target) {
      const fade = (info: NpcInfo) =>
        hl ? clickColour(hl.attacked ? ih.attackHover : ih.hover, hl.attacked ? ih.attack : ih.interact, hl.cycles) : info.attack ? ih.attack : ih.interact;
      outline(
        npcs.find((n) => n.key === target),
        fade,
      );
    }
  }
  // NPC indicators (NpcOverlay): hull, tile, true tile, south-west tiles, outline, name, in that order.
  if (st.npcs && st.npcs.patterns.length) {
    const n = st.npcs;
    let shapes = 0;
    for (const a of npcs) {
      const info = world.npc(a.npcId);
      const hl = info && npcHighlight(n, a.npcId, info.name);
      if (!hl || !info || !info.interactable) continue;
      if (n.ignoreDead && isDying(a.npcId, info, a.hpRatio, a.hpScale)) continue;
      if (n.ignorePets && info.follower) continue;
      // NPCComposition.getSize as is: Zebak is 9 tiles across (bounded only against hostile data).
      const size = Math.max(1, Math.min(MAX_NPC_SIZE, info.size));
      const half = (size * TILE) / 2;
      const width = n.border * scale;
      const s = hl.styles;
      const model = s.has('hull') || s.has('outline') || n.names ? a.model() : null;
      // A bounded number of model shapes a frame, however many NPCs a config highlights.
      const tris = model && (s.has('hull') || s.has('outline')) && shapes++ < MAX_MODEL_SHAPES ? projectedTriangles(cam, model.object, w, h) : null;
      if (s.has('hull') && tris) borderThenFill(c, trianglesHull(tris), hl.colour, n.fill, width);
      if (s.has('tile')) borderThenFill(c, areaPoly(world, cam, w, h, a.x - half, a.y - half, a.x + half, a.y + half, plane), hl.colour, n.fill, width);
      if (a.trueTile && s.has('truetile')) {
        const [tx, ty] = a.trueTile;
        borderThenFill(c, areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + size) * TILE, (ty + size) * TILE, plane), hl.colour, n.fill, width);
      }
      if (s.has('swtile')) {
        // The south-west tile of the area it is drawn over.
        const x0 = a.x - half;
        const y0 = a.y - half;
        borderThenFill(c, areaPoly(world, cam, w, h, x0, y0, x0 + TILE, y0 + TILE, plane), hl.colour, n.fill, width);
      }
      if (a.trueTile && s.has('swtruetile')) {
        const [tx, ty] = a.trueTile;
        borderThenFill(c, areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE, plane), hl.colour, n.fill, width);
      }
      if (s.has('outline') && tris) drawOutline(c, tris, scale, n.border, n.feather, hl.colour);
      if (n.names && model) {
        // Actor.getCanvasTextLocation at the logical height + 40.
        const p = model.feet.clone();
        p.y += model.height + 40 / TILE;
        const at = project(cam, p, w, h);
        const name = info.name.replace(/<[^>]*>/g, '');
        if (at) label(c, world, name, at[0], at[1], hl.colour, scale, st.look.font);
      }
    }
  }
  // The hub plugins drawn over NPCs: Target True Tile, Better NPC Highlight, CoX Vanguards.
  paintHubOverNpcs(c, cam, w, h, scale, st.hub, frame.hub, npcs, plane, world);
  // Player Indicators: each player it colours, its tile (PlayerIndicatorsTileOverlay) then its name
  // and rank icon (PlayerIndicatorsOverlay), in the dynamic overlay font.
  if (st.players && frame.players) paintPlayers(c, cam, w, h, scale, st.players, frame.players, actors, plane, world, st.look.font);
  // Ground Items (GroundItemsOverlay): each entry within reach, its text over its pile, a tile's later
  // entries each STRING_GAP higher.
  if (st.items && st.items.overlay && frame.items?.length && me && world.obj) paintGroundItems(c, cam, w, h, scale, st.items, frame.items, plane, me, world, st.look.font, frame.ms ?? 0);
  // Monster HP: each NPC it follows, its health at its feet (or above its logical height).
  if (st.monsterHp && st.monsterHp.show && frame.monsterHp) {
    const m = st.monsterHp;
    const stacked: { tile: string; at: [number, number] }[] = [];
    for (const a of npcs) {
      const info = world.npc(a.npcId);
      const name = info?.name ?? null;
      const rule = monsterHpRule(m, a.npcId, name);
      const pct = frame.monsterHp.get(a.key);
      if (!rule || pct == null) continue;
      if (m.hideDeath && a.hpScale > 0 && a.hpRatio === 0) continue;
      const boss = frame.hud && name && frame.hud.name === name.replace(/<[^>]*>/g, '') && !NOT_HUD_BOSSES.has(a.npcId) ? frame.hud : null;
      const shown = boss && boss.max > 0 && boss.hp > 0 ? (100 * boss.hp) / boss.max : pct;
      const lab = monsterHpLabel(m, shown, rule, info?.hitpoints ?? null, boss);
      const model = lab ? a.model() : null;
      if (!lab || !model) continue;
      const p = model.feet.clone();
      p.y += ((m.aboveBar ? model.height * TILE : 0) + m.height) / TILE;
      let at = project(cam, p, w, h);
      if (!at) continue;
      if (m.stack) {
        const key = a.trueTile ? a.trueTile.join(',') : `${a.x},${a.y}`;
        const same = stacked.filter((q) => q.tile === key);
        if (same.length) at = [same[0].at[0], same[0].at[1] - same.length * m.fontSize * scale];
        stacked.push({ tile: key, at });
      }
      monsterHpText(c, world, m, lab.text, at[0], at[1], lab.colour, scale);
    }
  }
  c.restore();
}

function paintGroundItems(
  c: Ctx2D,
  cam: THREE.Camera,
  w: number,
  h: number,
  scale: number,
  cfg: GroundItemsSettings,
  items: readonly GroundEntry[],
  plane: number,
  me: OverlayActor,
  world: OverlayWorld,
  font: number,
  now: number,
): void {
  const offsets = new Map<string, number>();
  for (const e of items) {
    if (e.plane !== plane || !ownershipShown(cfg.ownership, e.ownership)) continue;
    const gx = e.x * TILE + 64;
    const gy = e.y * TILE + 64;
    if (Math.hypot(gx - me.x, gy - me.y) > GROUND_ITEMS_REACH || !world.inBounds(gx, gy)) continue;
    const t = world.obj!(e.id);
    const lab = t ? groundItemLabel(cfg, e, t) : null;
    if (!lab) continue;
    if (cfg.highlightTiles) strokePoly(c, areaPoly(world, cam, w, h, e.x * TILE, e.y * TILE, (e.x + 1) * TILE, (e.y + 1) * TILE, plane) ?? [], lab.colour, null, scale);
    const p = world.worldToScene(gx, gy, plane);
    p.y += ((world.pileHeight?.(e.x, e.y, plane) ?? 0) + GROUND_ITEMS_LIFT) / TILE;
    const at = project(cam, p, w, h);
    if (!at) continue;
    const k = `${e.x},${e.y}`;
    const n = offsets.has(k) ? offsets.get(k)! + 1 : 0;
    offsets.set(k, n);
    const y = at[1] - GROUND_ITEMS_GAP * n * scale;
    label(c, world, lab.text, at[0], y, lab.colour, scale, font);
    // The timer after the text, left out of its centring (GroundItemsOverlay draws it on its own).
    const timer = despawnTimer(cfg.timers, e, now);
    const tw = timer ? world.text?.(font, lab.text, 0xffffff)?.width : undefined;
    const sw = timer ? world.text?.(font, timer.text, 0xffffff)?.width : undefined;
    if (timer && tw != null && sw != null) label(c, world, timer.text, at[0] - Math.trunc(tw / 2) * scale + tw * scale + Math.trunc(sw / 2) * scale, y, timer.colour, scale, font);
  }
}

/** Monster HP's text: a system font when one is set (its shadow or outline), else the game's fonts. */
function monsterHpText(c: Ctx2D, world: OverlayWorld, m: MonsterHp, text: string, x: number, y: number, colour: Argb, scale: number): void {
  if (!m.font) {
    const font = m.fontSize < 16 ? FONT_SMALL : m.fontStyle === 'BOLD' || m.fontStyle === 'BOLD_ITALICS' ? 496 : FONT_REGULAR;
    label(c, world, text, x, y, colour, scale * Math.max(1, m.fontSize / 16), font);
    return;
  }
  const style = { DEFAULT: '', BOLD: 'bold ', ITALICS: 'italic ', BOLD_ITALICS: 'italic bold ' }[m.fontStyle];
  c.save();
  c.font = `${style}${m.fontSize * scale}px "${m.font}", sans-serif`;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  const left = Math.round(x - Math.trunc(c.measureText(text).width / 2));
  const shadow = `rgba(0,0,0,${(colour >>> 24) / 255})`;
  if (m.background === 'OUTLINE') {
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.lineWidth = m.outline * scale;
    c.strokeStyle = css(m.outlineColour);
    c.strokeText(text, left, y);
  } else {
    const d = (m.background === 'SHADOW' ? m.shadow : 1) * scale;
    c.fillStyle = shadow;
    c.fillText(text, left + d, y + d);
  }
  c.fillStyle = css(colour);
  c.fillText(text, left, y);
  c.restore();
}

/** RuneLite's overlay panel colours (ComponentConstants, OpponentInfoOverlay). */
const PANEL_BG = 0x9c463d32;
const HP_GREEN = 0xe6009236;
const HP_RED = 0xe6660f10;
/** OverlayRenderer: a TOP_LEFT overlay's corner in the game view, with nothing stacked above it. */
const TOP_LEFT: [number, number] = [5, 20];
/** The RuneScape font's line height (FontMetrics.getHeight) as RuneLite's panels use it. */
const LINE = 16;

/** The opponent Opponent Information shows: its name (or long name), last health bar seen and hitpoints when known. */
export interface Opponent {
  name: string;
  ratio: number;
  scale: number;
  max: number | null;
}

/** Opponent Information's panel size (at least 129 wide; a 16 px bar under the name when a bar was seen). */
export function opponentPanelSize(o: Opponent, world: Pick<OverlayWorld, 'text'>): { w: number; h: number } {
  const textW = (t: string) => world.text?.(FONT_REGULAR, t, 0xffffff)?.width ?? t.length * 7;
  const hasBar = o.ratio >= 0 && o.scale > 0;
  return { w: Math.max(129, textW(o.name) + 8), h: 2 + LINE + (hasBar ? 2 + 16 : 0) + 2 };
}

/**
 * Opponent Information's panel (OpponentInfoOverlay): at least 129 wide, a 2 px border, the name
 * centred, 2 px, then a 16 px bar: green over dark red with the health centred in white. `at` is its
 * top-left in the game view's pixels (placed with the other panels, panels.ts; the view's top-left
 * corner when not given). Drawn above the health bars, as RuneLite draws its panels over the scene.
 */
export function paintOpponentInfo(c: Ctx2D, scale: number, cfg: OpponentInfo | null, o: Opponent | null, world: OverlayWorld, at: [number, number] = TOP_LEFT, background: Argb = PANEL_BG): void {
  if (!cfg || !cfg.overlay || !o) return;
  const nameImg = world.text?.(FONT_REGULAR, o.name, 0xffffff) ?? null;
  const textW = (t: string) => world.text?.(FONT_REGULAR, t, 0xffffff)?.width ?? t.length * 7;
  const { w: width, h: height } = opponentPanelSize(o, world);
  const hasBar = o.ratio >= 0 && o.scale > 0;
  const [x, y] = at;
  c.save();
  c.imageSmoothingEnabled = false;
  c.scale(scale, scale);
  // BackgroundComponent: the fill, a darker outside stroke, a lighter inside one.
  c.fillStyle = css(background);
  c.fillRect(x, y, width, height);
  const ch = (v: number, k: number) => Math.min(255, Math.trunc(v * k));
  const [r, g, b, al] = [(background >> 16) & 0xff, (background >> 8) & 0xff, background & 0xff, background >>> 24];
  c.lineWidth = 1;
  c.strokeStyle = `rgba(${ch(r, 0.8)},${ch(g, 0.8)},${ch(b, 0.8)},${ch(al, 1.4) / 255})`;
  c.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  c.strokeStyle = `rgba(${ch(r, 1.2)},${ch(g, 1.2)},${ch(b, 1.2)},${ch(al, 1.4) / 255})`;
  c.strokeRect(x + 1.5, y + 1.5, width - 3, height - 3);
  const inner = width - 4;
  const text = (t: string, tx: number, baseline: number) => {
    const img = world.text?.(FONT_REGULAR, t, 0xffffff);
    if (img) c.drawImage(img.img, tx, baseline - img.ascent);
    else {
      c.font = '12px Arial, sans-serif';
      c.fillStyle = '#000';
      c.fillText(t, tx + 1, baseline + 1);
      c.fillStyle = '#fff';
      c.fillText(t, tx, baseline);
    }
  };
  const nameW = nameImg?.width ?? textW(o.name);
  text(o.name, x + 2 + Math.trunc((inner - nameW) / 2), y + 2 + LINE);
  if (hasBar) {
    const { text: label, fill } = opponentHealth(cfg.style, o.ratio, o.scale, o.max);
    const bx = x + 2;
    const by = y + 2 + LINE + 2;
    const filled = Math.trunc(inner * fill);
    c.fillStyle = css(HP_RED);
    c.fillRect(bx + filled, by, inner - filled, 16);
    c.fillStyle = css(HP_GREEN);
    c.fillRect(bx, by, filled, 16);
    text(label, bx + Math.trunc((inner - textW(label)) / 2), by + Math.trunc((16 - LINE) / 2) + LINE);
  }
  c.restore();
}

/** RuneLite's font heights less descents for its fonts (getHeight - getMaxDescent), by the game font standing in. */
const TEXT_HEIGHT: Record<number, number> = { 494: 11, 495: 13, 496: 13 };

function paintPlayers(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, cfg: PlayerIndicators, pt: PlayersTick, actors: readonly OverlayActor[], plane: number, world: OverlayWorld, font: number): void {
  const me = pt.players.get('me');
  const shown: { a: OverlayActor; d: NonNullable<ReturnType<typeof decorations>>; name: string }[] = [];
  for (const a of actors) {
    if (a.npcId >= 0 || a.plane !== plane) continue;
    const p = pt.players.get(a.key);
    const d = p ? decorations(cfg, a.key === 'me', p, me, pt.pvp) : null;
    if (p && d) shown.push({ a, d, name: sanitizeName(p.name) });
  }
  // Player.getCanvasTilePoly: the tile it is drawn on; OverlayUtil.renderPolygon (2 wide, then black at 50).
  if (cfg.tiles)
    for (const { a, d } of shown)
      borderThenFill(c, areaPoly(world, cam, w, h, a.x - TILE / 2, a.y - TILE / 2, a.x + TILE / 2, a.y + TILE / 2, plane), d.colour, 0x32000000, 2 * scale);
  for (const { a, d, name } of shown) {
    const model = cfg.names !== 'DISABLED' ? a.model() : null;
    const z = model ? nameHeight(cfg.names, Math.round(model.height * TILE)) : null;
    if (!model || z == null || !name) continue;
    const p = model.feet.clone();
    p.y += z / TILE;
    const at = project(cam, p, w, h);
    if (!at) continue;
    // The friends chat rank (unranked: no icon, and no clan icon either), else the clan title.
    const img = d.rank != null ? (d.rank >= 0 ? (world.rankIcon?.('fc', d.rank) ?? null) : null) : d.title != null ? (world.rankIcon?.('clan', d.title) ?? null) : null;
    const t = world.text?.(font, name, d.colour & 0xffffff) ?? null;
    const tw = t ? t.width : name.length * 6;
    const lay = nameLayout(cfg.names, 0, 0, tw, TEXT_HEIGHT[font] ?? 11, img ? [img.width, img.height] : null);
    c.save();
    c.imageSmoothingEnabled = false;
    if (img && lay.icon) c.drawImage(img, Math.round(at[0] + lay.icon[0] * scale), Math.round(at[1] + lay.icon[1] * scale), img.width * scale, img.height * scale);
    // renderTextLocation draws its colour opaque.
    if (t) c.drawImage(t.img, Math.round(at[0] + lay.textX * scale), Math.round(at[1] - t.ascent * scale), t.img.width * scale, t.img.height * scale);
    c.restore();
    if (!t) label(c, world, name, at[0] + (lay.textX + tw / 2) * scale, at[1], (d.colour | 0xff000000) >>> 0, scale, font);
  }
}
