// Run: npx tsx --test tests/plugin-ui-rec.test.ts (pure: no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { recCard, recRunning } from '../src/lib/pluginUi/recUi.ts';

const json = (n: unknown) => JSON.stringify(n);
const base = { clipsOn: true, live: null, asked: null, now: 10 * 60_000 } as const;

test('rec card: Clips off points at the setting, nothing to start', () => {
  const s = json(recCard({ ...base, clipsOn: false }));
  assert.match(s, /Clips are off/);
  assert.match(s, /posts-clips/);
  assert.doesNotMatch(s, /"a":"rec"/);
});

test('rec card: idle offers Start, which starts in the plugin then reloads the card as asked', () => {
  const s = json(recCard(base));
  assert.match(s, /"label":"Record"/);
  assert.match(s, /"a":"rec","on":true,"then":\{"a":"load","v":"rec","args":\{"rec":"1"\},"into":"rec"\}/);
});

test('rec card: a live session shows Recording, how long (opening it), and Stop', () => {
  const s = json(recCard({ ...base, live: { id: 7, startedAtMs: 0 } }));
  assert.match(s, /Recording/);
  assert.match(s, /"s":"10 min"/);
  assert.match(s, /"a":"rec","on":false/);
  assert.match(s, /\/replay\/session\/7/);
});

test('rec card: just pressed wins over what the site has seen', () => {
  assert.match(json(recCard({ ...base, asked: 'on' })), /Recording.*"s":"under a minute".*Reaches Anvil within a minute/);
  const stopped = json(recCard({ ...base, live: { id: 7, startedAtMs: 0 }, asked: 'off' }));
  assert.match(stopped, /"label":"Record"/);
  assert.doesNotMatch(stopped, /"s":"Recording"/);
});

test('rec card: the plugin\'s own recording is the truth when it says', () => {
  const s = json(recCard({ ...base, localAt: 4 * 60_000 }));
  assert.match(s, /Recording/);
  assert.match(s, /"s":"6 min"/);
  // The plugin says it isn't recording: a session the site still sees as live doesn't keep the card on.
  assert.match(json(recCard({ ...base, live: { id: 7, startedAtMs: 0 }, localAt: 0 })), /"label":"Record"/);
  // A plugin that doesn't say: the site's live session.
  assert.match(json(recCard({ ...base, live: { id: 7, startedAtMs: 0 }, localAt: null })), /"s":"10 min"/);
});

test('rec card: running times', () => {
  assert.equal(recRunning(20_000), 'under a minute');
  assert.equal(recRunning(65 * 60_000), '1 h 5 min');
  assert.equal(recRunning(120 * 60_000), '2 h');
});

test('rec card: a recording paused for no activity says so, keeps Stop, and shows Recording again once asked', () => {
  const s = json(recCard({ ...base, localAt: 60_000, paused: true }));
  assert.match(s, /Paused/);
  assert.match(s, /no activity for 25 min/);
  assert.match(s, /"label":"Stop"/);
  assert.doesNotMatch(s, /"Recording"/);
  assert.doesNotMatch(json(recCard({ ...base, localAt: 60_000, paused: true, asked: 'on' })), /Paused/);
  assert.doesNotMatch(json(recCard({ ...base, localAt: 0, paused: true })), /Paused/, 'not recording: nothing to pause');
});
