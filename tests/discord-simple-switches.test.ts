// The four plain Discord switches and the post settings they stand for (lib/discordSimpleSwitches).
//
// Run: npx tsx --test tests/discord-simple-switches.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DISCORD_POST_TYPES, decideHostPost, type ClanPostDefaults } from '../src/lib/discordPostPolicy.ts';
import {
  POST_SWITCHES,
  clanPingState,
  clanSwitchState,
  eventPingState,
  eventSwitchState,
  setClanPings,
  setClanSwitch,
  setEventPings,
  setEventSwitch,
} from '../src/lib/discordSimpleSwitches.ts';

const none: ClanPostDefaults = { posts: {}, pings: {} };

test('every post is under exactly one switch', () => {
  const seen = POST_SWITCHES.flatMap((s) => s.posts);
  assert.equal(new Set(seen).size, seen.length, 'no post in two switches');
  assert.deepEqual([...seen].sort(), DISCORD_POST_TYPES.map((t) => t.key).sort());
});

test('with nothing stored every switch is on', () => {
  for (const s of POST_SWITCHES) {
    assert.equal(clanSwitchState(s.key, none), 'on');
    assert.equal(eventSwitchState(s.key, none, {}), 'on');
  }
  assert.equal(clanPingState(none), 'on');
  assert.equal(eventPingState(none, {}), 'on');
});

test('a clan switch sets its whole group, and one post changed by hand reads Custom', () => {
  const off = setClanSwitch('progress', false, none);
  assert.equal(clanSwitchState('progress', off), 'off');
  assert.equal(clanSwitchState('start', off), 'on', 'other groups untouched');
  const mixed = { ...off, posts: { ...off.posts, tileComplete: true } };
  assert.equal(clanSwitchState('progress', mixed), 'custom');
  assert.equal(clanSwitchState('progress', setClanSwitch('progress', true, mixed)), 'on');
});

test('an event switch writes only what differs from the clan, and the send path agrees', () => {
  const clan: ClanPostDefaults = { posts: { digest: false }, pings: {} };
  assert.equal(eventSwitchState('progress', clan, {}), 'custom', 'the clan has the digest off');
  const posts = setEventSwitch('progress', true, clan, {});
  assert.deepEqual(posts, { digest: 'on' });
  for (const t of POST_SWITCHES.find((s) => s.key === 'progress')!.posts) {
    assert.equal(decideHostPost(t, clan, { posts }).send, true, t);
  }
  const offPosts = setEventSwitch('progress', false, clan, { posts });
  assert.equal(offPosts!.digest, undefined, 'back to following the clan, which says off');
  assert.equal(eventSwitchState('progress', clan, { posts: offPosts }), 'off');
});

test('pings: off silences everything, on restores the posts that always pinged and keeps a picked role', () => {
  const off = setClanPings(false, none);
  assert.equal(clanPingState(off), 'off');
  const role = { ...none, pings: { eventStart: 'role:123456789' as const } };
  const on = setClanPings(true, role);
  assert.equal(on.pings.eventStart, 'role:123456789');
  assert.equal(on.pings.eventEnd, 'members');
  assert.equal(on.pings.digest, 'none');
  assert.equal(clanPingState(on), 'on');
  assert.equal(clanPingState({ ...none, pings: { digest: 'members' } }), 'custom');

  const evOff = setEventPings(false, none, {});
  assert.equal(eventPingState(none, { pings: evOff }), 'off');
  for (const t of DISCORD_POST_TYPES) assert.equal(decideHostPost(t.key, none, { pings: evOff }).ping, 'none');
  assert.deepEqual(setEventPings(true, none, { pings: evOff }), {}, 'on again = the clan defaults, nothing stored');
});
