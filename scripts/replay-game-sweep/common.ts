/**
 * Shared parts of the game sweep: the cache (the split cache on disk, as the site's route serves it),
 * map-file decoders written apart from the renderer's, the client's instance rules derived on their own
 * (so a check compares two derivations, not the renderer with itself), and the findings file each check
 * writes.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ReplayCache } from '../../src/lib/replay3d/cache.ts';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer.ts';
import { generateHeight } from '../../src/lib/replay3d/rs/util/HeightCalc.ts';
import { cacheRoot, DiskStore } from '../replay-sweep/diskStore.ts';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = process.env.GAME_SWEEP_OUT ?? path.join(HERE, 'out');

export function openCache(): ReplayCache {
  return new ReplayCache({ store: new DiskStore(cacheRoot()) });
}

// ── findings ─────────────────────────────────────────────────────────────────────────────────────

/** One finding: its class (no ids in it), the thing it's about and a detail for the report. */
export interface Finding {
  check: string;
  cls: string;
  id: string;
  detail: string;
}

/** Collects findings, keeping every count but only the first examples of each class. */
export class Findings {
  readonly counts = new Map<string, number>();
  readonly examples = new Map<string, { id: string; detail: string }[]>();
  /** Distinct things (e.g. chunks) per class, so "3 chunks, 900 tiles" can both be said. */
  readonly things = new Map<string, Set<string>>();
  readonly totals: Record<string, number> = {};

  constructor(
    readonly check: string,
    readonly keep = 12,
  ) {}

  add(cls: string, id: string, detail = '', thing = id): void {
    const k = cls;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    let s = this.things.get(k);
    if (!s) this.things.set(k, (s = new Set()));
    if (s.size < 200000) s.add(thing);
    let ex = this.examples.get(k);
    if (!ex) this.examples.set(k, (ex = []));
    if (ex.length < this.keep && !ex.some((e) => e.id === id)) ex.push({ id, detail });
  }

  total(k: string, n = 1): void {
    this.totals[k] = (this.totals[k] ?? 0) + n;
  }

  toJSON() {
    return {
      check: this.check,
      totals: this.totals,
      classes: [...this.counts].map(([cls, count]) => ({
        cls,
        count,
        things: this.things.get(cls)?.size ?? 0,
        examples: this.examples.get(cls) ?? [],
      })),
    };
  }

  write(name: string, extra: Record<string, unknown> = {}): string {
    mkdirSync(OUT, { recursive: true });
    const file = path.join(OUT, `${name}.json`);
    writeFileSync(file, JSON.stringify({ ...this.toJSON(), ...extra }, null, 1));
    return file;
  }
}

/** A message with its numbers taken out, so failures that differ only in ids share a class. */
export function norm(s: string): string {
  return s
    .replace(/0x[0-9a-f]+/gi, 'N')
    .replace(/-?\d+(\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function errClass(stage: string, e: unknown): string {
  const name = e instanceof Error ? e.name : typeof e;
  const msg = e instanceof Error ? e.message : String(e);
  const stack = e instanceof Error ? (e.stack ?? '') : '';
  let at = '?';
  for (const line of stack.split('\n').slice(1)) {
    const m = /at (?:(\S+) )?\(?.*\/replay3d\/(.+?\.ts):\d+:\d+\)?/.exec(line);
    if (m) {
      at = `${m[2]} ${m[1] ?? '<anon>'}`;
      break;
    }
  }
  return `${stage}: ${name}: ${norm(msg)} @ ${at}`;
}

/** Shard selection: `--shard i/n` keeps every nth item from i. */
export function shardOf(argv: string[]): { i: number; n: number } {
  const k = argv.indexOf('--shard');
  if (k < 0) return { i: 0, n: 1 };
  const [i, n] = argv[k + 1].split('/').map(Number);
  return { i, n };
}

export function opt(argv: string[], name: string): string | undefined {
  const k = argv.indexOf(name);
  return k >= 0 ? argv[k + 1] : undefined;
}

// ── map files, decoded apart from the renderer ──────────────────────────────────────────────────

export const PLANES = 4;
export const SQ = 64;

/**
 * Every tile record of a terrain file, as stored. Index (level * 64 + x) * 64 + y. `hk`: 0 auto height,
 * 1 explicit (`h` the stored byte). Overlay: id, shape and rotation as the opcode packs them.
 */
export interface TerrainRecords {
  hk: Uint8Array;
  h: Int32Array;
  ov: Int32Array;
  shape: Int32Array;
  rot: Int32Array;
  flags: Int32Array;
  ul: Int32Array;
  /** The file ended before every tile was read. */
  short: boolean;
}

export function decodeTerrain(data: Int8Array, wide: boolean): TerrainRecords {
  const n = PLANES * SQ * SQ;
  const r: TerrainRecords = {
    hk: new Uint8Array(n),
    h: new Int32Array(n),
    ov: new Int32Array(n),
    shape: new Int32Array(n),
    rot: new Int32Array(n),
    flags: new Int32Array(n),
    ul: new Int32Array(n),
    short: false,
  };
  const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let o = 0;
  const op = () => {
    if (wide) {
      const v = (u8[o] << 8) | u8[o + 1];
      o += 2;
      return v;
    }
    return u8[o++];
  };
  for (let i = 0; i < n; i++) {
    for (;;) {
      if (o >= u8.length) {
        r.short = true;
        break;
      }
      const v = op();
      if (v === 0) break;
      if (v === 1) {
        r.hk[i] = 1;
        r.h[i] = u8[o++];
        break;
      }
      if (v <= 49) {
        r.ov[i] = op();
        r.shape[i] = (v - 2) >> 2;
        r.rot[i] = (v - 2) & 3;
      } else if (v <= 81) r.flags[i] = v - 49;
      else r.ul[i] = v - 81;
    }
  }
  return r;
}

export const tIdx = (level: number, x: number, y: number) => (level * SQ + x) * SQ + y;

export interface LocRec {
  id: number;
  level: number;
  x: number;
  y: number;
  type: number;
  rot: number;
}

export function decodeLocs(data: Int8Array): LocRec[] {
  const out: LocRec[] = [];
  const b = new ByteBuffer(data);
  let id = -1;
  for (;;) {
    if (b.remaining <= 0) break;
    const d = b.readSmart3();
    if (d === 0) break;
    id += d;
    let pos = 0;
    for (;;) {
      const pd = b.readUnsignedSmart();
      if (pd === 0) break;
      pos += pd - 1;
      const a = b.readUnsignedByte();
      out.push({ id, level: pos >> 12, x: (pos >> 6) & 63, y: pos & 63, type: a >> 2, rot: a & 3 });
    }
  }
  return out;
}

// ── the client's instance rules, derived geometrically ─────────────────────────────────────────

/**
 * The client turns a template chunk clockwise (x east, y north) `r` quarter turns about its centre. A
 * point of the chunk at (px, py) (tile units, 0..8 for corners) goes to (py, 8 - px) per turn; a tile is
 * the unit square from its corner, so its new corner is the minimum of its turned corners. Written this
 * way (turning corners, then taking the minimum) rather than with the case table instance.ts uses.
 */
function turnPoint(px: number, py: number, r: number, span = 8): [number, number] {
  for (let i = 0; i < (r & 3); i++) [px, py] = [py, span - px];
  return [px, py];
}

/** Where tile (x, y) of a chunk lands after `r` turns. */
export function turnTile(x: number, y: number, r: number): [number, number] {
  return turnRect(x, y, 1, 1, r, 8);
}

/** The new low corner of a w x l rectangle at (x, y) after `r` turns of a span-sized square. */
export function turnRect(x: number, y: number, w: number, l: number, r: number, span: number): [number, number] {
  const cs = [turnPoint(x, y, r, span), turnPoint(x + w, y, r, span), turnPoint(x, y + l, r, span), turnPoint(x + w, y + l, r, span)];
  return [Math.min(...cs.map((c) => c[0])), Math.min(...cs.map((c) => c[1]))];
}

/**
 * Where a loc whose config is sizeX x sizeY, turned `locRot` itself, starting at (x, y) in its chunk,
 * starts after the chunk turns `r`: its footprint (width and length swapped on odd own turns, as the
 * client places it) turned as a rectangle. The client uses the config's size for every loc type.
 */
export function turnLoc(x: number, y: number, sizeX: number, sizeY: number, locRot: number, r: number): [number, number] {
  const [w, l] = locRot & 1 ? [sizeY, sizeX] : [sizeX, sizeY];
  return turnRect(x, y, w, l, r, 8);
}

/** An overlay's rotation field after `r` turns (its shape is kept). */
export const turnOverlayRot = (rot: number, r: number) => (rot + r) & 3;

/** The client's ground noise for an auto-height level-0 tile at scene tile (x, y) (instance: scene coords). */
export const autoHeight = (x: number, y: number) => generateHeight(x + 932731, y + 556238);

/** RuneLite's chunk packing. */
export const pack = (plane: number, chunkX: number, chunkY: number, rot: number) =>
  ((plane & 3) << 24) | ((chunkX & 0x3ff) << 14) | ((chunkY & 0x7ff) << 3) | ((rot & 3) << 1);

// ── sources in the cache ─────────────────────────────────────────────────────────────────────────

/** Map squares that have a terrain file, as [mx, my]. */
export function mapSquares(cache: ReplayCache): [number, number][] {
  const idx = cache.index(5);
  const out: [number, number][] = [];
  for (const g of idx.getArchiveIds()) {
    const mx = g >> 8;
    const my = g & 0xff;
    if (g === ((98 << 8) | 199)) continue;
    out.push([mx, my]);
  }
  return out;
}

/** Squares some well-known instances copy from (by map square), for the deeper checks. */
export const KNOWN_INSTANCE_SQUARES: Record<string, [number, number][]> = {
  // From recorded templates (session 8, a CoX raid: chunks 400-415 x 640-716) and the raid's map.
  cox: rect(50, 80, 52, 90),
  // ToB rooms (regions 12611-12613, 12867-12869, 13122-13125, 13379).
  tob: rect(49, 67, 52, 79),
  // ToA (session 6's templates: chunks 440-472 x 640-680) and its rooms.
  toa: rect(55, 80, 61, 85),
  inferno: [[35, 83]],
  fightCaves: [[37, 79]],
  colosseum: [[28, 48]],
  gauntlet: [[29, 88], [30, 88], [47, 95], [48, 95]],
  poh: rect(29, 79, 30, 80),
  nightmare: rect(60, 154, 61, 156),
  nex: [[45, 81]],
  zulrah: [[35, 47]],
  vorkath: [[35, 63]],
  hydra: [[21, 160]],
};

function rect(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}
