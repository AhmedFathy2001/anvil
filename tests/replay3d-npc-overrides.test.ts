// Run: npx tsx --test tests/replay3d-npc-overrides.test.ts (pure: no database, no cache, no WebGL).
// The models the server puts on an NPC in place of its config's (the actor's 18th element): a Royal Titan's
// config model is the titan alone; its block of ice or lava, which its animations move, comes with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actorStateAt, buildTimeline, fillGaps } from '../src/lib/replay3d/actors.ts';
import { npcOverrideKey, overrideDraws, overriddenNpcType, parseNpcOverride, withNpcOverride } from '../src/lib/replay3d/npcOverrides.ts';
import { replayNeedsAll, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { NpcType } from '../src/lib/replay3d/rs/config/npctype/NpcType.ts';

const INFO = { name: 'oldschool', game: 'oldschool', environment: 'live', revision: 230, timestamp: '' } as never;

const eldric = (ov: unknown): unknown[] => ['n1', 14147, 13023 << 7, 10650 << 7, 1024, -1, 11969, -1, 32, 140, null, null, -1, null, null, null, null, ov];

test('an override is read as recorded; nothing, or nothing drawable, is none', () => {
  assert.deepEqual(parseNpcOverride([[55938, 55940], null, null, 0]), { models: [55938, 55940], colours: null, textures: null, local: false });
  assert.deepEqual(parseNpcOverride([null, [12, 13], null, 0])?.colours, [12, 13]);
  assert.equal(parseNpcOverride(null), null);
  assert.equal(parseNpcOverride([null, null, null, 0]), null);
  assert.equal(parseNpcOverride([[-5], null, null, 0]), null);
  assert.equal(parseNpcOverride([['x'], null, null, 0]), null);
  // The local player's look: kept, but not drawn as such (the config's model is).
  const local = parseNpcOverride([null, null, null, 1]);
  assert.equal(local?.local, true);
  assert.equal(overrideDraws(local), false);
  assert.notEqual(npcOverrideKey(parseNpcOverride([[1], null, null, 0])!), npcOverrideKey(parseNpcOverride([[2], null, null, 0])!));
});

test('drawn with the override: its models, its colours and textures in place of the config targets, the rest the config', () => {
  const t = new NpcType(14147, INFO);
  t.modelIds = [55938];
  t.size = 3;
  t.widthScale = 120;
  t.recolorFrom = [100, 200];
  t.recolorTo = [101, 201];
  const o = withNpcOverride(t, parseNpcOverride([[55938, 55940], [7], null, 0])!, -2);
  assert.deepEqual(o.modelIds, [55938, 55940]);
  assert.deepEqual(o.recolorTo, [7, 201]);
  assert.equal(o.size, 3);
  assert.equal(o.widthScale, 120);
  assert.equal(o.id, -2);
  assert.ok(o instanceof NpcType);
  // The config is left as it was.
  assert.deepEqual(t.modelIds, [55938]);
  assert.equal(t.id, 14147);
});

test('one id per config and override, never a config id', () => {
  const t = new NpcType(14147, INFO);
  t.modelIds = [55938];
  const cache = { npcTypes: { load: () => t }, varManager: undefined as never };
  const a = overriddenNpcType(cache, 14147, parseNpcOverride([[1], null, null, 0])!)!;
  const b = overriddenNpcType(cache, 14147, parseNpcOverride([[2], null, null, 0])!)!;
  const a2 = overriddenNpcType(cache, 14147, parseNpcOverride([[1], null, null, 0])!)!;
  assert.ok(a.id < 0 && b.id < 0);
  assert.notEqual(a.id, b.id);
  assert.equal(a.id, a2.id);
});

test('the override reaches the actor state, survives a filled gap, and its models are fetched', () => {
  const ov = [[55938, 55940], null, null, 0];
  const frames = [0, 1, 2].map((i) => [i * 600, 0, [eldric(ov)], [], [], null, 1000 + i * 30]);
  const tl = buildTimeline(frames as never, () => undefined);
  const s = actorStateAt(tl, tl.tracks.get('n1')!, 700, () => undefined);
  assert.deepEqual(s?.ov?.models, [55938, 55940]);
  const plain = buildTimeline([[0, 0, [eldric(null).slice(0, 10)], [], [], null, 1000]] as never, () => undefined);
  assert.equal(actorStateAt(plain, plain.tracks.get('n1')!, 0, () => undefined)?.ov, undefined);
  // A tick missed between two: the made-up one keeps it.
  const ticks: (ReplayActor | undefined)[] = [eldric(ov) as never, undefined, eldric(ov) as never];
  assert.deepEqual(fillGaps(ticks), [1]);
  assert.deepEqual((ticks[1] as unknown as unknown[])[17], ov);
  assert.deepEqual(replayNeedsAll(frames as never, undefined).modelIds, [55938, 55940]);
});

test("an older recording's Eldric gets his block of ice on his pad only (the template's tile, rotations undone)", async () => {
  const { packChunk, templateTile, parseInstance } = await import('../src/lib/replay3d/instance.ts');
  const { npcOverrideOf } = await import('../src/lib/replay3d/npcOverrides.ts');
  // The pad (2911, 9562) is tile (7, 2) of template chunk (363, 1195); copied to instance chunk (6, 5) turned once.
  const plane0 = new Array(169).fill(-1);
  plane0[6 * 13 + 5] = packChunk({ plane: 0, chunkX: 363, chunkY: 1195, rotation: 1 });
  const it = [10000, 10000, [plane0]];
  const t = parseInstance(it)!;
  // Turned once, template tile (7, 2) lands on (2, 0) of the instance chunk.
  assert.deepEqual(templateTile(t, 0, 10000 + 48 + 2, 10000 + 40 + 0), [2911, 9562]);
  assert.equal(templateTile(t, 0, 10000, 10000), null);
  const at = (x: number, y: number) => ['n1', 14147, x << 7, y << 7, 1024, -1, 11969, -1, 32, 140, null, null, -1];
  const frames = [
    [0, 0, [at(10050, 10040)], [], [], { it }, 1000],
    [600, 0, [at(10051, 10040)], [], [], null, 1030],
  ];
  const tl = buildTimeline(frames as never, () => undefined);
  const track = tl.tracks.get('n1')!;
  assert.deepEqual(actorStateAt(tl, track, 0, () => undefined)?.ov?.models, [55940]);
  assert.equal(actorStateAt(tl, track, 600, () => undefined)?.ov, undefined);
  // A recorded override always wins; other npcs, and no tile, get none.
  assert.deepEqual(npcOverrideOf(14147, [[1, 2], null, null, 0], () => [2911, 9562])?.models, [1, 2]);
  assert.equal(npcOverrideOf(12596, null, () => [2911, 9572]), null);
  assert.equal(npcOverrideOf(14147, null), null);
  // Its block is fetched with the map, wherever it stands.
  assert.deepEqual(replayNeedsAll(frames as never, undefined).modelIds, [55940]);
});
