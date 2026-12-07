// Prepared creator spaces: the pure rules (lib/spaceHandoverRules).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { channelProven, claimVerdict, cleanChannel, cleanClaimToken } from '../src/lib/spaceHandoverRules.ts';

test('cleanChannel reads names, @handles and channel links', () => {
  assert.equal(cleanChannel('twitch', 'https://www.twitch.tv/Odablock/'), 'odablock');
  assert.equal(cleanChannel('twitch', '@Odablock'), 'odablock');
  assert.equal(cleanChannel('twitch', 'not a name!'), null);
  assert.equal(cleanChannel('kick', 'kick.com/Some-Streamer?ref=x'), 'some-streamer');
  assert.equal(cleanChannel('youtube', 'https://youtube.com/channel/UCabcdefghij1234567890'), 'UCabcdefghij1234567890');
  assert.equal(cleanChannel('youtube', 'youtube.com/@SomeOne'), '@someone');
});

test('channelProven needs the same verified channel; a YouTube handle never proves', () => {
  assert.equal(channelProven('twitch', 'odablock', { twitchLogin: 'OdaBlock' }), true);
  assert.equal(channelProven('twitch', 'odablock', { twitchLogin: 'someoneelse' }), false);
  assert.equal(channelProven('twitch', 'odablock', { kickUsername: 'odablock' }), false);
  assert.equal(channelProven('kick', 'x', { kickUsername: 'X' }), true);
  assert.equal(channelProven('youtube', 'UCabcdefghij1234567890', { youtubeChannelId: 'UCabcdefghij1234567890' }), true);
  assert.equal(channelProven('youtube', '@someone', { youtubeChannelId: 'UCabcdefghij1234567890' }), false);
  assert.equal(channelProven(null, null, { twitchLogin: 'x' }), false);
});

test('claimVerdict: moves on proof, waits without, refuses the wrong states', () => {
  const now = Date.parse('2026-12-07T00:00:00Z');
  const h = { status: 'open', expiresAt: '2026-12-20T00:00:00Z', claimantUserId: null, platform: 'twitch' as const, channel: 'oda' };
  const me = { userId: 5, ownsCreatorSpace: false, isPreparer: false, links: { twitchLogin: 'oda' } };
  assert.deepEqual(claimVerdict(h, me, now), { ok: true, now: 'move' });
  assert.deepEqual(claimVerdict(h, { ...me, links: {} }, now), { ok: true, now: 'wait' });
  assert.equal(claimVerdict({ ...h, expiresAt: '2026-12-01T00:00:00Z' }, me, now).ok, false);
  assert.equal(claimVerdict({ ...h, status: 'claimed' }, me, now).ok, false);
  assert.equal(claimVerdict({ ...h, status: 'revoked' }, me, now).ok, false);
  assert.equal(claimVerdict({ ...h, status: 'pending', claimantUserId: 9 }, me, now).ok, false);
  assert.deepEqual(claimVerdict({ ...h, status: 'pending', claimantUserId: 5 }, me, now), { ok: true, now: 'move' });
  assert.equal(claimVerdict(h, { ...me, isPreparer: true }, now).ok, false);
  assert.equal(claimVerdict(h, { ...me, ownsCreatorSpace: true }, now).ok, false);
});

test('cleanClaimToken takes only the shape a link carries', () => {
  assert.equal(cleanClaimToken('abcDEF123_-abcDEF123_-xy'), 'abcDEF123_-abcDEF123_-xy');
  assert.equal(cleanClaimToken('short'), null);
  assert.equal(cleanClaimToken('../../etc/passwd/aaaaaaaaaaaaaaa'), null);
  assert.equal(cleanClaimToken(42), null);
});
