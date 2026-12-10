// Run: npx tsx --test tests/replay3d-models.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fillGaps, MAX_GAP_TICKS } from '../src/lib/replay3d/actors.ts';
import { ITEM_OFFSET, KIT_OFFSET, type PlayerLooks, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { looksDuringSeq, seqHandValue, withHiddenKits } from '../src/lib/replay3d/playerModel.ts';
import { ModelData } from '../src/lib/replay3d/rs/model/ModelData.ts';
import { NpcModelLoader } from '../src/lib/replay3d/rs/config/npctype/NpcModelLoader.ts';
import type { NpcType } from '../src/lib/replay3d/rs/config/npctype/NpcType.ts';

const item = (id: number) => ITEM_OFFSET + id;
const kit = (id: number) => KIT_OFFSET + id;

test('hide rules: an item takes out the body kits its wear slots cover', () => {
  // head, cape, amulet, weapon, torso, shield, arms, legs, hair, hands, boots, jaw
  const eq = [item(1), 0, 0, item(4), item(2), 0, kit(26), kit(36), kit(0), kit(33), kit(42), kit(10)];
  const wear: Record<number, [number, number]> = { 1: [8, 11], 2: [6, -1], 4: [-1, -1] };
  const out = withHiddenKits(eq, (id) => wear[id] ?? [-1, -1]);
  assert.deepEqual(out, [item(1), 0, 0, item(4), item(2), 0, 0, kit(36), 0, kit(33), kit(42), 0]);
  assert.deepEqual(eq[6], kit(26), 'the recorded look is left alone');
  // Already applied (what the client sends): nothing changes, and the same array comes back.
  const clean = [item(1), 0, 0, 0, item(2), 0, 0, kit(36), 0, kit(33), kit(42), 0];
  assert.equal(withHiddenKits(clean, (id) => wear[id] ?? [-1, -1]), clean);
  // Only kit slots are ever hidden: an item naming a gear slot hides nothing there.
  const odd = [item(1), item(9), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(withHiddenKits(odd, () => [1, 3]), odd);
});

test('seq hand items: obj id + 512, 0 an empty hand, -1 leaves the hand alone', () => {
  assert.equal(seqHandValue(12314), item(11802)); // the armadyl godsword special attack's sword
  assert.equal(seqHandValue(0), 0);
  const looks: PlayerLooks = { equipment: [0, 0, 0, item(4718), 0, item(22322), 0, 0, 0, 0, 0, 0], gender: 0, colours: [0, 0, 0, 0, 0] };
  assert.equal(looksDuringSeq(looks, { leftHandItem: -1, rightHandItem: -1 }), looks);
  assert.equal(looksDuringSeq(looks, undefined), looks);
  const spec = looksDuringSeq(looks, { leftHandItem: 0, rightHandItem: 12314 });
  assert.equal(spec.equipment[3], item(11802));
  assert.equal(spec.equipment[5], 0, 'the shield is put away');
  assert.equal(looks.equipment[3], item(4718), 'the look itself is unchanged');
});

const at = (key: string, x: number, o: Partial<{ npc: number; anim: number; pose: number }> = {}): ReplayActor => [
  key, o.npc ?? -1, x, 0, 512, o.anim ?? -1, o.pose ?? 808, -1, 20, 30,
];

test('gaps: short absences are bridged in a line, long ones and other actors are not', () => {
  const t: (ReplayActor | undefined)[] = [at('p1', 0), undefined, undefined, at('p1', 300, { pose: 819 }), undefined];
  assert.deepEqual(fillGaps(t), [1, 2]);
  assert.equal(t[1]![2], 100);
  assert.equal(t[2]![2], 200);
  assert.equal(t[1]![6], 819, 'moving across the gap: the pose it comes back in');
  assert.equal(t[4], undefined, 'gone at the end: not made up');
  const long: (ReplayActor | undefined)[] = [at('p1', 0), ...new Array(MAX_GAP_TICKS + 1).fill(undefined), at('p1', 0)];
  assert.deepEqual(fillGaps(long), []);
  const other: (ReplayActor | undefined)[] = [at('n5', 0, { npc: 1 }), undefined, at('n5', 0, { npc: 2 })];
  assert.deepEqual(fillGaps(other), [], 'a reused key with another npc id is another actor');
  const still: (ReplayActor | undefined)[] = [at('p1', 0, { anim: 390 }), undefined, at('p1', 0, { pose: 819 })];
  fillGaps(still);
  assert.equal(still[1]![6], 808, 'standing: keeps its pose');
  assert.equal(still[1]![5], 390, 'and what it was doing');
});

/** A one-triangle model at (x, 0, 0)…, every vertex in skin `skin`. */
function tri(x: number, skin: number): ModelData {
  const m = new ModelData();
  Object.assign(m, {
    verticesCount: 3,
    usedVertexCount: 3,
    faceCount: 1,
    textureFaceCount: 0,
    priority: 0,
    verticesX: Int32Array.of(x, x + 10, x),
    verticesY: Int32Array.of(0, 0, 10),
    verticesZ: Int32Array.of(0, 0, 0),
    vertexSkins: Int32Array.of(skin, skin, skin),
    indices1: Int32Array.of(0),
    indices2: Int32Array.of(1),
    indices3: Int32Array.of(2),
    faceColors: Uint16Array.of(100),
  });
  return m;
}

test('merge: every part keeps its own vertices and skins, even where they touch (as the client)', () => {
  // Two parts sharing the vertex at (10, 0, 0): a torso (skin 2) and a cape (skin 9).
  const merged = ModelData.merge([tri(0, 2), tri(10, 9)], 2);
  assert.equal(merged.verticesCount, 6);
  assert.deepEqual([...merged.vertexSkins!], [2, 2, 2, 9, 9, 9]);
  assert.deepEqual([merged.indices1[1], merged.indices2[1], merged.indices3[1]], [3, 4, 5]);
  assert.deepEqual([...merged.verticesX], [0, 10, 0, 10, 20, 10]);
});

test('draw distance centres where the camera looks at the ground', async () => {
  const THREE = await import('three');
  const { cameraFocus } = await import('../src/lib/replay3d/three/culling.ts');
  const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  cam.position.set(10, 10, 0);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const f = cameraFocus(cam, 0, new THREE.Vector3());
  assert.ok(Math.abs(f.x) < 1e-6 && Math.abs(f.y) < 1e-6 && Math.abs(f.z) < 1e-6);
  // Pulled far out along the same line: the same focus.
  cam.position.set(60, 60, 0);
  cam.updateMatrixWorld();
  const g = cameraFocus(cam, 0, new THREE.Vector3());
  assert.ok(Math.abs(g.x) < 1e-4 && Math.abs(g.z) < 1e-4);
  // Looking at the horizon: a point ahead, not infinity.
  cam.position.set(0, 5, 0);
  cam.lookAt(0, 5, -10);
  cam.updateMatrixWorld();
  assert.ok(Number.isFinite(cameraFocus(cam, 0, new THREE.Vector3()).z));
});

test('gaps: a move farther than running could cover is never slid across', () => {
  const at = (x: number) => ['p1', -1, x, 0, 0, -1, 808] as unknown as ReplayActor;
  const tele: (ReplayActor | undefined)[] = [at(0), undefined, at(128 * 6)];
  assert.deepEqual(fillGaps(tele), [], '6 tiles in 2 ticks is a teleport');
  const run: (ReplayActor | undefined)[] = [at(0), undefined, at(128 * 4)];
  assert.deepEqual(fillGaps(run), [1], '4 tiles in 2 ticks is a run');
});

test('npc models: a type with no models (a varbit-switched npc at its default state) draws nothing, no throw', () => {
  // As npc 11859: its varbit at 0 picks npc 11858, which has neither models nor transforms.
  const empty = { id: 11858, modelIds: undefined, transforms: undefined } as unknown as NpcType;
  const switched = { id: 11859, transforms: [11858, 11860, -1], transform: () => empty } as unknown as NpcType;
  const stub = {} as never;
  const loader = new NpcModelLoader(stub, { getModel: () => assert.fail('no model is read') } as never, stub, stub, stub, undefined, stub);
  assert.equal(loader.getModel(empty, -1, -1), undefined);
  assert.equal(loader.getModel(switched, -1, -1), undefined);
  assert.equal(loader.getModel({ ...empty, modelIds: [] } as unknown as NpcType, -1, -1), undefined);
});
