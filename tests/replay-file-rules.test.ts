// Recordings uploaded from a file, the pure half (lib/replayFileRules): Reel's file names, who.txt, the checks a
// chunk's ticks must pass, and how a pick or drop is grouped into recordings.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  checkChunkTicks,
  coveredShare,
  fileToken,
  isFromFile,
  parseAssetName,
  parseChunkName,
  parseSessionDir,
  parseWho,
  planRecordings,
  tapeOwnName,
} from '../src/lib/replayFileRules.ts';
import { parseSessionToken } from '../src/lib/replaySessionRules.ts';

const NOW = 1_797_000_000_000;

test('chunk names: only Reel’s own; a token the upload path takes', () => {
  const c = parseChunkName(`3.1.toa_${NOW - 50_000}_${NOW - 5_000}.tape`);
  assert.deepEqual(c, { seq: 3, last: true, raid: 'toa', fromMs: NOW - 50_000, toMs: NOW - 5_000 });
  assert.equal(parseChunkName('3.1.toa_1_2.tape'), null, 'times are epoch ms');
  assert.equal(parseChunkName(`../3.0._${NOW}_${NOW}.tape`), null, 'no paths');
  assert.equal(parseChunkName(`3.0._${NOW}_${NOW - 1}.tape`), null, 'ends before it starts');
  assert.equal(parseChunkName(`3.0._${NOW}_${NOW}.tape.part`), null, 'a half-written file');
  const plain = parseChunkName(`0.0._${NOW - 50_000}_${NOW - 5_000}.tape`)!;
  assert.equal(fileToken(NOW - 60_000, plain, true), `s${NOW - 60_000}.0.1.`);
  assert.ok(parseSessionToken(fileToken(NOW - 60_000, c!, false), NOW));
  assert.equal(parseSessionDir(`s${NOW}`), NOW);
  assert.equal(parseSessionDir('s12'), null);
  assert.deepEqual(parseAssetName(`img-${'a'.repeat(64)}.png`), { kind: 'img', hash: 'a'.repeat(64) });
  assert.equal(parseAssetName(`img-${'a'.repeat(64)}.json`), null);
  assert.equal(isFromFile('file'), true);
  assert.equal(isFromFile(null), false);
});

test('who.txt: a name and a hash; -1 is none; nonsense refused', () => {
  assert.deepEqual(parseWho('Zezima\n12345\n'), { rsn: 'Zezima', accountHash: '12345' });
  assert.deepEqual(parseWho('Zezima\r\n-1\r\n'), { rsn: 'Zezima', accountHash: null });
  assert.deepEqual(parseWho('Zezima\n'), { rsn: 'Zezima', accountHash: null });
  assert.equal(parseWho('\n123'), null);
  assert.equal(parseWho('Zezima\nnot-a-hash'), null);
  assert.equal(parseWho('a much too long name for a character\n1'), null);
  assert.equal(parseWho('x'.repeat(1000)), null);
});

test('chunk ticks: must match the file name, be laid out as frames, and not be in the future', () => {
  const name = parseChunkName(`0.0._${NOW - 50_000}_${NOW - 5_000}.tape`)!;
  const f = (ms: number) => [ms, 0, [], [], [], null, 0];
  assert.equal(checkChunkTicks([f(NOW - 50_000), f(NOW - 49_400)], name, NOW), null);
  assert.match(checkChunkTicks([f(NOW - 500_000)], name, NOW)!, /file name/);
  assert.match(checkChunkTicks([['x', 0, []]], name, NOW)!, /laid out/);
  assert.match(checkChunkTicks([], name, NOW)!, /no ticks/);
  const future = parseChunkName(`0.0._${NOW + 3_600_000}_${NOW + 3_600_000}.tape`)!;
  assert.match(checkChunkTicks([f(NOW + 3_600_000)], future, NOW)!, /future/);
});

test('the tape’s own name: Player Indicators’ entry for me, when there is one', () => {
  const ui = { pi: { w: '0,0', me: '0,0,-1,-1,Zezima', p12: '1,0,-1,-1,Friend, with comma' } };
  assert.equal(tapeOwnName([[1, 0, [], [], [], null, 0], [2, 0, [], [], [], ui, 0]]), 'Zezima');
  assert.equal(tapeOwnName([[1, 0, [], [], [], { inv: [] }, 0]]), null);
});

test('covered share: how much of a stretch is already held', () => {
  assert.equal(coveredShare(0, 100, []), 0);
  assert.equal(coveredShare(0, 100, [{ fromMs: 0, toMs: 100 }]), 1);
  assert.equal(coveredShare(0, 100, [{ fromMs: 50, toMs: 300 }]), 0.5);
});

test('plan: files grouped by their recording folder; loose files one recording from its first chunk; junk listed', () => {
  const a = `s${NOW - 600_000}`;
  const b = `s${NOW - 300_000}`;
  const ch = (seq: number, from: number) => `${seq}.0._${from}_${from + 45_000}.tape`;
  const files = [
    { path: `pending/${a}/who.txt`, size: 20 },
    { path: `pending/${a}/${ch(1, NOW - 555_000)}`, size: 1000 },
    { path: `pending/${a}/${ch(0, NOW - 600_000)}`, size: 1000 },
    { path: `pending/${a}/img-${'b'.repeat(64)}.png`, size: 1000 },
    { path: `pending/${b}/who.txt`, size: 20 },
    { path: `pending/${b}/${ch(0, NOW - 300_000)}`, size: 1000 },
    { path: `pending/${b}/${ch(1, NOW - 255_000)}`, size: 600 * 1024 },
    { path: `pending/${b}/notes.exe`, size: 10 },
  ];
  const plans = planRecordings(files);
  assert.equal(plans.length, 2);
  assert.equal(plans[0].recAt, NOW - 600_000);
  assert.ok(plans[0].fromFolder);
  assert.deepEqual(plans[0].chunks.map((c) => c.name.seq), [0, 1], 'in order');
  assert.equal(plans[0].assets.length, 1);
  assert.equal(plans[1].chunks.length, 1, 'a chunk over the size cap is not sent');
  assert.deepEqual(plans[1].skipped.sort(), [ch(1, NOW - 255_000), 'notes.exe'].sort());

  const loose = planRecordings([
    { path: 'who.txt', size: 20 },
    { path: ch(4, NOW - 100_000), size: 10 },
    { path: ch(3, NOW - 145_000), size: 10 },
  ]);
  assert.equal(loose.length, 1);
  assert.equal(loose[0].recAt, NOW - 145_000);
  assert.equal(loose[0].fromFolder, false);
  assert.ok(loose[0].who);
});
