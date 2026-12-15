import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { LocType } from '../src/lib/replay3d/rs/config/loctype/LocType.ts';
import { VarManager } from '../src/lib/replay3d/rs/config/vartype/VarManager.ts';
import type { VarBitTypeLoader } from '../src/lib/replay3d/rs/config/vartype/bit/VarBitTypeLoader.ts';
import {
  applyVars,
  BUILDING_MODE_VARBIT,
  buildingModeSeen,
  isBuildHotspot,
  locVarKey,
  locVariants,
  locVaries,
  parseVars,
  recordedVarKeys,
  varsByTick,
} from '../src/lib/replay3d/vars.ts';

// Varbit 14359: varp 100 bits 0-2; varbit 14360: varp 100 bits 3-5; 2176: varp 200 bit 0.
const bits: Record<number, { baseVar: number; startBit: number; endBit: number }> = {
  14359: { baseVar: 100, startBit: 0, endBit: 2 },
  14360: { baseVar: 100, startBit: 3, endBit: 5 },
  [BUILDING_MODE_VARBIT]: { baseVar: 200, startBit: 0, endBit: 0 },
};
const vm = () => new VarManager({ load: (id: number) => bits[id] } as unknown as VarBitTypeLoader);

const frame = (ui: object | null) => [0, 0, [], [], [], ui, 0];

test('vars: parsed as [key, value] pairs, varps as ~id, bad pairs left out', () => {
  assert.deepEqual(parseVars([14359, 2, ~3, 7, 'x', 1, 5]), [
    [14359, 2],
    [~3, 7],
  ]);
  assert.deepEqual(parseVars(null), []);
});

test('vars: each tick has the last list at or before it; the keys and building mode over the replay', () => {
  const frames = [frame(null), frame({ vb: [14359, 2] }), frame({ inv: [] }), frame({ vb: [14359, 4, BUILDING_MODE_VARBIT, 1] })];
  const by = varsByTick(frames);
  assert.equal(by[0], null);
  assert.deepEqual(by[1], [[14359, 2]]);
  assert.equal(by[2], by[1]);
  assert.deepEqual([...recordedVarKeys(frames)].sort(), [14359, BUILDING_MODE_VARBIT].sort());
  assert.equal(buildingModeSeen(frames), true);
  assert.equal(buildingModeSeen(frames.slice(0, 3)), false);
});

test('vars: a tick\'s list is put in force, everything else back to 0', () => {
  const m = vm();
  assert.equal(applyVars(m, [[14359, 2], [14360, 4], [~7, 99]]), true);
  assert.equal(m.getVarbit(14359), 2);
  assert.equal(m.getVarbit(14360), 4);
  assert.equal(m.getVarp(7), 99);
  assert.equal(applyVars(m, [[14359, 2], [14360, 4], [~7, 99]]), false);
  applyVars(m, [[14360, 1]]);
  assert.equal(m.getVarbit(14359), 0);
  assert.equal(m.getVarp(7), 0);
  assert.equal(m.getVarbit(14360), 1);
});

const loc = (o: Partial<LocType>): LocType => ({ transformVarbit: -1, transformVarp: -1, actions: [], ...o }) as unknown as LocType;

test('multilocs: one follows a recorded var only when its own var is recorded', () => {
  // A ToA reward chest (46215): varbit 14359 picks closed, yours, opened.
  const chest = loc({ transforms: [41696, 41696, 44786, 41696, 44790, 41696], transformVarbit: 14359 });
  assert.equal(locVarKey(chest), 14359);
  assert.equal(locVaries(chest, new Set([14359])), true);
  assert.equal(locVaries(chest, new Set([14360])), false);
  assert.equal(locVaries(chest, new Set()), false);
  assert.deepEqual(locVariants(chest), [41696, 44786, 44790]);
  const byVarp = loc({ transforms: [1, -1, 2], transformVarp: 55 });
  assert.equal(locVarKey(byVarp), ~55);
  assert.equal(locVaries(byVarp, new Set([~55])), true);
  assert.equal(locVarKey(loc({})), null);
});

test('house hotspots: a loc whose only option is Build, never a multiloc', () => {
  assert.equal(isBuildHotspot(loc({ actions: [null, null, null, null, 'Build'] as unknown as string[] })), true);
  assert.equal(isBuildHotspot(loc({ actions: ['Pray', null, null, null, 'Remove'] as unknown as string[] })), false);
  assert.equal(isBuildHotspot(loc({ actions: [null, null, null, null, 'Build'] as unknown as string[], transforms: [1, 2] })), false);
});

test("house hotspots: a garden theme's ghost paving (a Theme space with no option) is one too", () => {
  const none = [null, null, null, null, null] as unknown as string[];
  assert.equal(isBuildHotspot(loc({ name: 'Theme space', actions: none })), true);
  // A plain loc with no options isn't, nor a named space that does something.
  assert.equal(isBuildHotspot(loc({ name: 'Rocks', actions: none })), false);
  assert.equal(isBuildHotspot(loc({ name: 'Theme space', actions: ['Enter', null, null, null, null] as unknown as string[] })), false);
});

test('multilocs: the variant the vars in force pick (closed, yours, opened), none for -1', async () => {
  const { variantOf } = await import('../src/lib/replay3d/three/dynamicLocs.ts');
  const { LocType: LT } = await import('../src/lib/replay3d/rs/config/loctype/LocType.ts');
  const m = vm();
  const types = new Map<number, LocType>();
  const make = (id: number, o: Partial<LocType> = {}) => {
    const t = Object.assign(Object.create(LT.prototype), { id, transformVarbit: -1, transformVarp: -1, ...o }) as LocType;
    types.set(id, t);
  };
  make(46215, { transforms: [41696, 41696, 44786, 41696, 44790, -1, 41696], transformVarbit: 14359 });
  make(41696);
  make(44786);
  make(44790);
  const cache = { varManager: m, recordedVars: new Set([14359]), locTypes: { load: (id: number) => types.get(id)! } } as unknown as Parameters<typeof variantOf>[0];
  assert.equal(variantOf(cache, 46215), 41696);
  applyVars(m, [[14359, 2]]);
  assert.equal(variantOf(cache, 46215), 44786);
  applyVars(m, [[14359, 4]]);
  assert.equal(variantOf(cache, 46215), 44790);
  applyVars(m, [[14359, 5]]);
  assert.equal(variantOf(cache, 46215), -1);
  assert.equal(variantOf(cache, 44790), 44790);
});

test('multilocs: a -1 entry hides the loc only when its var is recorded (else the fallback, as before)', async () => {
  const { LocType: LT } = await import('../src/lib/replay3d/rs/config/loctype/LocType.ts');
  const m = vm();
  const t = Object.assign(Object.create(LT.prototype), { id: 1, transforms: [-1, 7, 9], transformVarbit: 14359, transformVarp: -1 }) as LocType;
  const loader = { load: (id: number) => ({ id }) } as unknown as Parameters<LocType['transform']>[1];
  assert.equal(t.transform(m, loader, true), undefined);
  assert.equal(t.transform(m, loader)?.id, 9);
});
