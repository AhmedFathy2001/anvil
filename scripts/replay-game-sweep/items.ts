/**
 * Ground items (check 3, the part the earlier sweep leaves out): every item, at quantity 1 and at each
 * stack size its stack variants (countObj) start at, built as the scene builds a ground item
 * (dynamicLocs.ts groundItemObjects: iconModel(iconSpec(id, qty))), with the obj's resize, recolours
 * and retextures. Loc, npc, worn-item and animation models are swept by scripts/replay-sweep.
 *
 * Classes: throws, no model for an item that has one, empty or non-finite models, absurd sizes (a
 * ground item many tiles across), textures the cache doesn't define, recolour lists that don't line up
 * or whose source colours the model doesn't have.
 *
 *   npx tsx scripts/replay-game-sweep/items.ts [--shard i/n]
 */
import { iconModel, iconSpec } from '../../src/lib/replay3d/hud/itemIcon.ts';
import { errClass, Findings, openCache, shardOf } from './common.ts';

const argv = process.argv.slice(2);
const shard = shardOf(argv);
const cache = openCache();
const f = new Findings('items');
const t0 = performance.now();
const count = cache.objTypes.getCount();
const TILE = 128;

for (let id = shard.i; id < count; id += shard.n) {
  const o = cache.objTypes.load(id);
  if (o.name === 'null' && o.noteTemplate < 0 && o.placeholderTemplate < 0) continue;
  f.total('items');
  const qtys = new Set([1]);
  if (o.countObj) o.countObj.forEach((c, k) => c > 0 && o.countCo[k] > 0 && qtys.add(o.countCo[k]));
  for (const qty of qtys) {
    const label = `item ${id}${qty > 1 ? ` x${qty}` : ''} ${o.name}`;
    let spec;
    let m;
    try {
      spec = iconSpec(cache, id, qty);
      m = iconModel(cache, spec);
    } catch (e) {
      f.add(errClass('ground item', e), label);
      continue;
    }
    f.total('ground models');
    const v = spec.view;
    if (!m) {
      if (v.model !== undefined && v.model >= 0) f.add(`ground item: no model built though the obj names one`, label, `model ${v.model}`);
      continue;
    }
    if (m.faceCount <= 0 || m.verticesCount <= 0) {
      f.add('ground item: empty model', label, `model ${v.model}`);
      continue;
    }
    let bad = 0;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const axes = [m.verticesX, m.verticesY, m.verticesZ];
    for (let i = 0; i < m.verticesCount; i++)
      for (let a = 0; a < 3; a++) {
        const val = axes[a][i];
        if (!Number.isFinite(val)) bad++;
        else {
          if (val < lo[a]) lo[a] = val;
          if (val > hi[a]) hi[a] = val;
        }
      }
    if (bad) f.add('ground item: non-finite vertices', label, `${bad}`);
    const across = Math.max(hi[0] - lo[0], hi[2] - lo[2]) / TILE;
    const tall = (hi[1] - lo[1]) / TILE;
    const resized = spec.obj.resizeX !== 128 || spec.obj.resizeY !== 128 || spec.obj.resizeZ !== 128;
    const size = (n: number) => (n >= 8 ? '>= 8 tiles' : n >= 4 ? '4-8 tiles' : '2-4 tiles');
    if (across >= 2) f.add(`ground item: ${size(across)} across${resized ? ' (resized)' : ''}`, label, `${across.toFixed(1)} x ${tall.toFixed(1)} tiles, model ${v.model}, resize ${spec.obj.resizeX},${spec.obj.resizeY},${spec.obj.resizeZ}`);
    else if (tall >= 3) f.add(`ground item: ${size(tall)} tall${resized ? ' (resized)' : ''}`, label, `${across.toFixed(1)} x ${tall.toFixed(1)} tiles, model ${v.model}`);
    if (m.faceTextures) {
      const missing = new Set<number>();
      for (let i = 0; i < m.faceCount; i++) if (m.faceTextures[i] >= 0 && !cache.textures.definitions.has(m.faceTextures[i])) missing.add(m.faceTextures[i]);
      if (missing.size) f.add('ground item: face texture not in the cache', label, [...missing].join(','));
    }
    // Recolours as the obj (or a banknote's template) lists them.
    const src = spec.noteOf !== undefined ? v : spec.obj;
    if (src.recolorFrom && (!src.recolorTo || src.recolorTo.length !== src.recolorFrom.length)) f.add('ground item: recolour lists differ in length', label, `${src.recolorFrom.length} vs ${src.recolorTo?.length}`);
    if (src.retextureFrom && (!src.retextureTo || src.retextureTo.length !== src.retextureFrom.length)) f.add('ground item: retexture lists differ in length', label, '');
    if (src.recolorFrom?.length && v.model !== undefined && v.model >= 0) {
      const md = cache.models.getModel(v.model);
      if (md) {
        const have = new Set<number>();
        for (let i = 0; i < md.faceCount; i++) have.add(md.faceColors[i]);
        const none = src.recolorFrom.filter((c) => !have.has(c));
        if (none.length === src.recolorFrom.length) f.add('ground item: no recolour source colour is on the model (recolours do nothing)', label, `from ${src.recolorFrom.join(',')} model ${v.model}`);
      }
    }
  }
}
const file = f.write(`items${shard.n > 1 ? `-${shard.i}` : ''}`, { seconds: (performance.now() - t0) / 1000, argv });
console.error(`wrote ${file}: ${[...f.counts.values()].reduce((a, b) => a + b, 0)} findings in ${f.counts.size} classes; ${JSON.stringify(f.totals)}`);
