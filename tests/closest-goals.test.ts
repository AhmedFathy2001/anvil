// "Closest to you" on the plugin's You tab (lib/closestGoals): the least play left, three different things.
//
// Run: npx tsx --test tests/closest-goals.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { closestGoals } from '../src/lib/closestGoals';
import { checkGoal } from '../src/lib/goalRules';
import { XP_TABLE } from '../src/lib/xp';
import { goalsUi } from '../src/lib/pluginUi/playerMoreUi';
import type { GoalView } from '../src/lib/goalProgress';

const stats = {
  skills: [
    { key: 'overall', xp: 90_000_000 },
    { key: 'agility', xp: XP_TABLE[98] },
    { key: 'cooking', xp: XP_TABLE[98] },
    { key: 'attack', xp: 20_000_000 },
  ],
  bosses: [
    { key: 'zulrah', kc: 495 },
    { key: 'vorkath', kc: 240 },
    { key: 'nex', kc: 3 },
  ],
  pages: [
    { name: 'Barrows Chests', obtained: 24, total: 25, rarest: 400 },
    { name: 'Nex', obtained: 6, total: 7, rarest: 5_000 },
    { name: 'Zulrah', obtained: 10, total: 11, rarest: null },
  ],
};

test('one of each kind, each the least play left of its kind', () => {
  const got = closestGoals(stats, []);
  assert.deepEqual(got.map((g) => [g.kind, g.metric, g.target]), [['skill', 'cooking', 99], ['boss', 'zulrah', 500], ['clog', 'Barrows Chests', 0]]);
  assert.equal(got[1].left, '5 kills');
  assert.equal(got[2].left, '1 slot');
  const cooking = got[0].hours!;
  assert.ok(cooking > 0 && cooking < 10, `the hours left, not the hours to 99 twice over: ${cooking}`);
});

test('a goal already set is left out, and the next nearest takes its place', () => {
  const got = closestGoals(stats, [{ kind: 'skill', metric: 'cooking' }, { kind: 'clog', metric: 'barrows chests' }]);
  assert.deepEqual(got.map((g) => g.metric), ['agility', 'zulrah', 'vorkath']);
});

test('nothing far off, maxed, or with unknown odds is offered', () => {
  const all = closestGoals(stats, [], 'main', 20).map((g) => g.metric);
  assert.deepEqual(all.sort(), ['Barrows Chests', 'agility', 'cooking', 'vorkath', 'zulrah'].sort());
  assert.deepEqual(closestGoals({ skills: [], bosses: [], pages: null }, []), []);
});

test('every suggestion is a goal the site accepts', () => {
  for (const g of closestGoals(stats, [], 'main', 20)) assert.ok(checkGoal(g).ok, g.label);
});

test('You tab: open with no goals, one folded line once there are some, and a tap sends the whole goal', () => {
  const closest = closestGoals(stats, []);
  const fresh = JSON.stringify(goalsUi([], null, [], null, closest));
  assert.ok(fresh.includes('Closest to you') && !fresh.includes('Nothing set yet') && !fresh.includes('goals-closest'));
  assert.ok(fresh.includes('"args":{"kind":"boss","metric":"zulrah","target":"500"}'));
  const mine = [{ id: 1, kind: 'skill', metric: 'slayer', target: 99, label: '99 Slayer', current: 1, of: 2, text: '1 / 2', done: false, due: null }] as GoalView[];
  const ui = goalsUi(mine, null, [], null, closest) as unknown as { c: { c: { t: string; key?: string }[] } };
  assert.ok(ui.c.c.some((n) => n.t === 'toggle' && n.key === 'goals-closest'));
  assert.ok(!JSON.stringify(goalsUi(mine, null)).includes('Closest to you'));
});
