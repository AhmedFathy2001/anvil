// The clip archive's rules (lib/clipArchiveRules): the size ladder, which archive channel takes the
// next clip, which copy plays, the transcode's resolution, and the webhook plan. Pure: no database,
// no Discord.
//
// Run: npx tsx --test tests/clip-archive.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ARCHIVE_MAX_TRIES,
  archiveChannelOrder,
  archiveHookName,
  archiveRetryDue,
  archiveSetupError,
  CLIP_FIT_BYTES,
  CLIP_SEND_AS_IS_BYTES,
  clipCopies,
  copiesOutcome,
  encodeHeight,
  isArchiveHookName,
  nextSmallerTarget,
  parseArchivePools,
  planArchiveHooks,
  sendsAsIs,
} from '../src/lib/clipArchiveRules.ts';
import { encodeArgs, shrinkVideoKbps } from '../src/lib/clipFit.ts';

const MB = 1024 * 1024;

test('size: an MP4 up to 19.5 MB goes as it is; bigger, or not MP4, is fitted under 19 MB', () => {
  assert.equal(sendsAsIs(19 * MB, true), true);
  assert.equal(sendsAsIs(CLIP_SEND_AS_IS_BYTES, true), true);
  assert.equal(sendsAsIs(CLIP_SEND_AS_IS_BYTES + 1, true), false);
  assert.equal(sendsAsIs(5 * MB, false), false, 'an MKV is always remuxed');
  assert.ok(CLIP_FIT_BYTES < CLIP_SEND_AS_IS_BYTES && CLIP_FIT_BYTES <= 19 * MB);
});

test('size: a 413 from the clan steps down to 19 MB, then 9.5 MB, then gives up', () => {
  assert.equal(nextSmallerTarget(19.4 * MB), 9.5 * MB, '19.4 is barely over 19: skip straight down');
  assert.equal(nextSmallerTarget(25 * MB), 19 * MB);
  assert.equal(nextSmallerTarget(19 * MB), 9.5 * MB);
  assert.equal(nextSmallerTarget(9.5 * MB), null);
  assert.equal(nextSmallerTarget(4 * MB), null);
});

test('transcode bitrate keeps 15 s under 19 MB with audio; resolution kept when the bitrate carries it', () => {
  const kbps = shrinkVideoKbps(CLIP_FIT_BYTES, 15)!;
  assert.ok(((kbps + 96) * 1000 * 15) / 8 < CLIP_FIT_BYTES, String(kbps));
  assert.equal(kbps, 8000, '15 s fits the 8 Mbps cap');
  const long = shrinkVideoKbps(CLIP_FIT_BYTES, 60)!;
  assert.ok(long > 2000 && long < 2400, String(long));
  assert.equal(encodeHeight(1080, kbps), null, '1080p at 8 Mbps stays 1080p');
  assert.equal(encodeHeight(1080, long), 720, '1080p at ~2.2 Mbps drops to 720p');
  assert.equal(encodeHeight(1440, 6000), null);
  assert.equal(encodeHeight(2160, 6000), 720);
  assert.equal(encodeHeight(720, 400), null, 'never upscaled, never touched at 720p or under');
  assert.equal(encodeHeight(null, 8000), 720, 'unknown height: the safe 720p');
  assert.ok(!encodeArgs('in', 'out.mp4', 8000, null).includes('-vf'), 'no scale filter when kept');
  assert.ok(encodeArgs('in', 'out.mp4', 2000, 720).includes("scale=-2:'min(720,ih)'"));
  assert.ok(encodeArgs('in', 'out.mp4', 2000).includes('-threads'));
});

test('channels take turns, the other is failover, an empty one is skipped', () => {
  assert.deepEqual(archiveChannelOrder([10, 10], 0), [0, 1]);
  assert.deepEqual(archiveChannelOrder([10, 10], 1), [1, 0]);
  assert.deepEqual(archiveChannelOrder([10, 10], 2), [0, 1]);
  assert.deepEqual(archiveChannelOrder([0, 10], 0), [1]);
  assert.deepEqual(archiveChannelOrder([0, 0], 3), []);
  assert.deepEqual(archiveChannelOrder([], 0), []);
  const firsts = Array.from({ length: 100 }, (_, t) => archiveChannelOrder([10, 10], t)[0]);
  assert.equal(firsts.filter((i) => i === 0).length, 50, 'even split');
});

test('playback: the clan copy first, the archive when it is gone; gone only when both are', () => {
  assert.deepEqual(clipCopies({ messageId: '1', archiveMessageId: '2' }), ['primary', 'archive']);
  assert.deepEqual(clipCopies({ messageId: '1', archiveMessageId: null }), ['primary']);
  assert.deepEqual(clipCopies({ messageId: null, archiveMessageId: '2' }), ['archive']);
  assert.deepEqual(clipCopies({ messageId: null, archiveMessageId: null }), []);
  // Taken down by the clan's staff on the site: the archive never stands in for it.
  assert.deepEqual(clipCopies({ messageId: '1', archiveMessageId: '2', clanHiddenAt: new Date() }), ['primary']);
  assert.deepEqual(clipCopies({ messageId: null, archiveMessageId: '2', clanHiddenAt: '2026-12-02T00:00:00Z' }), []);
  assert.deepEqual(clipCopies({ messageId: null, archiveMessageId: '2', clanHiddenAt: null }), ['archive'], 'deleted on Discord only: the archive plays');
  assert.equal(copiesOutcome(['ok']), 'ok');
  assert.equal(copiesOutcome(['gone', 'ok']), 'ok');
  assert.equal(copiesOutcome(['gone', 'gone']), 'gone');
  assert.equal(copiesOutcome(['gone']), 'gone');
  assert.equal(copiesOutcome(['gone', 'error']), 'error', 'an archive hiccup never removes a clip');
  assert.equal(copiesOutcome(['error', 'gone']), 'error');
  assert.equal(copiesOutcome([]), 'gone');
});

test('webhooks: ours are reused, only the missing are made, never past 15 in a channel', () => {
  const ours = (n: number) => ({ id: String(n), name: archiveHookName(n), token: 't', type: 1 });
  assert.deepEqual(planArchiveHooks([], 10).create, Array.from({ length: 10 }, (_, i) => archiveHookName(i + 1)));
  const half = planArchiveHooks([ours(1), ours(2), ours(5)], 10);
  assert.equal(half.keep.length, 3);
  assert.equal(half.create.length, 7);
  assert.ok(!half.create.includes(archiveHookName(5)) && half.create.includes(archiveHookName(3)));
  assert.deepEqual(planArchiveHooks(Array.from({ length: 10 }, (_, i) => ours(i + 1)), 10).create, [], 'second press makes nothing');
  const crowded = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `Someone ${i}`, token: 't', type: 1 }));
  assert.equal(planArchiveHooks(crowded, 10).create.length, 3, 'room for 3 under the 15 limit');
  const foreign = planArchiveHooks([{ id: 'f', name: 'Anvil archive 1', token: null, type: 2 }], 10);
  assert.equal(foreign.keep.length, 0, 'a follower webhook, or one with no token, is not ours');
  assert.equal(isArchiveHookName('Anvil archive 12'), true);
  assert.equal(isArchiveHookName('Anvil archive'), false);
  assert.equal(isArchiveHookName('Captain Hook'), false);
});

test('stored pools parse defensively', () => {
  assert.deepEqual(parseArchivePools(null), { channels: [] });
  assert.deepEqual(parseArchivePools('nope'), { channels: [] });
  assert.deepEqual(parseArchivePools(JSON.stringify({ channels: [{ channelId: '1', urls: ['a', 3] }, { channelId: 2 }] })), {
    channels: [{ channelId: '1', urls: ['a'] }],
  });
});

test('setup errors say what to fix', () => {
  assert.match(archiveSetupError(403, 50013, '123'), /Manage Webhooks/);
  assert.match(archiveSetupError(403, 50001, '123'), /View Channel/);
  assert.match(archiveSetupError(404, 10003, '123'), /No channel 123/);
});

test('retry: after two minutes, backing off, inside three days, a few tries only', () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const min = 60_000;
  assert.equal(archiveRetryDue({ tries: 0, triedAt: null, postedAt: now - min }, now), false, 'the background post may still be going');
  assert.equal(archiveRetryDue({ tries: 0, triedAt: null, postedAt: now - 5 * min }, now), true);
  assert.equal(archiveRetryDue({ tries: 1, triedAt: now - 10 * min, postedAt: now - 60 * min }, now), false);
  assert.equal(archiveRetryDue({ tries: 1, triedAt: now - 16 * min, postedAt: now - 60 * min }, now), true);
  assert.equal(archiveRetryDue({ tries: 2, triedAt: now - 20 * min, postedAt: now - 60 * min }, now), false, '30 min after the second');
  assert.equal(archiveRetryDue({ tries: ARCHIVE_MAX_TRIES, triedAt: now - 9e9, postedAt: now - 60 * min }, now), false);
  assert.equal(archiveRetryDue({ tries: 0, triedAt: null, postedAt: now - 4 * 24 * 60 * min }, now), false);
  assert.equal(archiveRetryDue({ tries: 0, triedAt: null, postedAt: null }, now), false);
});
