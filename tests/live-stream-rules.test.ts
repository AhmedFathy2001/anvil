// Live streams, the pure rules (lib/liveStreamRules) and the plugin's You card (pluginUi/recUi):
// the token, a batch's checks, the delay gate, the ring, the join plan, the live feed, who may watch and what is listed.
//
// Run: npx tsx --test tests/live-stream-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_BATCH_MAX_TICKS,
  LIVE_IDLE_MS,
  LIVE_JOIN_WINDOW_MS,
  LIVE_WINDOW_MAX_MS,
  batchSummary,
  canWatch,
  delayLabel,
  isLiveToken,
  isStreamKey,
  listable,
  liveGate,
  feedPicks,
  readCursor,
  LIVE_HOLE_WAIT_MS,
  parseLiveToken,
  readLiveDelay,
  readLiveVisibility,
  ringPruneBelow,
  ringDrop,
  keyMissing,
  LIVE_KEY_MISSING_MS,
  streamLive,
  streamOver,
  windowPlan,
  type RingBatch,
} from '../src/lib/liveStreamRules.ts';
import { CLIP_DEFAULTS, liveLowLatencyOn, normalizeClipPrefs } from '../src/lib/clipRules.ts';
import { recCard, streamCard } from '../src/lib/pluginUi/recUi.ts';

const NOW = 1_800_000_000_000;

test('token: l<start>.<seq>.<end>.<key>, never a session or clip token, never from the future or too old', () => {
  assert.deepEqual(parseLiveToken(`l${NOW - 1000}.3.0.1`, NOW), { startMs: NOW - 1000, seq: 3, end: false, key: true });
  assert.deepEqual(parseLiveToken(`l${NOW}.0.1.0`, NOW), { startMs: NOW, seq: 0, end: true, key: false });
  assert.equal(parseLiveToken(`s${NOW}.0.0.`, NOW), null);
  assert.equal(parseLiveToken(`l${NOW + 10 * 60_000}.0.0.0`, NOW), null, 'ahead of now');
  assert.equal(parseLiveToken(`l${NOW - 13 * 3_600_000}.0.0.0`, NOW), null, 'older than the longest stream');
  assert.equal(parseLiveToken(`l${NOW}.9999999.0.0`, NOW), null);
  assert.equal(parseLiveToken(`l${NOW}.1.2.0`, NOW), null);
  assert.equal(parseLiveToken(`l${NOW}.1.0.0;drop`, NOW), null);
  assert.equal(isLiveToken(`l${NOW}.1.0.0`), true);
  assert.equal(isLiveToken('lAbc_-xyz'), false, 'a base64url clip token never has a dot');
  assert.equal(isLiveToken(`s${NOW}.1.0.`), false);
});

const frame = (ms: number, hud?: Record<string, unknown>) => [ms, 0, [['me', -1, 0, 0]], [], [], hud ?? null, 1];

test('batch: ticks in order, inside the stream, not from the future, short; a key batch carries the interface', () => {
  const t = { startMs: NOW - 10_000, seq: 1, end: false, key: false };
  assert.deepEqual(batchSummary([frame(NOW - 1200), frame(NOW - 600)], t, NOW), { fromMs: NOW - 1200, toMs: NOW - 600, ticks: 2 });
  assert.equal(batchSummary([], t, NOW), 'No ticks');
  assert.equal(batchSummary([frame(NOW - 600), frame(NOW - 1200)], t, NOW), 'Ticks out of order');
  assert.equal(batchSummary([[NOW, 0, 'x']], t, NOW), 'Not a tick');
  assert.equal(batchSummary([frame(NOW - 200_000)], t, NOW), 'Outside the stream');
  assert.equal(batchSummary([frame(NOW + 120_000)], { ...t, startMs: NOW + 100_000 }, NOW), 'From the future');
  assert.equal(batchSummary([frame(NOW - 69_000), frame(NOW - 1000)], t, NOW), 'Batch too long');
  assert.equal(batchSummary(Array.from({ length: LIVE_BATCH_MAX_TICKS + 1 }, (_, i) => frame(NOW - 60_000 + i)), t, NOW), 'Too many ticks');
  assert.equal(batchSummary([frame(NOW - 600)], { ...t, key: true }, NOW), 'Key batch without the interface');
  assert.equal(typeof batchSummary([frame(NOW - 600, { inv: [] })], { ...t, key: true }, NOW), 'object');
});

test('the delay gate is the server clock less the delay; a stream is live until it ends or goes quiet, over once played out', () => {
  assert.equal(liveGate(NOW, 60_000), NOW - 60_000);
  assert.equal(liveGate(NOW, 0), NOW);
  assert.equal(liveGate(NOW, -5), NOW, 'a negative delay is none, never a peek ahead');
  assert.equal(streamLive(null, NOW - 1000, NOW), true);
  assert.equal(streamLive(null, NOW - LIVE_IDLE_MS, NOW), false);
  assert.equal(streamLive(NOW - 1000, NOW - 1000, NOW), false);
  // Ended 10 s ago with a minute's delay: viewers still have 50 s to watch.
  const s = { endedAt: NOW - 10_000, lastSeenAt: NOW - 10_000, lastMs: NOW - 10_000, delayMs: 60_000 };
  assert.equal(streamOver(s, NOW), false);
  assert.equal(streamOver(s, NOW + 51_000), true);
  assert.equal(streamOver({ ...s, endedAt: null }, NOW + 51_000), false, 'still running, not yet quiet');
});

/** A batch every 1.2 s from `from` for `n`, a key one every 25. */
function ring(from: number, n: number, bytes = 4000): RingBatch[] {
  return Array.from({ length: n }, (_, i) => ({ seq: i, fromMs: from + i * 1200, toMs: from + i * 1200 + 600, key: i % 25 === 0, bytes }));
}

test('ring: keeps the delay plus the join window, from the key batch before it; nothing while young', () => {
  const start = NOW - 10 * 60_000;
  const r = ring(start, 500); // 10 minutes
  const delay = 60_000;
  const below = ringPruneBelow(r, NOW, delay);
  const windowStart = NOW - delay - LIVE_JOIN_WINDOW_MS;
  const keep = r.filter((b) => b.seq >= below);
  assert.ok(keep[0].key, 'starts at a key batch');
  assert.ok(keep[0].fromMs <= windowStart, 'a viewer joining at the window start has a key batch');
  assert.ok(windowStart - keep[0].fromMs < 30_000 + 1200, 'and no more than one key interval before it');
  assert.equal(ringPruneBelow(ring(NOW - 30_000, 25), NOW, delay), 0, 'a young stream drops nothing');
  // Over the byte cap: the oldest go, by key batch, never the newest key.
  const fat = ring(start, 500, 1 << 20);
  const b2 = ringPruneBelow(fat, NOW, delay, 50 << 20);
  const kept = fat.filter((b) => b.seq >= b2);
  assert.ok(kept.reduce((n, b) => n + b.bytes, 0) <= 50 << 20);
  assert.ok(kept[0].key);
  assert.equal(ringPruneBelow([], NOW, delay), 0);
});

test('ring on every batch: a stream without key batches still drops what is old and keeps under the byte cap', () => {
  const delay = 60_000;
  const windowStart = NOW - delay - LIVE_JOIN_WINDOW_MS;
  // Ten minutes of batches, no key batch at all.
  const noKeys = ring(NOW - 10 * 60_000, 500).map((b) => ({ ...b, key: false }));
  const drop = new Set(ringDrop(noKeys, NOW, delay));
  const kept = noKeys.filter((b) => !drop.has(b.seq));
  assert.ok(kept.length > 0 && kept.every((b) => b.toMs >= windowStart), 'only the join window is kept');
  // With key batches: the same as before (from the key batch at or before the window).
  const r = ring(NOW - 10 * 60_000, 500);
  const below = ringPruneBelow(r, NOW, delay);
  assert.deepEqual(new Set(ringDrop(r, NOW, delay)), new Set(r.filter((b) => b.seq < below).map((b) => b.seq)));
  // Over the byte cap with no key batch after the window start: the oldest go one by one, never the newest.
  const fat = ring(NOW - 60_000, 50, 1 << 20).map((b) => ({ ...b, key: false }));
  const d2 = new Set(ringDrop(fat, NOW, 0, 10 << 20));
  const kept2 = fat.filter((b) => !d2.has(b.seq));
  assert.ok(kept2.reduce((n, b) => n + b.bytes, 0) <= 10 << 20);
  assert.equal(kept2[kept2.length - 1].seq, fat[fat.length - 1].seq, 'the newest stays');
  assert.ok(kept2.every((b, i) => i === 0 || b.seq === kept2[i - 1].seq + 1), 'the oldest went first');
  // Over the cap, the newest key batch is never dropped.
  const keyed = fat.map((b) => ({ ...b, key: b.seq === fat[5].seq }));
  assert.ok(!ringDrop(keyed, NOW, 0, 10 << 20).includes(fat[5].seq));
  assert.deepEqual(ringDrop([], NOW, delay), []);
});

test('key batches: a stream with none for two key intervals and a bit is refused', () => {
  const b = (fromMs: number, key = false) => ({ fromMs, toMs: fromMs + 600, key });
  const start = NOW - 120_000;
  assert.equal(keyMissing([b(start, true), b(start + 30_000, true), b(start + 60_000)], start), false);
  assert.equal(keyMissing([b(start, true), b(start + LIVE_KEY_MISSING_MS)], start), true, 'the last key batch too long ago');
  assert.equal(keyMissing([b(start + 1200), b(start + 50_000)], start), false, 'a young stream has time to send one');
  assert.equal(keyMissing([b(start + 1200), b(start + LIVE_KEY_MISSING_MS)], start), true, 'never any');
  assert.equal(keyMissing([], start), false);
});

test('window plan: from the key batch at or before the start, never past the gate, at most 90 s', () => {
  const start = NOW - 5 * 60_000;
  const r = ring(start, 250);
  const gate = NOW - 60_000;
  const p = windowPlan(r, gate - 20_000, gate + 50_000, gate)!;
  assert.equal(p.to, gate, 'clamped to the gate whatever is asked');
  assert.equal(p.from, gate - 20_000);
  const k = r.find((b) => b.seq === p.fromSeq)!;
  assert.ok(k.key && k.fromMs <= p.from);
  assert.ok(!r.some((b) => b.key && b.fromMs <= p.from && b.seq > p.fromSeq), 'the newest such key');
  // Older than the ring: from the first key held.
  const late = windowPlan(r.slice(30), start, start + 90_000, gate)!;
  assert.equal(late.fromSeq, 50);
  assert.equal(late.from, r[50].fromMs);
  assert.equal(windowPlan(r, gate - 200_000, gate, gate)!.to - windowPlan(r, gate - 200_000, gate, gate)!.from, LIVE_WINDOW_MAX_MS);
  assert.equal(windowPlan(r, gate + 1000, gate + 5000, gate), null, 'nothing past the gate');
  assert.equal(windowPlan(r.map((b) => ({ ...b, key: false })), start, gate, gate), null, 'no key batch yet');
  assert.equal(windowPlan(r, NaN, gate, gate), null);
});

test('who may watch: owner always; a hidden owner to nobody else; clan streams to insiders; public and link by address', () => {
  const base = { clanId: 7, ownerUserId: 1, ownerHidden: false };
  const stranger = { userId: 2, insider: false };
  const insider = { userId: 3, insider: true };
  const anon = { userId: null, insider: false };
  assert.equal(canWatch({ ...base, visibility: 'public' }, anon), true);
  assert.equal(canWatch({ ...base, visibility: 'link' }, anon), true);
  assert.equal(canWatch({ ...base, visibility: 'clan' }, stranger), false);
  assert.equal(canWatch({ ...base, visibility: 'clan' }, anon), false);
  assert.equal(canWatch({ ...base, visibility: 'clan' }, insider), true);
  assert.equal(canWatch({ ...base, visibility: 'clan', clanId: null }, insider), false, 'a clan stream with no clan is its owner’s alone');
  assert.equal(canWatch({ ...base, visibility: 'public', ownerHidden: true }, insider), false);
  assert.equal(canWatch({ ...base, visibility: 'clan', ownerHidden: true }, { userId: 1, insider: false }), true, 'the owner');
});

test('listed: never a link stream or a hidden owner; clan streams only in their own clan to insiders', () => {
  const s = { clanId: 7, ownerHidden: false };
  assert.equal(listable({ ...s, visibility: 'public' }, { clanId: null, insider: false }), true);
  assert.equal(listable({ ...s, visibility: 'link' }, { clanId: 7, insider: true }), false);
  assert.equal(listable({ ...s, visibility: 'public', ownerHidden: true }, { clanId: 7, insider: true }), false);
  assert.equal(listable({ ...s, visibility: 'clan' }, { clanId: 7, insider: true }), true);
  assert.equal(listable({ ...s, visibility: 'clan' }, { clanId: 7, insider: false }), false);
  assert.equal(listable({ ...s, visibility: 'clan' }, { clanId: 8, insider: true }), false);
});

test('settings: visibility and delay read safely; defaults public, 1 min, not with recordings', () => {
  assert.equal(readLiveVisibility('clan'), 'clan');
  assert.equal(readLiveVisibility('everyone'), 'public');
  assert.equal(readLiveDelay(300), 300);
  assert.equal(readLiveDelay(7), 60);
  assert.equal(readLiveDelay('30'), 60);
  assert.equal(delayLabel(0), 'No delay');
  assert.equal(delayLabel(30), '30 s delay');
  assert.equal(delayLabel(120), '2 min delay');
  assert.equal(CLIP_DEFAULTS.liveVis, 'public');
  assert.equal(CLIP_DEFAULTS.liveDelay, 60);
  assert.equal(CLIP_DEFAULTS.liveWithRec, false);
  const n = normalizeClipPrefs({ obs: false, on: true, liveVis: 'link', liveDelay: 0, liveWithRec: true });
  assert.deepEqual([n.liveVis, n.liveDelay, n.liveWithRec], ['link', 0, true]);
  assert.equal(normalizeClipPrefs({ liveWithRec: 'yes' }).liveWithRec, false);
  assert.equal(CLIP_DEFAULTS.liveLowLatency, false);
  assert.equal(normalizeClipPrefs({ liveLowLatency: true }).liveLowLatency, true);
  assert.equal(normalizeClipPrefs({ liveLowLatency: 1 }).liveLowLatency, false);
  assert.equal(liveLowLatencyOn({ liveLowLatency: true, liveDelay: 0 }), true);
  assert.equal(liveLowLatencyOn({ liveLowLatency: true, liveDelay: 60 }), false, 'a delay always wins');
});

test('stream address: 22 base64url characters only', () => {
  assert.equal(isStreamKey('AbCdEfGhIjKlMnOpQrStUv'), true);
  assert.equal(isStreamKey('12'), false);
  assert.equal(isStreamKey('AbCdEfGhIjKlMnOpQrSt/v'), false);
});

test('feed: only the batches after the cursor, in order, never past the gate', () => {
  const row = (seq: number, landedAgo = 10_000, key = false) => ({ seq, fromMs: NOW - 60_000 + seq * 1200, toMs: NOW - 60_000 + seq * 1200 + 600, key, landedMs: NOW - landedAgo });
  const rows = [row(3), row(1), row(2), row(4), row(5)];
  const at = (seq: number) => ({ seq, after: NOW - 60_000 + seq * 1200 + 600 });
  // Cursor at the end of batch 2: 3, 4, 5 follow on.
  assert.deepEqual(feedPicks(rows, at(2), NOW, NOW).map((p) => [p.seq, p.gap]), [[3, false], [4, false], [5, false]]);
  // Mid-batch: the rest of the cursor's own batch first.
  assert.deepEqual(feedPicks(rows, { seq: 2, after: NOW - 60_000 + 2400 }, NOW, NOW).map((p) => p.seq), [2, 3, 4, 5]);
  // The gate: nothing starting past it; a batch it cuts is the last handed.
  const gate = NOW - 60_000 + 4 * 1200 + 300;
  assert.deepEqual(feedPicks(rows, at(2), gate, NOW).map((p) => p.seq), [3, 4]);
  // Nothing new.
  assert.deepEqual(feedPicks(rows, at(5), NOW, NOW), []);
  assert.deepEqual(feedPicks(rows, at(2), NOW, NOW, 2).map((p) => p.seq), [3, 4], 'capped');
});

test('feed: a missing batch is waited for, then counted as dropped', () => {
  const row = (seq: number, landedAgo: number, key = false) => ({ seq, fromMs: NOW - 60_000 + seq * 1200, toMs: NOW - 60_000 + seq * 1200 + 600, key, landedMs: NOW - landedAgo });
  const at = { seq: 2, after: NOW - 60_000 + 2 * 1200 + 600 };
  // 3 hasn't come yet but 4 just landed: wait (it may be on its way on another thread).
  assert.deepEqual(feedPicks([row(2, 9000), row(4, 500)], at, NOW, NOW), []);
  // 4 has waited long enough: 3 is lost, 4 comes marked.
  const late = feedPicks([row(2, 9000), row(4, LIVE_HOLE_WAIT_MS + 1, true), row(5, 100)], at, NOW, NOW);
  assert.deepEqual(late, [{ seq: 4, key: true, gap: true }, { seq: 5, key: false, gap: false }]);
  // A hole further on stops there.
  assert.deepEqual(feedPicks([row(3, 9000), row(5, 100)], at, NOW, NOW).map((p) => p.seq), [3]);
});

test('feed cursor: read from the query, or none', () => {
  assert.deepEqual(readCursor('12', String(NOW)), { seq: 12, after: NOW });
  assert.equal(readCursor(null, null), null);
  assert.equal(readCursor('-1', String(NOW)), null);
  assert.equal(readCursor('1.5', String(NOW)), null);
  assert.equal(readCursor('3', 'x'), null);
});

const flat = (n: unknown): string => JSON.stringify(n);

test('You card: one slim card, Record and Go live in a row, a Live line with Stop while streaming', () => {
  const base = { clipsOn: true, live: null, asked: null, localAt: 0, now: NOW };
  const st = { localAt: 0, live: null, asked: null, withRec: false, delay: 60, visibility: 'public' as const };
  assert.ok(!flat(recCard(base)).includes('Go live'), 'no Go live without hasLiveAction');
  const off = flat(recCard({ ...base, stream: st }));
  assert.ok(off.includes('"label":"Record"') && off.includes('"label":"Go live"') && off.includes('"live":true'));
  // The explanation is in the tooltip, not a paragraph.
  assert.ok(off.includes('1 min delay') && !off.includes('"wrap":true'));
  assert.ok(off.includes('/settings/posts#posts-clips'), 'the settings button');
  assert.ok(!off.includes(' · '));
  const on = flat(streamCard({ ...st, localAt: NOW - 5 * 60_000, live: { key: 'AbCdEfGhIjKlMnOpQrStUv', startedAtMs: NOW - 5 * 60_000, viewers: 3 } }, NOW));
  assert.ok(on.includes('"s":"Live"') && on.includes('5 min, 3 watching') && on.includes('/live/AbCdEfGhIjKlMnOpQrStUv'));
  assert.ok(on.includes('"label":"Stop"') && on.includes('"on":false,"live":true'));
  assert.ok(!on.includes('"label":"Go live"'));
  assert.ok(flat(streamCard({ ...st, withRec: true }, NOW)).includes('Starts with every recording too'));
  // Just pressed: the card follows what was asked before the site sees it.
  assert.ok(flat(streamCard({ ...st, asked: 'on' }, NOW)).includes('"on":false,"live":true'));
  assert.ok(flat(streamCard({ ...st, localAt: NOW - 1000, asked: 'off' }, NOW)).includes('Go live'));
  // Recording and live together: two lines, each with its own Stop, no idle row.
  const both = flat(recCard({ ...base, localAt: NOW - 60_000, stream: { ...st, localAt: NOW - 60_000 } }));
  assert.ok(both.includes('"s":"Recording"') && both.includes('"s":"Live"') && !both.includes('"label":"Record"') && !both.includes('"label":"Go live"'));
  // Clips off: one muted line and the settings button, nothing to start.
  const clipsOff = flat(recCard({ ...base, clipsOn: false, stream: st }));
  assert.ok(!clipsOff.includes('Go live') && !clipsOff.includes('"a":"rec"') && clipsOff.includes('posts-clips'));
});
