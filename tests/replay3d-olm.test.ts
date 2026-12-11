import assert from 'node:assert/strict';
import { test } from 'node:test';

import { headLocal, locAnimAt, olmLocAnims, olmLocSeqs, shotFacing, type OlmShot } from '../src/lib/replay3d/olm';
import type { DynamicLoc } from '../src/lib/replay3d/planner';

// Olm as session 8 had him: head, left and right claw on the east wall, turned 90 degrees (facing west).
const at = (id: number, y: number): DynamicLoc => ({ id, x: 10729, y, plane: 0, type: 10, rotation: 1 });
const HEAD_Y = 5548;
const L_Y = 5543;
const R_Y = 5553;
const rising = () => [at(29880, HEAD_Y), at(29883, L_Y), at(29886, R_Y)];
const up = () => [at(29881, HEAD_Y), at(29884, L_Y), at(29887, R_Y)];
const times = (n: number) => Array.from({ length: n }, (_, i) => i * 600);
/** One tick's locs, `since` set as playback sets it (when each came). */
function ticks(spec: DynamicLoc[][]): DynamicLoc[][] {
  const out: DynamicLoc[][] = [];
  let cur: DynamicLoc[] = [];
  spec.forEach((locs, i) => {
    const was = new Map(cur.map((l) => [`${l.id},${l.y}`, l.since]));
    cur = locs.map((l) => ({ ...l, since: was.has(`${l.id},${l.y}`) ? was.get(`${l.id},${l.y}`) : i > 0 ? i * 600 : undefined }));
    out.push(cur);
  });
  return out;
}
const key = (l: DynamicLoc) => `${l.id},${l.x},${l.y},${l.plane},${l.type},${l.rotation}`;
const mouth = (side: number, start: number): OlmShot => ({ fromX: (10726 << 7) + 64, fromY: ((HEAD_Y + side) << 7) + 64, start });

test('olm: a mouth three tiles ahead of the head, the side it faces from where the shot left', () => {
  // Turned once (west-facing): ahead is west, the model's -x side is north.
  assert.deepEqual(headLocal(-3, 0, 1), [0, -3]);
  assert.equal(shotFacing(-3, 0, 1), 0);
  assert.equal(shotFacing(-3, 2, 1), 1);
  assert.equal(shotFacing(-3, -2, 1), 2);
  // Turned three times (east-facing): -x is south.
  assert.equal(shotFacing(4, -2, 3), 1);
  assert.equal(shotFacing(4, 2, 3), 2);
  // Not out of the mouth: falling crystals, a claw's.
  assert.equal(shotFacing(-13, 1, 1), null);
  assert.equal(shotFacing(-4, -7, 1), null);
  assert.equal(shotFacing(3, 0, 1), null);
  // A player's, from the row in front of him (session 8: players at 10725 shooting the claw): not his.
  assert.equal(shotFacing(-4, 3, 1), null);
  assert.equal(shotFacing(-4, 0, 1), null);
  assert.equal(shotFacing(5, 0, 3), null);
});

test('olm: a turn plays whole, the lunge waiting for it when the attack comes sooner', () => {
  const locs = ticks(Array(30).fill(up()));
  // Middle at 3 s, then the north side 1.8 s later: no room for the two-tick turn before its lunge.
  const m = olmLocAnims(locs, times(30), [mouth(0, 3000), mouth(2, 4800)]);
  const head = m.get(key(at(29881, HEAD_Y)))!;
  assert.deepEqual(
    head.map((s) => [s.at, s.seq]),
    [
      [-60_000, 7336],
      [2400, 7345],
      [3600, 7339],
      [4800, 7346],
      [6000, 7337],
    ],
  );
  // Players' shots in front of him don't move his head.
  const p = olmLocAnims(locs, times(30), [{ fromX: (10725 << 7) + 64, fromY: ((HEAD_Y + 3) << 7) + 64, start: 3000 }]);
  assert.deepEqual(p.get(key(at(29881, HEAD_Y)))!.map((s) => s.seq), [7336]);
});

test('olm: parts rise into place, then idle', () => {
  const locs = ticks([[], ...Array(6).fill(rising()), ...Array(10).fill(up())]);
  const m = olmLocAnims(locs, times(locs.length), []);
  const headRising = m.get(key(at(29880, HEAD_Y)))!;
  // Rising from tick 1 to 6, up at tick 7: the five-tick rise ends as it turns into the up loc.
  assert.deepEqual(headRising, [{ at: 600, seq: 7335, start: 7 * 600 - 3000 }]);
  assert.deepEqual(m.get(key(at(29883, L_Y))), [{ at: 600, seq: 7354, start: 7 * 600 - 3000 }]);
  assert.deepEqual(m.get(key(at(29886, R_Y))), [{ at: 600, seq: 7350, start: 7 * 600 - 3000 }]);
  assert.deepEqual(m.get(key(at(29881, HEAD_Y))), [{ at: 4200, seq: 7336, start: 4200 }]);
  assert.deepEqual(m.get(key(at(29884, L_Y))), [{ at: 4200, seq: 7355, start: 4200 }]);
});

test('olm: the head turns to the side it attacks and lunges a tick before the shot leaves', () => {
  const locs = ticks(Array(30).fill(up()));
  // Middle at 3 s (two targets, one attack), then the north side (-x) at 6 s.
  const m = olmLocAnims(locs, times(30), [mouth(0, 3000), mouth(0, 3020), mouth(2, 6000)]);
  const head = m.get(key(at(29881, HEAD_Y)))!;
  assert.deepEqual(
    head.map((s) => [s.at, s.seq]),
    [
      [-60_000, 7336],
      [2400, 7345],
      [3600, 7336],
      [4200, 7339],
      [5400, 7346],
      [6600, 7337],
    ],
  );
  assert.equal(locAnimAt(head, 5000)?.seq, 7339);
  assert.equal(locAnimAt(head, 9000)?.seq, 7337);
});

test('olm: parts sink before they turn into their gone locs; the last phase head is enraged', () => {
  const gone = [at(29882, HEAD_Y), at(29885, L_Y), at(29888, R_Y)];
  // A middle phase: claws go, the head sinks three ticks later.
  const mid = ticks([...Array(10).fill(up()), [at(29881, HEAD_Y), at(29885, L_Y), at(29888, R_Y)], ...Array(2).fill([at(29881, HEAD_Y), at(29885, L_Y), at(29888, R_Y)]), gone]);
  const m = olmLocAnims(mid, times(mid.length), [mouth(0, 3000)]);
  assert.deepEqual(m.get(key(at(29884, L_Y)))!.at(-1), { at: 6000 - 1200, seq: 7370, start: 4800 });
  assert.deepEqual(m.get(key(at(29887, R_Y)))!.at(-1), { at: 4800, seq: 7352, start: 4800 });
  assert.deepEqual(m.get(key(at(29881, HEAD_Y)))!.at(-1), { at: 7800 - 1200, seq: 7348, start: 6600 });
  assert.ok(!m.get(key(at(29881, HEAD_Y)))!.some((s) => s.seq === 7374));

  // The last phase: the head stays up long after its claws.
  const last = ticks([...Array(10).fill(up()), ...Array(20).fill([at(29881, HEAD_Y), at(29885, L_Y), at(29888, R_Y)])]);
  const e = olmLocAnims(last, times(last.length), [mouth(0, 3000), mouth(0, 12_000)]).get(key(at(29881, HEAD_Y)))!;
  assert.deepEqual(
    e.map((s) => s.seq),
    [7336, 7345, 7336, 7374, 7371, 7374],
  );
  // Gone off the map (no gone loc there): no sink.
  const off = ticks([...Array(10).fill(up()), []]);
  assert.ok(!olmLocAnims(off, times(11), []).get(key(at(29881, HEAD_Y)))!.some((s) => s.seq === 7348));
});

test('olm: the animations prefetched with his locs', () => {
  assert.deepEqual(olmLocSeqs(29880).slice(0, 3), [7335, 7336, 7348]);
  assert.ok(olmLocSeqs(29881).includes(7379));
  assert.deepEqual(olmLocSeqs(29884), [7354, 7355, 7370]);
  assert.deepEqual(olmLocSeqs(29882), []);
});
