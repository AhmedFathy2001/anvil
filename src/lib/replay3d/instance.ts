/**
 * Instanced areas (raids, many bosses, player-owned houses): the client builds their map by copying
 * 8x8-tile chunks of ordinary map squares (each from any plane, turned 0 to 3 quarter turns) into a
 * 104x104 scene at coordinates that have no map files of their own. The plugin records which chunks
 * (`it`, see parseInstance); this turns them back into map files at the instance's coordinates, so the
 * scene builder, the minimap and the prefetch planner read an instance exactly like the open world.
 *
 * The chunk packing and the tile rotation follow RuneLite's API (WorldView.getInstanceTemplateChunks,
 * WorldPoint.fromLocalInstance; BSD-2-Clause, see THIRD_PARTY_NOTICES.md). As in the client, locs are
 * turned with the chunk (a big loc's footprint swaps its width and length on odd turns), floor overlays
 * turn too, and an auto-height tile's ground takes its noise from its place in the instance's scene.
 */
import { ByteBuffer } from './rs/io/ByteBuffer';
import { generateHeight } from './rs/util/HeightCalc';

/** Chunks a side of the client's scene (104 tiles). */
export const INSTANCE_CHUNKS = 13;
export const INSTANCE_TILES = INSTANCE_CHUNKS * 8;
const PLANES = 4;
const SQUARE = 64;

/** An instance as in force at a tick: the world view's base (world tiles) and its chunks. */
export interface InstanceTemplate {
  baseX: number;
  baseY: number;
  /** Per plane, INSTANCE_CHUNKS² packed chunks, index chunkX * 13 + chunkY; -1 none. */
  chunks: Int32Array[];
  /** Equal for equal templates. */
  key: string;
}

/** A template chunk: the plane, chunk x/y (world tile / 8) and quarter turns it is copied from. */
export interface TemplateChunk {
  plane: number;
  chunkX: number;
  chunkY: number;
  rotation: number;
}

/** RuneLite's packing: rotation << 1 | chunkY << 3 | chunkX << 14 | plane << 24. Null for an empty chunk. */
export function unpackChunk(c: number): TemplateChunk | null {
  if (!Number.isInteger(c) || c < 0 || c >= 1 << 26) return null;
  return { plane: (c >> 24) & 3, chunkX: (c >> 14) & 0x3ff, chunkY: (c >> 3) & 0x7ff, rotation: (c >> 1) & 3 };
}

export function packChunk(t: TemplateChunk): number {
  return ((t.plane & 3) << 24) | ((t.chunkX & 0x3ff) << 14) | ((t.chunkY & 0x7ff) << 3) | ((t.rotation & 3) << 1);
}

/** Highest world tile a base may be at (the map is 256 squares of 64 a side). */
const MAX_TILE = 256 * SQUARE;

/**
 * A frame's `it`: [baseX, baseY, [plane 0..3: 169 packed ints]], or null when it isn't one (the
 * plugin sends 0 outside an instance). Out-of-range chunks count as empty.
 */
export function parseInstance(v: unknown): InstanceTemplate | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const [bx, by, planes] = v;
  if (!Number.isInteger(bx) || !Number.isInteger(by) || bx < 0 || by < 0 || bx >= MAX_TILE || by >= MAX_TILE) return null;
  if (!Array.isArray(planes) || planes.length < 1 || planes.length > PLANES) return null;
  const chunks: Int32Array[] = [];
  let any = false;
  for (let p = 0; p < PLANES; p++) {
    const src = planes[p];
    const out = new Int32Array(INSTANCE_CHUNKS * INSTANCE_CHUNKS).fill(-1);
    if (Array.isArray(src) && src.length === out.length)
      for (let i = 0; i < out.length; i++) {
        if (unpackChunk(src[i]) === null) continue;
        out[i] = src[i];
        any = true;
      }
    chunks.push(out);
  }
  if (!any) return null;
  return { baseX: bx, baseY: by, chunks, key: `${bx},${by},${chunks.map((c) => c.join(',')).join('|')}` };
}

/** The chunk copied to instance chunk (cx, cy) of `plane`, or null. */
export function chunkAt(t: InstanceTemplate, plane: number, cx: number, cy: number): TemplateChunk | null {
  if (cx < 0 || cy < 0 || cx >= INSTANCE_CHUNKS || cy >= INSTANCE_CHUNKS || plane < 0 || plane >= PLANES) return null;
  return unpackChunk(t.chunks[plane][cx * INSTANCE_CHUNKS + cy]);
}

/** Most distinct instance layouts one replay takes (a whole raid sends a few dozen). */
export const MAX_INSTANCE_TEMPLATES = 64;

/**
 * Stands for an instance past MAX_INSTANCE_TEMPLATES: no chunks, and nowhere (it overlaps nothing), so
 * no map is built for it and no other layout is drawn in its place.
 */
export const TOO_MANY_INSTANCES: InstanceTemplate = Object.freeze({
  baseX: -(1 << 30),
  baseY: -(1 << 30),
  chunks: Array.from({ length: PLANES }, () => new Int32Array(INSTANCE_CHUNKS * INSTANCE_CHUNKS).fill(-1)),
  key: '!too-many-instances',
});

/**
 * Per frame, the instance in force (the last `it` before or on it; null outside one). Frames hold
 * `it` in their 6th element only when it changed, and a cut's first frame carries the one standing.
 * Past MAX_INSTANCE_TEMPLATES distinct layouts, a new one is TOO_MANY_INSTANCES (a crafted or broken
 * tape can't make the viewer hold and build without end).
 */
export function instancesByTick(frames: readonly (readonly unknown[])[]): (InstanceTemplate | null)[] {
  const out: (InstanceTemplate | null)[] = [];
  let cur: InstanceTemplate | null = null;
  const seen = new Map<string, InstanceTemplate>();
  for (const f of frames) {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'it' in ui) {
      const t = parseInstance((ui as { it?: unknown }).it);
      if (!t) cur = null;
      else if (seen.has(t.key)) cur = seen.get(t.key)!;
      else if (seen.size < MAX_INSTANCE_TEMPLATES) seen.set(t.key, (cur = t));
      else cur = TOO_MANY_INSTANCES;
    }
    out.push(cur);
  }
  return out;
}

/**
 * The template's map tile that lands on an instance's world tile (x, y) on `plane` (RuneLite's
 * WorldPoint.fromLocalInstance), or null when no chunk is copied there.
 */
export function templateTile(t: InstanceTemplate, plane: number, x: number, y: number): [number, number] | null {
  const sx = x - t.baseX;
  const sy = y - t.baseY;
  if (sx < 0 || sy < 0 || sx >= INSTANCE_TILES || sy >= INSTANCE_TILES) return null;
  const c = chunkAt(t, plane, sx >> 3, sy >> 3);
  if (!c) return null;
  const [tx, ty] = rotateTile(sx & 7, sy & 7, 4 - c.rotation);
  return [c.chunkX * 8 + tx, c.chunkY * 8 + ty];
}

/** Whether the instance's scene overlaps a world rectangle. */
export function instanceOverlaps(t: InstanceTemplate, b: { baseX: number; baseY: number; sizeX: number; sizeY: number }): boolean {
  return t.baseX < b.baseX + b.sizeX && b.baseX < t.baseX + INSTANCE_TILES && t.baseY < b.baseY + b.sizeY && b.baseY < t.baseY + INSTANCE_TILES;
}

/** The ordinary map squares an instance copies from: [mapX, mapY] each once. */
export function templateSquares(t: InstanceTemplate): [number, number][] {
  const out = new Map<number, [number, number]>();
  for (const plane of t.chunks)
    for (const c of plane) {
      const u = unpackChunk(c);
      if (u) out.set(((u.chunkX >> 3) << 8) | (u.chunkY >> 3), [u.chunkX >> 3, u.chunkY >> 3]);
    }
  return [...out.values()];
}

/** Whether map square (mx, my) lies (partly) under the instance's scene. */
export function coversSquare(t: InstanceTemplate, mx: number, my: number): boolean {
  return instanceOverlaps(t, { baseX: mx * SQUARE, baseY: my * SQUARE, sizeX: SQUARE, sizeY: SQUARE });
}

/** A tile of a chunk turned `rot` quarter turns: where (x, y) (0..7) lands. */
export function rotateTile(x: number, y: number, rot: number): [number, number] {
  switch (rot & 3) {
    case 1:
      return [y, 7 - x];
    case 2:
      return [7 - x, 7 - y];
    case 3:
      return [7 - y, x];
    default:
      return [x, y];
  }
}

/** Where a loc of sizeX by sizeY (before its own rotation `locRot`) starting at (x, y) lands in a chunk turned `rot`. */
export function rotateLoc(x: number, y: number, rot: number, sizeX: number, sizeY: number, locRot: number): [number, number] {
  if (locRot & 1) [sizeX, sizeY] = [sizeY, sizeX];
  switch (rot & 3) {
    case 1:
      return [y, 7 - x - (sizeX - 1)];
    case 2:
      return [7 - x - (sizeX - 1), 7 - y - (sizeY - 1)];
    case 3:
      return [7 - y - (sizeY - 1), x];
    default:
      return [x, y];
  }
}

// ── Map files ──────────────────────────────────────────────────────────────────────────────────────

/** Byte offsets of each tile's record in a terrain file: index (level * 64 + x) * 64 + y, [start, end). */
export function terrainTileOffsets(data: Int8Array, newFormat: boolean): Int32Array {
  const out = new Int32Array(PLANES * SQUARE * SQUARE * 2);
  const b = new ByteBuffer(data);
  const read = () => (newFormat ? b.readUnsignedShort() : b.readUnsignedByte());
  for (let i = 0; i < PLANES * SQUARE * SQUARE; i++) {
    out[i * 2] = b.offset;
    for (;;) {
      if (b.remaining <= 0) break;
      const v = read();
      if (v === 0) break;
      if (v === 1) {
        b.readUnsignedByte();
        break;
      }
      if (v <= 49) read();
    }
    out[i * 2 + 1] = b.offset;
  }
  return out;
}

class Bytes {
  a: number[] = [];
  u8(v: number) {
    this.a.push(v & 0xff);
  }
  u16(v: number) {
    this.a.push((v >> 8) & 0xff, v & 0xff);
  }
  op(v: number, wide: boolean) {
    if (wide) this.u16(v);
    else this.u8(v);
  }
  smart(v: number) {
    if (v < 128) this.u8(v);
    else this.u16(v + 0x8000);
  }
  smart3(v: number) {
    while (v >= 32767) {
      this.smart(32767);
      v -= 32767;
    }
    this.smart(v);
  }
  done(): Int8Array {
    return Int8Array.from(this.a, (v) => (v << 24) >> 24);
  }
}

/** One loc of a loc file: id, level, tile in its square, type and rotation. */
export interface MapLoc {
  id: number;
  level: number;
  x: number;
  y: number;
  type: number;
  rotation: number;
}

export function decodeLocFile(data: Int8Array): MapLoc[] {
  const out: MapLoc[] = [];
  const b = new ByteBuffer(data);
  let id = -1;
  let d: number;
  while (b.remaining > 0 && (d = b.readSmart3()) !== 0) {
    id += d;
    let pos = 0;
    let pd: number;
    while ((pd = b.readUnsignedSmart()) !== 0) {
      pos += pd - 1;
      const attrs = b.readUnsignedByte();
      out.push({ id, level: (pos >> 12) & 3, x: (pos >> 6) & 63, y: pos & 63, type: attrs >> 2, rotation: attrs & 3 });
    }
  }
  return out;
}

export function encodeLocFile(locs: readonly MapLoc[]): Int8Array {
  const pos = (l: MapLoc) => (l.level << 12) | (l.x << 6) | l.y;
  const sorted = [...locs].sort((a, b) => a.id - b.id || pos(a) - pos(b));
  const w = new Bytes();
  let id = -1;
  for (let i = 0; i < sorted.length; ) {
    const cur = sorted[i].id;
    w.smart3(cur - id);
    id = cur;
    let p = 0;
    for (; i < sorted.length && sorted[i].id === cur; i++) {
      const l = sorted[i];
      w.smart(pos(l) - p + 1);
      p = pos(l);
      w.u8((l.type << 2) | (l.rotation & 3));
    }
    w.smart(0);
  }
  w.smart(0);
  return w.done();
}

/** What building an instance's files reads: the template squares' own files and loc sizes. */
export interface InstanceSource {
  terrain(mx: number, my: number): Int8Array | undefined;
  locs(mx: number, my: number): Int8Array | undefined;
  /** A loc's width and length (its config's sizeX, sizeY), unrotated. */
  locSize(id: number): [number, number];
  newFormat: boolean;
}

/**
 * The instance's map files at its own coordinates, built on demand from the template squares'. Squares
 * the instance doesn't reach answer undefined.
 */
export class InstanceFiles {
  private terrains = new Map<number, Int8Array | undefined>();
  /** The template squares' own terrain files, read once (each read unpacks the file again). */
  private srcTerrains = new Map<number, Int8Array | undefined>();
  private offsets = new Map<number, Int32Array | null>();
  private locFiles: Map<number, Int8Array> | null = null;
  private srcLocs = new Map<number, Map<number, MapLoc[]> | null>();

  constructor(
    readonly t: InstanceTemplate,
    readonly src: InstanceSource,
  ) {}

  covers(mx: number, my: number): boolean {
    return coversSquare(this.t, mx, my);
  }

  private srcTerrain(mx: number, my: number): Int8Array | undefined {
    const k = (mx << 8) | my;
    if (!this.srcTerrains.has(k)) this.srcTerrains.set(k, this.src.terrain(mx, my));
    return this.srcTerrains.get(k);
  }

  private tileOffsets(mx: number, my: number): Int32Array | null {
    const k = (mx << 8) | my;
    if (!this.offsets.has(k)) {
      const d = this.srcTerrain(mx, my);
      this.offsets.set(k, d ? terrainTileOffsets(d, this.src.newFormat) : null);
    }
    return this.offsets.get(k)!;
  }

  terrain(mx: number, my: number): Int8Array | undefined {
    if (!this.covers(mx, my)) return undefined;
    const k = (mx << 8) | my;
    if (!this.terrains.has(k)) this.terrains.set(k, this.buildTerrain(mx, my));
    return this.terrains.get(k);
  }

  private buildTerrain(mx: number, my: number): Int8Array {
    const { t, src } = this;
    const wide = src.newFormat;
    const w = new Bytes();
    for (let level = 0; level < PLANES; level++)
      for (let x = 0; x < SQUARE; x++)
        for (let y = 0; y < SQUARE; y++) {
          const sx = mx * SQUARE + x - t.baseX;
          const sy = my * SQUARE + y - t.baseY;
          const c = sx >= 0 && sy >= 0 && sx < INSTANCE_TILES && sy < INSTANCE_TILES ? chunkAt(t, level, sx >> 3, sy >> 3) : null;
          if (!c || !this.copyTile(w, c, level, sx, sy, wide)) {
            // Nothing there: height 0 on every plane, as the client leaves an empty instance chunk
            // (SceneBuilder loadEmptyInstanceChunk), so a plane copied above reads 0 under it (a level
            // above the one below made Sotetseg's maze, alone on plane 3, sit 720 units too deep).
            w.op(1, wide);
            w.u8(0);
          }
        }
    return w.done();
  }

  /** Writes the template tile that lands on scene tile (sx, sy); false when its square isn't there. */
  private copyTile(w: Bytes, c: TemplateChunk, level: number, sx: number, sy: number, wide: boolean): boolean {
    // The inverse turn: which tile of the template chunk lands on (sx & 7, sy & 7).
    const [tx, ty] = rotateTile(sx & 7, sy & 7, 4 - c.rotation);
    const wx = c.chunkX * 8 + tx;
    const wy = c.chunkY * 8 + ty;
    const offs = this.tileOffsets(wx >> 6, wy >> 6);
    const data = this.srcTerrain(wx >> 6, wy >> 6);
    if (!offs || !data) return false;
    const i = ((c.plane * SQUARE + (wx & 63)) * SQUARE + (wy & 63)) * 2;
    const b = new ByteBuffer(data);
    b.offset = offs[i];
    const end = offs[i + 1];
    const read = () => (wide ? b.readUnsignedShort() : b.readUnsignedByte());
    while (b.offset < end) {
      const v = read();
      if (v === 0) {
        // Auto height: the client takes its noise from the tile's place in the scene, not the world.
        if (level === 0) {
          w.op(1, wide);
          w.u8(generateHeight(sx + 932731, sy + 556238));
        } else w.op(0, wide);
        return true;
      }
      if (v === 1) {
        w.op(1, wide);
        w.u8(b.readUnsignedByte());
        return true;
      }
      if (v <= 49) {
        // An overlay: its shape stays, its rotation turns with the chunk.
        w.op(v - ((v - 2) & 3) + ((v - 2 + c.rotation) & 3), wide);
        w.op(read(), wide);
      } else w.op(v, wide);
    }
    // A record cut short: end it as flat ground.
    if (level === 0) {
      w.op(1, wide);
      w.u8(0);
    } else w.op(0, wide);
    return true;
  }

  /** The template square's locs, by level and chunk (level * 64 + chunk x in square * 8 + chunk y in square). */
  private locsOf(mx: number, my: number): Map<number, MapLoc[]> | null {
    const k = (mx << 8) | my;
    if (!this.srcLocs.has(k)) {
      const d = this.src.locs(mx, my);
      let m: Map<number, MapLoc[]> | null = null;
      if (d) {
        m = new Map();
        for (const l of decodeLocFile(d)) {
          const ck = l.level * 64 + (l.x >> 3) * 8 + (l.y >> 3);
          let list = m.get(ck);
          if (!list) m.set(ck, (list = []));
          list.push(l);
        }
      }
      this.srcLocs.set(k, m);
    }
    return this.srcLocs.get(k)!;
  }

  locs(mx: number, my: number): Int8Array | undefined {
    if (!this.covers(mx, my)) return undefined;
    if (!this.locFiles) this.locFiles = this.buildLocs();
    return this.locFiles.get((mx << 8) | my);
  }

  private buildLocs(): Map<number, Int8Array> {
    const { t } = this;
    const bySquare = new Map<number, MapLoc[]>();
    for (let level = 0; level < PLANES; level++)
      for (let cx = 0; cx < INSTANCE_CHUNKS; cx++)
        for (let cy = 0; cy < INSTANCE_CHUNKS; cy++) {
          const c = chunkAt(t, level, cx, cy);
          if (!c) continue;
          const src = this.locsOf(c.chunkX >> 3, c.chunkY >> 3);
          for (const l of src?.get(c.plane * 64 + (c.chunkX & 7) * 8 + (c.chunkY & 7)) ?? []) {
            const [sizeX, sizeY] = this.src.locSize(l.id);
            const [dx, dy] = rotateLoc(l.x & 7, l.y & 7, c.rotation, sizeX, sizeY, l.rotation);
            const sx = cx * 8 + dx;
            const sy = cy * 8 + dy;
            // The client keeps locs off the scene's outer ring.
            if (sx <= 0 || sy <= 0 || sx >= INSTANCE_TILES - 1 || sy >= INSTANCE_TILES - 1) continue;
            const wx = t.baseX + sx;
            const wy = t.baseY + sy;
            const k = ((wx >> 6) << 8) | (wy >> 6);
            let list = bySquare.get(k);
            if (!list) bySquare.set(k, (list = []));
            list.push({ id: l.id, level, x: wx & 63, y: wy & 63, type: l.type, rotation: (l.rotation + c.rotation) & 3 });
          }
        }
    const out = new Map<number, Int8Array>();
    for (const [k, list] of bySquare) out.set(k, encodeLocFile(list));
    return out;
  }
}
