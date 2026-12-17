// An Anvil Reel export (.anvilreel), unpacked in the browser (lib/reelExportFile): a stored ZIP of one recording
// folder becomes the same files a picked folder gives, and anything else is refused before a byte is sent.
// tests/fixtures/reel-export.anvilreel was written by Java's ZipOutputStream exactly as Reel's LocalTapes.export does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { isReelFile, readReelFile, REEL_FILE_MAX_ENTRIES } from '../src/lib/reelExportFile.ts';
import { planRecordings } from '../src/lib/replayFileRules.ts';

const FIXTURE = new Uint8Array(readFileSync(new URL('./fixtures/reel-export.anvilreel', import.meta.url)));
const AT = 1765000000000;

/** The fixture with some bytes changed. */
function edit(fn: (v: DataView, eocd: number, cd: number) => void, bytes = FIXTURE): Blob {
  const b = new Uint8Array(bytes);
  const v = new DataView(b.buffer);
  const eocd = b.length - 22;
  fn(v, eocd, v.getUint32(eocd + 16, true));
  return new Blob([b]);
}

async function entries(b: Blob) {
  const r = await readReelFile(b);
  assert.ok('entries' in r, 'error' in r ? r.error : '');
  return r.entries;
}

test('a Reel export unpacks into its recording folder’s files, byte for byte', async () => {
  const got = await entries(new Blob([FIXTURE]));
  const p = `s${AT}/`;
  assert.deepEqual(
    got.map((e) => e.path),
    [`${p}0.0.toa_${AT + 1}_${AT + 45000}.tape`, `${p}1.1.toa_${AT + 45001}_${AT + 90000}.tape`, `${p}img-${'a'.repeat(64)}.png`, `${p}rl-${'b'.repeat(64)}.json`, `${p}who.txt`],
  );
  assert.equal(await got[0].blob.text(), 'chunk-0');
  assert.equal(await got[4].blob.text(), 'Zezima\n123\n');
  assert.deepEqual(got.map((e) => e.size), [7, 7, 3, 2, 11]);
});

test('its files plan as the same recording a picked folder would', async () => {
  const got = await entries(new Blob([FIXTURE]));
  const [plan, ...rest] = planRecordings(got.map((e) => ({ path: e.path, size: e.size })));
  assert.equal(rest.length, 0);
  assert.equal(plan.recAt, AT);
  assert.equal(plan.fromFolder, true);
  assert.ok(plan.who);
  assert.deepEqual(plan.chunks.map((c) => c.name.seq), [0, 1]);
  assert.equal(plan.assets.length, 2);
  assert.deepEqual(plan.skipped, []);
});

test('a trailing comment is fine', async () => {
  const b = new Uint8Array(FIXTURE.length + 5);
  b.set(FIXTURE);
  b.set(new TextEncoder().encode('hello'), FIXTURE.length);
  new DataView(b.buffer).setUint16(FIXTURE.length - 2, 5, true);
  assert.equal((await entries(new Blob([b]))).length, 5);
});

test('compressed, encrypted, ZIP64, split, truncated or junk files are refused whole', async () => {
  const refused = async (b: Blob) => assert.ok('error' in (await readReelFile(b)));
  // Deflated (the first central entry's method).
  await refused(edit((v, _e, cd) => v.setUint16(cd + 10, 8, true)));
  // Encrypted.
  await refused(edit((v, _e, cd) => v.setUint16(cd + 8, 1, true)));
  // Sizes disagree (a compressed entry claiming to be stored).
  await refused(edit((v, _e, cd) => v.setUint32(cd + 24, 99, true)));
  // ZIP64 markers.
  await refused(edit((v, e) => v.setUint32(e + 16, 0xffffffff, true)));
  await refused(edit((v, e) => (v.setUint16(e + 8, 0xffff, true), v.setUint16(e + 10, 0xffff, true))));
  // Another disk.
  await refused(edit((v, e) => v.setUint16(e + 4, 1, true)));
  // A local header that isn't one, or data running into the directory.
  await refused(edit((v, _e, cd) => v.setUint32(v.getUint32(cd + 42, true), 0, true)));
  await refused(edit((v, _e, cd) => (v.setUint32(cd + 20, 5000, true), v.setUint32(cd + 24, 5000, true))));
  // Cut short, or not a ZIP at all.
  await refused(new Blob([FIXTURE.slice(0, FIXTURE.length - 30)]));
  await refused(new Blob([new TextEncoder().encode('not a recording at all, just some text that is long enough')]));
  await refused(new Blob([]));
});

test('too many entries is refused before the directory is read', async () => {
  const r = await readReelFile(edit((v, e) => (v.setUint16(e + 8, REEL_FILE_MAX_ENTRIES + 1, true), v.setUint16(e + 10, REEL_FILE_MAX_ENTRIES + 1, true))));
  assert.ok('error' in r && /too many/.test(r.error));
});

test('a name climbing out of its folder is left out', async () => {
  const b = new Uint8Array(FIXTURE);
  const v = new DataView(b.buffer);
  const cd = v.getUint32(b.length - 22 + 16, true);
  // The first central name starts "s1765000000000/": make it "../............".
  b.set(new TextEncoder().encode('../'), cd + 46);
  const got = await entries(new Blob([b]));
  // That one dropped; the rest still read.
  assert.equal(got.length, 4);
  assert.ok(got.every((e) => !e.path.split('/').includes('..')));
});

test('the extension is told apart from a folder’s files', () => {
  assert.equal(isReelFile('Zezima 2026-12-17 14-05.anvilreel'), true);
  assert.equal(isReelFile('X.ANVILREEL'), true);
  assert.equal(isReelFile('0.1.toa_1_2.tape'), false);
});
