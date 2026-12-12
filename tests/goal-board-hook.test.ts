// A goals board's own Discord webhook (lib/goalBoardHookRules): what it accepts, what posts a board's
// state has earned, and that each has one key so it posts once.
//
// Run: npx tsx --test tests/goal-board-hook.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkGoalHookUrl, earnedPosts, newestOnly, parseGoalHookKinds, type HookGoal } from '../src/lib/goalBoardHookRules.ts';

const goal = (over: Partial<HookGoal> & { tileId: number }): HookGoal => ({
  label: `Goal ${over.tileId}`,
  icon: null,
  percent: 0,
  text: '0 / 1',
  done: false,
  manual: false,
  items: null,
  itemCount: null,
  ...over,
});

test('only a Discord webhook URL is taken, stored normalized', () => {
  const ok = checkGoalHookUrl('  https://discordapp.com/api/webhooks/123456789012345678/abcDEF_-123  ');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.match(ok.url, /^https:\/\/discord\.com\/api\/webhooks\/123456789012345678\/abcDEF_-123$/);
  for (const bad of ['', 'https://example.com/api/webhooks/1/x', 'not a url', 42, null, 'https://discord.com/channels/1/2']) {
    assert.equal(checkGoalHookUrl(bad).ok, false, String(bad));
  }
});

test('kinds keep only known switches, in their own order', () => {
  assert.deepEqual(parseGoalHookKinds(['finished', 'nope', 'done']), ['done', 'finished']);
  assert.deepEqual(parseGoalHookKinds('["call","drop"]'), ['drop', 'call']);
  assert.deepEqual(parseGoalHookKinds('garbage'), []);
  assert.deepEqual(parseGoalHookKinds(null), []);
});

test('a done goal earns one done key, and nothing else', () => {
  const posts = earnedPosts([goal({ tileId: 1, done: true, percent: 100 }), goal({ tileId: 2 })]);
  assert.deepEqual(posts.map((p) => p.key), ['done:1']);
});

test('milestones at 50 and 80; only the newest is posted when both are new', () => {
  const posts = earnedPosts([goal({ tileId: 3, percent: 85, text: '1,275 / 1,500' })]);
  assert.deepEqual(posts.map((p) => p.key), ['ms:3:50', 'ms:3:80']);
  assert.deepEqual(newestOnly(posts).map((p) => p.key), ['ms:3:80']);
  assert.deepEqual(earnedPosts([goal({ tileId: 3, percent: 49 })]), []);
});

test('an item goal that wants several posts each new count, keyed by its progress', () => {
  const g = goal({ tileId: 4, items: [{ id: 1 }], itemCount: 30, percent: 40, text: '12 / 30' });
  assert.deepEqual(earnedPosts([g]).map((p) => p.key), ['drop:4:12 / 30']);
  assert.deepEqual(earnedPosts([{ ...g, percent: 43, text: '13 / 30' }]).map((p) => p.key), ['drop:4:13 / 30']);
  // Nothing yet: nothing to post.
  assert.deepEqual(earnedPosts([{ ...g, percent: 0, text: '0 / 30' }]), []);
});

test('a single-item goal posts its finish, not milestones', () => {
  const g = goal({ tileId: 5, items: [{ id: 1 }], itemCount: 1, percent: 0 });
  assert.deepEqual(earnedPosts([g]), []);
});

test('manual goals only post their finish', () => {
  assert.deepEqual(earnedPosts([goal({ tileId: 6, manual: true, percent: 90 })]), []);
  assert.deepEqual(earnedPosts([goal({ tileId: 6, manual: true, done: true })]).map((p) => p.key), ['done:6', 'finished']);
});

test('the board finishing earns one finished key', () => {
  const posts = earnedPosts([goal({ tileId: 7, done: true }), goal({ tileId: 8, done: true })]);
  assert.deepEqual(posts.map((p) => p.key), ['done:7', 'done:8', 'finished']);
  assert.deepEqual(earnedPosts([]), []);
});
