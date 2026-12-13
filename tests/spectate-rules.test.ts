// Spectate (lib/spectateRules): the copy that says what it is, and Live now's "Streaming" cards.
//
// Run: npx tsx --test tests/spectate-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LINK_CHANNEL_PATH, platformLiveCards, spectateLine, STREAMER_POINTER, streamingOn } from '../src/lib/spectateRules.ts';

test('the copy says plainly there is no camera or voice, and points streamers to their settings', () => {
  assert.match(spectateLine('Kettle'), /no camera, no voice/);
  assert.match(STREAMER_POINTER.body, /Twitch, YouTube or Kick/);
  assert.equal(LINK_CHANNEL_PATH, '/settings/account#streaming');
  for (const s of [spectateLine('Kettle'), STREAMER_POINTER.title, STREAMER_POINTER.body]) assert.ok(!s.includes(' · '), 'no middle dots');
});

test('one card per person live now, platforms in order, name-ordered, not-live and nameless left out', () => {
  const cards = platformLiveCards([
    { userId: 2, platform: 'kick', handle: 'zed_k', rsn: 'Zed', live: true },
    { userId: 1, platform: 'kick', handle: 'iron_k', rsn: 'Iron Tavi', live: true },
    { userId: 1, platform: 'twitch', handle: 'irontavi', rsn: 'Iron Tavi', live: true },
    { userId: 3, platform: 'twitch', handle: 'off', rsn: 'Offline', live: false },
    { userId: 4, platform: 'twitch', handle: 'x', rsn: '***', live: true },
  ]);
  assert.deepEqual(cards.map((c) => c.rsn), ['Iron Tavi', 'Zed']);
  assert.equal(cards[0].path, '/live/iron-tavi');
  assert.deepEqual(cards[0].platforms.map((p) => p.platform), ['twitch', 'kick']);
  assert.equal(streamingOn(cards[0].platforms), 'Streaming on Twitch and Kick');
  assert.equal(streamingOn(cards[1].platforms), 'Streaming on Kick');
});
