// Run: npx tsx --test tests/plugin-ui-rec.test.ts (pure: no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { recCard, recRunning } from '../src/lib/pluginUi/recUi.ts';

const json = (n: unknown) => JSON.stringify(n);
const base = { clipsOn: true, live: null, asked: null, now: 10 * 60_000 } as const;

test('rec card: Clips off points at the setting, nothing to start', () => {
  const s = json(recCard({ ...base, clipsOn: false }));
  assert.match(s, /Turn on Clips/);
  assert.match(s, /posts-clips/);
  assert.doesNotMatch(s, /"a":"rec"/);
});

test('rec card: idle offers Start, which flips the switch then reloads the card as asked', () => {
  const s = json(recCard(base));
  assert.match(s, /Start recording/);
  assert.match(s, /"a":"rec","on":true,"then":\{"a":"load","v":"rec","args":\{"rec":"1"\},"into":"rec"\}/);
});

test('rec card: a live session shows Recording, how long, Stop and Open', () => {
  const s = json(recCard({ ...base, live: { id: 7, startedAtMs: 0 } }));
  assert.match(s, /Recording/);
  assert.match(s, /Running for 10 min/);
  assert.match(s, /"a":"rec","on":false/);
  assert.match(s, /\/replay\/session\/7/);
});

test('rec card: just pressed wins over what the site has seen', () => {
  assert.match(json(recCard({ ...base, asked: 'on' })), /Starting\. The first part/);
  const stopped = json(recCard({ ...base, live: { id: 7, startedAtMs: 0 }, asked: 'off' }));
  assert.match(stopped, /Start recording/);
  assert.doesNotMatch(stopped, /Running for/);
});

test('rec card: running times', () => {
  assert.equal(recRunning(20_000), 'under a minute');
  assert.equal(recRunning(65 * 60_000), '1 h 5 min');
  assert.equal(recRunning(120 * 60_000), '2 h');
});
