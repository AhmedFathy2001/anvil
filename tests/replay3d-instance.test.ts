// Run: npx tsx --test tests/replay3d-instance.test.ts. Instanced maps (raids, bosses, houses) built
// from their template chunks. The pure checks need nothing; the real-map ones read the split cache when
// it is on disk (OSRS_CACHE_DIR, else .osrs-cache) and skip otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { CONFIG, IDX, ReplayCache } from '../src/lib/replay3d/cache.ts';
import { OSRS_CACHE_ID } from '../src/lib/replay3d/cachePaths.ts';
import {
  INSTANCE_CHUNKS,
  InstanceFiles,
  chunkAt,
  decodeLocFile,
  encodeLocFile,
  instancesByTick,
  packChunk,
  parseInstance,
  rotateLoc,
  rotateTile,
  templateSquares,
  terrainTileOffsets,
  unpackChunk,
  type InstanceTemplate,
  type MapLoc,
} from '../src/lib/replay3d/instance.ts';
import { instanceArea, mapSquareGroup, replayNeedsAll, sceneAreas, sceneBoundsFor, sceneInstanceByTick, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { prefetchScene } from '../src/lib/replay3d/prefetch.ts';
import { LocLoadType } from '../src/lib/replay3d/rs/scene/SceneBuilder.ts';
import type { Scene } from '../src/lib/replay3d/rs/scene/Scene.ts';
import { generateHeight } from '../src/lib/replay3d/rs/util/HeightCalc.ts';

const N = INSTANCE_CHUNKS * INSTANCE_CHUNKS;

/** An `it` as the plugin sends it: every chunk of plane p from template chunk (x0 + cx, y0 + cy) of plane p. */
function rawInstance(baseX: number, baseY: number, x0: number, y0: number, rot: (cx: number, cy: number) => number, planes = 4): unknown {
  const out: number[][] = [];
  for (let p = 0; p < 4; p++) {
    const a = new Array<number>(N).fill(-1);
    if (p < planes) for (let cx = 0; cx < INSTANCE_CHUNKS; cx++) for (let cy = 0; cy < INSTANCE_CHUNKS; cy++) a[cx * INSTANCE_CHUNKS + cy] = packChunk({ plane: p, chunkX: x0 + cx, chunkY: y0 + cy, rotation: rot(cx, cy) });
    out.push(a);
  }
  return [baseX, baseY, out];
}

test('instance: RuneLite packing round-trips; empty and out-of-range chunks are none', () => {
  const c = { plane: 2, chunkX: 392 + 5, chunkY: 432 + 7, rotation: 3 };
  const packed = packChunk(c);
  assert.equal(packed, (2 << 24) | (397 << 14) | (439 << 3) | (3 << 1));
  assert.deepEqual(unpackChunk(packed), c);
  for (const bad of [-1, 1 << 26, 1.5, Number.NaN]) assert.equal(unpackChunk(bad), null);
});

test('instance: `it` is validated (base range, plane count, chunk ranges); 0 is no instance', () => {
  const ok = parseInstance(rawInstance(9600, 9608, 392, 432, () => 0));
  assert.ok(ok);
  assert.equal(ok.baseX, 9600);
  assert.equal(ok.chunks.length, 4);
  assert.deepEqual(chunkAt(ok, 1, 2, 3), { plane: 1, chunkX: 394, chunkY: 435, rotation: 0 });
  assert.equal(chunkAt(ok, 0, 13, 0), null);
  assert.equal(parseInstance(0), null);
  assert.equal(parseInstance(null), null);
  assert.equal(parseInstance([1, 2]), null);
  assert.equal(parseInstance([-8, 0, [[]]]), null, 'negative base');
  assert.equal(parseInstance([1 << 20, 0, [[]]]), null, 'base off the map');
  assert.equal(parseInstance([0, 0, [1, 2, 3, 4, 5]]), null, 'five planes');
  assert.equal(parseInstance([0, 0, [new Array(N).fill(-1)]]), null, 'nothing in it');
  // A plane of the wrong length, or junk in one, is left empty; the rest stand.
  const raw = rawInstance(0, 0, 392, 432, () => 1) as [number, number, unknown[]];
  raw[2][1] = [1, 2, 3];
  (raw[2][2] as unknown[])[0] = 'x';
  const p = parseInstance(raw)!;
  assert.equal(chunkAt(p, 1, 0, 0), null);
  assert.equal(chunkAt(p, 2, 0, 0), null);
  assert.ok(chunkAt(p, 2, 0, 1));
  assert.deepEqual(templateSquares(parseInstance(rawInstance(0, 0, 392, 432, () => 0))!).sort(), [
    [49, 54],
    [49, 55],
    [50, 54],
    [50, 55],
  ]);
});

test('instance: a chunk turns clockwise a quarter at a time, and big locs keep their footprint', () => {
  // The south-west tile goes north-west, north-east, then south-east.
  assert.deepEqual([0, 1, 2, 3].map((r) => rotateTile(0, 0, r)), [
    [0, 0],
    [0, 7],
    [7, 7],
    [7, 0],
  ]);
  for (let x = 0; x < 8; x++)
    for (let y = 0; y < 8; y++)
      for (let r = 0; r < 4; r++) {
        const [a, b] = rotateTile(x, y, r);
        assert.deepEqual(rotateTile(a, b, 4 - r), [x, y]);
      }
  // A 3x2 loc at (1, 2), unrotated: tiles x 1..3, y 2..3. Turned, its south-west corner is where the
  // turned footprint's lowest tile is.
  const foot = (x: number, y: number, w: number, h: number) => {
    const s: string[] = [];
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) s.push(`${x + i},${y + j}`);
    return s.sort();
  };
  for (const locRot of [0, 1])
    for (let r = 0; r < 4; r++) {
      const [w, h] = locRot & 1 ? [2, 3] : [3, 2];
      const turned = foot(1, 2, w, h)
        .map((k) => rotateTile(Number(k.split(',')[0]), Number(k.split(',')[1]), r).join(','))
        .sort();
      const [nx, ny] = rotateLoc(1, 2, r, 3, 2, locRot);
      const [nw, nh] = r & 1 ? [h, w] : [w, h];
      assert.deepEqual(foot(nx, ny, nw, nh), turned, `loc rot ${locRot}, chunk rot ${r}`);
    }
});

test('instance: loc files round-trip, big id gaps included', () => {
  const locs: MapLoc[] = [
    { id: 5, level: 0, x: 3, y: 4, type: 10, rotation: 1 },
    { id: 5, level: 1, x: 63, y: 0, type: 22, rotation: 0 },
    { id: 5, level: 1, x: 63, y: 0, type: 0, rotation: 3 },
    { id: 70000, level: 3, x: 0, y: 63, type: 11, rotation: 2 },
  ];
  const back = decodeLocFile(encodeLocFile(locs));
  const key = (l: MapLoc) => JSON.stringify([l.id, l.level, l.x, l.y, l.type, l.rotation]);
  assert.deepEqual(back.map(key).sort(), locs.map(key).sort());
  assert.equal(decodeLocFile(encodeLocFile([])).length, 0);
});

/** A terrain file (new format: 2-byte opcodes) where each tile has an underlay and height from its place. */
function fakeTerrain(): Int8Array {
  const b: number[] = [];
  const u16 = (v: number) => b.push((v >> 8) & 0xff, v & 0xff);
  for (let level = 0; level < 4; level++)
    for (let x = 0; x < 64; x++)
      for (let y = 0; y < 64; y++) {
        if (level === 0) {
          // An overlay of shape 1, rotation (x + y) & 3, id 7; an underlay x + 1; a setting; height y.
          u16(2 + 4 + ((x + y) & 3));
          u16(7);
          u16(81 + x + 1);
          if (x === 5) u16(49 + 2);
          if (y === 9) u16(0);
          else {
            u16(1);
            b.push(y + 2);
          }
        } else u16(0);
      }
  return Int8Array.from(b, (v) => (v << 24) >> 24);
}

test('instance: terrain tiles are copied from their template tile, overlays turned, auto height from the scene place', () => {
  const terrain = fakeTerrain();
  const offs = terrainTileOffsets(terrain, true);
  assert.equal(offs[(64 * 64 * 4 - 1) * 2 + 1], terrain.length, 'every record walked');
  // Template square (10, 20); instance at base (6400, 6400) = square (100, 100), chunks from square chunk (2..14, 3..15) turned r.
  for (let r = 0; r < 4; r++) {
    const t = parseInstance(rawInstance(6400, 6400, 80 + 2, 160 + 3, () => r, 1))!;
    const files = new InstanceFiles(t, { terrain: (mx, my) => (mx === 10 && my === 20 ? terrain : undefined), locs: () => undefined, locSize: () => [1, 1], newFormat: true });
    assert.ok(files.covers(100, 100) && files.covers(101, 101) && !files.covers(102, 100));
    const out = files.terrain(100, 100)!;
    const o2 = terrainTileOffsets(out, true);
    const rd = (i: number) => {
      const v: number[] = [];
      for (let k = o2[i * 2]; k < o2[i * 2 + 1]; k += 2) v.push(((out[k] & 0xff) << 8) | (out[k + 1] & 0xff));
      return v;
    };
    // Scene tile (11, 18): chunk (1, 2), tile (3, 2) in it; template chunk (83, 165) = square-local (24..31, 40..47).
    const [tx, ty] = rotateTile(3, 2, 4 - r);
    const sx = 24 + tx;
    const sy = 40 + ty;
    const ops = rd(11 * 64 + 18);
    assert.equal(ops[0], 2 + 4 + (((sx + sy) & 3) + r) % 4, `overlay turned, r=${r}`);
    assert.equal(ops[1], 7);
    assert.equal(ops[2], 81 + sx + 1);
    // Copied whole (with the height byte) when the template tile isn't auto height.
    if (sy !== 9) assert.equal(out[o2[(11 * 64 + 18) * 2 + 1] - 1], sy + 2);
    // Chunks are only filled on plane 0 here: plane 1 tiles are empty chunks, height 0 as the client
    // leaves them (opcode 1, then the height byte 0), not a level above plane 0.
    assert.equal(rd(64 * 64 + 5)[0], 1);
    assert.equal(out[o2[(64 * 64 + 5) * 2 + 1] - 1], 0);
  }
  // Auto height (template y 9 is within chunk y 1 of square chunk 1): instance (0..7, ...) taking template chunk y=1.
  const t = parseInstance(rawInstance(6400, 6400, 80, 160, () => 0, 1))!;
  const files = new InstanceFiles(t, { terrain: (mx, my) => (mx === 10 && my === 20 ? terrain : undefined), locs: () => undefined, locSize: () => [1, 1], newFormat: true });
  const out = files.terrain(100, 100)!;
  const o2 = terrainTileOffsets(out, true);
  const end = o2[(4 * 64 + 9) * 2 + 1];
  assert.equal(((out[end - 3] & 0xff) << 8) | (out[end - 2] & 0xff), 1, 'opcode 1');
  assert.equal(out[end - 1] & 0xff, generateHeight(4 + 932731, 9 + 556238));
});

test('instance: each template square is read once, however many tiles copy from it', () => {
  const terrain = fakeTerrain();
  let reads = 0;
  const squares = new Set<string>();
  const t = parseInstance(rawInstance(6400, 6400, 80 + 2, 160 + 3, () => 1, 1))!;
  const files = new InstanceFiles(t, {
    terrain: (mx, my) => {
      reads++;
      squares.add(`${mx},${my}`);
      return mx === 10 && my === 20 ? terrain : undefined;
    },
    locs: () => undefined,
    locSize: () => [1, 1],
    newFormat: true,
  });
  files.terrain(100, 100);
  files.terrain(101, 101);
  // Unpacking a map file is the slow part of building an instance (a raid room took seconds when every tile did it).
  assert.ok(squares.size > 0);
  assert.equal(reads, squares.size);
});

test('instance: the instance in force per tick, and the one the scene shows', () => {
  const A = (x: number, y: number): ReplayActor => ['me', -1, x << 7, y << 7, 0, -1, 808, -1, -1, -1];
  const a = rawInstance(10304, 6784, 392, 432, () => 0);
  const b = rawInstance(11072, 6784, 400, 432, () => 1);
  const frames = [
    [0, 0, [A(3200, 3200)], [], [], { it: 0 }],
    [600, 0, [A(10336, 6825)], [], [], { it: a }],
    [1200, 0, [A(10337, 6825)], [], []],
    [1800, 0, [A(11089, 6817)], [], [], { it: b }],
    [2400, 0, [A(11090, 6817)], [], [], { it: JSON.parse(JSON.stringify(b)) }],
    [3000, 0, [A(11090, 6817)], [], []],
    [3600, 0, [A(11091, 6817)], [], []],
  ] as never;
  const per = instancesByTick(frames);
  assert.equal(per[0], null);
  assert.equal(per[1]?.baseX, 10304);
  assert.equal(per[2], per[1], 'carried');
  assert.equal(per[3]?.baseX, 11072);
  assert.equal(per[4], per[3], 'the same template is one object');
  // The player spends most ticks in room b: the area is there, and only b is fetched and shown.
  const needs = replayNeedsAll(frames, {});
  assert.ok(Math.abs(needs.area.x - 11090) < 40, `area ${needs.area.x}`);
  assert.deepEqual(needs.instances?.map((t) => t.baseX), [11072]);
  const shown = sceneInstanceByTick(frames, sceneBoundsFor(needs.area));
  assert.deepEqual(shown.map((t) => t?.baseX ?? null), [11072, 11072, 11072, 11072, 11072, 11072, 11072]);
  // No `it` at all: the open world, as before.
  assert.deepEqual(replayNeedsAll([[0, 0, [A(3200, 3200)], [], []]] as never, {}).instances, []);
});

test('instance: the scene follows the player from place to place (the lobby, then each room)', () => {
  const A = (x: number, y: number): ReplayActor => ['me', -1, x << 7, y << 7, 0, -1, 808, -1, -1, -1];
  const a = rawInstance(10304, 6784, 392, 432, () => 0);
  const b = rawInstance(11072, 6784, 400, 432, () => 1);
  const frames = [
    [0, 0, [A(3200, 3200)], [], [], { it: 0 }],
    [600, 0, [A(3201, 3200)], [], []],
    [1200, 0, [A(10336, 6825)], [], [], { it: a }],
    [1800, 0, [A(10337, 6825)], [], []],
    [2400, 0, [A(11089, 6817)], [], [], { it: b }],
    [3000, 0, [A(11090, 6817)], [], []],
    [3600, 0, [A(3200, 3201)], [], [], { it: 0 }],
  ] as never;
  const { areas, byTick } = sceneAreas(frames, {});
  assert.equal(areas.length, 3);
  assert.deepEqual(byTick, [0, 0, 1, 1, 2, 2, 0], 'back in the lobby: its map again');
  // Each place is drawn where the player is, as the instance standing there.
  assert.ok(Math.abs(areas[0].needs.area.x - 3200) < 3);
  assert.deepEqual(areas[0].needs.instances, []);
  assert.deepEqual(areas[1].needs.instances?.map((t) => t.baseX), [10304]);
  assert.deepEqual(areas[2].needs.instances?.map((t) => t.baseX), [11072]);
  assert.equal(areas[1].instances[3]?.baseX, 10304);
  assert.equal(areas[2].instances[5]?.baseX, 11072);
});

test('instance: the map is the instance\'s own scene less its outer ring, as the client draws it', () => {
  // A room of 8 x 8 chunks in the middle of the 13 x 13 (as a raid room is), the player near its east side.
  const raw = rawInstance(12008, 8120, 400, 600, () => 0) as [number, number, number[][]];
  for (const plane of raw[2]) for (let cx = 0; cx < INSTANCE_CHUNKS; cx++) for (let cy = 0; cy < INSTANCE_CHUNKS; cy++) if (cx < 3 || cx > 10 || cy < 1 || cy > 8) plane[cx * INSTANCE_CHUNKS + cy] = -1;
  const t = parseInstance(raw)!;
  const b = sceneBoundsFor(instanceArea(t, { plane: 0 }));
  assert.deepEqual(b, { baseX: 12009, baseY: 8121, sizeX: 102, sizeY: 102 });
  const A = (x: number, y: number): ReplayActor => ['me', -1, x << 7, y << 7, 0, -1, 808, -1, -1, -1];
  const { areas } = sceneAreas([[0, 0, [A(12068, 8159)], [], [], { it: raw }], [600, 0, [A(12069, 8159)], [], []]] as never, {});
  assert.deepEqual(areas[0].bounds, b);
});

test('instance: each layout the client sends is a place of its own, however close (a raid\'s rooms), never another\'s map', () => {
  const A = (x: number, y: number): ReplayActor => ['me', -1, x << 7, y << 7, 0, -1, 808, -1, -1, -1];
  // Eight layouts 8 to 64 tiles apart (the client builds a raid again as the player goes room to room), then back to the first.
  const bases = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [10672 + k * 8, 5440 - k * 8] as const);
  const frames: unknown[] = [];
  bases.forEach(([bx, by], k) => {
    frames.push([k * 1200, 1, [A(bx + 52, by + 52)], [], [], { it: rawInstance(bx, by, 400 + k, 600, () => 0) }]);
    frames.push([k * 1200 + 600, 1, [A(bx + 53, by + 52)], [], []]);
  });
  frames.push([10000, 1, [A(bases[0][0] + 52, bases[0][1] + 52)], [], [], { it: rawInstance(bases[0][0], bases[0][1], 400, 600, () => 0) }]);
  const { areas, byTick } = sceneAreas(frames as never, {});
  assert.equal(areas.length, 8, 'one per layout, past the old cap of 6');
  assert.deepEqual(byTick, [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 0]);
  areas.forEach((a, k) => {
    assert.deepEqual(a.bounds, { baseX: bases[k][0] + 1, baseY: bases[k][1] + 1, sizeX: 102, sizeY: 102 });
    assert.ok(a.instances.every((t) => t?.baseX === bases[k][0]), 'drawn as its own layout throughout');
  });
});

// ── The real map (when the split cache is on disk) ───────────────────────────────────────────────────

const cacheRoot = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache', String(OSRS_CACHE_ID));
const haveMaps = existsSync(path.join(cacheRoot, '255', '5.dat')) && existsSync(path.join(cacheRoot, '5', String(mapSquareGroup(50, 54)) + '.dat'));

function diskCache(): ReplayCache {
  const fetchImpl = (async (url: string) => {
    const m = /\/(\d+)\/(\d+)\.dat$/.exec(String(url));
    const p = m && path.join(cacheRoot, m[1], `${m[2]}.dat`);
    return p && existsSync(p) ? new Response(readFileSync(p)) : new Response(null, { status: 404 });
  }) as typeof fetch;
  return new ReplayCache({ batchSize: 0, fetchImpl, baseUrl: 'http://disk', retries: 0 });
}

/** The Grand Exchange: template chunk (392, 432) = tile (3136, 3456), 104 tiles a side. */
const GE = { x: 3136, y: 3456, cx: 392, cy: 432 };
const BASE = { x: 9600, y: 9600 };

async function loadMaps(cache: ReplayCache): Promise<void> {
  await cache.store.fetchGroups([
    [IDX.META, IDX.CONFIGS],
    [IDX.META, IDX.MAPS],
    [IDX.META, IDX.TEXTURES],
  ]);
  await cache.store.fetchGroups([
    ...[CONFIG.UNDERLAY, CONFIG.OVERLAY, CONFIG.LOC, CONFIG.VARBIT, CONFIG.SEQ].map((g) => [IDX.CONFIGS, g] as const),
    ...[49, 50].flatMap((x) => [54, 55].map((y) => [IDX.MAPS, mapSquareGroup(x, y)] as const)),
    [IDX.TEXTURES, 0] as const,
  ]);
}

function build(cache: ReplayCache, t: InstanceTemplate | null, x: number, y: number): Scene {
  cache.setInstance(t);
  return cache.sceneBuilder.buildScene(x, y, 104, 104, false, LocLoadType.NO_MODELS);
}

/** Whether the template tile's level-0 height is the auto (noise) one. */
function autoHeight(cache: ReplayCache, wx: number, wy: number): boolean {
  const data = cache.mapFiles.getTerrainData(wx >> 6, wy >> 6)!;
  const offs = terrainTileOffsets(data, true);
  const end = offs[((wx & 63) * 64 + (wy & 63)) * 2 + 1];
  return data[end - 1] === 0 && data[end - 2] === 0;
}

/** Every map loc of a 104-tile scene from its own squares, relative to (x, y), off the outer ring. */
function locsAround(cache: ReplayCache, x: number, y: number): string[] {
  const out: string[] = [];
  for (let mx = x >> 6; mx <= (x + 103) >> 6; mx++)
    for (let my = y >> 6; my <= (y + 103) >> 6; my++) {
      const d = cache.mapFiles.getLocData(mx, my, new Map());
      if (!d) continue;
      for (const l of decodeLocFile(d)) {
        const sx = mx * 64 + l.x - x;
        const sy = my * 64 + l.y - y;
        if (sx > 0 && sy > 0 && sx < 103 && sy < 103) out.push([l.id, l.level, sx, sy, l.type, l.rotation].join(','));
      }
    }
  return out.sort();
}

test('instance (real map): the Grand Exchange copied unturned is the Grand Exchange', { skip: !haveMaps && 'split cache with the maps not on disk' }, async () => {
  const cache = diskCache();
  await loadMaps(cache);
  const ge = build(cache, null, GE.x, GE.y);
  const geLocs = locsAround(cache, GE.x, GE.y);
  const t = parseInstance(rawInstance(BASE.x, BASE.y, GE.cx, GE.cy, () => 0))!;
  const inst = build(cache, t, BASE.x, BASE.y);
  let tiles = 0;
  let auto = 0;
  for (let level = 0; level < 4; level++)
    for (let x = 0; x < 104; x++)
      for (let y = 0; y < 104; y++) {
        const at = `level ${level} (${x}, ${y})`;
        assert.equal(inst.tileUnderlays[level][x][y], ge.tileUnderlays[level][x][y], `underlay ${at}`);
        assert.equal(inst.tileOverlays[level][x][y], ge.tileOverlays[level][x][y], `overlay ${at}`);
        assert.equal(inst.tileShapes[level][x][y], ge.tileShapes[level][x][y], `shape ${at}`);
        assert.equal(inst.tileRotations[level][x][y], ge.tileRotations[level][x][y], `rotation ${at}`);
        assert.equal(inst.tileRenderFlags[level][x][y], ge.tileRenderFlags[level][x][y], `settings ${at}`);
        cache.setInstance(null);
        if (autoHeight(cache, GE.x + x, GE.y + y)) {
          // The client takes auto height's noise from the scene place in an instance.
          if (level === 0) assert.equal(inst.tileHeights[0][x][y], -generateHeight(x + 932731, y + 556238) * 8, `auto height ${at}`);
          auto++;
        } else assert.equal(inst.tileHeights[level][x][y], ge.tileHeights[level][x][y], `height ${at}`);
        tiles++;
      }
  assert.ok(tiles - auto > 30000, `${tiles - auto} tiles with their own height`);
  cache.setInstance(t);
  const instLocs = locsAround(cache, BASE.x, BASE.y);
  assert.ok(geLocs.length > 500, `${geLocs.length} locs`);
  assert.deepEqual(instLocs, geLocs);
  // The scene's own locs (walls, decorations, objects) land on the same tiles.
  const count = (s: Scene) => {
    let n = 0;
    for (let l = 0; l < 4; l++) for (let x = 0; x < 104; x++) for (let y = 0; y < 104; y++) {
      const tile = s.tiles[l][x][y];
      if (tile) n += (tile.wall ? 1 : 0) + (tile.floorDecoration ? 1 : 0) + (tile.wallDecoration ? 1 : 0) + tile.locs.length;
    }
    return n;
  };
  assert.equal(count(inst), count(ge));
});

test('instance (real map): turned chunks put each tile and loc where the turn takes it', { skip: !haveMaps && 'split cache with the maps not on disk' }, async () => {
  const cache = diskCache();
  await loadMaps(cache);
  const ge = build(cache, null, GE.x, GE.y);
  cache.setInstance(null);
  const geLocs = locsAround(cache, GE.x, GE.y).map((s) => s.split(',').map(Number));
  // Each chunk turned by its own amount (0..3), in place.
  const rot = (cx: number, cy: number) => (cx * 3 + cy) & 3;
  const t = parseInstance(rawInstance(BASE.x, BASE.y, GE.cx, GE.cy, rot))!;
  const inst = build(cache, t, BASE.x, BASE.y);
  let overlays = 0;
  for (let level = 0; level < 4; level++)
    for (let x = 0; x < 104; x++)
      for (let y = 0; y < 104; y++) {
        const r = rot(x >> 3, y >> 3);
        const [tx, ty] = rotateTile(x & 7, y & 7, 4 - r);
        const gx = (x & ~7) + tx;
        const gy = (y & ~7) + ty;
        const at = `level ${level} (${x}, ${y}) r${r}`;
        assert.equal(inst.tileUnderlays[level][x][y], ge.tileUnderlays[level][gx][gy], `underlay ${at}`);
        assert.equal(inst.tileOverlays[level][x][y], ge.tileOverlays[level][gx][gy], `overlay ${at}`);
        assert.equal(inst.tileRenderFlags[level][x][y], ge.tileRenderFlags[level][gx][gy], `settings ${at}`);
        if (ge.tileOverlays[level][gx][gy]) {
          overlays++;
          assert.equal(inst.tileShapes[level][x][y], ge.tileShapes[level][gx][gy], `shape ${at}`);
          assert.equal(inst.tileRotations[level][x][y], (ge.tileRotations[level][gx][gy] + r) & 3, `overlay rotation ${at}`);
        }
      }
  assert.ok(overlays > 1000, `${overlays} overlays`);
  // Every loc's footprint is its template footprint turned with its chunk.
  cache.setInstance(t);
  const instLocs = new Set(locsAround(cache, BASE.x, BASE.y));
  let moved = 0;
  let big = 0;
  for (const [id, level, sx, sy, type, lr] of geLocs) {
    const r = rot(sx >> 3, sy >> 3);
    const lt = cache.locTypes.load(id);
    const [w, h] = lr & 1 ? [lt.sizeY, lt.sizeX] : [lt.sizeX, lt.sizeY];
    // The turned footprint's south-west corner.
    let nx = Infinity;
    let ny = Infinity;
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) {
        // Footprints that leave their chunk are turned about the chunk's centre all the same.
        const [a, b] = turnAbout((sx & 7) + i, (sy & 7) + j, r);
        nx = Math.min(nx, a);
        ny = Math.min(ny, b);
      }
    const x = (sx & ~7) + nx;
    const y = (sy & ~7) + ny;
    if (x <= 0 || y <= 0 || x >= 103 || y >= 103) continue;
    if (w > 1 || h > 1) big++;
    assert.ok(instLocs.has([id, level, x, y, type, (lr + r) & 3].join(',')), `loc ${id} type ${type} ${w}x${h} at (${sx}, ${sy}) r${r} -> (${x}, ${y})`);
    moved++;
  }
  assert.ok(moved > 500 && big > 20, `${moved} locs, ${big} bigger than a tile`);
});

/** A chunk turn about its centre (3.5, 3.5) for any tile, inside the chunk or not. */
function turnAbout(x: number, y: number, r: number): [number, number] {
  for (let i = 0; i < (r & 3); i++) [x, y] = [y, 7 - x];
  return [x, y];
}

test('instance (real map): prefetch asks for the template squares, and the scene builds there', { skip: !haveMaps && 'split cache with the maps not on disk' }, async () => {
  const cache = diskCache();
  const t = parseInstance(rawInstance(BASE.x, BASE.y, GE.cx, GE.cy, () => 0))!;
  const needs = { area: { x: BASE.x + 52, y: BASE.y + 52, plane: 0, radius: 20 }, npcIds: [], looks: [], seqIds: [], spotAnimIds: [], instances: [t] };
  const stats = await prefetchScene(cache, needs);
  assert.ok(cache.store.holds(IDX.MAPS, mapSquareGroup(49, 54)) || cache.store.holds(IDX.MAPS, mapSquareGroup(50, 54)), 'a template square');
  assert.equal(cache.instance, t);
  const b = stats.bounds;
  const drawn = (s: Scene) => {
    let n = 0;
    for (let x = 0; x < s.sizeX; x++) for (let y = 0; y < s.sizeY; y++) if (s.tiles[0][x][y]?.tileModel) n++;
    return n;
  };
  const scene = cache.sceneBuilder.buildScene(b.baseX, b.baseY, b.sizeX, b.sizeY, true);
  // The same stretch of the open world, read from the squares prefetch fetched for the instance.
  cache.setInstance(null);
  const open = cache.sceneBuilder.buildScene(b.baseX - BASE.x + GE.x, b.baseY - BASE.y + GE.y, b.sizeX, b.sizeY, true);
  assert.ok(drawn(scene) > 2000, `${drawn(scene)} ground tiles drawn`);
  assert.equal(drawn(scene), drawn(open));
});

test('instance: an empty chunk is height 0 on its own plane, its first column and row met to the chunk before', async () => {
  const { SceneBuilder } = await import('../src/lib/replay3d/rs/scene/SceneBuilder.ts');
  const size = 16;
  const grid = () => Array.from({ length: size + 1 }, () => new Int32Array(size + 1));
  const scene = { sizeX: size, sizeY: size, tileHeights: [grid(), grid(), grid(), grid()] } as unknown as import('../src/lib/replay3d/rs/scene/Scene.ts').Scene;
  // Plane 3 already holds a copied chunk at x 0..7 (height -300); planes below are empty.
  for (let x = 0; x < 8; x++) for (let y = 0; y < 16; y++) scene.tileHeights[3][x][y] = -300;
  for (let y = 0; y < 16; y++) scene.tileHeights[2][8][y] = -480;
  const fill = SceneBuilder.prototype.loadEmptyInstanceChunk;
  fill.call(null as never, scene, 2, 8, 0);
  assert.equal(scene.tileHeights[2][10][3], 0, 'plane 2 is 0, not a level above plane 1');
  fill.call(null as never, scene, 3, 8, 0);
  assert.equal(scene.tileHeights[3][8][3], -300, 'first column meets the copied chunk');
  assert.equal(scene.tileHeights[3][8][0], -300, 'corner from the chunk before');
  assert.equal(scene.tileHeights[3][12][3], 0);
});
