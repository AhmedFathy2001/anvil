// Live stream parity (stream 11, 2026-12-18, the client beside beta's /live): chat lines carried into the viewer's
// window keep their time, channel and drawn name when the held replay is put together again (lib/liveBuffer
// mergeFeed), and Item Charges Improved's charges (`ich`) fold tick by tick and print as the plugin prints them.
//
// Run: npx tsx --test tests/live-chat-carry-charges.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mergeFeed } from '../src/lib/liveBuffer.ts';
import { assembleWindow, type LooseReplay } from '../src/lib/replaySessionRules.ts';
import { hudTimeline } from '../src/lib/replay3d/hud/state.ts';
import { foldCharges, improvedCharge, minifiedCharges } from '../src/lib/replay3d/overlays/chargesImproved.ts';

const T0 = 1_797_559_500_000;
const frame = (ms: number, ui: Record<string, unknown> | null = null): unknown[] => [ms, 0, [], [], [], ui];

/** Stream 11's chat as Reel sent it: a clan line (its channel 5th, its 4th left null), its drawn name a tick later. */
function streamTape(): LooseReplay {
  const clan = [41, 'Flat Pint', 'Only a lil bit', null, 'The AFK Spot'];
  const own = [2, 'Drenvox', 'to see full gear'];
  return {
    v: 1,
    frames: [
      frame(T0, { chat: [own] }),
      frame(T0 + 600, { chat: [clan] }),
      frame(T0 + 1200, { cp: [[41, 'Flat Pint', 'Only a lil bit', '<img=41>Flat Pint', null], [2, 'Drenvox', 'to see full gear', '<img=2>Drenvox<img=101>', null]] }),
      ...Array.from({ length: 10 }, (_, i) => frame(T0 + 1800 + i * 600)),
    ],
    looks: {},
  };
}

const lastChat = (r: LooseReplay) => {
  const tl = hudTimeline(r.frames as unknown[][]);
  return tl[tl.length - 1].chat;
};

test('a joining viewer: lines from before the window carry their own time and channel', () => {
  const join = assembleWindow([streamTape()], T0 + 3000, Infinity)!;
  const chat = lastChat(join);
  assert.deepEqual(
    chat.map((l) => [l.name, l.ms, l.channel ?? null]),
    [
      ['Drenvox', T0, null],
      ['Flat Pint', T0 + 600, 'The AFK Spot'],
    ],
  );
  assert.deepEqual(
    chat.map((l) => l.drawnName),
    ['<img=2>Drenvox<img=101>', '<img=41>Flat Pint'],
  );
});

test('the held replay put together again (new batches, no cut) keeps every carried time, channel and drawn name', () => {
  // Before: the first tick's lines were cut to [type, name, text] here, so they all took the join's time ([04:07]),
  // lost "[The AFK Spot]" and their rank icons.
  let held = assembleWindow([streamTape()], T0 + 3000, Infinity)!;
  const before = lastChat(held).map((l) => [l.name, l.ms, l.channel ?? null, l.drawnName ?? null]);
  for (let i = 0; i < 3; i++) {
    const at = T0 + 9000 + i * 1200;
    held = mergeFeed(held, [{ seq: i + 1, key: false, gap: false, frames: [frame(at), frame(at + 600)] }], -Infinity)!;
  }
  assert.deepEqual(
    lastChat(held).map((l) => [l.name, l.ms, l.channel ?? null, l.drawnName ?? null]),
    before,
  );
  // And cut back (the held replay trimmed behind the picture): the carried times still hold.
  held = mergeFeed(held, [{ seq: 9, key: false, gap: false, frames: [frame(T0 + 13_000)] }], T0 + 10_000)!;
  assert.deepEqual(
    lastChat(held).map((l) => [l.name, l.ms, l.channel ?? null]),
    before.map((b) => b.slice(0, 3)),
  );
});

test('a tape as Reel sent it never has its times trusted, but its channel stays', () => {
  const forged = { v: 1, frames: [frame(T0, { chat: [[41, 'A', 'hi', 123, 'Clan']] }), frame(T0 + 600)], looks: {} };
  const w = assembleWindow([forged], T0, Infinity)!;
  const l = (w.frames[0][5] as { chat: unknown[][] }).chat[0];
  assert.equal(l[3], null);
  assert.equal(l[4], 'Clan');
  // Carried from before the window: the tick's own ms, never the tape's.
  const w2 = assembleWindow([forged], T0 + 600, Infinity)!;
  assert.deepEqual((w2.frames[0][5] as { chat: unknown[][] }).chat[0], [41, 'A', 'hi', T0, 'Clan']);
});

test('Item Charges Improved: charges fold by key, and a window carries all of them', () => {
  let m: ReadonlyMap<string, number> = new Map();
  m = foldCharges(m, ['tumekens_shadow', 2300, 'eye_of_ayak', 5400]);
  m = foldCharges(m, ['tumekens_shadow', 2299, 'Bad Key', 1, 'x', 'nope']);
  assert.deepEqual([...m], [['tumekens_shadow', 2299], ['eye_of_ayak', 5400]]);
  const same = foldCharges(m, ['eye_of_ayak', 5400]);
  assert.equal(same, m, 'nothing changed: the same map');
  const tape = { v: 1, frames: [frame(T0, { ich: ['tumekens_shadow', 2300, 'kharedsts_memoirs', 141] }), frame(T0 + 600, { ich: ['tumekens_shadow', 2299] }), frame(T0 + 1200)], looks: {} };
  const w = assembleWindow([tape], T0 + 1200, Infinity)!;
  assert.deepEqual((w.frames[0][5] as { ich: unknown[] }).ich, ['tumekens_shadow', 2299, 'kharedsts_memoirs', 141]);
});

test('Item Charges Improved prints charges as the client did (verify capture 1797361374155, stream 11)', () => {
  // The client's inventory and bank: Eye of Ayak 5400 "5.4K", Khared's memoirs 141, Sanguinesti staff 1000 "1K",
  // darts 3327 "3.3K", Tumeken's shadow 2300 "2.3K"; and the plugin's other forms.
  const cases: [number, string][] = [
    [5400, '5.4K'],
    [141, '141'],
    [1000, '1K'],
    [3327, '3.3K'],
    [2300, '2.3K'],
    [9999, '9.9K'],
    [10_400, '10K'],
    [2_500_000, '2M'],
    [-1, '?'],
    [-2, '∞'],
  ];
  for (const [n, s] of cases) assert.equal(minifiedCharges(n), s, String(n));
  const ich = new Map([['eye_of_ayak', 5400], ['tumekens_shadow', 0]]);
  assert.deepEqual(improvedCharge(31113, ich), { text: '5.4K', colour: 0xffffff });
  assert.deepEqual(improvedCharge(27275, ich), { text: '0', colour: 0xff0000 });
  assert.equal(improvedCharge(25818, ich), null, 'charges never seen: nothing');
  assert.equal(improvedCharge(4151, ich), null, 'not one of its items');
});

test('a crafted ich stays bounded: bad pairs dropped, at most MAX_CHARGE_KEYS keys, cleaned at ingest', async () => {
  const { MAX_CHARGE_KEYS, cleanCharges, foldChargesInto } = await import('../src/lib/replay3d/overlays/chargesFold.ts');
  const { scrubPrivate } = await import('../src/lib/replay3d/privacy.ts');
  // 200,000 distinct keys, plus junk: objects, long keys, fractions, huge numbers, tags.
  const huge: unknown[] = [];
  for (let i = 0; i < 200_000; i++) huge.push(`k${i}`, i);
  const junk = [{ a: 1 }, 5, 'x'.repeat(61), 1, 'ok_key', 1.5, 'ok_key', 1e12, '<img=1>', 3, 'ok_key', 7];
  const m = new Map<string, number>();
  foldChargesInto(m, [...junk, ...huge]);
  assert.equal(m.get('ok_key'), 7);
  assert.ok(m.size <= MAX_CHARGE_KEYS);
  assert.equal(cleanCharges('nope'), null);
  assert.equal(cleanCharges([{}, 1]), null);
  const good = ['a', 1, 'b', 2];
  assert.equal(cleanCharges(good), good, 'already clean: the same array');
  assert.deepEqual(cleanCharges(['a', 1, 'a', 2, 'Bad', 3]), ['a', 2]);
  // At ingest: the tick's ich is cut down to the clean, bounded form; a non-list goes.
  const frames: unknown[][] = [frame(T0, { ich: [...junk, ...huge] }), frame(T0 + 600, { ich: 'x' })];
  scrubPrivate(frames, false);
  const kept = (frames[0][5] as { ich: unknown[] }).ich;
  assert.ok(kept.length <= 2 * MAX_CHARGE_KEYS);
  assert.ok(!('ich' in (frames[1][5] as object)));
  // A window over many ticks of crafted charges: one bounded list, not every tick's.
  const many = { v: 1, frames: Array.from({ length: 300 }, (_, t) => frame(T0 + t * 600, { ich: huge.slice(t * 2000, t * 2000 + 2000) })), looks: {} };
  const w = assembleWindow([many], T0 + 299 * 600, Infinity)!;
  assert.ok(((w.frames[0][5] as { ich: unknown[] }).ich).length <= 2 * MAX_CHARGE_KEYS);
});
