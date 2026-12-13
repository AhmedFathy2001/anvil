// Live batches over the push socket (lib/push/liveRoom, liveWire, streamTicket; lib/liveSocket's rules in
// lib/liveBuffer): the rooms hold each batch until the delay passes and release them in seq order, wait on a
// late one as the feed does, deflate each batch once on a compressor carried from batch to batch (afresh at
// each key batch) that every page can read from wherever it joins, skip a page that isn't draining and
// resync it, let go of everyone when the recording switch goes off and of all but the streamer when they
// are hidden. Pure: no database, no browser, no socket.
//
// Run: npx tsx --test tests/live-push.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { Inflate, strFromU8, strToU8 } from 'fflate';

import { LIVE_ROOM_HOLE_WAIT_MS, LIVE_SEND_HIGH, LiveHub, type LiveFetched, type LiveViewer } from '../src/lib/push/liveRoom.ts';
import { decodeLiveBatch, encodeLiveBatch, liveNoticePayload, liveRevokePayload, parseLiveNotice, parseLiveRevoke, type LiveNotice } from '../src/lib/push/liveWire.ts';
import { LIVE_SOCKET_MAX_MS, liveSocketMaxMs, signStreamTicket, streamTicketKey, verifyStreamTicket, STREAM_TICKET_TTL_MS } from '../src/lib/push/streamTicket.ts';
import { LIVE_HOLE_WAIT_MS } from '../src/lib/liveStreamRules.ts';
import { feedDue, feedRevoked, LIVE_PUSH_BEAT_MS, LIVE_PUSH_QUIET_MS, pushStep, pushTake } from '../src/lib/liveBuffer.ts';

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────

/** A batch's JSON as the ring keeps it: two ticks of a crowd that barely moves (as a real stream). */
function batchJson(seq: number, key = false): string {
  const t0 = 1_765_000_000_000 + seq * 1200;
  const actors = (ms: number) => Array.from({ length: 40 }, (_, i) => [`p${i}`, -1, 6400 + i * 128 + (seq % 3), 6400 + ((ms / 600) % 2), 1024, -1, 808, -1, -1, -1, null, 207_000_000 + i, 0]);
  const hud = key ? { inv: Array.from({ length: 28 }, (_, i) => [i + 1000, 1]), eq: [1, 2, 3], lv: Array(23).fill(99), pin: 'x' } : { mv: [seq, seq + 1] };
  return JSON.stringify({ v: 1, frames: [[t0, 0, actors(t0), [], [], hud, 1], [t0 + 600, 0, actors(t0 + 600), [], [], null, 2]], looks: { p0: [1, 2, 3, 4], p1: [5, 6, 7, 8] } });
}

const notice = (seq: number, o: Partial<LiveNotice> = {}): LiveNotice => {
  const t0 = 1_765_000_000_000 + seq * 1200;
  return { streamId: 7, seq, fromMs: t0, toMs: t0 + 600, key: seq % 25 === 0, end: false, delayMs: 0, ...o };
};

class Page implements LiveViewer {
  texts: string[] = [];
  batches: { seq: number; key: boolean; gap: boolean; reset: boolean; end: boolean; json: string }[] = [];
  raw: Uint8Array[] = [];
  closed: number | null = null;
  queued = 0;
  private inflate: Inflate | null = null;
  private got: Uint8Array[] = [];
  constructor(public owner = false) {}
  send(m: Uint8Array | string) {
    if (typeof m === 'string') {
      this.texts.push(m);
      if (JSON.parse(m).t === 'resync') this.inflate = null;
      return;
    }
    this.raw.push(m);
    const d = decodeLiveBatch(m)!;
    if (d.head.reset) this.inflate = new Inflate((c) => this.got.push(c));
    assert.ok(this.inflate, 'a page only ever needs to read from a reset on');
    this.got = [];
    this.inflate.push(d.body);
    this.batches.push({ ...d.head, json: this.got.map((c) => strFromU8(c)).join('') });
  }
  buffered() {
    return this.queued;
  }
  close(code: number) {
    this.closed = code;
  }
  seqs() {
    return this.batches.map((b) => b.seq);
  }
}

function hub(now: { t: number }, opts: { hidden?: (seq: number) => boolean; missing?: Set<number>; fail?: Set<number> } = {}) {
  const asked: number[] = [];
  const h = new LiveHub({
    now: () => now.t,
    fetch: async (_s, seq): Promise<LiveFetched | 'gone' | null> => {
      asked.push(seq);
      if (opts.fail?.has(seq)) return null;
      if (opts.missing?.has(seq)) return 'gone';
      return { json: strToU8(batchJson(seq, seq % 25 === 0)), hidden: opts.hidden?.(seq) ?? false };
    },
  });
  return { h, asked };
}

// ── The wire ─────────────────────────────────────────────────────────────────────────────────────

test('a batch message carries its seq and flags; another version is not read', () => {
  const m = encodeLiveBatch({ seq: 70_000, key: true, gap: false, reset: true, end: true }, new Uint8Array([9, 8, 7]));
  const d = decodeLiveBatch(m)!;
  assert.deepEqual(d.head, { seq: 70_000, key: true, gap: false, reset: true, end: true });
  assert.deepEqual([...d.body], [9, 8, 7]);
  const other = new Uint8Array(m);
  other[0] = 2;
  assert.equal(decodeLiveBatch(other), null);
  assert.equal(decodeLiveBatch(new Uint8Array(3)), null);
});

test('a NOTIFY reads back as the notice it was; anything else is not one', () => {
  const n = notice(12, { key: true, end: true, delayMs: 60_000 });
  assert.deepEqual(parseLiveNotice(liveNoticePayload(n)), n);
  assert.equal(parseLiveNotice('{"k":"recording","on":false}'), null);
  assert.equal(parseLiveNotice('{"k":"live","s":"7","q":1,"f":1,"t":2,"d":0}'), null);
  assert.equal(parseLiveNotice('{"k":"live",'), null);
});

test('a stream ticket verifies under its own key only, and runs out', () => {
  const key = streamTicketKey('secret');
  const now = 1_000_000;
  const t = signStreamTicket({ streamId: 7, owner: true, delayMs: 30_000, visibility: 'clan', clanId: 4 }, key, now);
  assert.deepEqual(verifyStreamTicket(t, key, now), { streamId: 7, owner: true, delayMs: 30_000, visibility: 'clan', clanId: 4, expiresMs: now + STREAM_TICKET_TTL_MS });
  assert.equal(verifyStreamTicket(t, streamTicketKey('other'), now), null);
  assert.equal(verifyStreamTicket(t, key, now + STREAM_TICKET_TTL_MS), null);
  assert.equal(verifyStreamTicket(t.slice(0, -2) + 'xx', key, now), null);
});

test('the room waits on a late batch exactly as long as the feed does', () => {
  assert.equal(LIVE_ROOM_HOLE_WAIT_MS, LIVE_HOLE_WAIT_MS);
});

// ── Order and delay ──────────────────────────────────────────────────────────────────────────────

test('batches go out in seq order whatever order they land in, each once', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const p = new Page();
  h.addViewer(7, p);
  for (const s of [0, 2, 1, 3]) h.notice(notice(s));
  h.notice(notice(2));
  await h.pump();
  assert.deepEqual(p.seqs(), [0, 1, 2, 3]);
  assert.ok(p.batches.every((b) => !b.gap));
  assert.deepEqual(JSON.parse(p.batches[1].json), JSON.parse(batchJson(1)), 'each page reads back exactly the batch the ring keeps');
  // A batch already released, announced again (a repeat upload): nothing more.
  h.notice(notice(1));
  await h.pump();
  assert.equal(p.batches.length, 4);
});

test('a delayed stream never reaches a page before its delay has passed over the batch', async () => {
  const delayMs = 60_000;
  const t0 = 1_765_000_000_000;
  const now = { t: t0 + 1_000 };
  const { h, asked } = hub(now);
  const p = new Page();
  h.addViewer(7, p, delayMs);
  for (let s = 0; s < 5; s++) h.notice(notice(s, { delayMs }));
  await h.pump();
  assert.equal(p.batches.length, 0);
  assert.equal(asked.length, 0, 'not even fetched before its time');
  // Just short of batch 0's last tick plus the delay: still held.
  now.t = t0 + 600 + delayMs - 1;
  await h.pump();
  assert.equal(p.batches.length, 0);
  now.t = t0 + 600 + delayMs;
  await h.pump();
  assert.deepEqual(p.seqs(), [0]);
  now.t = t0 + 3 * 1200 + 600 + delayMs;
  await h.pump();
  assert.deepEqual(p.seqs(), [0, 1, 2, 3]);
  for (const b of p.batches) {
    const frames = JSON.parse(b.json).frames as number[][];
    assert.ok(frames[frames.length - 1][0] <= now.t - delayMs, 'no tick newer than the delay allows');
  }
});

test('a missing batch is waited for, then the next goes out marked gap; a late one after that is dropped', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const p = new Page();
  h.addViewer(7, p);
  h.notice(notice(0));
  await h.pump();
  h.notice(notice(2));
  await h.pump();
  assert.deepEqual(p.seqs(), [0], 'held while 1 may still come');
  now.t += LIVE_ROOM_HOLE_WAIT_MS - 1;
  await h.pump();
  assert.deepEqual(p.seqs(), [0]);
  now.t += 1;
  await h.pump();
  assert.deepEqual(p.seqs(), [0, 2]);
  assert.equal(p.batches[1].gap, true);
  h.notice(notice(1));
  h.notice(notice(3));
  await h.pump();
  assert.deepEqual(p.seqs(), [0, 2, 3]);
  assert.equal(p.batches[2].gap, false);
});

test('a batch the site no longer holds is skipped as a gap; one it fails to answer for is asked again first', async () => {
  const now = { t: 1_765_000_100_000 };
  const fail = new Set([2]);
  const { h, asked } = hub(now, { missing: new Set([1]), fail });
  const p = new Page();
  h.addViewer(7, p);
  for (const s of [0, 1, 2, 3]) h.notice(notice(s));
  await h.pump();
  assert.deepEqual(p.seqs(), [0]);
  assert.deepEqual(asked, [0, 1, 2]);
  fail.clear();
  now.t += 1_000;
  await h.pump();
  assert.deepEqual(p.seqs(), [0, 2, 3]);
  assert.equal(p.batches[1].gap, true, 'the page plays across the batch that went');
});

// ── One compressor per stream ────────────────────────────────────────────────────────────────────

test('every page gets the same bytes; the compressor starts afresh at each key batch; a page joining mid-run reads on', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const a = new Page();
  const b = new Page();
  h.addViewer(7, a);
  h.addViewer(7, b);
  for (let s = 0; s < 30; s++) h.notice(notice(s));
  await h.pump();
  assert.deepEqual(a.raw, b.raw, 'deflated once, the same bytes to all');
  assert.deepEqual(
    a.batches.filter((x) => x.reset).map((x) => x.seq),
    [0, 25],
  );
  // A page joining now is handed the run since the last key batch, and can read it.
  const late = new Page();
  h.addViewer(7, late);
  assert.deepEqual(late.seqs(), [25, 26, 27, 28, 29]);
  assert.equal(late.batches[0].reset, true);
  for (const x of late.batches) assert.deepEqual(JSON.parse(x.json), JSON.parse(batchJson(x.seq, x.seq % 25 === 0)));
  h.notice(notice(30));
  await h.pump();
  assert.equal(JSON.parse(late.batches.at(-1)!.json).frames[0][0], notice(30).fromMs);
});

test('a delta batch on the carried compressor costs well under half of it gzipped on its own', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const p = new Page();
  h.addViewer(7, p);
  for (let s = 0; s < 25; s++) h.notice(notice(s));
  await h.pump();
  const deltas = p.raw.slice(1);
  const carried = deltas.reduce((n, m) => n + m.length, 0);
  const alone = deltas.reduce((n, _m, i) => n + gzipSync(batchJson(i + 1)).length, 0);
  assert.ok(carried < alone / 2, `carried ${carried} vs alone ${alone}`);
});

// ── Pages that fall behind, hidden streamers, the switch ─────────────────────────────────────────

test('a page that isn’t draining is skipped, then told to resync and handed what it can read on from', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const slow = new Page();
  const fine = new Page();
  h.addViewer(7, slow);
  h.addViewer(7, fine);
  h.notice(notice(0));
  h.notice(notice(1));
  await h.pump();
  slow.queued = LIVE_SEND_HIGH + 1;
  for (const s of [2, 3, 4]) h.notice(notice(s));
  await h.pump();
  assert.deepEqual(slow.seqs(), [0, 1], 'nothing queued for a page whose socket is full');
  assert.deepEqual(fine.seqs(), [0, 1, 2, 3, 4]);
  slow.queued = 0;
  await h.pump();
  assert.equal(JSON.parse(slow.texts.at(-1)!).t, 'resync');
  assert.deepEqual(slow.seqs(), [0, 1, 0, 1, 2, 3, 4], 'the run since the key batch, from its reset');
  assert.equal(slow.batches[2].reset, true);
});

test('a hidden or banned streamer: every page but their own is let go', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now, { hidden: (seq) => seq >= 2 });
  const viewer = new Page();
  const own = new Page(true);
  h.addViewer(7, viewer);
  h.addViewer(7, own);
  for (const s of [0, 1, 2, 3]) h.notice(notice(s));
  await h.pump();
  assert.deepEqual(viewer.seqs(), [0, 1]);
  assert.equal(viewer.closed, 4003);
  assert.equal(JSON.parse(viewer.texts.at(-1)!).t, 'gone');
  assert.deepEqual(own.seqs(), [0, 1, 2, 3]);
  assert.equal(own.closed, null);
});

test('the recording switch off: every room is let go', async () => {
  const now = { t: 1_765_000_100_000 };
  const { h } = hub(now);
  const a = new Page();
  const b = new Page(true);
  h.addViewer(7, a);
  h.addViewer(8, b);
  assert.equal(h.closeAll(), 2);
  assert.equal(a.closed, 4003);
  assert.equal(b.closed, 4003);
  assert.equal(h.size, 0);
  // A batch for a room nobody is in is ignored.
  h.notice(notice(5));
  await h.pump();
  assert.equal(h.size, 0);
});

test('the last page leaving empties the room', () => {
  const { h } = hub({ t: 0 });
  const leave = h.addViewer(7, new Page())!;
  assert.equal(h.size, 1);
  leave();
  assert.equal(h.size, 0);
});

// ── The page's side (lib/liveBuffer) ─────────────────────────────────────────────────────────────

test('a socket batch after the cursor is applied; one past a batch never had is filled over HTTP first, once', () => {
  const cur = { seq: 10, after: 5_000 };
  assert.equal(pushStep(cur, { seq: 11, gap: false }, false), 'apply');
  assert.equal(pushStep(cur, { seq: 10, gap: false }, false), 'apply');
  assert.equal(pushStep(cur, { seq: 13, gap: false }, false), 'fill');
  assert.equal(pushStep(cur, { seq: 13, gap: false }, true), 'apply', 'tried once: whatever is missing was dropped');
  assert.equal(pushStep(cur, { seq: 13, gap: true }, false), 'apply', 'the room said it was dropped');
  assert.equal(pushStep(null, { seq: 13, gap: false }, false), 'apply');
});

test('only ticks newer than held are taken; a batch past a hole is marked gap', () => {
  const b = { seq: 12, key: false, gap: false, frames: [[4_000], [5_000], [6_000]] };
  assert.deepEqual(pushTake(b, { seq: 11, after: 5_000 })!.frames, [[6_000]]);
  assert.equal(pushTake(b, { seq: 11, after: 5_000 })!.gap, false);
  assert.equal(pushTake(b, { seq: 10, after: 5_000 })!.gap, true);
  assert.equal(pushTake(b, { seq: 11, after: 6_000 }), null, 'nothing new');
});

test('with the socket up the feed is asked only at its beat, unless the socket has gone quiet', () => {
  const base = { pushUp: true, holding: true, quietMs: 1_000, sinceAskMs: 2_000, pollMs: 500 };
  assert.equal(feedDue(base), false);
  assert.equal(feedDue({ ...base, sinceAskMs: LIVE_PUSH_BEAT_MS }), true);
  assert.equal(feedDue({ ...base, quietMs: LIVE_PUSH_QUIET_MS }), true, 'a socket gone quiet: back to polling');
  assert.equal(feedDue({ ...base, pushUp: false }), true, 'no socket: polling as before');
  assert.equal(feedDue({ ...base, holding: false }), true, 'joining is over HTTP');
  assert.equal(feedDue({ ...base, pushUp: false, sinceAskMs: 100 }), false);
});

// ── Revoking (who may watch narrowed) ────────────────────────────────────────────────────────────

test('a clan or link stream’s socket lives a minute at most, a public one ten', () => {
  assert.equal(liveSocketMaxMs('clan'), 60_000);
  assert.equal(liveSocketMaxMs('link'), 60_000);
  assert.equal(liveSocketMaxMs('public'), LIVE_SOCKET_MAX_MS);
  const key = streamTicketKey('secret');
  const t = signStreamTicket({ streamId: 7, owner: false, delayMs: 0, visibility: 'link', clanId: null }, key, 1);
  assert.equal(verifyStreamTicket(t, key, 1)!.visibility, 'link');
});

test('a revoke NOTIFY reads back; anything else is not one', () => {
  assert.deepEqual(parseLiveRevoke(liveRevokePayload({ streams: [7, 9] })), { streams: [7, 9] });
  assert.deepEqual(parseLiveRevoke(liveRevokePayload({ clanId: 3 })), { clanId: 3 });
  assert.deepEqual(parseLiveRevoke('{"k":"live-revoke","c":3}'), { clanId: 3 }, 'as the migration 0375 trigger writes it');
  assert.equal(parseLiveRevoke('{"k":"live-revoke","s":[]}'), null);
  assert.equal(parseLiveRevoke(liveNoticePayload(notice(1))), null);
});

test('a revoke for a stream closes every page but the streamer’s with 4001 (they re-ticket through the gate)', async () => {
  const { h } = hub({ t: 1_765_000_100_000 });
  const viewer = new Page();
  const own = new Page(true);
  const elsewhere = new Page();
  h.addViewer(7, viewer);
  h.addViewer(7, own);
  h.addViewer(8, elsewhere);
  assert.equal(h.revoke({ streams: [7] }), 1);
  assert.equal(viewer.closed, 4001);
  assert.equal(own.closed, null);
  assert.equal(elsewhere.closed, null);
  // Gone from the room: nothing more reaches it.
  h.notice(notice(0));
  await h.pump();
  assert.equal(viewer.batches.length, 0);
  assert.equal(own.batches.length, 1);
});

test('someone leaving a clan closes the pages on that clan’s clan streams only', () => {
  const { h } = hub({ t: 0 });
  const onClan = new Page();
  const otherClan = new Page();
  const pub = new Page();
  h.addViewer(7, onClan, 0, 3);
  h.addViewer(8, otherClan, 0, 4);
  h.addViewer(9, pub, 0, null);
  assert.equal(h.revoke({ clanId: 3 }), 1);
  assert.equal(onClan.closed, 4001);
  assert.equal(otherClan.closed, null);
  assert.equal(pub.closed, null);
});

test('the feed refusing a page that holds a socket stops it; without a socket it is polling as before', () => {
  for (const st of [401, 403, 404]) assert.equal(feedRevoked(st, true), true, String(st));
  assert.equal(feedRevoked(200, true), false);
  assert.equal(feedRevoked(429, true), false, 'a rate limit is not a refusal');
  assert.equal(feedRevoked(500, true), false);
  assert.equal(feedRevoked(404, false), false);
});
