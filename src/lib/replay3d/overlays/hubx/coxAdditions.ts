/**
 * CoX Timers & Additions (dey0, umer-rs; hub name cox-additions): three plugins in one. Its Vanguards
 * highlight is drawn with the other hub overlays (hub.ts, hubPaint.ts); its room timers write chat
 * lines, which the tape already has. Drawn here, CoX Thieving: in the thieving room, the chests the bats
 * can be in (each candidate set yellow, the one set green once a poison or bat chest gives it away),
 * the grub count panel, and the scavenger beast's health over it.
 *
 * The chests are the room's map; the tape shows each one opened (a dynamic loc: grubs 29745, poison
 * or bats 29743, closed again 29742), from which the bat set is worked out as the plugin does.
 *
 * Ported from CoX Timers & Additions (BSD-2-Clause, see THIRD_PARTY_NOTICES.md): its chest layouts and
 * bat solutions (ChestData), and the room's place and turn in the instance (CoxUtil, searchForThieving).
 */
import * as THREE from 'three';

import { chunkAt, instancesByTick, packChunk, type InstanceTemplate } from '../../instance';
import type { Argb } from '../parse';
import { drawThenFill, dynamicLocs, hullOf, isRaid, meTile, overActor, planeOf, roomAt, rowsOf, textAt, toScreen } from './cox';
import { drawPanel, measureWith } from './draw';
import { titledPanel } from './coxQol';
import type { HubxPanel, HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, int, reader } from './util';

const TILE = 128;
const PCHEST = 29743;
const GCHEST = 29745;
const GRUBS = 20885;
const SCAVS = new Set([7602, 7603]);

const THRU_CHEST_LOCS: readonly (readonly number[])[] = [[12,2],[9,3],[11,3],[8,5],[14,5],[6,6],[11,6],[16,6],[21,6],[23,6],[8,7],[9,7],[11,7],[14,7],[19,7],[24,7],[4,8],[13,8],[15,8],[17,8],[21,8],[22,8],[6,9],[10,9],[14,9],[17,9],[24,9],[6,10],[9,10],[20,10],[25,10],[4,11],[12,11],[18,11],[21,11],[5,12],[10,12],[16,12],[26,12],[13,13],[15,13],[17,13],[20,13],[24,13],[4,14],[7,14],[8,14],[16,14],[24,14],[11,15],[14,15],[21,15],[22,15],[27,15],[5,16],[7,16],[13,16],[18,16],[26,16],[9,17],[11,17],[13,18],[16,18],[20,17],[26,18],[14,3]];
const CW_CHEST_LOCS: readonly (readonly number[])[] = [[10,29],[6,29],[14,28],[12,28],[17,27],[6,27],[2,27],[15,26],[14,26],[11,26],[10,26],[8,26],[19,25],[2,25],[17,24],[13,24],[9,24],[6,24],[17,23],[15,23],[12,23],[7,23],[3,23],[10,22],[9,22],[17,21],[13,21],[6,21],[3,21],[18,20],[15,20],[11,20],[7,20],[5,20],[12,19],[9,19],[6,19],[17,18],[14,18],[4,18],[15,17],[13,17],[10,17],[7,17],[6,17],[18,16],[14,16],[4,16],[22,15],[18,15],[12,15],[11,15],[8,15],[5,15],[21,14],[15,14],[9,14],[7,14],[16,13],[12,13],[8,13],[5,13],[18,12],[12,11],[9,10],[5,10],[10,9],[8,9],[9,8],[12,6],[6,7],[12,3],[10,4],[8,5]];
const CCW_CHEST_LOCS: readonly (readonly number[])[] = [[19,3],[21,4],[15,5],[23,6],[17,6],[20,7],[19,8],[22,8],[24,8],[13,9],[16,9],[21,10],[26,10],[11,11],[23,11],[24,11],[17,12],[27,12],[16,13],[21,13],[25,13],[19,14],[21,14],[24,14],[26,14],[18,15],[25,15],[28,15],[15,16],[12,17],[15,17],[20,17],[21,17],[27,17],[11,18],[13,18],[24,18],[12,19],[17,19],[21,19],[23,19],[25,19],[10,20],[19,20],[21,20],[24,20],[8,21],[16,21],[13,22],[17,22],[20,22],[12,23],[14,23],[19,23],[21,23],[13,24],[20,24],[24,24],[17,25],[22,25],[15,26],[21,26],[16,27],[19,27]];
const THRU_SOLNS: readonly (readonly number[])[][] = [[],[[1,39,43,51],[2,15,20,53],[3,10,42,44],[4,14,38,52],[5,6,35,41],[7,16,34,49],[8,11,22,48],[9,12,26,27],[13,25,30,31],[19,21,54,66]],[],[[17,24,34,58],[18,23,35,57],[19,26,47,65],[22,25,46,55],[28,40,52,62],[29,41,42,63],[30,32,37,64],[43,45,50,60],[51,53,56,59],[21,33,36,61]]];
const CW_SOLNS: readonly (readonly number[])[][] = [[[2,33,51,68],[6,20,44,60],[7,37,41,52],[14,45,67,71],[18,28,31,64],[22,29,56,61],[23,53,66,74],[34,57,58,70],[40,54,65,72],[48,62,69,73]],[[19,21,63,69],[20,51,68,72],[26,35,53,59],[27,30,55,57],[31,58,60,73],[38,56,61,70],[39,52,62,71],[41,54,64,74],[42,46,50,65],[47,49,66,67]],[[1,42,55,60],[3,31,43,46],[4,38,47,56],[5,17,35,63],[8,20,24,30],[9,19,25,41],[10,27,49,51],[11,13,21,50],[12,15,32,59],[16,26,36,39]],[[1,6,28,41],[2,10,31,44],[3,5,21,48],[4,20,24,33],[7,17,45,47],[8,13,40,42],[9,15,23,35],[11,18,37,39],[12,14,27,34],[16,22,29,32]]];
const CCW_SOLNS: readonly (readonly number[])[][] = [[[1,17,38,54],[2,7,36,51],[3,5,19,30],[4,22,33,49],[6,26,32,52],[8,14,41,43],[10,11,15,35],[12,40,53,56],[20,29,45,61],[23,31,47,55]],[[1,16,17,55],[2,7,21,37],[3,11,15,40],[4,22,27,46],[5,9,19,45],[6,24,26,41],[8,10,28,33],[12,13,42,54],[14,18,23,51],[20,25,32,34]],[[7,13,44,59],[8,9,40,46],[12,18,32,57],[15,16,42,45],[20,28,51,62],[21,39,41,58],[22,25,54,64],[23,33,37,60],[24,34,48,55],[26,27,50,63]],[[8,31,47,50],[10,30,32,59],[14,35,54,63],[15,43,44,58],[29,39,41,61],[33,46,52,57],[34,45,49,60],[36,40,42,62],[37,38,51,64],[48,53,55,56]]];
/** By winding (0 through the room, 1 clockwise, 3 counter-clockwise): chest room tiles, then per turn the ten bat sets. */
const CHEST_LOCS: readonly ((readonly (readonly number[])[]) | null)[] = [THRU_CHEST_LOCS, CW_CHEST_LOCS, null, CCW_CHEST_LOCS];
const CHEST_SOLNS: readonly ((readonly (readonly (readonly number[])[])[]) | null)[] = [THRU_SOLNS, CW_SOLNS, null, CCW_SOLNS];

export interface CoxAdditionsSettings {
  highlightBats: boolean;
  gumdropFactor: number;
  grubRate: number;
}

/** Group "thieving". */
export function coxAdditionsSettings(m: ReadonlyMap<string, string>): CoxAdditionsSettings {
  const g = reader(m, 'thieving');
  return {
    highlightBats: bool(g('highlightBats'), true),
    gumdropFactor: int(g('gumdropFactor'), 0, -1000, 1000),
    grubRate: int(g('grubRate'), 225, 0, 100000),
  };
}

/** CoxUtil.getroom_type's thieving codes: plane 0, the 32-tile cells at template y 5376, x 3264 to 3328 (one per winding). */
const THIEVING_ROW = 168;
export const isThievingChunk = (c: number) => c >= 0 && ((c >> 24) & 3) === 0 && ((c >> 5) & 0x1ff) === THIEVING_ROW && [102, 103, 104].includes((c >> 16) & 0xff);
/** CoxUtil.room_winding. */
export const windingOf = (c: number) => (((c >> 16) & 0xff) - 103) & 3;

/** searchForThieving: the thieving room's corner (scene tiles), turn and winding, from the instance's chunks on a plane. */
export function thievingRoom(t: InstanceTemplate, plane: number): { baseX: number; baseY: number; rot: number; wind: number } | null {
  let out: { baseX: number; baseY: number; rot: number; wind: number } | null = null;
  for (let cx = 0; cx < 13; cx += 4)
    for (let cy = 0; cy < 13; cy += 4) {
      const ch = chunkAt(t, plane, cx, cy);
      if (!ch) continue;
      const c = packChunk(ch);
      if (!isThievingChunk(c)) continue;
      const tx = ch.chunkX;
      const ty = ch.chunkY;
      const rot = ch.rotation;
      let bx = 0;
      let by = 0;
      if (rot === 0) {
        bx = (cx - (tx & 3)) << 3;
        by = (cy - (ty & 3)) << 3;
      } else if (rot === 1) {
        bx = (cx - (ty & 3)) << 3;
        by = ((cy + (tx & 3)) << 3) | 7;
      } else if (rot === 2) {
        bx = ((cx + (tx & 3)) << 3) | 7;
        by = ((cy + (ty & 3)) << 3) | 7;
      } else {
        bx = ((cx + (ty & 3)) << 3) | 7;
        by = (cy - (tx & 3)) << 3;
      }
      out = { baseX: bx, baseY: by, rot, wind: windingOf(c) };
    }
  return out;
}

/** ChestHighlight.findChest: a chest's room tile to its scene tile. */
export function chestScene(room: { baseX: number; baseY: number; rot: number }, rx: number, ry: number): [number, number] {
  const { baseX: x, baseY: y, rot } = room;
  return rot === 0 ? [x + rx, y + ry] : rot === 1 ? [x + ry, y - rx] : rot === 2 ? [x - rx, y - ry] : [x - ry, y + rx];
}

/** onGameObjectSpawned: a scene tile back to the room's tile. */
export function chestRoom(room: { baseX: number; baseY: number; rot: number }, x: number, y: number): [number, number] {
  const { baseX: bx, baseY: by, rot } = room;
  return rot === 0 ? [x - bx, y - by] : rot === 1 ? [by - y, x - bx] : rot === 2 ? [bx - x, by - y] : [y - by, bx - x];
}

/** The chest number (1-based) at a room tile, or -1. */
export function chestNo(wind: number, rx: number, ry: number): number {
  const locs = CHEST_LOCS[wind];
  if (!locs) return -1;
  const i = locs.findIndex((l) => l[0] === rx && l[1] === ry);
  return i < 0 ? -1 : i + 1;
}

/** solve: the bat set a chest is in, or -1. */
export function solve(wind: number, rot: number, chest: number): number {
  const sets = CHEST_SOLNS[wind]?.[rot] ?? [];
  for (let i = 0; i < sets.length; i++) if (sets[i].includes(chest)) return i;
  return -1;
}

export interface GrubLine {
  name: string;
  chests: number;
}

/** What CoX Thieving holds on one tick, while the player is in the thieving room. */
export interface ThievingTick {
  /** Scene tiles of the room's chests the bats may be in, each with its set (the plugin's palette index), or the known set (-1). */
  chests: readonly { x: number; y: number; set: number }[];
  /** Instance tiles ("x,y") of grub chests open now (not highlighted). */
  open: ReadonlySet<string>;
  grubs: number;
  local: GrubLine | null;
  others: readonly GrubLine[];
  /** The scavenger beast in the room: its key and health (getHealthRatio; -1 none). */
  scav: { key: string; ratio: number } | null;
  solo: boolean;
}

/** java.awt.Color.HSBtoRGB, as ARGB with the given alpha. */
export function hsb(h: number, s: number, b: number, alpha: number): Argb {
  let r = 0;
  let g = 0;
  let bl = 0;
  if (s === 0) r = g = bl = Math.trunc(b * 255 + 0.5);
  else {
    const hh = (h - Math.floor(h)) * 6;
    const f = hh - Math.floor(hh);
    const p = b * (1 - s);
    const q = b * (1 - s * f);
    const t = b * (1 - s * (1 - f));
    const set = (x: number, y: number, z: number) => [Math.trunc(x * 255 + 0.5), Math.trunc(y * 255 + 0.5), Math.trunc(z * 255 + 0.5)];
    [r, g, bl] = [[b, t, p], [q, b, p], [p, b, t], [p, q, b], [t, p, b], [b, p, q]].map((v) => set(v[0], v[1], v[2]))[Math.trunc(hh)] ?? [0, 0, 0];
  }
  return ((alpha << 24) | (r << 16) | (g << 8) | bl) >>> 0;
}

/** ChestHighlight's palette: ten hues around yellow, spread by the gumdrop factor, alpha 0x50. */
export function palette(gumdrop: number): Argb[] {
  const h0 = 1 / 6;
  const hf = gumdrop / 20;
  return [-1, -0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8].map((k) => hsb(Math.fround(h0 + Math.fround(hf * k)), 0.95, 0.8, 0x50));
}

const nameOf = (f: TapeFrame | undefined, key: string): string | null => {
  const u = f?.[5];
  const pi = u && typeof u === 'object' && !Array.isArray(u) ? (u as { pi?: unknown }).pi : null;
  const v = pi && typeof pi === 'object' ? (pi as Record<string, unknown>)[key] : null;
  if (typeof v !== 'string') return null;
  const parts = v.split(',');
  return parts.length >= 5 ? parts.slice(4).join(',').replace(/ /g, ' ') : null;
};

const invGrubs = (f: TapeFrame): number | null => {
  const u = f[5];
  const inv = u && typeof u === 'object' && !Array.isArray(u) ? (u as { inv?: unknown }).inv : null;
  if (!Array.isArray(inv)) return null;
  let n = 0;
  for (let i = 0; i + 1 < inv.length; i += 2) if (inv[i] === GRUBS && typeof inv[i + 1] === 'number') n += inv[i + 1] as number;
  return n;
};

/** CoX Thieving's memory per tick (null outside the thieving room, where it draws nothing). */
export function thievingTimeline(frames: readonly TapeFrame[], grubRate: (i: number) => number = () => 225): (ThievingTick | null)[] {
  const inst = instancesByTick(frames as readonly (readonly unknown[])[]);
  const out: (ThievingTick | null)[] = [];
  let soln = -1;
  const notSolns = new Set<number>();
  let lastGrubs = 0;
  let numGrubs = 0;
  let local: GrubLine | null = null;
  const others = new Map<string, GrubLine>();
  let prevDl = new Set<string>();
  let invNow = 0;
  let me: string | null = null;
  const names = new Map<string, string>();
  let raidWas = false;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const t = inst[i];
    const raid = isRaid(t);
    if (raidWas && !raid) {
      soln = -1;
      notSolns.clear();
      local = null;
      others.clear();
      numGrubs = 0;
      lastGrubs = 0;
    }
    raidWas = raid;
    const n = nameOf(f, 'me');
    if (n) me = n;
    const rows = rowsOf(f);
    for (const r of rows) {
      const nm = nameOf(f, r[0] as string);
      if (nm) names.set(r[0] as string, nm);
    }
    const plane = planeOf(f);
    const room = t && raid ? thievingRoom(t, plane) : null;
    const g = invGrubs(f);
    if (g != null) invNow = g;
    const u = f[5];
    if (u && typeof u === 'object' && !Array.isArray(u) && 'dl' in u) {
      const locs = dynamicLocs((u as { dl?: unknown }).dl);
      const keys = new Set<string>();
      for (const l of locs) {
        const key = `${l.id},${l.x},${l.y},${l.plane}`;
        keys.add(key);
        if (prevDl.has(key) || !room || !t || (l.id !== PCHEST && l.id !== GCHEST)) continue;
        // GameObjectSpawned: a chest opened.
        const sx = l.x - t.baseX;
        const sy = l.y - t.baseY;
        const [rx, ry] = chestRoom(room, sx, sy);
        const no = chestNo(room.wind, rx, ry);
        if (l.id === GCHEST) {
          const not = solve(room.wind, room.rot, no);
          if (not !== -1) notSolns.add(not);
          // Whoever stands in front of it (its facing) took the grubs.
          const a = l.rotation;
          const px = l.x + (a === 1 ? -1 : a === 3 ? 1 : 0);
          const py = l.y + (a === 0 ? -1 : a === 2 ? 1 : 0);
          for (const r of rows) {
            if (r[0] !== 'me' && !(r[0] as string).startsWith('p')) continue;
            if (typeof r[2] !== 'number' || typeof r[3] !== 'number') continue;
            if (Math.floor((r[2] as number) / TILE) !== px || Math.floor((r[3] as number) / TILE) !== py) continue;
            if (r[0] === 'me') {
              local ??= { name: me ?? 'You', chests: 0 };
              numGrubs += invNow - lastGrubs;
              lastGrubs = invNow;
              local.chests++;
            } else {
              const nm = names.get(r[0] as string) ?? (r[0] as string);
              const g = others.get(nm) ?? { name: nm, chests: 0 };
              g.chests++;
              others.set(nm, g);
            }
            break;
          }
        } else if (soln === -1) soln = solve(room.wind, room.rot, no);
      }
      prevDl = keys;
    }
    // ItemContainerChanged comes after the tick's spawns: a spawn reads the inventory as it is now
    // against the count that event last left.
    lastGrubs = invNow;
    const mt = meTile(f);
    const inRoom = !!mt && raid && roomAt(t, mt[0], mt[1], plane) === 'THIEVING';
    if (!inRoom || !room || !t) {
      out.push(null);
      continue;
    }
    const chests: { x: number; y: number; set: number }[] = [];
    const sets = CHEST_SOLNS[room.wind]?.[room.rot] ?? [];
    const locs = CHEST_LOCS[room.wind] ?? [];
    const add = (no: number, set: number) => {
      const l = locs[no - 1];
      if (!l) return;
      const [x, y] = chestScene(room, l[0], l[1]);
      if (x >= 0 && y >= 0 && x < 104 && y < 104) chests.push({ x, y, set });
    };
    if (soln === -1) {
      for (let s = 0; s < sets.length; s++) if (!notSolns.has(s)) for (let k = 0; k < 4; k++) add(sets[s][k], s);
    } else for (const no of sets[soln] ?? []) add(no, -1);
    const open = new Set<string>();
    for (const k of prevDl) {
      const [id, x, y] = k.split(',').map(Number);
      if (id === GCHEST) open.add(`${x},${y}`);
    }
    const scavRow = rows.find((r) => SCAVS.has(r[1] as number));
    const rate = grubRate(i);
    out.push({
      chests,
      open,
      grubs: numGrubs,
      local: local ? { ...local } : null,
      others: [...others.values()].map((o) => ({ ...o })).sort((a, b) => b.chests * rate - a.chests * rate),
      scav: scavRow ? { key: scavRow[0] as string, ratio: typeof scavRow[8] === 'number' ? (scavRow[8] as number) : -1 } : null,
      solo: !rows.some((r) => (r[0] as string).startsWith('p')),
    });
  }
  return out;
}

/** The databox: "Grub count: n" (or an estimate with others' chests at the set rate), then each collector by grubs, the player among them. */
export function grubLines(t: ThievingTick, grubRate: number): { title: string; lines: { left: string; right: string }[] } {
  let sum = t.grubs;
  for (const o of t.others) sum += Math.trunc((o.chests * grubRate) / 100);
  const lines: { left: string; right: string }[] = [];
  const mine = t.local && t.local.chests > 0 ? t.local : null;
  // The local collector sorts by its grub count, the others by their chests times the rate.
  let placed = !mine;
  for (const o of t.others) {
    if (!placed && mine && t.grubs >= Math.trunc((o.chests * grubRate) / 100)) {
      lines.push({ left: mine.name, right: String(mine.chests) });
      placed = true;
    }
    lines.push({ left: o.name, right: String(o.chests) });
  }
  if (!placed && mine) lines.push({ left: mine.name, right: String(mine.chests) });
  return { title: `${sum === t.grubs ? 'Grub count: ' : 'Est. grub count: '}${sum}`, lines };
}

/** A chest's shape on screen: its tile as a box of half a tile's height (the chest model's hull stands in). */
function chestHull(x: HubxScene, inst: InstanceTemplate, sx: number, sy: number, plane: number): [number, number][] | null {
  const wx = (inst.baseX + sx) * TILE;
  const wy = (inst.baseY + sy) * TILE;
  if (!x.world.inBounds(wx + 64, wy + 64)) return null;
  const pts: [number, number][] = [];
  const base = x.world.worldToScene(wx + 64, wy + 64, plane);
  for (const [dx, dy] of [[-48, -48], [48, -48], [48, 48], [-48, 48]])
    for (const up of [0, 52]) {
      const p = new THREE.Vector3(base.x + dx / TILE, base.y + up / TILE, base.z - dy / TILE);
      const s = toScreen(x, p);
      if (!s) return null;
      pts.push(s);
    }
  return hullOf(pts);
}

export const coxAdditions: HubxPlugin<CoxAdditionsSettings, ThievingTick | null> = {
  id: 'coxAdditions',
  label: 'CoX Additions',
  hubName: 'cox-additions',
  enableKey: 'coxthievingplugin',
  settings: coxAdditionsSettings,
  timeline: (frames, at) => thievingTimeline(frames, (i) => at(i)?.grubRate ?? 225),
  scene(x, s, t) {
    if (!t) return;
    const inst = x.frame.instance;
    const k = x.scale;
    if (s.highlightBats && inst) {
      const pal = palette(s.gumdropFactor);
      for (const ch of t.chests) {
        if (t.open.has(`${inst.baseX + ch.x},${inst.baseY + ch.y}`)) continue;
        const hull = chestHull(x, inst, ch.x, ch.y, x.plane);
        if (hull) drawThenFill(x.c, hull, 0, ch.set < 0 ? 0x5000ff00 : pal[ch.set], 0);
      }
    }
    // ScavHighlight: its health over it, 20 below its logical height, green, in bold.
    if (t.scav) {
      const at = overActor(x, t.scav.key, 0);
      const r = t.scav.ratio;
      const text = t.solo ? String(Math.trunc(((r + 2) * 3) / 10)) : `${r}%`;
      if (at) textAt(x, text, at[0], at[1] + 20 * k, 0xff00ff00, 496);
    }
  },
  panels(x, s, t) {
    if (!t) return [];
    const font = x.look.interfaceFont;
    const { title, lines } = grubLines(t, s.grubRate);
    const p = titledPanel(title, 0xffffffff, lines, 129, font, measureWith(x.world, font));
    const panel: HubxPanel = { name: 'CoxThievingDatabox', position: 'TOP_LEFT', priority: 0.25, w: p.w, h: p.h, draw: (c, px, py) => drawPanel(c, x.world, font, p, px, py, x.look.background) };
    return [panel];
  },
};
