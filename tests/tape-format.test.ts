// The tape format's promise (src/lib/reelTape.FORMAT.md): a tape stored today stays readable after every later
// change. The golden fixtures under tests/fixtures/tape-golden are FROZEN: never edit them, never edit the
// expectations below to fit a change. If this test fails, the change broke old recordings; add a decoder
// for a new version instead. Also: a tape missing the newer fields still plays, and unknown fields are ignored.
//
// Run: npx tsx --test tests/tape-format.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { decodeTape, decodeTapeSource, tapeVersion, TAPE_VERSION, type FramesReplay } from '../src/lib/reelTape.ts';
import { readTape } from '../src/lib/tapeCodec.ts';
import { computeStatsPart, summarize } from '../src/lib/liveLayer/stats.ts';
import { streamerKit } from '../src/lib/liveLayer/inspect.ts';
import { keysByName } from '../src/lib/replay3d/groupMerge.ts';

const DIR = new URL('./fixtures/tape-golden/', import.meta.url);
const load = (f: string): unknown => JSON.parse(readFileSync(new URL(f, DIR), 'utf8'));
const frames = load('frames.json') as FramesReplay;

test('the version recorders write is 2, and both stored versions have a decoder', () => {
  assert.equal(TAPE_VERSION, 2);
  assert.equal(tapeVersion(load('v2.json')), 2);
  assert.equal(tapeVersion(load('v1.json')), 1);
  assert.equal(tapeVersion({ v: '2' }), null);
  assert.equal(tapeVersion([2]), null);
});

test('GOLDEN: the frozen v2 tape decodes to the frozen frames, as JSON and as gzipped bytes', () => {
  const v2 = load('v2.json');
  assert.deepEqual(decodeTape(2, v2), frames);
  assert.deepEqual(readTape(gzipSync(Buffer.from(JSON.stringify(v2)))), frames);
  // Spot checks a reader relies on, so a silent shape change shows here too.
  assert.equal(frames.frames.length, 12);
  assert.equal(frames.frames[0][0], 1797042982307);
  assert.equal(frames.frames[11][6], 451091 + 11 * 30);
  assert.deepEqual((frames.frames[2][5] as Record<string, unknown>).mv, [2, 3, 10, 16, 5, -3, 4, 20, 16, 2]);
  assert.deepEqual((frames.frames[0][5] as Record<string, unknown>).rl, { $rl: 'a'.repeat(64) });
  assert.deepEqual((frames.frames[7][5] as Record<string, unknown>).ph, [['n7', 8372, 2]]);
});

test('GOLDEN: the frozen v1 tape (plain frames: clips and the first recordings) decodes the same', () => {
  assert.deepEqual(decodeTape(1, load('v1.json')), frames);
  assert.deepEqual(readTape(gzipSync(Buffer.from(JSON.stringify(load('v1.json'))))), frames);
});

test('GOLDEN: the worker the session player decodes in reads both versions the same', () => {
  const inWorker = new Function(`${decodeTapeSource()}\nreturn decodeTape;`)() as typeof decodeTape;
  assert.deepEqual(inWorker(2, load('v2.json')), frames);
  assert.deepEqual(inWorker(1, load('v1.json')), frames);
});

test('a version this site has no decoder for is refused, never guessed at', () => {
  const v3 = { ...(load('v2.json') as Record<string, unknown>), v: 3 };
  assert.equal(decodeTape(3, v3), null);
  assert.equal(decodeTape(null, v3), null);
  assert.equal(readTape(gzipSync(Buffer.from(JSON.stringify(v3)))), null);
  // A tape naming one version is read only by that version's decoder.
  assert.equal(decodeTape(1, load('v2.json')), null);
  assert.equal(decodeTape(2, load('v1.json')), null);
});

test('unknown fields are ignored: a new top-level key and a new HUD field change nothing a reader uses', () => {
  const v2 = load('v2.json') as Record<string, unknown> & { u: Record<string, unknown> };
  const plus = { ...v2, zz: { future: true }, u: { ...v2.u, zz: [[0], [{ anything: 1 }]] } };
  const r = decodeTape(2, plus)!;
  assert.ok(r);
  assert.equal(r.frames.length, 12);
  // The unknown HUD field rides along on its frame (the viewer ignores what it doesn't draw); nothing else moved.
  assert.deepEqual((r.frames[0][5] as Record<string, unknown>).zz, { anything: 1 });
  const without = r.frames.map((f) => {
    const ui = f[5] as Record<string, unknown> | null;
    if (!ui) return f;
    const { zz: _zz, ...rest } = ui;
    void _zz;
    return [...f.slice(0, 5), rest, ...f.slice(6)];
  });
  assert.deepEqual(without, frames.frames);
  // And the readers take it as they take the golden.
  const head = 1797042982307 + 11 * 600;
  assert.deepEqual(streamerKit(r.frames, head), streamerKit(frames.frames, head));
  assert.deepEqual(computeStatsPart(r.frames, { toMs: head }), computeStatsPart(frames.frames, { toMs: head }));
});

test('a tape missing the newer fields (ph, grp, eq and pi in the key frame) still plays, with the old fallbacks', () => {
  const old = JSON.parse(JSON.stringify(frames)) as FramesReplay;
  for (const f of old.frames) {
    const ui = f[5] as Record<string, unknown> | null;
    if (!ui) continue;
    for (const k of ['ph', 'grp', 'eq', 'pi']) delete ui[k];
  }
  const head = 1797042982307 + 11 * 600;
  // Stats: no phases, so no phase rows.
  const s = summarize(computeStatsPart(old.frames, { toMs: head }), { startMs: old.frames[0][0] as number, headMs: head });
  assert.ok(!s.focus || s.focus.splits.every((r) => !r.label.startsWith('Phase')));
  // Inspect: no worn container, so the drawn look stands in.
  const kit = streamerKit(old.frames, head, old.looks);
  assert.ok(Array.isArray(kit.worn));
  assert.ok(kit.pack.some((x) => x.id === 385));
  // Group view: no names to find anyone by.
  assert.equal(keysByName(old.frames, 'Golden Mate').size, 0);
  assert.deepEqual([...keysByName(frames.frames, 'Golden Mate')], ['p12']);
  // And it still round-trips as a stored tape.
  assert.equal(decodeTape(1, { ...old, v: 1 })?.frames.length, 12);
});

test('real recordings, when the saved fixtures are on this machine, decode by the version they name', () => {
  const root = '/home/ahmed/Desktop/Projects/Anvil/replay-fixtures';
  if (!existsSync(root)) return;
  for (const s of readdirSync(root)) {
    const dir = `${root}/${s}`;
    for (const f of readdirSync(dir).sort().slice(0, 3)) {
      const r = readTape(readFileSync(`${dir}/${f}`));
      assert.ok(r && r.frames.length > 0, `${s}/${f}`);
    }
  }
});
