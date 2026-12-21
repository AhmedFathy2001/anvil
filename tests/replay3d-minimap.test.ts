// Run: npx tsx --test tests/replay3d-minimap.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeMapElementSprite, destinationsByTick, DOT, groundItemTilesByTick, pohIconsByTick, lookTeam, mapIconSpots, MINIMAP_PAD, minimapBounds, playerDot, recordedLocsByTick, recordedLocsKey, sceneLocChanges } from '../src/lib/replay3d/hud/minimap.ts';
import type { ReplayCache } from '../src/lib/replay3d/cache.ts';
import { compassPixel, compassTurn, lineCovers, minimapOffset, minimapOrigin, minimapPictureSpot, minimapPixel, minimapPlacement, minimapSpot, minimapSpriteSpot, minimapTurn } from '../src/lib/replay3d/hud/modern.ts';
import { MinimapRenderer } from '../src/lib/replay3d/rs/map/MinimapRenderer.ts';
import { Rasterizer2D } from '../src/lib/replay3d/rs/graphics/Rasterizer2D.ts';
import type { LocTypeLoader } from '../src/lib/replay3d/rs/config/loctype/LocTypeLoader.ts';
import type { IndexedSprite } from '../src/lib/replay3d/rs/sprite/IndexedSprite.ts';
import type { Scene } from '../src/lib/replay3d/rs/scene/Scene.ts';
import { EQUIPMENT_SLOTS, ITEM_OFFSET } from '../src/lib/replay3d/planner.ts';

const bytes = (...b: number[]) => new Int8Array(b);

test('map elements: the icon sprite is found past the other opcodes', () => {
  // op19 category 4·25, op1 sprite 1448 (big smart as a short), op8 1, op7 flags 3, end.
  assert.equal(decodeMapElementSprite(bytes(19, 4, 25, 1, 0x05, 0xa8, 8, 1, 7, 3, 0)), 1448);
  // A name first (op3, a 0-terminated string), then the sprite.
  assert.equal(decodeMapElementSprite(bytes(3, 66, 97, 110, 107, 0, 1, 0x05, 0xbc, 0)), 1468);
  // No sprite: -1. An opcode the layout doesn't have: what was read so far.
  assert.equal(decodeMapElementSprite(bytes(3, 65, 0, 6, 1, 0)), -1);
  assert.equal(decodeMapElementSprite(bytes(1, 0x05, 0xa8, 99, 1, 2, 3)), 1448);
  // A polygon (op15): 2 points, an int, 1 int, 2 bytes, then the sprite.
  assert.equal(decodeMapElementSprite(bytes(15, 2, 0, 1, 0, 2, 0, 3, 0, 4, 0, 0, 0, 9, 1, 0, 0, 0, 7, 5, 6, 1, 0x05, 0xa9, 0)), 1449);
});

test('map icons: floor decorations whose loc names a map element', () => {
  const tags = new Map<string, bigint>([
    ['0,2,3', BigInt(10) << BigInt(17)],
    ['0,4,4', BigInt(11) << BigInt(17)],
    ['1,2,3', BigInt(10) << BigInt(17)],
  ]);
  const scene = { sizeX: 8, sizeY: 8, getFloorDecorationTag: (l: number, x: number, y: number) => tags.get(`${l},${x},${y}`) ?? BigInt(0) };
  const spots = mapIconSpots(scene, 0, (id) => (id === 10 ? 58 : -1));
  assert.deepEqual(spots, [{ tileX: 2, tileY: 3, element: 58 }]);
  assert.equal(mapIconSpots(scene, 1, (id) => (id === 10 ? 58 : -1)).length, 1, 'each plane its own');
});

test('map icons: under a bridge the level above is read, as the client lowers it (the Grand Exchange)', () => {
  // A level-1 icon on a bridge tile (2, 3) and one on a plain tile (5, 5).
  const tags = new Map<string, bigint>([
    ['1,2,3', BigInt(10) << BigInt(17)],
    ['1,5,5', BigInt(10) << BigInt(17)],
  ]);
  const flags = Array.from({ length: 4 }, () => Array.from({ length: 8 }, () => new Uint8Array(8)));
  flags[1][2][3] = 2;
  const scene = { sizeX: 8, sizeY: 8, tileRenderFlags: flags, getFloorDecorationTag: (l: number, x: number, y: number) => tags.get(`${l},${x},${y}`) ?? BigInt(0) };
  const el = (id: number) => (id === 10 ? 80 : -1);
  assert.deepEqual(mapIconSpots(scene, 0, el), [{ tileX: 2, tileY: 3, element: 80 }], 'plane 0 shows the bridge tile only');
  assert.deepEqual(mapIconSpots(scene, 1, el), [{ tileX: 5, tileY: 5, element: 80 }], 'plane 1 has the bridge tile lowered away');
});

test('minimap: things turn with the camera the client way', () => {
  const near = (a: [number, number], b: [number, number]) => assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, `${a} vs ${b}`);
  // Facing north (yaw 0): north is up, east is right.
  near(minimapOffset(0, 8, 0), [0, -8]);
  near(minimapOffset(8, 0, 0), [8, 0]);
  // Facing east (yaw 1536: the camera's turn west of north is negative): east is up.
  near(minimapOffset(8, 0, 1536), [0, -8]);
  // Facing south (yaw 1024): north is down.
  near(minimapOffset(0, 8, 1024), [0, 8]);
});

test('ground items: one dot a tile, carried until the next update', () => {
  const frames = [
    [0, 0, [], [], [], { gi: [995, 10, 3200, 3200, 0, 526, 1, 3200, 3200, 0, 526, 1, 3201, 3200, 1] }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { gi: [] }],
  ];
  const t = groundItemTilesByTick(frames);
  assert.deepEqual(t[0], [
    { x: 3200, y: 3200, plane: 0 },
    { x: 3201, y: 3200, plane: 1 },
  ]);
  assert.equal(t[1], t[0]);
  assert.deepEqual(t[2], []);
});

test('the walk-to flag: from `tl`, gone when it says -1, none in older recordings', () => {
  const frames = [
    [0, 0, [], [], [], { tl: [(3205 << 16) | 3210, -1] }],
    [600, 0, [], [], [], {}],
    [1200, 0, [], [], [], { tl: [-1, (3200 << 16) | 3200] }],
  ];
  assert.deepEqual(destinationsByTick(frames), [{ x: 3205, y: 3210 }, { x: 3205, y: 3210 }, null]);
  assert.deepEqual(destinationsByTick([[0, 0, [], [], [], null]]), [null]);
});

test('player dots: blue for our team cape, else white', () => {
  const look = (cape: number) => {
    const eq = new Array(EQUIPMENT_SLOTS).fill(0);
    eq[1] = cape;
    return [...eq, 0, 0, 0, 0, 0, 0];
  };
  const teamOf = (id: number) => (id === 4315 ? 1 : 0);
  assert.equal(lookTeam(look(ITEM_OFFSET + 4315), teamOf), 1);
  assert.equal(lookTeam(look(ITEM_OFFSET + 1007), teamOf), 0);
  assert.equal(lookTeam(look(0), teamOf), 0, 'no cape');
  assert.equal(lookTeam(null, teamOf), 0);
  assert.equal(playerDot(1, 1), DOT.TEAM);
  assert.equal(playerDot(1, 2), DOT.PLAYER);
  assert.equal(playerDot(0, 0), DOT.PLAYER, 'no team is nobody’s team');
});

/** A loc's scene tag as the scene builder makes it: x, y, entity type 2 (loc), the not-interactive bit, id. */
const locTag = (x: number, y: number, id: number, interactive: boolean) =>
  BigInt(x) | (BigInt(y) << BigInt(7)) | (BigInt(2) << BigInt(14)) | (interactive ? BigInt(0) : BigInt(0x10000)) | (BigInt(id) << BigInt(17));

/** A 4x4-tile scene with walls (`walls`) and locs (`locs`) given as [tileX, tileY, id, type, rotation, interactive]. */
function wallScene(walls: [number, number, number, number, number, boolean][], locs: [number, number, number, number, number, boolean][]) {
  const size = 4;
  const flags = new Map<bigint, number>();
  const wallAt = new Map<string, bigint>();
  const locAt = new Map<string, bigint>();
  for (const [x, y, id, type, rot, inter] of walls) {
    const t = locTag(x, y, id, inter);
    wallAt.set(`${x},${y}`, t);
    flags.set(t, type | (rot << 6));
  }
  for (const [x, y, id, type, rot, inter] of locs) {
    const t = locTag(x, y, id, inter);
    locAt.set(`${x},${y}`, t);
    flags.set(t, type | (rot << 6));
  }
  const grid = () => Array.from({ length: size }, () => new Array(size).fill(0));
  return {
    sizeX: size,
    sizeY: size,
    tileRenderFlags: [grid(), grid(), grid(), grid()],
    tiles: [grid(), grid(), grid(), grid()],
    getWallTag: (_l: number, x: number, y: number) => wallAt.get(`${x},${y}`) ?? BigInt(0),
    getLocTag: (_l: number, x: number, y: number) => locAt.get(`${x},${y}`) ?? BigInt(0),
    getFloorDecorationTag: () => BigInt(0),
    getLocFlags: (_l: number, _x: number, _y: number, tag: bigint) => flags.get(tag) ?? -1,
  } as unknown as Scene;
}

const WALL = 0xeeeeee;
const DOOR = 0xee0000;

test('minimap walls: straight, corner, dot and diagonal marks, doors red, as the client draws them', () => {
  // Tile (0,3) is the north-west tile: image rows 0-3, columns 0-3.
  const scene = wallScene(
    [
      [0, 3, 1, 0, 0, false], // west side
      [1, 3, 2, 0, 1, true], // north side, a door
      [2, 3, 1, 2, 2, false], // corner: east and south sides
      [3, 3, 1, 3, 0, false], // the north-west corner dot
    ],
    [[0, 0, 3, 9, 1, false]], // diagonal, rotation 1: north-west to south-east
  );
  const loader = { load: () => ({ mapSceneId: -1, sizeX: 1, sizeY: 1 }) } as unknown as LocTypeLoader;
  const r = new MinimapRenderer(loader, []);
  const px = r.renderMinimap(scene, 0);
  const w = 16;
  const at = (x: number, y: number) => px[y * w + x];
  assert.deepEqual([0, 1, 2, 3].map((y) => at(0, y)), [WALL, WALL, WALL, WALL], 'west side');
  assert.deepEqual([4, 5, 6, 7].map((x) => at(x, 0)), [DOOR, DOOR, DOOR, DOOR], 'north side, red: a door');
  assert.deepEqual([0, 1, 2, 3].map((y) => at(11, y)), [WALL, WALL, WALL, WALL], 'corner: east side');
  assert.deepEqual([8, 9, 10, 11].map((x) => at(x, 3)), [WALL, WALL, WALL, WALL], 'corner: south side');
  assert.equal(at(12, 0), WALL, 'corner dot');
  assert.equal(at(13, 0), 0);
  // Tile (0,0) is image rows 12-15.
  assert.deepEqual([0, 1, 2, 3].map((i) => at(i, 12 + i)), [WALL, WALL, WALL, WALL], 'diagonal');
  // The marks alone, for the zoomed-out minimap.
  assert.equal(r.lines[0], WALL);
  assert.equal(r.lines[4], DOOR);
  assert.equal(r.lines[13], 0);
  assert.equal(r.lines.filter((c) => c !== 0).length, px.filter((c) => c !== 0).length);
});

test('minimap walls: a map scene icon drawn over a mark takes it out of the marks', () => {
  const scene = wallScene([[0, 0, 1, 0, 1, false]], [[1, 0, 2, 10, 0, false]]);
  // Loc 2 is a 2x1 thing with a map scene icon reaching back over tile (0,0)'s north edge.
  const icon = {
    subWidth: 8,
    subHeight: 4,
    drawAt: (x: number, y: number) => {
      for (let i = 0; i < 2; i++) Rasterizer2D.pixels[y * Rasterizer2D.width + x - 2 + i] = 0x123456;
    },
  } as unknown as IndexedSprite;
  const loader = { load: (id: number) => (id === 2 ? { mapSceneId: 0, sizeX: 1, sizeY: 1 } : { mapSceneId: -1, sizeX: 1, sizeY: 1 }) } as unknown as LocTypeLoader;
  const r = new MinimapRenderer(loader, [icon]);
  const px = r.renderMinimap(scene, 0);
  const row = 12 * 16;
  assert.deepEqual([0, 1, 2, 3].map((x) => px[row + x]), [0x123456, 0x123456, WALL, WALL]);
  assert.deepEqual([0, 1, 2, 3].map((x) => r.lines[row + x]), [0, 0, WALL, WALL]);
});

// The client's zoomable minimap (RuneLite 1.13.10, minimap zoom on): a picture (widget's longer side + 16 a side)
// drawn from the player's position less `half` units, tile edges at whole pixels. Values below are worked by hand
// from its sums, for a 152 x 152 widget: picture 168, its middle 84.
const T = 3200 * 128; // the west (south) edge of tile 3200, world units

test('minimap picture at zoom 2: the start and first edge, in 64-unit steps', () => {
  // half = trunc(84 / (2/128)) = 5376. Standing on the tile's west edge: x0 = T - 5376 = 3158 * 128 exactly, edge 0.
  assert.deepEqual(minimapOrigin(T, T, 2, 152, 152), { size: 168, tileX: 3158, tileY: 3158, offX: 0, offY: 0 });
  // 32 units in (floor(X/32) odd): -(32 * 2/128) = -0.5, cut towards 0: still 0. Nothing moves.
  assert.deepEqual(minimapOrigin(T + 32, T + 32, 2, 152, 152), { size: 168, tileX: 3158, tileY: 3158, offX: 0, offY: 0 });
  assert.deepEqual(minimapOrigin(T + 63, T + 63, 2, 152, 152), { size: 168, tileX: 3158, tileY: 3158, offX: 0, offY: 0 });
  // 64 in: -(64 * 2/128) = -1. 96 in (odd again): -1.5 cut to -1.
  assert.deepEqual(minimapOrigin(T + 64, T + 96, 2, 152, 152), { size: 168, tileX: 3158, tileY: 3158, offX: -1, offY: -1 });
  // A tile on: the start tile moves with it, the edge back to 0.
  assert.deepEqual(minimapOrigin(T + 128, T + 128, 2, 152, 152), { size: 168, tileX: 3159, tileY: 3159, offX: 0, offY: 0 });
});

test('minimap picture at zoom 2: which tile each picture pixel is', () => {
  const p = minimapPlacement(T + 64, T + 64, 2, 152, 152);
  // Columns: tile 3158 at [-1, 1) (only column 0 on the picture), tile 3200 (n = 42) at [83, 85).
  assert.deepEqual([p.colTile[0], p.colStart[0], p.colSize[0]], [3158, -1, 2]);
  assert.deepEqual([p.colTile[83], p.colStart[83], p.colTile[84], p.colTile[85]], [3200, 83, 3200, 3201]);
  // East: tile n = 84 at [167, 169) passes the picture's 168: not drawn.
  assert.deepEqual([p.colTile[166], p.colSize[166], p.colSize[167]], [3241, 2, 0]);
  // Rows from the bottom: 168 + 1 = 169, tile 3158 at [167, 169); tile 3200 at [83, 85); the last, n = 83, at [1, 3);
  // n = 84 would start at -1: not drawn, so row 0 is empty.
  assert.deepEqual([p.rowTile[167], p.rowStart[167], p.rowSize[167]], [3158, 167, 2]);
  assert.deepEqual([p.rowTile[84], p.rowTile[83], p.rowStart[83], p.rowTile[82]], [3200, 3200, 83, 3201]);
  assert.deepEqual([p.rowTile[1], p.rowStart[1], p.rowSize[0]], [3241, 1, 0]);
  // On the tile's centre (T + 64) the player's tile is under the middle (84), and stays there to T + 127.
  const q = minimapPlacement(T + 127, T + 127, 2, 152, 152);
  assert.deepEqual([q.colTile[84], q.colStart[84], q.rowTile[84], q.rowStart[84]], [3200, 83, 3200, 83]);
});

test('minimap picture at zoom 2.25: edges added up and cut, so tiles are 2 or 3 pixels', () => {
  // half = trunc(84 / (2.25/128)) = trunc(4778.67) = 4778; x0 = T - 4778 = 3162 * 128 + 86; -(86 * 2.25/128) = -1.51 -> -1.
  const p = minimapPlacement(T, T, 2.25, 152, 152);
  // Edges -1, 1.25, 3.5, 5.75, 8: cut to -1, 1, 3, 5, 8.
  assert.deepEqual([0, 1, 3, 5, 7, 8].map((x) => [p.colTile[x], p.colStart[x], p.colSize[x]]), [
    [3162, -1, 2],
    [3163, 1, 2],
    [3164, 3, 2],
    [3165, 5, 3],
    [3165, 5, 3],
    [3166, 8, 2],
  ]);
  // Rows: the start lined up on a tile (y0 = 3163 * 128, edge 0), from 168 down by 2.25. The 75th tile's north edge is
  // at -0.75, cut towards 0: 0, so it is drawn, one pixel (row 0), as the client's (int) cast does.
  const y = 3163 * 128 + 4778;
  const q = minimapPlacement(T, y, 2.25, 152, 152);
  assert.deepEqual([q.rowTile[0], q.rowStart[0], q.rowSize[0]], [3163 + 74, 0, 1]);
  assert.deepEqual([q.rowTile[1], q.rowStart[1], q.rowSize[1]], [3163 + 73, 1, 2]);
  assert.deepEqual([q.rowTile[167], q.rowStart[167], q.rowSize[167]], [3163, 165, 3]);
});

test('minimap picture at the default zoom 4: the same pixels as the client\'s fixed minimap (its local position / 32)', () => {
  // A map image whose pixels are their own index, and no marks: which image pixel each picture pixel shows.
  const width = 104 * 4;
  const height = 104 * 4;
  const pixels = new Int32Array(width * height).map((_, i) => i);
  const map = { pixels, width, height, baseX: 3150, baseY: 3150 };
  for (const [mx, my] of [[0, 0], [31, 33], [32, 64], [95, 127], [77, 5]]) {
    const X = T + mx;
    const Y = T + my;
    const p = minimapPlacement(X, Y, 4, 152, 152);
    // The fixed path: picture column 48 + localX / 32, row 464 - localY / 32 at its middle, a map pixel a pixel.
    const cx = Math.trunc((X - map.baseX * 128) / 32);
    const cy = height - Math.trunc((Y - map.baseY * 128) / 32);
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [-37, 22], [41, -50]]) {
      const got = minimapPixel(map, p, 84 + dx, 84 + dy);
      assert.equal(got, (cy + dy) * width + cx + dx, `at ${mx},${my} +${dx},${dy}`);
    }
  }
});

test('minimap picture: tile shapes sampled where the client samples its 8 x 8 shapes (pixel centres)', () => {
  // One tile, its 4 x 4 pixels numbered 0-15 (row by row from the north).
  const pixels = new Int32Array(16).map((_, i) => i + 1);
  const map = { pixels, width: 4, height: 4, baseX: 100, baseY: 100 };
  const grid = (zoom: number) => {
    // Tile 100 the picture's first column (edge 0); at y the player is south of 0, so tiles are negative: row 100's.
    const p = minimapPlacement(100 * 128 + 5376 * (2 / zoom), 0, zoom, 152, 152);
    const ix0 = p.colTile.indexOf(100);
    const n = p.colSize[ix0];
    const out: number[] = [];
    for (let x = 0; x < n; x++) out.push(pixels.indexOf(minimapPixel({ ...map, baseY: p.rowTile[100] }, p, ix0 + x, p.rowStart[100])) % 4);
    return out;
  };
  // 2 a tile: centres at 8x8 columns 2 and 6, our columns 1 and 3. 4 a tile: all four. 8 a tile: each twice.
  assert.deepEqual(grid(2), [1, 3]);
  assert.deepEqual(grid(4), [0, 1, 2, 3]);
  assert.deepEqual(grid(8), [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('minimap picture: walls a pixel along the tile edge, posts a quarter tile, diagonals the client\'s line', () => {
  const FLOOR = 0x555555;
  // Three tiles in a row (west to east): a door on the west and north sides (one corner loc); a north-west post; a / diagonal.
  const width = 12;
  const pixels = new Int32Array(width * 4).fill(FLOOR);
  const lines = new Int32Array(width * 4);
  const put = (x: number, y: number, c: number) => {
    pixels[y * width + x] = c;
    lines[y * width + x] = c;
  };
  for (let i = 0; i < 4; i++) put(0, i, DOOR);
  for (let i = 0; i < 4; i++) put(i, 0, DOOR);
  put(4, 0, WALL);
  for (let i = 0; i < 4; i++) put(8 + i, 3 - i, WALL);
  const map = { pixels, lines, width, height: 4, baseX: 0, baseY: 0 };
  const tileAt = (zoom: number, tile: number) => {
    // Standing `half` east and north of the tile's south-west corner: the tile is the picture's first column and its
    // bottom row (167 up), edges at 0.
    const half = Math.trunc(84 / (zoom / 128));
    const p = minimapPlacement(tile * 128 + half, half, zoom, 152, 152);
    const ix0 = 0;
    const iy0 = p.rowStart[167];
    const n = p.colSize[ix0];
    const rows: number[][] = [];
    for (let y = 0; y < n; y++) {
      const row: number[] = [];
      for (let x = 0; x < n; x++) row.push(minimapPixel(map, p, ix0 + x, iy0 + y));
      rows.push(row);
    }
    return rows;
  };
  // Zoom 2: each tile 2 x 2. The door along the top row and down the west column.
  assert.deepEqual(tileAt(2, 0), [
    [DOOR, DOOR],
    [DOOR, FLOOR],
  ]);
  // The post: its corner pixel only. The diagonal: bottom-left to top-right.
  assert.deepEqual(tileAt(2, 1), [
    [WALL, FLOOR],
    [FLOOR, FLOOR],
  ]);
  assert.deepEqual(tileAt(2, 2), [
    [FLOOR, WALL],
    [WALL, FLOOR],
  ]);
  // Zoom 8: walls stay one pixel (the next column in shows the floor, not the mark it samples), the post 2 x 2.
  const big = tileAt(8, 0);
  assert.deepEqual(big[0], Array(8).fill(DOOR));
  assert.deepEqual(big.slice(1).map((r) => r.slice(0, 3)), Array(7).fill([DOOR, FLOOR, FLOOR]));
  const post = tileAt(8, 1);
  assert.deepEqual(post.slice(0, 3).map((r) => r.slice(0, 3)), [
    [WALL, WALL, FLOOR],
    [WALL, WALL, FLOOR],
    [FLOOR, FLOOR, FLOOR],
  ]);
  const diag = tileAt(8, 2);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) assert.equal(diag[y][x], x + y === 7 ? WALL : FLOOR, `diagonal ${x},${y}`);
});

test('minimap picture: the client\'s line (16.16, half a pixel in, slope rounded)', () => {
  // 3 wide, 2 high, bottom-left to top-right: x-major, slope round(-1 / 2 * 65536) = -32768; y 1.5, 1.0, 0.5 -> 1, 1, 0.
  assert.ok(lineCovers(0, 1, 2, 0, 0, 1));
  assert.ok(lineCovers(0, 1, 2, 0, 1, 1));
  assert.ok(lineCovers(0, 1, 2, 0, 2, 0));
  assert.ok(!lineCovers(0, 1, 2, 0, 1, 0));
  // Drawn backwards (dx + dy < 0) it is flipped to run forwards first.
  assert.ok(lineCovers(2, 2, 0, 0, 1, 1));
  assert.ok(lineCovers(0, 0, 0, 0, 0, 0));
});

test('minimap picture: turned onto the widget from its middle, 16.16, rounded down', () => {
  // Facing north: a straight copy around the middles (76 -> 84).
  assert.deepEqual(minimapPictureSpot(76, 76, 152, 152, 168, 0), [84, 84]);
  assert.deepEqual(minimapPictureSpot(86, 70, 152, 152, 168, 0), [94, 78]);
  // A quarter turn (4096): sin 65536, cos trunc(65536 * 6e-17) = 0. Ten right of the middle shows ten up (north).
  assert.deepEqual(minimapPictureSpot(86, 76, 152, 152, 168, 4096), [84, 74]);
  // An eighth (2048): sin = cos = 46340. One right: x 84 + 0.707 -> 84, y 84 - 0.707 -> 83.
  assert.deepEqual(minimapPictureSpot(77, 76, 152, 152, 168, 2048), [84, 83]);
  // An odd-sized widget halves cut: 151 -> 75.
  assert.deepEqual(minimapPictureSpot(75, 75, 151, 151, 167, 0), [83, 83]);
  // The fine turn from a 2048-unit yaw (newer recordings carry eighths).
  assert.equal(minimapTurn(512), 4096);
  assert.equal(minimapTurn(10.875), 87);
  assert.equal(minimapTurn(2047.95), 0);
});

test('minimap on the top plane under a bridge: the shifted level is past the last, so nothing is drawn there (no throw)', () => {
  // A bridge flag on level 1 shifts the drawn level up by one; on plane 3 that is level 4, which
  // doesn't exist (the client's bridge-shifted scene has no tile there). This used to throw and blank
  // the whole minimap.
  const scene = wallScene(
    [
      [1, 1, 1, 0, 0, false], // under the bridge flag
      [2, 2, 1, 0, 0, false],
    ],
    [],
  );
  scene.tileRenderFlags[1][1][1] = 2;
  const loader = { load: () => ({ mapSceneId: -1, sizeX: 1, sizeY: 1 }) } as unknown as LocTypeLoader;
  const r = new MinimapRenderer(loader, []);
  const px = r.renderMinimap(scene, 3);
  assert.equal(px.filter((c) => c !== 0).length, 4, 'only the unflagged tile’s wall');
  const w = 16;
  // Tile (2,2): image rows 4-7, column 8 (west side).
  assert.deepEqual([4, 5, 6, 7].map((y) => px[y * w + 8]), [WALL, WALL, WALL, WALL]);
});

test('minimap: dots land on whole pixels the client way (distance cut to pixels, turned, rounded down)', () => {
  // Facing north at 4 pixels a tile: 2.9 tiles east is 11 pixels (11.6 cut), 1 tile south is 4 down.
  assert.deepEqual(minimapSpot(371, -128, 4, 0), [11, 4]);
  // Facing south: east is left, and the sums round down (-11, -4), not to nearest.
  assert.deepEqual(minimapSpot(371, -128, 4, 1024), [-11, -4]);
  // A spot under a pixel away shows on the player's pixel.
  assert.deepEqual(minimapSpot(20, 20, 4, 0), [0, 0]);
  // Zoomed in to 8 a tile: twice as far.
  assert.deepEqual(minimapSpot(128, 0, 8, 0), [8, 0]);
});

test('minimap: the client\'s own sprites round the northward distance down, RuneLite\'s overlays the downward one', () => {
  // Straight turns: the sums are whole, both agree.
  for (const yaw of [0, 512, 1024, 1536]) assert.deepEqual(minimapSpriteSpot(371, -128, 4, yaw), minimapSpot(371, -128, 4, yaw), `yaw ${yaw}`);
  // Turned a little (yaw 17): 3 tiles north turns to 11.98 pixels up. The client's drawSpriteOnMinimap
  // rounds the 11.98 up-distance down (11 up); RuneLite's localToMinimap rounds -11.98 down (12 up).
  assert.deepEqual(minimapSpriteSpot(0, 384, 4, 17), [0, -11]);
  assert.deepEqual(minimapSpot(0, 384, 4, 17), [0, -12]);
  // x is the same sum in both.
  assert.equal(minimapSpriteSpot(371, 200, 4, 300)[0], minimapSpot(371, 200, 4, 300)[0]);
});

test('minimap image: grown past an outdoor scene so the map fills the ring, as the client\'s 104-tile scene does', () => {
  // An outdoor scene the camera needs (45 tiles): the image reaches MINIMAP_PAD tiles further each way.
  const b = minimapBounds({ baseX: 1223, baseY: 3537, sizeX: 45, sizeY: 45 })!;
  assert.deepEqual(b, { baseX: 1223 - MINIMAP_PAD, baseY: 3537 - MINIMAP_PAD, sizeX: 45 + 2 * MINIMAP_PAD, sizeY: 45 + 2 * MINIMAP_PAD });
  // A player on the old edge still has the ring's corner reach (27 tiles at zoom 4) of map round them.
  assert.ok(MINIMAP_PAD >= 27);
  // An instance (104 tiles, the client's whole 13 x 13 chunks) is all there is.
  assert.equal(minimapBounds({ baseX: 6400, baseY: 4000, sizeX: 104, sizeY: 104 }), null);
});

// A player-owned house from Ahmed's live stream on beta (stream 7, 2026-12-14), as decoded: the instance at
// 13928,7144, and some of the `dl` the house sent once it loaded. The room templates have a placeholder
// window (13830, which the client marks red) in every window slot; the house puts its own wall (56157,
// not interactive) there, and the client's minimap draws that, not the template's.
const HOUSE_BASE = { baseX: 13928, baseY: 7144, sizeX: 104, sizeY: 104 };
const HOUSE_DL = [
  [56157, 13983, 7197, 0, 384],
  [56157, 13976, 7197, 0, 256],
  [56157, 13981, 7199, 0, 320],
  [33410, 13979, 7203, 0, 330], // the Portal Nexus: scenery (shape 10), recorded on its middle tile
].flat();

test('recorded locs: what came (dl) and what went (dr), carried until the next update, the same object while unchanged', () => {
  const frames = [
    [0, 0, [], [], [], { dl: HOUSE_DL }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { dr: [13830, 13983, 7197, 0, 0x180] }],
    [1800, 0, [], [], [], { dl: [] }],
  ];
  const t = recordedLocsByTick(frames);
  assert.equal(t[0].added.length, 4);
  assert.equal(t[0].removed.length, 0);
  assert.equal(t[1], t[0], 'nothing new: the same object (the minimap is not drawn again)');
  assert.deepEqual(t[2].added, t[0].added, 'dl kept while dr changes');
  assert.deepEqual(t[2].removed.map((l) => l.id), [13830]);
  assert.equal(t[3].added.length, 0);
  assert.equal(t[3].removed.length, 1);
  assert.deepEqual(recordedLocsByTick([[0, 0, [], [], [], null]])[0], { added: [], removed: [] }, 'older recordings: none');
});

test('recorded locs key: equal locs give one key whatever object carries them (a live batch or a key frame repeating dl draws nothing again)', () => {
  const a = recordedLocsByTick([[0, 0, [], [], [], { dl: HOUSE_DL }]])[0];
  const again = recordedLocsByTick([[0, 0, [], [], [], { dl: HOUSE_DL }], [600, 0, [], [], [], { dl: HOUSE_DL }]]);
  assert.notEqual(again[0], a);
  assert.equal(recordedLocsKey(again[0]), recordedLocsKey(a));
  assert.equal(recordedLocsKey(again[1]), recordedLocsKey(a), 'a key frame repeating dl');
  const moved = recordedLocsByTick([[0, 0, [], [], [], { dl: HOUSE_DL, dr: [13830, 13983, 7197, 0, 0x180] }]])[0];
  assert.notEqual(recordedLocsKey(moved), recordedLocsKey(a), 'a change is a new key');
});

test('recorded locs in a map: scene tiles, scenery at its south-west tile, outside the map left out', () => {
  const sizes = new Map([[33410, [3, 3]]]);
  const cache = { locTypes: { load: (id: number) => ({ sizeX: sizes.get(id)?.[0] ?? 1, sizeY: sizes.get(id)?.[1] ?? 1 }) } } as unknown as ReplayCache;
  const [locs] = recordedLocsByTick([[0, 0, [], [], [], { dl: [...HOUSE_DL, 56157, 13000, 7000, 0, 256] }]]);
  const c = sceneLocChanges(cache, HOUSE_BASE, locs);
  assert.deepEqual(c.added[0], { id: 56157, tileX: 55, tileY: 53, level: 0, type: 0, rotation: 2 });
  assert.deepEqual(c.added[1], { id: 56157, tileX: 48, tileY: 53, level: 0, type: 0, rotation: 0 });
  assert.deepEqual(c.added[3], { id: 33410, tileX: 50, tileY: 58, level: 0, type: 10, rotation: 1 }, 'a 3x3 one tile in from its middle');
  assert.equal(c.added.length, 4, 'the one outside the map is left out');
});

test('minimap with recorded locs: the house\'s own wall over the template\'s window, walls that came, map locs that went', () => {
  const WINDOW = 13830;
  const HOUSE_WALL = 56157;
  // Tile (0,3) west side: the template's window (red). Tile (1,3) north side: a plain map wall that went (dr).
  // Tile (2,3): nothing in the map; a wall came there (dl).
  const scene = wallScene(
    [
      [0, 3, WINDOW, 0, 0, true],
      [1, 3, 1, 0, 1, false],
      [3, 3, 1, 0, 1, false],
    ],
    [],
  );
  const loader = { load: (id: number) => ({ mapSceneId: -1, sizeX: 1, sizeY: 1, isInteractive: id === WINDOW ? 1 : 0 }) } as unknown as LocTypeLoader;
  const r = new MinimapRenderer(loader, []);
  const w = 16;
  const before = r.renderMinimap(scene, 0);
  assert.equal(before[0], DOOR, 'without the recording: the template window, red (the dotted outline in the report)');
  const px = r.renderMinimap(scene, 0, {
    added: [
      { id: HOUSE_WALL, tileX: 0, tileY: 3, level: 0, type: 0, rotation: 0 },
      { id: HOUSE_WALL, tileX: 2, tileY: 3, level: 0, type: 0, rotation: 1 },
    ],
    removed: [
      { id: 1, tileX: 1, tileY: 3, level: 0, type: 0, rotation: 1 },
      // Gone, but another loc stands there now: the map's own stays.
      { id: 99, tileX: 3, tileY: 3, level: 0, type: 0, rotation: 1 },
    ],
  });
  const at = (x: number, y: number) => px[y * w + x];
  assert.deepEqual([0, 1, 2, 3].map((y) => at(0, y)), [WALL, WALL, WALL, WALL], 'the house wall, white, in the window slot');
  assert.deepEqual([4, 5, 6, 7].map((x) => at(x, 0)), [0, 0, 0, 0], 'the map wall that went is not drawn');
  assert.deepEqual([8, 9, 10, 11].map((x) => at(x, 0)), [WALL, WALL, WALL, WALL], 'the wall that came is drawn');
  assert.deepEqual([12, 13, 14, 15].map((x) => at(x, 0)), [WALL, WALL, WALL, WALL], 'a different loc gone: the map\'s stays');
  // Drawn again without changes: the map as it is.
  assert.equal(r.renderMinimap(scene, 0)[0], DOOR);
});

test('compass: turned with the client\'s sums (whole-pixel centres, 16.16 fixed point, rounded down)', () => {
  // The client's turn: sine and cosine of yaw / 326.11, truncated to 16.16.
  assert.deepEqual(compassTurn(0), [0, 65536]);
  assert.deepEqual(compassTurn(512), [65535, 50]);
  // Not turned: the 35 px mask's centre pixel (17) shows the 51 px sprite's centre pixel (25), the rest one for one.
  assert.deepEqual(compassPixel(17, 17, 35, 35, 51, 51, 0), [25, 25]);
  assert.deepEqual(compassPixel(0, 0, 35, 35, 51, 51, 0), [8, 8]);
  // A quarter turn: the mask's left middle shows the sprite's bottom middle. Half-pixel centres (17.5, 25.5)
  // and rounding the sum instead put it two rows lower and a column right (25, 43): the needle drawn off centre.
  assert.deepEqual(compassPixel(0, 17, 35, 35, 51, 51, 512), [24, 41]);
  assert.deepEqual(compassPixel(34, 17, 35, 35, 51, 51, 512), [25, 8]);
  // A half turn: top and bottom swap.
  assert.deepEqual(compassPixel(17, 0, 35, 35, 51, 51, 1024), [24, 41]);
  assert.deepEqual(compassPixel(17, 34, 35, 35, 51, 51, 1024), [25, 8]);
});

test('POH plugin icons: carried until they change, bad entries left out', () => {
  const h = 'a'.repeat(64);
  const frames = [
    [0, 0, [], [], [], { poh: [1567168, 37568, { $img: h }, -5, 3, { $img: h }, 7, 8, 'x'] }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { poh: [] }],
  ];
  const t = pohIconsByTick(frames);
  assert.deepEqual(t[0], [{ x: 1567168, y: 37568, hash: h }]);
  assert.equal(t[1], t[0]);
  assert.deepEqual(t[2], []);
});
