/**
 * A top-down picture of one recorded template as the replay builds it, for the instance classes:
 * floor tiles shaded by height on one plane (void black), the template's copied chunks outlined in
 * green, floor corners the client would put elsewhere (the empty-chunk rule, instances.ts --mode
 * edges) in red, and optionally a scene area's bounds (plan.ts) in blue.
 *
 *   npx tsx scripts/replay-game-sweep/render.ts --templates <file> --index n --plane p [--bounds '{"baseX":..,"baseY":..,"sizeX":..,"sizeY":..}'] [--name x]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import sharp from 'sharp';

import { INSTANCE_TILES, parseInstance } from '../../src/lib/replay3d/instance.ts';
import { instanceArea, sceneBoundsFor, type SceneBounds } from '../../src/lib/replay3d/planner.ts';
import { openCache, opt, OUT } from './common.ts';

const argv = process.argv.slice(2);
const cache = openCache();
const all = JSON.parse(readFileSync(opt(argv, '--templates')!, 'utf8')) as unknown[];
const index = Number(opt(argv, '--index') ?? 0);
const plane = Number(opt(argv, '--plane') ?? 0);
const t = parseInstance(all[index])!;
const area: SceneBounds | null = opt(argv, '--bounds') ? JSON.parse(opt(argv, '--bounds')!) : null;
cache.setInstance(t);
const built = sceneBoundsFor(instanceArea(t, { x: t.baseX + 52, y: t.baseY + 52, plane: 0, radius: 1 }));
// Draw a window covering the template and the given bounds.
const x0 = Math.min(t.baseX, area?.baseX ?? Infinity) - 4;
const y0 = Math.min(t.baseY, area?.baseY ?? Infinity) - 4;
const x1 = Math.max(t.baseX + INSTANCE_TILES, area ? area.baseX + area.sizeX : -Infinity) + 4;
const y1 = Math.max(t.baseY + INSTANCE_TILES, area ? area.baseY + area.sizeY : -Infinity) + 4;
const scene = cache.sceneBuilder.buildScene(built.baseX, built.baseY, built.sizeX, built.sizeY, true);
cache.setInstance(null);
const S = 6;
const W = (x1 - x0) * S;
const H = (y1 - y0) * S;
const px = Buffer.alloc(W * H * 3);
const put = (wx: number, wy: number, rgb: [number, number, number], full = true, inset = 0) => {
  const bx = (wx - x0) * S;
  const by = (y1 - 1 - wy) * S;
  for (let a = inset; a < S - inset; a++)
    for (let b = inset; b < S - inset; b++) {
      if (!full && a > inset && a < S - 1 - inset && b > inset && b < S - 1 - inset) continue;
      const i = ((by + b) * W + bx + a) * 3;
      if (i >= 0 && i + 2 < px.length) [px[i], px[i + 1], px[i + 2]] = rgb;
    }
};
let lo = Infinity;
let hi = -Infinity;
for (let x = 0; x < scene.sizeX; x++)
  for (let y = 0; y < scene.sizeY; y++)
    if (scene.tileUnderlays[plane][x][y] || scene.tileOverlays[plane][x][y]) {
      lo = Math.min(lo, scene.tileHeights[plane][x][y]);
      hi = Math.max(hi, scene.tileHeights[plane][x][y]);
    }
for (let x = 0; x < scene.sizeX; x++)
  for (let y = 0; y < scene.sizeY; y++) {
    if (!scene.tileUnderlays[plane][x][y] && !scene.tileOverlays[plane][x][y]) continue;
    // The steepest corner of the tile: where a corner is far from the tile's own height, it's a spike.
    const h = scene.tileHeights[plane];
    const own = h[x][y];
    const steep = Math.max(Math.abs(h[x + 1][y] - own), Math.abs(h[x][y + 1] - own), Math.abs(h[x + 1][y + 1] - own));
    const g = hi > lo ? 70 + Math.round((150 * (hi - own)) / (hi - lo)) : 160;
    put(built.baseX + x, built.baseY + y, steep >= 240 ? [230, 40, 40] : [g, g, g]);
  }
for (let i = 0; i < 13; i++)
  for (let j = 0; j < 13; j++) {
    if (t.chunks[plane][i * 13 + j] === -1) continue;
    for (let a = 0; a < 8; a++)
      for (let b = 0; b < 8; b++) if (a === 0 || b === 0 || a === 7 || b === 7) put(t.baseX + i * 8 + a, t.baseY + j * 8 + b, [40, 200, 80], false, 2);
  }
if (area)
  for (let x = area.baseX; x < area.baseX + area.sizeX; x++)
    for (let y = area.baseY; y < area.baseY + area.sizeY; y++)
      if (x === area.baseX || y === area.baseY || x === area.baseX + area.sizeX - 1 || y === area.baseY + area.sizeY - 1) put(x, y, [60, 120, 255]);
const dir = path.join(OUT, 'renders');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${opt(argv, '--name') ?? `template-${index}`}-plane${plane}.png`);
void sharp(px, { raw: { width: W, height: H, channels: 3 } })
  .png()
  .toFile(file)
  .then(() => console.error(`wrote ${file} (north up; red: floor tiles with a corner a level or more off their own height)`));
