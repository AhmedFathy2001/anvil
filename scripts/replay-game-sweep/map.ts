/**
 * Map squares (check 1): every map square built as the viewer builds a replay's map (buildSceneGeometry,
 * every level), and every loc its files place followed into the scene: placed, given a model, drawn.
 * With --templates <file> the same runs over recorded instance templates (as the viewer builds them).
 *
 * Classes: build exceptions, non-finite heights or vertices, floor ids without a definition, loc ids
 * beyond the config, locs the files place that the scene leaves out (and why: no model for that shape,
 * model file missing, model empty), multi-state locs whose default state shows nothing (the replay
 * knows no varbits, so these are hidden whatever the player saw), and locs whose model fails.
 *
 *   npx tsx scripts/replay-game-sweep/map.ts [--shard i/n] [--templates file] [--only mx,my]
 */
import { readFileSync } from 'node:fs';

import { IDX } from '../../src/lib/replay3d/cache.ts';
import { INSTANCE_TILES, parseInstance, type InstanceTemplate } from '../../src/lib/replay3d/instance.ts';
import { instanceArea, sceneBoundsFor, type SceneBounds } from '../../src/lib/replay3d/planner.ts';
import { Model } from '../../src/lib/replay3d/rs/model/Model.ts';
import { getIdFromTag } from '../../src/lib/replay3d/rs/scene/entity/EntityTag.ts';
import { LocEntity } from '../../src/lib/replay3d/rs/scene/entity/LocEntity.ts';
import type { Scene } from '../../src/lib/replay3d/rs/scene/Scene.ts';
import { buildSceneGeometry, mapLocModel } from '../../src/lib/replay3d/three/sceneMesh.ts';
import { decodeLocs, decodeTerrain, errClass, Findings, mapSquares, openCache, opt, PLANES, shardOf, SQ, tIdx } from './common.ts';

const argv = process.argv.slice(2);
const shard = shardOf(argv);
const cache = openCache();
const WIDE = cache.sceneBuilder.newTerrainFormat;
const f = new Findings('map');
const LOC_COUNT = cache.locTypes.getCount();
const UL_COUNT = cache.underlays.getCount();
const OV_COUNT = cache.overlays.getCount();

/** Loc type 10/11 share the "normal" shape; walls 0-3, wall decorations 4-8, roofs 12-21, floor 22. */
const shapeName = (t: number) => (t <= 3 ? 'wall' : t <= 8 ? 'wall decoration' : t === 9 ? 'diagonal wall' : t <= 11 ? 'normal' : t <= 21 ? 'roof' : 'floor decoration');

interface Placed {
  ent: unknown;
  tag: unknown;
}

/** Scene objects by `${id},${originX},${originY}` (scene tiles). */
function sceneObjects(scene: Scene): Map<string, Placed[]> {
  const out = new Map<string, Placed[]>();
  const add = (tag: unknown, x: number, y: number, ent: unknown) => {
    const k = `${getIdFromTag(tag as never)},${x},${y}`;
    out.set(k, [...(out.get(k) ?? []), { ent, tag }]);
  };
  for (let l = 0; l < scene.levels; l++)
    for (let x = 0; x < scene.sizeX; x++)
      for (let y = 0; y < scene.sizeY; y++) {
        const t = scene.tiles[l][x][y];
        if (!t) continue;
        if (t.floorDecoration) add(t.floorDecoration.tag, x, y, t.floorDecoration.entity);
        if (t.wall) add(t.wall.tag, x, y, t.wall.entity0 ?? t.wall.entity1);
        if (t.wallDecoration) add(t.wallDecoration.tag, x, y, t.wallDecoration.entity0);
        for (const lc of t.locs) if (lc.startX === x && lc.startY === y) add(lc.tag, x, y, lc.entity);
      }
  return out;
}

/** Why a loc type has no model for a shape: none in its config for it, or files missing/empty. */
function modelProblem(id: number, type: number): string | null {
  const lt = cache.locTypes.load(id);
  const want = type === 11 ? 10 : type;
  if (!lt.models?.length) return 'config has no models';
  if (lt.types) {
    const k = lt.types.indexOf(want);
    if (k < 0) return `config has no model for its shape (${shapeName(type)})`;
    for (const m of lt.models[k]) if (!cache.store.holds(IDX.MODELS, m)) return 'model file not in the cache';
    return null;
  }
  if (want !== 10) return `config without shapes, placed as ${shapeName(type)} (client: only "normal" gets the model)`;
  for (const m of lt.models[0]) if (!cache.store.holds(IDX.MODELS, m)) return 'model file not in the cache';
  return null;
}

/** An empty loc model: empty as stored (an invisible blocker; the client draws nothing either) or made empty here. */
function emptyClass(id: number, type: number): string {
  const lt = cache.locTypes.load(id);
  const k = lt.types ? Math.max(0, lt.types.indexOf(type === 11 ? 10 : type)) : 0;
  const stored = (lt.models?.[k] ?? []).every((m) => (cache.models.getModel(m)?.faceCount ?? 0) === 0);
  return stored ? 'loc model empty in the cache (invisible in the client too)' : 'loc drawn with an empty model (the stored model has faces)';
}

/** Builds and checks one scene; `files` gives the loc records placed, in scene tiles. */
function checkScene(label: string, bounds: SceneBounds, placed: { id: number; x: number; y: number; level: number; type: number; rot: number }[], terrainChecks: () => void): void {
  let built;
  try {
    built = buildSceneGeometry(cache, bounds, 0, () => 0);
  } catch (e) {
    f.add(errClass('scene build', e), label);
    return;
  }
  f.total('scenes built');
  const scene = built.scene;
  let nanH = 0;
  for (let l = 0; l < PLANES; l++) for (let x = 0; x <= scene.sizeX; x++) for (let y = 0; y <= scene.sizeY; y++) if (!Number.isFinite(scene.tileHeights[l][x]?.[y] ?? 0)) nanH++;
  if (nanH) f.add('scene: non-finite tile heights', label, `${nanH}`);
  let nanV = 0;
  for (const ch of built.chunks)
    for (const g of [ch.opaque, ch.alpha, ch.decal, ch.decalAlpha]) {
      const a = g?.getAttribute('position')?.array as ArrayLike<number> | undefined;
      if (a) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) nanV++;
    }
  if (nanV) f.add('scene: non-finite vertex positions', label, `${nanV}`);
  terrainChecks();
  // The draw distance centres where the camera's ray meets built.groundY: the mean height of every tile
  // of the viewer's plane, void included. Where that is far from the floor people stand on, the
  // focus (and the 25-tile draw distance) lands off the floor. Per plane that has floor, as if the
  // player stood there (groundY is built for one plane; the same mean is taken here for each).
  for (let p = 0; p < PLANES; p++) {
    let all = 0;
    let n = 0;
    let fl = 0;
    let fn = 0;
    for (let x = 0; x < scene.sizeX; x++)
      for (let y = 0; y < scene.sizeY; y++) {
        const h = scene.tileHeights[p][x][y];
        all += h;
        n++;
        if (scene.tileUnderlays[p][x][y] || scene.tileOverlays[p][x][y]) {
          fl += h;
          fn++;
        }
      }
    if (fn < 64) continue;
    const off = (all / n - fl / fn) / 128;
    if (Math.abs(off) >= 2) f.add(`scene: draw-distance focus height (groundY) off the floor by ${Math.abs(off) >= 6 ? '>= 6' : '2-6'} tiles`, `${label} plane ${p}`, `groundY ${(-all / n / 128).toFixed(2)} floor ${(-fl / fn / 128).toFixed(2)} tiles (floor ${fn} of ${n} tiles)`, label);
  }
  const objs = sceneObjects(scene);
  for (const l of placed) {
    // Locs on the scene's outer ring are left out by the client too.
    if (l.x <= 0 || l.y <= 0 || l.x >= scene.sizeX - 1 || l.y >= scene.sizeY - 1) continue;
    f.total('locs followed');
    const id = `${label} loc ${l.id} at scene ${l.x},${l.y} plane ${l.level} type ${l.type} rot ${l.rot}`;
    if (l.id >= LOC_COUNT) {
      f.add('loc: id beyond the loc config count', id, `${l.id} >= ${LOC_COUNT}`, String(l.id));
      continue;
    }
    const lt = cache.locTypes.load(l.id);
    const name = lt.name && lt.name !== 'null' ? lt.name : '';
    const thing = String(l.id);
    const list = objs.get(`${l.id},${l.x},${l.y}`);
    if (!list?.length) {
      const why = lt.transforms ? 'multi-state loc not placed' : (modelProblem(l.id, l.type) ?? 'not placed though its model is there');
      f.add(`loc not in the scene: ${why}`, id, name, thing);
      continue;
    }
    const o = list.shift()!;
    if (o.ent instanceof Model) {
      if (o.ent.faceCount <= 0) f.add(emptyClass(l.id, l.type), id, name, thing);
      continue;
    }
    if (o.ent instanceof LocEntity) {
      if (lt.transforms) {
        let t;
        try {
          t = lt.transform(cache.varManager, cache.locTypes);
        } catch (e) {
          f.add(errClass('loc transform', e), id, name, thing);
          continue;
        }
        if (!t) {
          f.add(`loc hidden: multi-state, default state shows nothing (${shapeName(l.type)})`, id, `${name} varbit ${lt.transformVarbit ?? -1} varp ${lt.transformVarp ?? -1} states ${lt.transforms.join(',')}`, thing);
          continue;
        }
      }
      let m;
      try {
        m = mapLocModel(cache, scene, o.ent, -1);
      } catch (e) {
        f.add(errClass('loc model', e), id, name, thing);
        continue;
      }
      if (!m) f.add(`loc drawn as nothing: ${lt.transforms ? 'its default state has no model for the shape' : 'no model'} (${shapeName(l.type)})`, id, name, thing);
      else if (m.model.faceCount <= 0) f.add(emptyClass(l.id, l.type), id, name, thing);
      continue;
    }
    if (!o.ent) f.add(`loc placed without a model: ${modelProblem(l.id, l.type) ?? 'model there but not built'}`, id, name, thing);
  }
}

function floorChecks(label: string, mx: number, my: number): void {
  const d = cache.mapFiles.getTerrainData(mx, my);
  if (!d) return;
  const r = decodeTerrain(d, WIDE);
  if (r.short) f.add('terrain: file ends before every tile is read', label);
  for (let l = 0; l < PLANES; l++)
    for (let x = 0; x < SQ; x++)
      for (let y = 0; y < SQ; y++) {
        const i = tIdx(l, x, y);
        if (r.ul[i] && r.ul[i] - 1 >= UL_COUNT) f.add('terrain: underlay id without a definition', `${label} tile ${x},${y} plane ${l}`, `${r.ul[i]} (count ${UL_COUNT})`, `${label}`);
        if (r.ov[i] && r.ov[i] - 1 >= OV_COUNT) f.add('terrain: overlay id without a definition', `${label} tile ${x},${y} plane ${l}`, `${r.ov[i]} (count ${OV_COUNT})`, `${label}`);
      }
}

function runSquares(): void {
  const only = opt(argv, '--only');
  const squares = only ? [only.split(',').map(Number) as [number, number]] : mapSquares(cache).filter((_, k) => k % shard.n === shard.i);
  let n = 0;
  cache.setInstance(null);
  for (const [mx, my] of squares) {
    if (!cache.mapFiles.getTerrainData(mx, my)) continue;
    const label = `square ${mx},${my} (region ${(mx << 8) | my}, world ${mx * SQ},${my * SQ})`;
    // A margin of 8 tiles so the square's own edge locs aren't on the scene's ring.
    const M = 8;
    const bounds = { baseX: mx * SQ - M, baseY: my * SQ - M, sizeX: SQ + 2 * M, sizeY: SQ + 2 * M };
    const locData = cache.mapFiles.getLocData(mx, my, new Map());
    const placed = locData ? decodeLocs(locData).map((l) => ({ ...l, x: l.x + M, y: l.y + M })) : [];
    checkScene(label, bounds, placed, () => floorChecks(label, mx, my));
    if (++n % 100 === 0) console.error(`[map ${shard.i}/${shard.n}] ${n}/${squares.length}`);
  }
}

function runTemplates(file: string): void {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown[];
  raw.forEach((v, n) => {
    if (n % shard.n !== shard.i) return;
    const t = parseInstance(v) as InstanceTemplate;
    if (!t) return;
    const label = `template ${n} (${t.baseX},${t.baseY})`;
    cache.setInstance(t);
    const bounds = sceneBoundsFor(instanceArea(t, { x: t.baseX + 52, y: t.baseY + 52, plane: 0, radius: 1 }));
    const placed: { id: number; x: number; y: number; level: number; type: number; rot: number }[] = [];
    for (let mx = t.baseX >> 6; mx <= (t.baseX + INSTANCE_TILES) >> 6; mx++)
      for (let my = t.baseY >> 6; my <= (t.baseY + INSTANCE_TILES) >> 6; my++) {
        const d = cache.mapFiles.getLocData(mx, my, new Map());
        if (d) for (const l of decodeLocs(d)) placed.push({ ...l, x: mx * SQ + l.x - bounds.baseX, y: my * SQ + l.y - bounds.baseY });
      }
    checkScene(label, bounds, placed, () => {});
    cache.setInstance(null);
  });
}

const t0 = performance.now();
const tfile = opt(argv, '--templates');
if (tfile) runTemplates(tfile);
else runSquares();
const name = tfile ? `map-templates-${tfile.replace(/.*\//, '').replace(/\.json$/, '')}${shard.n > 1 ? `-${shard.i}` : ''}` : `map${shard.n > 1 ? `-${shard.i}` : ''}${opt(argv, '--only') ? '-one' : ''}`;
const file = f.write(name, { seconds: (performance.now() - t0) / 1000, argv });
console.error(`wrote ${file}: ${[...f.counts.values()].reduce((a, b) => a + b, 0)} findings in ${f.counts.size} classes; ${JSON.stringify(f.totals)}`);
