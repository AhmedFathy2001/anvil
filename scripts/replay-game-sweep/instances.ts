/**
 * Instance templates (check 2): every 8x8 chunk of the game's map built as a template chunk through the
 * replay's own path (ReplayCache.setInstance -> InstanceFiles -> the map loader / SceneBuilder), compared
 * with the client's rules derived on their own (common.ts).
 *
 *   --mode files   every chunk of every map square (all 4 planes with content), each turned 0..3 and
 *                  copied to a plane (all 4 for the known instance squares, one per turn elsewhere),
 *                  packed 169 to a plane into templates; the instance's map files decoded and compared
 *                  tile by tile and loc by loc with the source chunk turned by the client's rules.
 *   --mode scene   whole 13x13-chunk areas copied as an instance turned 0..3 (planes as they are), built
 *                  as the viewer builds a replay's map (sceneBoundsFor(instanceArea), buildSceneGeometry)
 *                  and compared with the world scene of the area turned: tiles, heights, tile models and
 *                  every wall, decoration and loc (id, type, rotation, position, model size).
 *   --mode edges   heights where a template's chunks meet chunks it leaves empty, against the client's
 *                  empty-chunk rule (zero, then the west column and south row copied from the neighbours).
 *
 * Options: --shard i/n, --squares known|all (scene mode, default known), --templates <file> (edges: a
 * JSON array of `it` values, or a replay-compare chunks.json), --only p,X,Y,r,d (files mode: one chunk,
 * dumped), --area AX,AY (scene mode: one area).
 */
import { readFileSync } from 'node:fs';

import { INSTANCE_CHUNKS, INSTANCE_TILES, parseInstance, type InstanceTemplate } from '../../src/lib/replay3d/instance.ts';
import { instanceArea, sceneBoundsFor } from '../../src/lib/replay3d/planner.ts';
import { getIdFromTag } from '../../src/lib/replay3d/rs/scene/entity/EntityTag.ts';
import { LocEntity } from '../../src/lib/replay3d/rs/scene/entity/LocEntity.ts';
import { Model } from '../../src/lib/replay3d/rs/model/Model.ts';
import type { Scene } from '../../src/lib/replay3d/rs/scene/Scene.ts';
import { buildSceneGeometry } from '../../src/lib/replay3d/three/sceneMesh.ts';
import {
  autoHeight,
  decodeLocs,
  decodeTerrain,
  errClass,
  Findings,
  KNOWN_INSTANCE_SQUARES,
  mapSquares,
  openCache,
  opt,
  pack,
  PLANES,
  shardOf,
  SQ,
  tIdx,
  turnLoc,
  turnOverlayRot,
  turnRect,
  turnTile,
  type LocRec,
  type TerrainRecords,
} from './common.ts';

const argv = process.argv.slice(2);
const mode = opt(argv, '--mode') ?? 'files';
const shard = shardOf(argv);
const cache = openCache();
const WIDE = cache.sceneBuilder.newTerrainFormat;
/** Where test templates are put: map squares (100..101, 100..101), which hold no map of their own. */
const BASE = 6400;

// ── source squares, decoded once per process ────────────────────────────────────────────────────

const recCache = new Map<number, TerrainRecords | null>();
const locCache = new Map<number, Map<number, LocRec[]> | null>();

function records(mx: number, my: number): TerrainRecords | null {
  const k = (mx << 8) | my;
  if (!recCache.has(k)) {
    if (recCache.size > 64) recCache.delete(recCache.keys().next().value!);
    const d = cache.mapFiles.getTerrainData(mx, my);
    recCache.set(k, d ? decodeTerrain(d, WIDE) : null);
  }
  return recCache.get(k)!;
}

/** A square's locs by level and chunk: level * 64 + (x >> 3) * 8 + (y >> 3). */
function locsByChunk(mx: number, my: number): Map<number, LocRec[]> | null {
  const k = (mx << 8) | my;
  if (!locCache.has(k)) {
    if (locCache.size > 64) locCache.delete(locCache.keys().next().value!);
    const d = cache.mapFiles.getLocData(mx, my, new Map());
    let m: Map<number, LocRec[]> | null = null;
    if (d) {
      m = new Map();
      for (const l of decodeLocs(d)) {
        const ck = l.level * 64 + (l.x >> 3) * 8 + (l.y >> 3);
        const list = m.get(ck) ?? [];
        list.push(l);
        m.set(ck, list);
      }
    }
    locCache.set(k, m);
  }
  return locCache.get(k)!;
}

const sizeOf = (id: number): [number, number] => {
  const l = cache.locTypes.load(id);
  return [l.sizeX, l.sizeY];
};

/** Whether a source chunk-plane holds anything to copy (floor, settings, a set height or a loc). */
function chunkHasContent(mx: number, my: number, p: number, ci: number, cj: number): boolean {
  const r = records(mx, my);
  if (!r) return false;
  for (let x = 0; x < 8; x++)
    for (let y = 0; y < 8; y++) {
      const i = tIdx(p, ci * 8 + x, cj * 8 + y);
      if (r.ul[i] || r.ov[i] || r.flags[i] || (r.hk[i] && r.h[i])) return true;
    }
  return (locsByChunk(mx, my)?.get(p * 64 + ci * 8 + cj)?.length ?? 0) > 0;
}

// ── files mode ───────────────────────────────────────────────────────────────────────────────────

interface Slot {
  /** Source plane and world chunk. */
  p: number;
  X: number;
  Y: number;
  r: number;
  /** Instance plane and chunk. */
  d: number;
  i: number;
  j: number;
}

const slotName = (s: Pick<Slot, 'p' | 'X' | 'Y' | 'r' | 'd'>) => `p${s.p} chunk ${s.X},${s.Y} (world ${s.X * 8},${s.Y * 8}) r${s.r} -> plane ${s.d}`;
const planeKind = (p: number, d: number) => `${p === 0 ? 'p0' : 'p1-3'}->${d === 0 ? 'd0' : 'd1-3'}`;

function makeTemplate(slots: Slot[]): InstanceTemplate {
  const planes = Array.from({ length: PLANES }, () => new Array<number>(INSTANCE_CHUNKS * INSTANCE_CHUNKS).fill(-1));
  for (const s of slots) planes[s.d][s.i * INSTANCE_CHUNKS + s.j] = pack(s.p, s.X, s.Y, s.r);
  const t = parseInstance([BASE, BASE, planes]);
  if (!t) throw new Error('empty template');
  return t;
}

/** The instance's own map files as the replay reads them, decoded: records and locs by scene tile. */
function instanceFiles(t: InstanceTemplate) {
  cache.setInstance(t);
  const sqs: [number, number][] = [];
  for (let mx = BASE >> 6; mx <= (BASE + INSTANCE_TILES - 1) >> 6; mx++) for (let my = BASE >> 6; my <= (BASE + INSTANCE_TILES - 1) >> 6; my++) sqs.push([mx, my]);
  const rec = new Map<number, TerrainRecords>();
  const locs = new Map<string, number>();
  const locList: (LocRec & { sx: number; sy: number })[] = [];
  for (const [mx, my] of sqs) {
    const td = cache.mapFiles.getTerrainData(mx, my);
    if (td) rec.set((mx << 8) | my, decodeTerrain(td, WIDE));
    const ld = cache.mapFiles.getLocData(mx, my, new Map());
    if (ld)
      for (const l of decodeLocs(ld)) {
        const sx = mx * SQ + l.x - BASE;
        const sy = my * SQ + l.y - BASE;
        const k = `${l.level},${sx},${sy},${l.id},${l.type},${l.rot}`;
        locs.set(k, (locs.get(k) ?? 0) + 1);
        locList.push({ ...l, sx, sy });
      }
  }
  cache.setInstance(null);
  const at = (level: number, sx: number, sy: number) => {
    const wx = BASE + sx;
    const wy = BASE + sy;
    const r = rec.get(((wx >> 6) << 8) | (wy >> 6));
    return r ? { r, i: tIdx(level, wx & 63, wy & 63) } : null;
  };
  return { at, locs, locList };
}

function compareTemplate(f: Findings, slots: Slot[], dump = false): void {
  const t = makeTemplate(slots);
  let got: ReturnType<typeof instanceFiles>;
  try {
    got = instanceFiles(t);
  } catch (e) {
    f.add(errClass('instance files', e), slots.map(slotName).slice(0, 3).join('; '));
    return;
  }
  const expectedLocs = new Map<string, { n: number; s: Slot }>();
  for (const s of slots) {
    const src = records(s.X >> 3, s.Y >> 3);
    if (!src) continue;
    const ci = s.X & 7;
    const cj = s.Y & 7;
    const pk = planeKind(s.p, s.d);
    for (let x = 0; x < 8; x++)
      for (let y = 0; y < 8; y++) {
        f.total('tiles compared');
        const si = tIdx(s.p, ci * 8 + x, cj * 8 + y);
        const [tx, ty] = turnTile(x, y, s.r);
        const sx = s.i * 8 + tx;
        const sy = s.j * 8 + ty;
        const a = got.at(s.d, sx, sy);
        const id = `${slotName(s)} tile ${x},${y}`;
        if (!a) {
          f.add('files: instance square has no terrain file', id, '', slotName(s));
          continue;
        }
        const { r, i } = a;
        const diff = (what: string, want: number | string, have: number | string) => {
          f.add(`files: ${what} differs (r${s.r}, ${pk})`, id, `want ${want} have ${have} (lands on instance tile ${sx},${sy})`, slotName(s));
          if (dump) console.log(`  ${what} @ ${x},${y} -> ${sx},${sy}: want ${want} have ${have}`);
        };
        if (src.ul[si] !== r.ul[i]) diff('underlay', src.ul[si], r.ul[i]);
        if (src.flags[si] !== r.flags[i]) diff('tile settings', src.flags[si], r.flags[i]);
        if (src.ov[si] !== r.ov[i]) diff('overlay id', src.ov[si], r.ov[i]);
        else if (src.ov[si]) {
          if (src.shape[si] !== r.shape[i]) diff('overlay shape', src.shape[si], r.shape[i]);
          if (turnOverlayRot(src.rot[si], s.r) !== r.rot[i]) diff('overlay rotation', turnOverlayRot(src.rot[si], s.r), r.rot[i]);
        }
        // Heights as the client reads them: an auto tile on level 0 takes the scene position's noise.
        const wantKind = src.hk[si] || s.d === 0 ? 1 : 0;
        const wantH = src.hk[si] ? src.h[si] : s.d === 0 ? autoHeight(sx, sy) : 0;
        if (wantKind !== r.hk[i]) diff('height kind (auto/set)', wantKind ? 'set' : 'auto', r.hk[i] ? 'set' : 'auto');
        else if (wantKind && wantH !== r.h[i]) diff('height', wantH, r.h[i]);
      }
    for (const l of locsByChunk(s.X >> 3, s.Y >> 3)?.get(s.p * 64 + ci * 8 + cj) ?? []) {
      f.total('locs compared');
      const [w, len] = sizeOf(l.id);
      const [dx, dy] = turnLoc(l.x & 7, l.y & 7, w, len, l.rot, s.r);
      const sx = s.i * 8 + dx;
      const sy = s.j * 8 + dy;
      if (sx <= 0 || sy <= 0 || sx >= INSTANCE_TILES - 1 || sy >= INSTANCE_TILES - 1) continue;
      const k = `${s.d},${sx},${sy},${l.id},${l.type},${(l.rot + s.r) & 3}`;
      const e = expectedLocs.get(k);
      if (e) e.n++;
      else expectedLocs.set(k, { n: 1, s });
    }
  }
  const extra = new Map(got.locs);
  for (const [k, e] of expectedLocs) {
    const have = got.locs.get(k) ?? 0;
    extra.set(k, (extra.get(k) ?? 0) - e.n);
    if (have >= e.n) continue;
    const [d, sx, sy, id, type, rot] = k.split(',').map(Number);
    // Name it by what the instance has instead: the same loc elsewhere in the chunk, or turned otherwise.
    const near = got.locList.filter((g) => g.id === id && g.type === type && g.level === d && Math.abs(g.sx - sx) <= 8 && Math.abs(g.sy - sy) <= 8);
    const sameTile = near.find((g) => g.sx === sx && g.sy === sy);
    const cls = sameTile ? 'loc turned wrong' : near.length ? 'loc misplaced' : 'loc missing';
    const det = sameTile ? `rot want ${rot} have ${sameTile.rot}` : near.length ? `at ${sx},${sy} want; have ${near.map((g) => `${g.sx},${g.sy} r${g.rot}`).join(' ')}` : `want at ${sx},${sy} rot ${rot}`;
    const [w, len] = sizeOf(id);
    f.add(`files: ${cls} (r${e.s.r}, type ${type}${w * len > 1 ? ', multi-tile' : ''})`, `${slotName(e.s)} loc ${id}`, det, slotName(e.s));
    if (dump) console.log(`  loc ${id} type ${type}: ${cls}: ${det}`);
  }
  for (const [k, n] of extra) {
    if (n <= 0) continue;
    const [d, sx, sy, id, type] = k.split(',').map(Number);
    const s = slots.find((q) => q.d === d && q.i === sx >> 3 && q.j === sy >> 3);
    f.add(`files: loc the client would not place (type ${type})`, `${s ? slotName(s) : `instance ${d},${sx},${sy}`} loc ${id}`, k, s ? slotName(s) : k);
  }
}

function runFiles(): Findings {
  const f = new Findings('instances-files');
  const only = opt(argv, '--only');
  if (only) {
    const [p, X, Y, r, d] = only.split(',').map(Number);
    console.log(`one chunk: ${slotName({ p, X, Y, r, d })}`);
    compareTemplate(f, [{ p, X, Y, r, d, i: 6, j: 6 }], true);
    return f;
  }
  const tfile = opt(argv, '--templates');
  if (tfile) {
    // Recorded templates as they are: every chunk where the recording had it.
    loadTemplates(tfile).forEach((t, n) => {
      const slots: Slot[] = [];
      for (let d = 0; d < PLANES; d++)
        for (let k = 0; k < 169; k++) {
          const c = t.chunks[d][k];
          if (c === -1) continue;
          slots.push({ p: (c >> 24) & 3, X: (c >> 14) & 0x3ff, Y: (c >> 3) & 0x7ff, r: (c >> 1) & 3, d, i: Math.floor(k / 13), j: k % 13 });
        }
      const before = [...f.counts.values()].reduce((a, b) => a + b, 0);
      compareTemplate(f, slots);
      f.total('templates');
      console.error(`template ${n} (${t.baseX},${t.baseY}): ${slots.length} chunks, ${[...f.counts.values()].reduce((a, b) => a + b, 0) - before} findings`);
    });
    return f;
  }
  const known = new Set(Object.values(KNOWN_INSTANCE_SQUARES).flat().map(([x, y]) => (x << 8) | y));
  const squares = mapSquares(cache).filter((_, k) => k % shard.n === shard.i);
  const bins: Slot[][] = [[], [], [], []];
  const flush = (all: boolean) => {
    while (bins.some((b) => b.length >= 169) || (all && bins.some((b) => b.length))) {
      const slots: Slot[] = [];
      for (let d = 0; d < PLANES; d++) {
        const take = bins[d].splice(0, 169);
        take.forEach((s, n) => {
          s.i = Math.floor(n / INSTANCE_CHUNKS);
          s.j = n % INSTANCE_CHUNKS;
          slots.push(s);
        });
      }
      compareTemplate(f, slots);
      f.total('templates');
    }
  };
  let done = 0;
  for (const [mx, my] of squares) {
    if (!records(mx, my)) continue;
    const full = known.has((mx << 8) | my);
    for (let p = 0; p < PLANES; p++)
      for (let ci = 0; ci < 8; ci++)
        for (let cj = 0; cj < 8; cj++) {
          if (!chunkHasContent(mx, my, p, ci, cj)) continue;
          f.total('source chunks');
          const X = mx * 8 + ci;
          const Y = my * 8 + cj;
          for (let r = 0; r < 4; r++) {
            const ds = full ? [0, 1, 2, 3] : [(p + r + ((X * 7 + Y * 13) >> 1)) & 3];
            for (const d of ds) bins[d].push({ p, X, Y, r, d, i: 0, j: 0 });
          }
        }
    flush(false);
    if (++done % 50 === 0) console.error(`[files ${shard.i}/${shard.n}] ${done}/${squares.length} squares`);
  }
  flush(true);
  return f;
}

// ── scene mode ───────────────────────────────────────────────────────────────────────────────────

interface LocEntry {
  key: string;
  verts: number;
  /** Footprint in scene tiles, for leaving out locs the area's edge cuts. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Every wall, decoration and loc of a scene, with positions turned by `turn` (fine units in, out). */
function sceneLocs(scene: Scene, turn: (fx: number, fy: number) => [number, number], rot: number, offFine: [number, number]): LocEntry[] {
  const out: LocEntry[] = [];
  const add = (kind: string, tag: bigint | number, flags: number, fx: number, fy: number, level: number, ent: unknown, extra = '', fp?: [number, number, number, number]) => {
    const [x, y] = turn(fx - offFine[0], fy - offFine[1]);
    const type = flags & 63;
    const r = ((flags >> 6) + rot) & 3;
    const verts = ent instanceof Model ? ent.verticesCount : ent instanceof LocEntity ? -1 : ent ? -2 : 0;
    const tx = Math.floor(x / 128);
    const ty = Math.floor(y / 128);
    const [x0, y0, x1, y1] = fp ?? [tx, ty, tx, ty];
    out.push({ key: `${kind}|${getIdFromTag(tag as never)}|${type}|${r}|${level}|${x}|${y}${extra}`, verts, x0, y0, x1, y1 });
  };
  for (let level = 0; level < scene.levels; level++)
    for (let tx = 0; tx < scene.sizeX; tx++)
      for (let ty = 0; ty < scene.sizeY; ty++) {
        const tile = scene.tiles[level][tx][ty];
        if (!tile) continue;
        const fd = tile.floorDecoration;
        if (fd) add('floor', fd.tag, fd.flags, fd.x, fd.y, level, fd.entity);
        const w = tile.wall;
        if (w) {
          if (w.entity0) add('wall0', w.tag, w.flags, w.x, w.y, level, w.entity0);
          if (w.entity1) add('wall1', w.tag, w.flags, w.x, w.y, level, w.entity1);
        }
        const wd = tile.wallDecoration;
        if (wd) {
          const [ox, oy] = turn(wd.offsetX, wd.offsetY);
          const [zx, zy] = turn(0, 0);
          add('walldeco', wd.tag, wd.flags, wd.x, wd.y, level, wd.entity0, `|off ${ox - zx},${oy - zy}`);
          if (wd.entity1) add('walldeco1', wd.tag, wd.flags, wd.x, wd.y, level, wd.entity1);
        }
        for (const l of tile.locs) {
          if (l.startX !== tx || l.startY !== ty) continue;
          // Footprint corners turned with the scene (tile units).
          const a = turn(l.startX * 128 - offFine[0], l.startY * 128 - offFine[1]);
          const b = turn((l.endX + 1) * 128 - offFine[0], (l.endY + 1) * 128 - offFine[1]);
          const fp: [number, number, number, number] = [Math.min(a[0], b[0]) / 128, Math.min(a[1], b[1]) / 128, Math.max(a[0], b[0]) / 128 - 1, Math.max(a[1], b[1]) / 128 - 1];
          add('loc', l.tag, l.flags, l.x, l.y, level, l.entity, '', fp);
        }
      }
  return out;
}

/** Instance chunk (i, j) of a whole area turned r: which area chunk lands there. */
function areaChunkMap(r: number): Int32Array {
  const m = new Int32Array(INSTANCE_CHUNKS * INSTANCE_CHUNKS);
  for (let a = 0; a < INSTANCE_CHUNKS; a++)
    for (let b = 0; b < INSTANCE_CHUNKS; b++) {
      const [i, j] = turnRect(a, b, 1, 1, r, INSTANCE_CHUNKS);
      m[i * INSTANCE_CHUNKS + j] = a * INSTANCE_CHUNKS + b;
    }
  return m;
}

function sceneArea(f: Findings, AX: number, AY: number): void {
  const T = INSTANCE_TILES;
  const M = 8;
  const area = `area ${AX},${AY}`;
  // The world scene of the area (the ordinary map path).
  cache.setInstance(null);
  let world: Scene;
  try {
    // With a margin: a scene's outermost tiles get no tile model, which the instance's (wider) scene does.
    world = cache.sceneBuilder.buildScene(AX - M, AY - M, T + 2 * M, T + 2 * M, true);
  } catch (e) {
    f.add(errClass('world scene', e), area);
    return;
  }
  // Which level-0 tiles have auto heights (their noise is the scene position's in an instance).
  const auto = new Uint8Array(T * T);
  for (let x = 0; x < T; x++)
    for (let y = 0; y < T; y++) {
      const wx = AX + x;
      const wy = AY + y;
      const r = records(wx >> 6, wy >> 6);
      auto[x * T + y] = !r || r.hk[tIdx(0, wx & 63, wy & 63)] === 0 ? 1 : 0;
    }
  const worldEmpty = (() => {
    for (let l = 0; l < PLANES; l++) for (let x = 0; x < T; x++) for (let y = 0; y < T; y++) if (world.tileUnderlays[l][x + M][y + M] || world.tileOverlays[l][x + M][y + M]) return false;
    return true;
  })();
  if (worldEmpty) {
    f.total('areas empty (skipped)');
    return;
  }
  for (let r = 0; r < 4; r++) {
    f.total('area turns built');
    const map = areaChunkMap(r);
    const planes = Array.from({ length: PLANES }, (_, d) =>
      Array.from(map, (src) => pack(d, (AX >> 3) + Math.floor(src / INSTANCE_CHUNKS), (AY >> 3) + (src % INSTANCE_CHUNKS), r)),
    );
    const t = parseInstance([BASE, BASE, planes])!;
    cache.setInstance(t);
    const bounds = sceneBoundsFor(instanceArea(t, { x: BASE + 52, y: BASE + 52, plane: 0, radius: 1 }));
    let inst: Scene;
    const id = `${area} r${r}`;
    try {
      const built = buildSceneGeometry(cache, bounds, 0, () => 0);
      inst = built.scene;
      let nan = 0;
      for (const ch of built.chunks)
        for (const g of [ch.opaque, ch.alpha, ch.decal, ch.decalAlpha]) {
          const a = g?.getAttribute('position')?.array as ArrayLike<number> | undefined;
          if (a) for (let k = 0; k < a.length; k++) if (!Number.isFinite(a[k])) nan++;
        }
      if (nan) f.add(`scene: non-finite vertex positions in the instance geometry`, id, `${nan}`);
    } catch (e) {
      f.add(errClass('instance scene', e), id);
      cache.setInstance(null);
      continue;
    }
    cache.setInstance(null);
    const ox = BASE - bounds.baseX;
    const oy = BASE - bounds.baseY;
    // Where a world tile of the area lands in the instance scene, and the source chunk that holds it.
    const land = (x: number, y: number): [number, number] => {
      const [a, b] = turnRect(x, y, 1, 1, r, T);
      return [a + ox, b + oy];
    };
    const who = (l: number, x: number, y: number) => `${id} world tile ${AX + x},${AY + y} plane ${l} (chunk ${(AX + x) >> 3},${(AY + y) >> 3})`;
    for (let l = 0; l < PLANES; l++)
      for (let x = 0; x < T; x++)
        for (let y = 0; y < T; y++) {
          const [ix, iy] = land(x, y);
          const thing = `${id} chunk ${(AX + x) >> 3},${(AY + y) >> 3} p${l}`;
          // A tile whose square has no map file: the world fills it by the empty-square rule, the instance
          // by flat ground (the same divergence as --mode edges), so it is named apart.
          const noFile = !records((AX + x) >> 6, (AY + y) >> 6);
          const d = (what: string, want: number | string, have: number | string) =>
            f.add(`scene: ${what} differs (r${r})${noFile ? ' [source square has no map file: empty-square fill]' : ''}`, who(l, x, y), `want ${want} have ${have}`, thing);
          if (world.tileUnderlays[l][x + M][y + M] !== inst.tileUnderlays[l][ix][iy]) d('underlay', world.tileUnderlays[l][x + M][y + M], inst.tileUnderlays[l][ix][iy]);
          const ov = world.tileOverlays[l][x + M][y + M];
          if (ov !== inst.tileOverlays[l][ix][iy]) d('overlay', ov, inst.tileOverlays[l][ix][iy]);
          else if (ov) {
            if (world.tileShapes[l][x + M][y + M] !== inst.tileShapes[l][ix][iy]) d('overlay shape', world.tileShapes[l][x + M][y + M], inst.tileShapes[l][ix][iy]);
            if (((world.tileRotations[l][x + M][y + M] + r) & 3) !== inst.tileRotations[l][ix][iy]) d('overlay rotation', (world.tileRotations[l][x + M][y + M] + r) & 3, inst.tileRotations[l][ix][iy]);
          }
          if (world.tileRenderFlags[l][x + M][y + M] !== inst.tileRenderFlags[l][ix][iy]) d('tile settings', world.tileRenderFlags[l][x + M][y + M], inst.tileRenderFlags[l][ix][iy]);
          const wh = world.tileHeights[l][x + M][y + M];
          const ih = inst.tileHeights[l][ix][iy];
          if (!Number.isFinite(ih)) d('height (non-finite)', wh, ih);
          else if (l === 0) {
            if (!auto[x * T + y] && wh !== ih) d('height (set)', wh, ih);
          } else if (wh - world.tileHeights[0][x + M][y + M] !== ih - inst.tileHeights[0][ix][iy]) d('height above level 0', wh - world.tileHeights[0][x + M][y + M], ih - inst.tileHeights[0][ix][iy]);
          const wt = world.tiles[l][x + M][y + M];
          const it = inst.tiles[l][ix][iy];
          if (!!wt?.tileModel !== !!it?.tileModel) d('tile model present', String(!!wt?.tileModel), String(!!it?.tileModel));
        }
    // Locs: the world's turned about the area's centre, against the instance's.
    const turn = (fx: number, fy: number): [number, number] => {
      let x = fx;
      let y = fy;
      for (let k = 0; k < r; k++) [x, y] = [y, T * 128 - x];
      return [x, y];
    };
    const inside = (e: LocEntry) => e.x0 >= 1 && e.y0 >= 1 && e.x1 <= T - 2 && e.y1 <= T - 2;
    const want = sceneLocs(world, turn, r, [M * 128, M * 128]).filter(inside);
    const have = sceneLocs(inst, (fx, fy) => [fx, fy], 0, [ox * 128, oy * 128]).filter(inside);
    const haveBy = new Map<string, LocEntry[]>();
    for (const e of have) haveBy.set(e.key, [...(haveBy.get(e.key) ?? []), e]);
    f.total('scene locs compared', want.length);
    for (const e of want) {
      const list = haveBy.get(e.key);
      const [kind, lid, type, , level, x, y] = e.key.split('|');
      const ix = Math.floor(Number(x) / 128);
      const iy = Math.floor(Number(y) / 128);
      // Back to the world tile for the report.
      let wx = Number(x);
      let wy = Number(y);
      for (let k = 0; k < (4 - r) % 4; k++) [wx, wy] = [wy, T * 128 - wx];
      const at = `${id} ${kind} ${lid} type ${type} at world tile ${AX + Math.floor(wx / 128)},${AY + Math.floor(wy / 128)} plane ${level}`;
      const thing = `${id} chunk ${(AX + Math.floor(wx / 128)) >> 3},${(AY + Math.floor(wy / 128)) >> 3}`;
      if (!list?.length) {
        const sameId = have.filter((h) => h.key.split('|')[1] === lid && h.key.split('|')[0] === kind && Math.abs(h.x0 - ix) <= 3 && Math.abs(h.y0 - iy) <= 3);
        f.add(`scene: ${kind} ${sameId.length ? 'misplaced or turned wrong' : 'missing'} in the instance (r${r})${quirk(kind, Number(lid))}`, at, sameId.length ? `want ${e.key}; have ${sameId.map((h) => h.key).join(' ; ')}` : `want ${e.key}`, thing);
        continue;
      }
      const h = list.shift()!;
      if (h.verts !== e.verts) f.add(`scene: ${kind} model differs (vertex count) (r${r})`, at, `world ${e.verts} instance ${h.verts}`, thing);
    }
    for (const [k, list] of haveBy)
      for (const e of list) {
        const [kind, lid, type] = k.split('|');
        f.add(`scene: ${kind} in the instance the turned world doesn't have (r${r})${quirk(kind, Number(lid))}`, `${id} ${kind} ${lid} type ${type} at instance tile ${e.x0 - ox},${e.y0 - oy}`, k, `${id} ${kind}`);
      }
  }
}

/**
 * The client turns every loc by its config's size, whatever its shape; a wall, wall decoration or floor
 * decoration whose config is bigger than a tile is drawn on one tile but moved as if it were big, so the
 * turned instance doesn't match the turned world there. --mode files checks that rule; here it's named.
 */
function quirk(kind: string, id: number): string {
  if (kind === 'loc') return '';
  const [w, l] = sizeOf(id);
  return w * l > 1 ? ' [config bigger than a tile on a 1-tile shape: the client moves it the same way]' : '';
}

function runScene(): Findings {
  const f = new Findings('instances-scene');
  const one = opt(argv, '--area');
  if (one) {
    const [ax, ay] = one.split(',').map(Number);
    sceneArea(f, ax, ay);
    return f;
  }
  const which = opt(argv, '--squares') ?? 'known';
  const sq = which === 'all' ? mapSquares(cache) : [...new Map(Object.values(KNOWN_INSTANCE_SQUARES).flat().map((s) => [(s[0] << 8) | s[1], s])).values()];
  // One area per map square, from its south-west corner (the 104-tile area reaches into the next square).
  const every = Number(opt(argv, '--every') ?? 1);
  const list = sq.filter(([mx, my]) => records(mx, my)).filter((_, k) => k % every === 0).filter((_, k) => k % shard.n === shard.i);
  let n = 0;
  for (const [mx, my] of list) {
    sceneArea(f, mx * SQ, my * SQ);
    if (++n % 10 === 0) console.error(`[scene ${shard.i}/${shard.n}] ${n}/${list.length} areas`);
  }
  return f;
}

// ── edges mode ───────────────────────────────────────────────────────────────────────────────────

function loadTemplates(file: string): InstanceTemplate[] {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const out = new Map<string, InstanceTemplate>();
  const visit = (v: unknown) => {
    const t = parseInstance(v);
    if (t) out.set(t.key, t);
  };
  if (Array.isArray(raw) && raw.length && raw[0] && typeof raw[0] === 'object' && 'frames' in raw[0]) {
    for (const ch of raw as { frames: unknown[][] }[]) for (const fr of ch.frames) if (fr[5] && typeof fr[5] === 'object' && 'it' in (fr[5] as object)) visit((fr[5] as { it: unknown }).it);
  } else for (const v of raw as unknown[]) visit(v);
  return [...out.values()];
}

/** Templates to try when none are given: each known instance square's middle 3x3 chunks alone on plane 0 and 1. */
function syntheticTemplates(): InstanceTemplate[] {
  const out: InstanceTemplate[] = [];
  for (const [name, sqs] of Object.entries(KNOWN_INSTANCE_SQUARES))
    for (const [mx, my] of sqs.slice(0, 4)) {
      if (!records(mx, my)) continue;
      for (const d of [0, 1]) {
        const planes = Array.from({ length: PLANES }, () => new Array<number>(169).fill(-1));
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) planes[d][(5 + a) * 13 + 5 + b] = pack(0, mx * 8 + 3 + a, my * 8 + 3 + b, 0);
        const t = parseInstance([BASE, BASE, planes]);
        if (t) out.push(Object.assign(t, { key: `${name} ${mx},${my} d${d}` }));
      }
    }
  return out;
}

function runEdges(): Findings {
  const f = new Findings('instances-edges');
  const file = opt(argv, '--templates');
  const templates = file ? loadTemplates(file) : syntheticTemplates();
  for (const t of templates.filter((_, k) => k % shard.n === shard.i)) {
    f.total('templates');
    cache.setInstance(t);
    const bounds = sceneBoundsFor(instanceArea(t, { x: t.baseX + 52, y: t.baseY + 52, plane: 0, radius: 1 }));
    let scene: Scene;
    try {
      scene = cache.sceneBuilder.buildScene(bounds.baseX, bounds.baseY, bounds.sizeX, bounds.sizeY, true);
    } catch (e) {
      f.add(errClass('instance scene', e), t.key.slice(0, 40));
      continue;
    } finally {
      cache.setInstance(null);
    }
    const ox = t.baseX - bounds.baseX;
    const oy = t.baseY - bounds.baseY;
    const T = INSTANCE_TILES;
    // The client's heights: ours where a chunk is copied, then each empty chunk filled by its rule, in
    // its loop order (plane, chunk x, chunk y), so a chunk reads the ones before it as filled.
    const H = Array.from({ length: PLANES }, (_, l) => Array.from({ length: T }, (_, x) => Int32Array.from({ length: T }, (_, y) => scene.tileHeights[l][x + ox]?.[y + oy] ?? 0)));
    const empty = (l: number, i: number, j: number) => t.chunks[l][i * 13 + j] === -1;
    for (let l = 0; l < PLANES; l++)
      for (let i = 0; i < 13; i++)
        for (let j = 0; j < 13; j++) {
          if (!empty(l, i, j)) continue;
          const x0 = i * 8;
          const y0 = j * 8;
          // As SceneBuilder.loadEmptyTerrain has it for a square with no file (the client's routine,
          // which it runs for an 8x8 chunk a template leaves empty too).
          for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) H[l][x0 + a][y0 + b] = l === 0 ? 0 : H[l - 1][x0 + a][y0 + b] - 240;
          if (x0 > 0) for (let b = 1; b < 8; b++) H[l][x0][y0 + b] = H[l][x0 - 1][y0 + b];
          if (y0 > 0) for (let a = 1; a < 8; a++) H[l][x0 + a][y0] = H[l][x0 + a][y0 - 1];
          if (l !== 0) {
            const dif = (x: number, y: number) => H[l][x][y] !== H[l - 1][x][y];
            if (x0 > 0 && dif(x0 - 1, y0)) H[l][x0][y0] = H[l][x0 - 1][y0];
            else if (y0 <= 0 || !dif(x0, y0 - 1)) {
              if (x0 > 0 && y0 > 0 && dif(x0 - 1, y0 - 1)) H[l][x0][y0] = H[l][x0 - 1][y0 - 1];
            } else H[l][x0][y0] = H[l][x0][y0 - 1];
          } else if (x0 > 0 && H[l][x0 - 1][y0] !== 0) H[l][x0][y0] = H[l][x0 - 1][y0];
          else if (y0 > 0 && H[l][x0][y0 - 1] !== 0) H[l][x0][y0] = H[l][x0][y0 - 1];
          else if (x0 > 0 && y0 > 0 && H[l][x0 - 1][y0 - 1] !== 0) H[l][x0][y0] = H[l][x0 - 1][y0 - 1];
        }
    // The client's scene is the instance's 104 tiles and it never draws their outermost ring (the
    // tile models start one in); a viewer scene that reaches past the instance draws that ring, with
    // its outer corners on the flat fill beyond the instance.
    for (let l = 0; l < PLANES; l++)
      for (let x = 0; x < T; x++)
        for (let y = 0; y < T; y++) {
          if (x !== 0 && y !== 0 && x !== T - 1 && y !== T - 1) continue;
          const sx = x + ox;
          const sy = y + oy;
          if (sx < 0 || sy < 0 || sx >= scene.sizeX || sy >= scene.sizeY) continue;
          if (!scene.tiles[l][sx][sy]?.tileModel) continue;
          if (!scene.tileUnderlays[l][sx][sy] && !scene.tileOverlays[l][sx][sy]) continue;
          f.total('ring floor tiles drawn');
          const h = scene.tileHeights[l];
          const own = h[sx][sy];
          const steep = Math.max(Math.abs(h[sx + 1][sy] - own), Math.abs(h[sx][sy + 1] - own), Math.abs(h[sx + 1][sy + 1] - own));
          f.add(`edges: floor tile on the instance's outer ring drawn (the client draws none)${steep >= 240 ? ', a corner a level or more off' : ''}`, `${t.key.slice(0, 60)} instance tile ${x},${y} plane ${l}`, `steepest corner ${steep}`, `${t.key.slice(0, 60)} ${l}`);
        }
    // Only vertices a drawn tile uses: a copied chunk's floor tile whose east/north corners are in an empty chunk.
    for (let l = 0; l < PLANES; l++)
      for (let x = 0; x < T - 1; x++)
        for (let y = 0; y < T - 1; y++) {
          if (empty(l, x >> 3, y >> 3)) continue;
          if (x + ox < 0 || y + oy < 0 || x + ox >= scene.sizeX || y + oy >= scene.sizeY) continue;
          if (!scene.tileUnderlays[l][x + ox][y + oy] && !scene.tileOverlays[l][x + ox][y + oy]) continue;
          for (const [vx, vy] of [
            [x + 1, y],
            [x, y + 1],
            [x + 1, y + 1],
          ]) {
            if (!empty(l, vx >> 3, vy >> 3)) continue;
            f.total('edge vertices checked');
            const want = H[l][vx][vy];
            const have = scene.tileHeights[l][vx + ox]?.[vy + oy];
            if (have === undefined) continue;
            if (want !== have) {
              const delta = Math.abs(want - have);
              f.add(`edges: floor corner on an empty chunk at the wrong height (plane ${l === 0 ? '0' : '1-3'}, ${delta >= 240 ? '>= a level' : delta >= 64 ? '>= half a tile' : 'small'})`, `${t.key.slice(0, 60)} instance tile ${vx},${vy} plane ${l}`, `client ${want} ours ${have}`, `${t.key.slice(0, 60)} ${l},${x >> 3},${y >> 3}`);
            }
          }
        }
  }
  return f;
}

// ── main ─────────────────────────────────────────────────────────────────────────────────────────

const t0 = performance.now();
const f = mode === 'scene' ? runScene() : mode === 'edges' ? runEdges() : runFiles();
const name = `instances-${mode}${mode === 'scene' && (opt(argv, '--squares') ?? 'known') === 'all' ? '-all' : ''}${shard.n > 1 ? `-${shard.i}` : ''}${opt(argv, '--only') || opt(argv, '--area') ? '-one' : ''}`;
const file = f.write(name, { seconds: (performance.now() - t0) / 1000, argv });
console.error(`wrote ${file}: ${[...f.counts.values()].reduce((a, b) => a + b, 0)} findings in ${f.counts.size} classes; ${JSON.stringify(f.totals)}`);
export {};
