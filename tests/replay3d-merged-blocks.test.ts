import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { disposeBuilt, MERGE_CHUNKS, mergedBlocks, mergedBlocksSteps } from '../src/lib/replay3d/three/ReplayRenderer.ts';
import { CHUNK_TILES, type BuiltScene } from '../src/lib/replay3d/three/sceneMesh.ts';

/** A triangle's geometry, logging when it is disposed. */
function tri(name: string, gone: string[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
  g.addEventListener('dispose', () => gone.push(name));
  return g;
}

/** Two blocks' worth of chunks on level 0 (the second a block further east), one with a see-through part. */
function map(gone: string[]): BuiltScene {
  const span = CHUNK_TILES * MERGE_CHUNKS;
  const chunk = (x: number, y: number, name: string, alpha = false) => ({
    centerX: x + CHUNK_TILES / 2,
    centerY: y + CHUNK_TILES / 2,
    level: 0,
    opaque: tri(`${name}.opaque`, gone),
    decal: null,
    alpha: alpha ? tri(`${name}.alpha`, gone) : null,
    decalAlpha: null,
  });
  return { chunks: [chunk(0, 0, 'a'), chunk(CHUNK_TILES, 0, 'b', true), chunk(span, 0, 'c')] } as unknown as BuiltScene;
}

test('a map built ahead is merged a block at a time, and the swap finishes a merge left part way', () => {
  const gone: string[] = [];
  const built = map(gone);
  const steps = mergedBlocksSteps(built);
  assert.equal(steps.next().done, false, 'one block merged, then a pause');
  // The swap comes before the merge is done: it finishes it rather than start again.
  const blocks = mergedBlocks(built);
  assert.equal(blocks.length, 2);
  assert.equal(mergedBlocks(built), blocks, 'done once');
  assert.equal(built.chunks.every((c) => !c.opaque), true, "the chunks' own opaque geometry is in the blocks now");
  assert.deepEqual(gone.sort(), ['a.opaque', 'b.opaque'], 'merged into one: the parts go');
});

test('a map passed by lets go of all its geometry, merged blocks and see-through chunks alike', () => {
  const gone: string[] = [];
  const built = map(gone);
  const blocks = mergedBlocks(built);
  gone.length = 0;
  const merged: string[] = [];
  blocks.forEach((b, i) => b.opaque?.addEventListener('dispose', () => merged.push(`block${i}`)));
  disposeBuilt(built);
  assert.deepEqual(merged.sort(), ['block0', 'block1']);
  // The see-through part goes too; c stands alone in its block, so its block is its own geometry.
  assert.deepEqual(gone.sort(), ['b.alpha', 'c.opaque']);
});
