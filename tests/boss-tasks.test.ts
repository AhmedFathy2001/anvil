import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bossTasksByKey, combatTasks } from '../src/lib/combatTasks';
import { BOSSES } from '../src/lib/constants';

const pick = (...keys: string[]) => BOSSES.filter((b) => keys.includes(b.key));

test('boss tasks match by label and by the mapped names', () => {
  const out = bossTasksByKey(combatTasks([]), pick('vorkath', 'solHeredit', 'gauntlet', 'theatreOfBloodHardMode', 'mimic', 'fracturedArchive'));
  for (const key of ['vorkath', 'solHeredit', 'gauntlet', 'theatreOfBloodHardMode', 'mimic']) assert.ok(out[key]?.length, key);
  assert.equal(out.fracturedArchive, undefined);
});

test('done tasks are marked and the list runs easiest tier first', () => {
  const all = combatTasks([]);
  const first = all.find((t) => t.monster === 'Vorkath')!;
  const out = bossTasksByKey(combatTasks([{ name: first.name, state: 2 } as never]), pick('vorkath'));
  assert.ok(out.vorkath.find((t) => t.name === first.name)!.done);
  const order = ['Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];
  const idx = out.vorkath.map((t) => order.indexOf(t.tier));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
});
