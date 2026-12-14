// A logout or a world hop while live is a pause, not the end (Anvil Reel's pause ticks, `pz`): the tick rules,
// the trail behind the Live now "Paused" tag (held to the delay), the site's own grace end, viewers kept on
// the pause tick and the resume both held to the delay, and a page on /live/<name> told when the streamer
// opens a new stream (never a link-only key). Pure: no database, no browser, no socket.
//
// Run: npx tsx --test tests/live-pause.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Inflate, strFromU8, strToU8 } from 'fflate';

import { LiveHub, type LiveViewer } from '../src/lib/push/liveRoom.ts';
import { decodeLiveBatch, liveNextPayload, parseLiveNext, parseLiveNotice, parseLiveRevoke } from '../src/lib/push/liveWire.ts';
import { LIVE_PAUSE_MAX_MS, LIVE_PAUSE_SLACK_MS } from '../src/lib/liveStreamRules.ts';
import { batchHidden, batchPaused, livePaused, pausedSince, pauseOverdue, trailAfter, TRAIL_HIDDEN, TRAIL_PAUSED, TRAIL_UNKNOWN, liveActivity } from '../src/lib/reelBrowseRules.ts';
import { brbAt, pauseAt } from '../src/lib/replay3d/overlays/hub.ts';
import { endedAtLogout, followNameOf, nextStreamPick } from '../src/lib/liveViewerRules.ts';
import { sanitizeLive } from '../src/lib/replay3d/privacy.ts';

const T0 = 1_765_000_000_000;
const play = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const pause = (ms: number, why: 1 | 2 = 1) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], { brb: 1, pz: why }, 1];

test('a pause tick is told apart from Be right back, and is a tick’s own', () => {
  assert.equal(pauseAt(pause(T0)), 'out');
  assert.equal(pauseAt(pause(T0, 2)), 'hop');
  assert.equal(pauseAt(play(T0, { brb: 1 })), null, 'Be right back is not a pause');
  assert.equal(brbAt(play(T0, { brb: 1 })), true);
  assert.equal(pauseAt(play(T0, { brb: 0, pz: 1 })), null, 'a stale pz with brb 0 (a whole HUD after the return) is playing');
  assert.equal(brbAt(pause(T0)), true, 'an older site reads a pause tick as Be right back');
  assert.equal(batchPaused([play(T0), pause(T0 + 600)]), true);
  assert.equal(batchPaused([pause(T0), play(T0 + 600, { brb: 0 })]), false, 'back by the batch’s end');
  assert.equal(batchHidden([pause(T0)]), true);
});

test('viewers are sent pz: it is in the live fields', () => {
  const frames = [pause(T0)] as unknown[];
  sanitizeLive(frames, new Set(), false, () => null, false, false);
  assert.deepEqual((frames[0] as unknown[])[5], { brb: 1, pz: 1 });
});

test('the trail says Paused only once the delay lets it through, and stops at the return', () => {
  const delayMs = 60_000;
  let trail = trailAfter(null, { paused: false, hidden: false, region: 12850 }, T0)!;
  trail = trailAfter(trail, { paused: true, hidden: true, region: null }, T0 + 10_000)!;
  assert.equal(pausedSince(trail), T0 + 10_000);
  assert.equal(livePaused({ trail, delayMs }, T0 + 30_000), false, 'not yet: viewers still see the game');
  assert.equal(livePaused({ trail, delayMs }, T0 + 70_000), true);
  assert.equal(liveActivity({ trail, delayMs }, T0 + 70_000, true), null, 'nothing said about where');
  // More pause batches keep the start of the pause.
  assert.deepEqual(trailAfter(trail, { paused: true, hidden: true, region: null }, T0 + 20_000), trail);
  // Back with no region yet: not paused any more, nothing said either.
  const back = trailAfter(trail, { paused: false, hidden: false, region: null }, T0 + 40_000)!;
  assert.equal(back[back.length - 1][0], TRAIL_UNKNOWN);
  assert.equal(livePaused({ trail: back, delayMs }, T0 + 100_000), false);
  assert.equal(trailAfter(back, { paused: false, hidden: false, region: null }, T0 + 41_000), null, 'unchanged otherwise');
  assert.equal(trailAfter(null, { paused: false, hidden: true, region: null }, T0)![0][0], TRAIL_HIDDEN);
  assert.equal(TRAIL_PAUSED < 0 && TRAIL_UNKNOWN < 0, true);
});

test('the grace period: 10 minutes, then the site ends a stream still paused (a minute’s slack for Reel to)', () => {
  assert.equal(LIVE_PAUSE_MAX_MS, 600_000);
  const trail = trailAfter(null, { paused: true, hidden: true, region: null }, T0)!;
  assert.equal(pauseOverdue(trail, T0 + LIVE_PAUSE_MAX_MS), false);
  assert.equal(pauseOverdue(trail, T0 + LIVE_PAUSE_MAX_MS + LIVE_PAUSE_SLACK_MS + 1), true);
  assert.equal(pauseOverdue(trailAfter(trail, { paused: false, hidden: false, region: 1 }, T0 + 1)!, T0 + 3_600_000), false, 'back: never overdue');
  assert.equal(endedAtLogout([play(T0, { tabs: [0, 0, 3] }), pause(T0 + 600)]), true, 'ended paused: the card says they logged out');
});

class Page implements LiveViewer {
  texts: string[] = [];
  batches: { seq: number; json: string }[] = [];
  private inflate: Inflate | null = null;
  private got: Uint8Array[] = [];
  owner = false;
  send(m: Uint8Array | string) {
    if (typeof m === 'string') {
      this.texts.push(m);
      return;
    }
    const d = decodeLiveBatch(m)!;
    if (d.head.reset) this.inflate = new Inflate((c) => this.got.push(c));
    this.got = [];
    this.inflate!.push(d.body);
    this.batches.push({ seq: d.head.seq, json: this.got.map((c) => strFromU8(c)).join('') });
  }
  buffered() {
    return 0;
  }
  close() {}
}

test('the pause ticks and the return are both held to the stream’s delay, in one stream', async () => {
  let now = T0;
  const delayMs = 30_000;
  const body = (seq: number) => strToU8(JSON.stringify({ v: 1, frames: seq < 2 ? [pause(T0 + seq * 5_000)] : [play(T0 + seq * 5_000, { brb: 0 })] }));
  const hub = new LiveHub({ fetch: async (_id, seq) => ({ json: body(seq), hidden: false }), now: () => now });
  const page = new Page();
  hub.addViewer(7, page, delayMs);
  // Two pause batches, then the return (a key batch), all the same stream (id 7), seq 0..2.
  for (let seq = 0; seq < 3; seq++) hub.notice({ streamId: 7, seq, fromMs: T0 + seq * 5_000, toMs: T0 + seq * 5_000, key: seq !== 1, end: false, delayMs });
  now = T0 + 10_000 + delayMs - 1;
  await hub.pump();
  assert.deepEqual(page.batches.map((b) => b.seq), [0, 1], 'the return is not shown before its delay');
  assert.equal(pauseAt(JSON.parse(page.batches[1].json).frames[0]), 'out');
  now = T0 + 10_000 + delayMs;
  await hub.pump();
  assert.deepEqual(page.batches.map((b) => b.seq), [0, 1, 2]);
  assert.equal(pauseAt(JSON.parse(page.batches[2].json).frames[0]), null, 'playing again');
});

test('a streamer live again: the pages on their earlier streams are told, and nothing else', async () => {
  const hub = new LiveHub({ fetch: async () => null, now: () => T0 });
  const onOld = new Page();
  const onOther = new Page();
  hub.addViewer(7, onOld, 0);
  hub.addViewer(9, onOther, 0);
  const payload = liveNextPayload([7, 8]);
  assert.deepEqual(parseLiveNext(payload), [7, 8]);
  assert.equal(parseLiveNotice(payload), null, 'not read as a batch notice');
  assert.equal(parseLiveRevoke(payload), null);
  assert.equal(parseLiveNext('{"k":"live","s":7}'), null);
  assert.equal(hub.next([7, 8]), 1);
  assert.deepEqual(onOld.texts.slice(1).map((t) => JSON.parse(t)), [{ t: 'next' }], 'only that it happened: no key, no name');
  assert.equal(onOther.texts.length, 1, 'hello only');
});

test('auto-switch: a page by name follows to the newer stream of the same character; a link-only key never does', () => {
  assert.equal(followNameOf('iron-tavi', false), 'iron-tavi');
  assert.equal(followNameOf('AbCdEfGhIjKlMnOpQrStUv', true), null, 'a /live/<key> page stays on its stream');
  const cur = { key: 'a'.repeat(22), accountId: 5, startedAt: T0 };
  const next = { key: 'b'.repeat(22), accountId: 5, startedAt: T0 + 3_600_000, live: true };
  assert.equal(nextStreamPick(cur, next), true);
  assert.equal(nextStreamPick(cur, { ...next, live: false }), false, 'ended already');
  assert.equal(nextStreamPick(cur, { ...next, key: cur.key }), false, 'the same stream');
  assert.equal(nextStreamPick(cur, { ...next, accountId: 6 }), false, 'another character (an account switch) is not followed');
  assert.equal(nextStreamPick(cur, { ...next, startedAt: T0 - 1 }), false, 'never back to an older one');
  assert.equal(nextStreamPick(null, next), true, 'the offline page moves to the stream');
});
