import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeEffort } from '../src/lib/balanceEffort';
import { buildPool, familiesOf, GATED_BOSSES, ownTasks, rowAsTile, STAR_DROP_ITEMS } from '../src/lib/boardGen/pool';
import { DEFAULT_MIX, dealBoard, fits, gridLines, lineHours, maxHours, slotFamilies, swapsFor, type BoardSettings, type Slot } from '../src/lib/boardGen/board';
import { dealLadders, groupPoints, groupSize, levelSplit, rungsOf, topHours, type LadderSettings } from '../src/lib/boardGen/ladders';
import { deal, pointsOf, rowOf, titleOf } from '../src/lib/boardGen/deal';
import { clogItemLabels } from '../src/lib/clogDataset';
import { validateComboRule } from '../src/lib/combo';

const pool = buildPool();
const find = (id: string) => {
  const t = pool.find((x) => x.id === id);
  assert.ok(t, `${id} is in the pool`);
  return t;
};
const settings = (o: Partial<BoardSettings> = {}): BoardSettings => ({ days: 7, difficulty: 'mid', mix: { ...DEFAULT_MIX }, own: false, out: [], ...o });
const blanks = (n: number): Slot[] => Array.from({ length: n }, () => ({ kind: 'empty' }));
const five = { rows: 5, cols: 5 };
const seeds = Array.from({ length: 30 }, (_, i) => i * 977 + 3);

test('every picked drop still names a real item', () => {
  const names = new Set([...clogItemLabels().values()].map((n) => n.toLowerCase()));
  assert.deepEqual(STAR_DROP_ITEMS.filter((n) => !names.has(n.toLowerCase())), []);
});

test('the pool has real times, unique ids, icons and no boss you cannot farm', () => {
  assert.equal(new Set(pool.map((t) => t.id)).size, pool.length);
  for (const t of pool) {
    assert.ok(t.hours > 0 && Number.isFinite(t.hours), t.id);
    assert.ok(t.icon, `${t.id} has an icon`);
    assert.ok(!GATED_BOSSES.has(t.group), t.id);
  }
  for (const tier of ['Beginner', 'Easy', 'Medium', 'Hard', 'Elite', 'Master']) assert.equal(find(`kc:clues${tier}`).mix, 'clues');
});

test('the blood torva tile is one kill of each awakened boss, not the kit', () => {
  const set = find('feat:awakened-set');
  assert.equal(set.row.tileType, 'combo');
  assert.equal(set.row.parts?.length, 4);
  assert.ok(set.row.parts!.every((p) => p.tileType === 'kill' && p.requiredAmount === 1 && /awakened/.test(p.targetNpcs![0])));
  assert.ok(validateComboRule(set.row.comboRule, 4).ok);
  assert.equal(set.level, 5);
  assert.ok(set.row.effortConfig!.expectedHours! > 1);
});

test('the radiant set needs all five sigil pieces and costs about five times one', () => {
  const one = find('feat:sigil');
  const all = find('feat:sigil-set');
  assert.equal(all.row.items?.length, 5);
  assert.equal(all.row.requiredAmount, undefined);
  assert.equal(one.row.requiredAmount, 1);
  assert.ok(Math.abs(all.hours / one.hours - 5) < 0.1);
});

test('a dealt tile prices the same once it is a real tile', () => {
  for (const [id, n] of [['kc:zulrah', 50], ['xp:fishing', 500], ['drop:11832', 1], ['kc:tzTokJad', 1], ['kc:cluesElite', 5]] as const) {
    const t = deal(find(id), n);
    const hours = analyzeEffort([rowAsTile(rowOf(t, null), 1)], { pointsMode: true }).perTile[0].hours![1];
    assert.ok(Math.abs(hours - t.hours) < 0.01 * hours, `${titleOf(t)}: ${hours} against ${t.hours}`);
  }
});

test('titles read like a person wrote them', () => {
  assert.equal(titleOf(deal(find('kc:zulrah'), 50)), '50 Zulrah kills');
  assert.equal(titleOf(deal(find('kc:hueycoatl'), 25)), '25 Hueycoatl kills');
  assert.equal(titleOf(deal(find('kc:chambersOfXeric'), 1)), '1 Chambers of Xeric clear');
  assert.equal(titleOf(deal(find('kc:cluesElite'), 3)), '3 elite clues');
  assert.equal(titleOf(deal(find('xp:fishing'), 1500)), '1.5M Fishing XP');
});

test('a board is full, repeats nothing and stays inside the event', () => {
  for (const difficulty of ['easy', 'mid', 'hard'] as const) {
    for (const days of [2, 7, 14]) {
      for (const seed of seeds) {
        const s = settings({ difficulty, days });
        const slots = dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed });
        const tiles = slots.map((x) => (assert.equal(x.kind, 'dealt'), x.kind === 'dealt' ? x.tile : null!));
        assert.equal(new Set(tiles.map((t) => t.task.family)).size, 25, `repeat on ${difficulty}, ${days} days, seed ${seed}`);
        assert.ok(tiles.every((t) => fits(t, s) && t.hours <= maxHours(days)));
      }
    }
  }
});

test('lines come out even', () => {
  const ratios = seeds.map((seed) => {
    const slots = dealBoard({ slots: blanks(25), pool, settings: settings(), shape: 'grid', grid: five, seed });
    const { rows, cols } = gridLines(five);
    const sums = [...rows, ...cols].map((l) => lineHours(slots, l));
    return Math.max(...sums) / Math.min(...sums);
  });
  assert.ok(Math.max(...ratios) < 1.6, `worst line is ${Math.max(...ratios).toFixed(2)} times the shortest`);
});

test('kept and locked squares stay put and are never asked for twice', () => {
  const kept: Slot = { kind: 'kept', square: { id: 1, label: 'Bandos chestplate', icon: null, blank: false, hours: 14, points: 1, families: ['generalGraardor'] } };
  const locked: Slot = { kind: 'dealt', tile: deal(find('kc:zulrah'), 50), lock: true };
  for (const seed of seeds) {
    const slots = blanks(25);
    slots[7] = kept;
    slots[12] = locked;
    const out = dealBoard({ slots, pool, settings: settings(), shape: 'grid', grid: five, seed });
    assert.equal(out[7], kept);
    assert.equal(out[12], locked);
    const fams = out.flatMap(slotFamilies);
    assert.equal(new Set(fams).size, fams.length);
  }
});

test('the same seed deals the same board, and what is left out stays out', () => {
  const run = (o?: Partial<BoardSettings>) => dealBoard({ slots: blanks(25), pool, settings: settings(o), shape: 'grid', grid: five, seed: 42 });
  assert.deepEqual(run(), run());
  const none = run({ mix: { ...DEFAULT_MIX, raids: 0 }, out: ['zulrah'] });
  assert.ok(none.every((s) => s.kind === 'dealt' && s.tile.task.mix !== 'raids' && s.tile.task.family !== 'zulrah'));
});

test('a race runs easy to hard', () => {
  const out = dealBoard({ slots: blanks(20), pool, settings: settings(), shape: 'track', grid: null, seed: 5 });
  const h = out.map((s) => (s.kind === 'dealt' ? s.tile.hours : NaN));
  assert.deepEqual(h, [...h].sort((a, b) => a - b));
});

test('swaps are about as long and new to the board', () => {
  const slots = dealBoard({ slots: blanks(25), pool, settings: settings(), shape: 'grid', grid: five, seed: 9 });
  const first = slots[0];
  assert.ok(first.kind === 'dealt');
  const on = new Set(slots.flatMap(slotFamilies));
  for (const t of swapsFor(first.tile, slots, pool, settings(), 1)) {
    assert.ok(!on.has(t.task.family));
    assert.ok(t.hours > first.tile.hours * 0.7 && t.hours < first.tile.hours * 1.4);
  }
});

const hunt = (o: Partial<LadderSettings> = {}, count = 250): LadderSettings => ({
  days: 14, steps: 3, perLevel: levelSplit('mid', count), kinds: { count: true, xp: true, feat: true, drop: true }, out: [], taken: [], ...o,
});

test('a Point Hunt reaches its size, and no boss holds too much of it', () => {
  for (const count of [50, 100, 250, 300]) {
    for (const seed of seeds.slice(0, 12)) {
      const { groups, short } = dealLadders({ pool, settings: hunt({}, count), seed });
      const size = groups.reduce((a, g) => a + groupSize(g), 0);
      assert.equal(size + short, count);
      assert.ok(short <= count * 0.04, `${count} tiles, seed ${seed}: ${short} short`);
      const sum = groups.reduce((a, g) => a + groupPoints(g), 0);
      assert.ok(Math.max(...groups.map(groupPoints)) <= sum * (count < 100 ? 0.11 : 0.055));
      assert.equal(new Set(groups.map((g) => g.group)).size, groups.length);
    }
  }
});

test('ladder steps rise and later ones pay only for the extra work', () => {
  const { groups } = dealLadders({ pool, settings: hunt(), seed: 8 });
  for (const g of groups) {
    const r = rungsOf(g);
    r.forEach((x, i) => {
      if (i) assert.ok(x.n > r[i - 1].n && Math.abs(x.extra - (x.hours - r[i - 1].hours)) < 1e-9);
      assert.ok(x.hours <= topHours(14) * 2.5);
    });
  }
});

test('locked, taken and left out groups are respected', () => {
  const first = dealLadders({ pool, settings: hunt(), seed: 3 }).groups.find((g) => g.steps.length === 3)!;
  const { groups } = dealLadders({ pool, settings: hunt({ out: ['vorkath'], taken: ['zulrah'] }), locked: [{ ...first, lock: true }], seed: 4 });
  assert.deepEqual(groups.find((g) => g.group === first.group)?.steps, first.steps);
  assert.ok(!groups.some((g) => g.group === 'vorkath' || g.group === 'zulrah'));
});

test('a tile already on the board is recognised however it is tracked', () => {
  const fam = (row: Parameters<typeof rowAsTile>[0]) => familiesOf(rowAsTile(row, 1), pool);
  assert.deepEqual(fam({ tileType: 'timed', timedActivity: 'Fight Caves' }), ['tzTokJad']);
  assert.deepEqual(fam({ tileType: 'kill', targetNpcs: ['Zulrah'], requiredAmount: 10 }), ['zulrah']);
  assert.deepEqual(fam({ tileType: 'drop', items: [{ name: 'Bandos chestplate', id: 11832, count: 1 }], requiredAmount: 1 }), ['generalGraardor']);
  assert.deepEqual(fam({ tileType: 'standard', trackedStat: 'fishing', statType: 'skill', statGoal: 1 }), ['skill:fishing']);
});

test("the clan's own tasks are priced, join what they cover, and drop out when there is no time for them", () => {
  const { tasks, withoutTime } = ownTasks(
    [
      { id: 1, label: 'Snake night', points: 7, category: null, config: { tileType: 'kill', targetNpcs: ['Zulrah'], requiredAmount: 40 } },
      { id: 2, label: 'Best outfit screenshot', points: 3, category: null, config: { tileType: 'standard' } },
    ],
    pool,
  );
  assert.equal(withoutTime, 1);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].family, 'zulrah');
  assert.ok(tasks[0].hours > 0.5 && tasks[0].hours < 6, String(tasks[0].hours));
  const row = rowOf(deal(tasks[0]), pointsOf(deal(tasks[0])));
  assert.equal(row.label, 'Snake night');
  assert.equal(row.points, 7);
});
