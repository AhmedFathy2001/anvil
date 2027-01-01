import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeEffort } from '../src/lib/balanceEffort';
import { buildPool, familiesOf, GATED_BOSSES, ownTasks, rowAsTile, STAR_DROP_ITEMS } from '../src/lib/boardGen/pool';
import { activePlayers, budgetHours, capHours, DEFAULT_MIX, DEFAULT_SETTINGS, dealBoard, dealFor, fits, gridLines, leastOf, lineHours, MUCHES, searchTasks, shortFor, slotFamilies, swapsFor, withPick, type BoardSettings, type Slot } from '../src/lib/boardGen/board';
import { AREAS, areaOf, type Area } from '../src/lib/boardGen/areas';
import { DRAWS, isOff, type DrawKey } from '../src/lib/boardGen/draws';
import { dealLadders, dropPay, extraPoints, groupPoints, groupSize, huntHours, levelSplit, pacedPool, partyFor, rungsOf, topHours, type LadderSettings } from '../src/lib/boardGen/ladders';
import { huntSets, SET_ITEMS } from '../src/lib/boardGen/sets';
import { workOf } from '../src/lib/contentLevels';
import { amountsOf, deal, pointsOf, rowOf, setPoints, titleOf } from '../src/lib/boardGen/deal';
import { clogItemLabels } from '../src/lib/clogDataset';
import { applyTheme, themeOf, THEMES } from '../src/lib/boardGen/themes';
import { MIXES } from '../src/lib/boardGen/types';
import { bigOne } from '../src/lib/boardGen/kinds';
import { validateComboRule } from '../src/lib/combo';
import { IDEAS } from '../src/lib/boardGen/ideas';
import { conditionsKindError, validateConditions } from '../src/lib/tileConditionsCheck';
import { TIMED_ACTIVITY_SUGGESTIONS } from '../src/lib/timedActivities';
import { AGILITY_COURSES, SEPULCHRE_TARGETS } from '../src/lib/constants';

const pool = buildPool();
const find = (id: string) => {
  const t = pool.find((x) => x.id === id);
  assert.ok(t, `${id} is in the pool`);
  return t;
};
const settings = (o: Partial<BoardSettings> = {}): BoardSettings => ({ ...DEFAULT_SETTINGS, mix: { ...DEFAULT_MIX }, ...o });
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
  assert.equal(set.level, 6);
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
        assert.ok(tiles.every((t) => fits(t, s) && t.hours <= capHours(s)));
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

test('every idea makes it into the pool with a time, and as a tile the importer takes', () => {
  assert.deepEqual(IDEAS.filter((d) => !pool.some((t) => t.id === `idea:${d.id}`)).map((d) => d.id), []);
  const laps = new Set([...AGILITY_COURSES, ...SEPULCHRE_TARGETS].map((c) => c.name));
  for (const d of IDEAS) {
    const t = find(`idea:${d.id}`);
    assert.ok(t.strong > 0 && t.strong <= t.hours, `${d.id}: a strong player is no slower`);
    const row = rowOf(deal(t, t.kind === 'count' ? 7 : 1), null);
    assert.ok((row.label ?? '').length <= 90, d.id);
    for (const r of row.parts ?? [row]) {
      const stat = !!r.trackedStat;
      // A hiscores tile has a goal and nothing else; everything the plugin counts has an amount or a set.
      if (stat) assert.ok(r.statGoal! >= 1 && r.requiredAmount == null, d.id);
      else if (r.tileType !== 'timed' && !(r.items && r.requiredAmount == null)) assert.ok(Number.isInteger(r.requiredAmount) && r.requiredAmount! >= 1, d.id);
      const checked = validateConditions(r.conditions ?? null);
      assert.ok(checked.ok, `${d.id}: ${checked.ok ? '' : checked.error}`);
      if (r.conditions) assert.equal(conditionsKindError(r.tileType, checked.ok ? checked.value : null, stat), null, d.id);
      if (r.tileType === 'timed') assert.ok(TIMED_ACTIVITY_SUGGESTIONS.includes(r.timedActivity!), `${d.id}: ${r.timedActivity}`);
      if (r.tileType === 'lap') assert.ok(r.targetNpcs!.every((n) => laps.has(n)), d.id);
      if (r.items?.some((i) => i.group)) assert.equal(r.requiredAmount, undefined, d.id);
      assert.ok((r.items ?? []).every((i) => i.id != null), d.id);
    }
    if (row.comboRule) assert.ok(validateComboRule(row.comboRule, row.parts!.length).ok, d.id);
  }
});

test('an amount lands where its tile counts it', () => {
  const each = rowOf(deal(find('idea:each-raid'), 100), null);
  assert.equal(each.label, '100 clears of every raid (Chambers, Theatre, Tombs, Archive)');
  assert.deepEqual(each.parts!.map((p) => [p.label, p.statGoal]), [['100 Chambers of Xeric', 100], ['100 Theatre of Blood', 100], ['100 Tombs of Amascut', 100], ['100 Fractured Archive', 100]]);
  assert.ok(Math.abs(each.effortConfig!.expectedHours! - find('idea:each-raid').hours * 100) < 0.1);
  assert.equal(rowOf(deal(find('idea:loot'), 25), null).requiredAmount, 25_000_000);
  assert.equal(titleOf(deal(find('idea:loot'), 25)), '25M of loot');
  assert.equal(rowOf(deal(find('idea:raid-clean'), 3), null).requiredAmount, 3);
  assert.equal(rowOf(deal(find('xp:agility'), 5000), null).statGoal, 5_000_000);
});

test('Hard means hard: experienced content and up', () => {
  for (const much of MUCHES) for (const seed of seeds.slice(0, 10)) {
    const out = dealBoard({ slots: blanks(25), pool, settings: settings({ difficulty: 'hard', much }), shape: 'grid', grid: five, seed });
    for (const s of out) {
      assert.ok(s.kind === 'dealt');
      const { task, n, hours } = s.tile;
      assert.ok(task.level >= 3 || (task.kind === 'xp' && hours >= 12), titleOf(s.tile));
      assert.ok(Math.abs(hours - task.hours * n) < 1e-9, 'Hard is about the content, not the pace');
    }
  }
});

test('how much is its own choice, and a board adds up to the time the team has', () => {
  const total = (o: Partial<BoardSettings>, seed: number) => dealBoard({ slots: blanks(25), pool, settings: settings(o), shape: 'grid', grid: five, seed }).reduce((a, s) => a + (s.kind === 'dealt' ? s.tile.hours : 0), 0);
  for (const difficulty of ['easy', 'mid', 'hard'] as const) for (const much of MUCHES) for (const team of [10, 40]) for (const seed of seeds.slice(0, 5)) {
    const o = { difficulty, much, team };
    const got = total(o, seed) / budgetHours(settings(o));
    assert.ok(got > 0.6 && got < 1.5, `${difficulty} ${much} for ${team}: ${got.toFixed(2)} of the time there is`);
  }
});

test('what the host asked for stays on, at their amount, and the rest is dealt around it', () => {
  const s = settings({ difficulty: 'easy' });
  const first = dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed: 5 });
  const picked = withPick(first, find('idea:each-raid'), s, 5)!;
  const at = picked.findIndex((x) => x.kind === 'dealt' && x.pick);
  const mine: Slot = { kind: 'dealt', tile: dealFor(find('idea:each-raid'), 100, s), lock: true, pick: true };
  const again = dealBoard({ slots: picked.map((x, i) => (i === at ? mine : x)), pool, settings: s, shape: 'grid', grid: five, seed: 6 });
  assert.equal(again[at], mine);
  assert.ok(again.every((x) => x.kind === 'dealt'));
  const locked = first.map((x): Slot => (x.kind === 'dealt' ? { ...x, lock: true } : x));
  assert.equal(withPick(locked, find('kc:zulrah'), s, 5), null);
});

test('the search knows what clans call things', () => {
  const has = (q: string, id: string) => assert.ok(searchTasks(pool, q).some((t) => t.id === id), `${q} finds ${id}`);
  assert.equal(searchTasks(pool, 'each raid')[0].id, 'idea:each-raid');
  has('100 of each raid', 'idea:each-raid');
  has('cox', 'kc:chambersOfXeric');
  has('cg', 'kc:corruptedGauntlet');
  has('agility xp', 'xp:agility');
  has('lms', 'idea:lms');
  has('bcp', 'drop:11832');
  has('jad challenge', "feat:tzhaar-ket-rak's sixth challenge");
  has('vetion', 'kc:vetion');
  assert.deepEqual(searchTasks(pool, '  '), []);
});

test('kills on players are only dealt when the host turns them on', () => {
  const pk = deal(find('idea:pk'), 5);
  assert.ok(!fits(pk, settings()));
  assert.ok(!fits(pk, settings({ mix: { ...DEFAULT_MIX, wild: 2 } })), 'lots of the Wilderness is not asking for player kills');
  assert.ok(fits(pk, settings({ off: [] })));
  assert.ok(!fits(pk, settings({ off: [], mix: { ...DEFAULT_MIX, wild: 0 } })));
});

test('a swap is as hard, as long, and new to the board', () => {
  for (const difficulty of ['mid', 'hard'] as const) for (const seed of seeds.slice(0, 8)) {
    const s = settings({ difficulty });
    const slots = dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed });
    const on = new Set(slots.flatMap(slotFamilies));
    for (const slot of slots) {
      assert.ok(slot.kind === 'dealt');
      const { task, n } = slot.tile;
      for (const t of swapsFor(slot.tile, slots, pool, s)) {
        assert.ok(!on.has(t.task.family));
        assert.ok(Math.abs(t.task.level - task.level) <= 1);
        for (const r of [(t.task.hours * t.n) / (task.hours * n), (t.task.strong * t.n) / (task.strong * n)]) assert.ok(r > 0.62 && r < 1.61, `${titleOf(slot.tile)} for ${titleOf(t)}: ${r}`);
      }
    }
  }
  // Raids are offered other raids first.
  const toa = dealFor(find('kc:tombsOfAmascut'), 5, settings());
  assert.ok(swapsFor(toa, [{ kind: 'dealt', tile: toa, lock: false }], pool, settings()).slice(0, 3).every((t) => t.task.mix === 'raids'));
});

const hunt = (o: Partial<LadderSettings> = {}, count = 250): LadderSettings => ({
  days: 14, team: 10, pace: 'regular', steps: 3, perLevel: levelSplit('mid', count), out: [], taken: [], ...o,
});

test('a Point Hunt reaches its size, and no boss holds too much of it', () => {
  for (const count of [50, 100, 250, 300]) {
    for (const seed of seeds.slice(0, 12)) {
      const { groups, short } = dealLadders({ pool, settings: hunt({}, count), seed });
      const size = groups.reduce((a, g) => a + groupSize(g), 0);
      assert.equal(size + short, count);
      assert.ok(short <= count * 0.04, `${count} tiles, seed ${seed}: ${short} short`);
      const sum = groups.reduce((a, g) => a + groupPoints(g, dropPay(hunt({}, count))), 0);
      assert.ok(Math.max(...groups.map((g) => groupPoints(g, dropPay(hunt({}, count))))) <= sum * (count < 100 ? 0.11 : count < 200 ? 0.08 : 0.055));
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
  assert.deepEqual(fam({ tileType: 'diary', targetNpcs: ['Any Elite'], requiredAmount: 1 }), ['diary']);
  assert.deepEqual(fam({ tileType: 'raid', requiredAmount: 1, conditions: { v: 1, raids: [{ raid: 'tob', modes: ['hard'] }] } }), ['theatreOfBloodHardMode']);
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

test('a theme fills the board, stays itself, and is read back from the settings', () => {
  for (const t of THEMES) {
    const s = settings(applyTheme(t, settings()));
    assert.equal(themeOf(s)?.key, t.key);
    const lots = Object.values(t.mix).filter((v) => v === 2).length;
    let main = 0;
    for (const seed of seeds.slice(0, 10)) {
      const out = dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed });
      const tiles = out.flatMap((x) => (x.kind === 'dealt' ? [x.tile] : []));
      assert.equal(tiles.length, 25, t.name);
      assert.equal(new Set(tiles.map(titleOf)).size, 25, `${t.name}: the same tile twice`);
      assert.ok(tiles.every((x) => t.mix[x.task.mix] > 0 || (x.task.also && t.mix[x.task.also] > 0)), t.name);
      main += tiles.filter((x) => t.mix[x.task.mix] === 2 || (x.task.also && t.mix[x.task.also] === 2)).length / 10;
    }
    if (lots) assert.ok(main >= 7, `${t.name}: ${main} of 25`);
  }
  const byKey = (k: string) => THEMES.find((t) => t.key === k)!;
  const fresh = settings(applyTheme(byKey('new'), settings({ difficulty: 'hard' })));
  assert.equal(fresh.difficulty, 'easy');
  assert.equal(applyTheme(byKey('raids'), fresh).difficulty, 'mid');
  assert.equal(applyTheme(byKey('wild'), settings({ difficulty: 'hard' })).difficulty, 'hard');
});

test('one kind on its own fills any board, with nothing else on it and no tile twice', () => {
  for (const kind of MIXES) for (const side of [5, 7]) for (const difficulty of ['easy', 'mid', 'hard'] as const) for (const seed of seeds.slice(0, 2)) {
    const mix = { ...Object.fromEntries(MIXES.map((m) => [m, 0])), [kind]: 2 } as BoardSettings['mix'];
    const what = `${kind} ${side}x${side} ${difficulty}`;
    const tiles = dealBoard({ slots: blanks(side * side), pool, settings: settings({ mix, difficulty }), shape: 'grid', grid: { rows: side, cols: side }, seed }).map((x) => (assert.equal(x.kind, 'dealt', what), x.kind === 'dealt' ? x.tile : null!));
    assert.ok(tiles.every((t) => t.task.mix === kind || t.task.also === kind), what);
    assert.equal(new Set(tiles.map(titleOf)).size, tiles.length, `${what}: the same tile twice`);
  }
});

test('points follow the work: Zuk, a fast Inferno, a week of Maggot King and the radiant set', () => {
  const pts = (id: string, n = 1) => pointsOf(deal(find(id), n));
  const zuk = pts('kc:tzKalZuk');
  assert.ok(zuk < pts('idea:inferno-fast'), 'a fast Inferno beats an Inferno');
  assert.ok(zuk < 3 * pts('kc:maggotKing', 75), 'twelve hours beat one cape');
  assert.ok(pts('idea:inferno-fast') < pts('feat:sigil-set') && pts('feat:sigil-set') > 1.5 * zuk, 'five contracts are the hardest of them');
  assert.ok(pts('feat:awakened-set') > pts('feat:' + pool.find((t) => t.label === 'Awakened Vardorvis')!.id.slice(5)), 'four awakened bosses beat one');
});

test('a raid tile asks for a few, and a Challenge Mode in time is about a Challenge Mode', () => {
  const s = settings(applyTheme(THEMES.find((t) => t.key === 'raids')!, settings()));
  for (const seed of seeds.slice(0, 10)) for (const x of dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed })) {
    if (x.kind === 'dealt' && x.tile.task.kind === 'count') assert.ok(x.tile.n >= leastOf(x.tile.task), titleOf(x.tile));
  }
  const cm = find('kc:chambersOfXericChallengeMode').hours;
  assert.ok(cm < 1 && find('idea:cm-time').hours < cm * 1.2);
});

test('the middle of an odd grid is a big one, and an even grid has none', () => {
  for (const seed of seeds.slice(0, 10)) {
    const out = dealBoard({ slots: blanks(25), pool, settings: settings(), shape: 'grid', grid: five, seed });
    assert.equal(bigOne(out, five), 12);
  }
  const four = { rows: 4, cols: 4 };
  assert.equal(bigOne(dealBoard({ slots: blanks(16), pool, settings: settings(), shape: 'grid', grid: four, seed: 1 }), four), null);
});

test('times are what clan members manage, not the best there is', async () => {
  const rates = (await import('../src/lib/balanceEffort')).mergeRates(null);
  const best = (await import('../src/data/hourRates.json')).default.bosses.main as Record<string, { killsPerHour: number; pace?: string; source: string | null }>;
  for (const [key, h] of Object.entries(rates.activities)) if (h.killSeconds) assert.ok(h.killSeconds[1] >= h.killSeconds[0] * 1.15 && h.killSeconds[2] > h.killSeconds[1], key);
  // Our own efficient pace, for the bosses it was measured at from best times.
  const own = (await import('../src/data/ownBossRates.json')).default.bosses as Record<string, { killsPerHour: number; from: string }>;
  for (const [key, r] of Object.entries(own)) {
    const t = pool.find((x) => x.id === `kc:${key}`);
    if (!t || t.kind !== 'count' || r.from !== 'times' || t.mix === 'raids') continue;
    assert.ok(1 / t.strong <= best[key].killsPerHour, `${t.label}: ${(1 / t.strong).toFixed(1)} an hour against a best of ${best[key].killsPerHour}`);
  }
  // Hours a host would recognise. Each was wrong once.
  const near = (id: string, n: number, low: number, high: number) => { const h = find(id).hours * n; assert.ok(h >= low && h <= high, `${n} of ${id}: ${h.toFixed(1)} h`); };
  near('xp:woodcutting', 1000, 10, 14);
  near('xp:mining', 1000, 14, 20);
  near('xp:slayer', 1000, 20, 30);
  near('kc:dukeSucellus', 100, 3.5, 5);
  near('kc:nex', 100, 2, 3);
  near('kc:wintertodt', 50, 4, 6);
  near('kc:tempoross', 50, 5, 7);
  near('drop:19529', 1, 5, 8);
  near('idea:boss-pet', 1, 45, 80);
  near('kc:tombsOfAmascut', 2, 0.8, 1.5);
});

test('"any of these" costs what the middle one does, not the quickest', () => {
  const vestige = find('idea:vestige').hours;
  assert.ok(vestige > Math.min(...['Ultor vestige', 'Magus vestige', 'Venator vestige', 'Bellator vestige'].map((n) => pool.find((t) => t.label === n)!.hours)));
  assert.ok(find('idea:vestige').row.effortConfig!.expectedHours, 'the balance check is told the same time');
  assert.ok(find('idea:wild-pet').hours > 20);
});

test('a casual clan is slower and a sweaty one faster, at everything', () => {
  for (const t of pool) assert.ok(t.strong > 0 && t.strong <= t.hours && t.hours <= t.casual && Number.isFinite(t.casual), t.id);
  const amounts = (pace: BoardSettings['pace']) => deal(find('kc:zulrah'), 100, pace).hours;
  assert.ok(amounts('sweaty') < amounts('regular') && amounts('regular') < amounts('casual'));
  const s = settings({ pace: 'sweaty' });
  const locked: Slot = { kind: 'dealt', tile: deal(find('kc:zulrah'), 50), lock: true };
  const slots = blanks(25);
  slots[3] = locked;
  const out = dealBoard({ slots, pool, settings: s, shape: 'grid', grid: five, seed: 9 })[3];
  assert.ok(out.kind === 'dealt' && out.lock && out.tile.n === 50 && out.tile.hours === find('kc:zulrah').strong * 50, 'a locked tile is timed again');
});

test('any clan, any length, any team gets a full board that fits its time', () => {
  for (const pace of ['casual', 'regular', 'sweaty'] as const) for (const days of [7, 14, 30, 60]) for (const team of [3, 5, 10, 40]) for (const difficulty of ['easy', 'mid', 'hard'] as const) for (const seed of seeds.slice(0, 2)) {
    const s = settings({ pace, days, team, difficulty });
    const what = `${pace} ${difficulty}, ${team} players, ${days} days`;
    const tiles = dealBoard({ slots: blanks(25), pool, settings: s, shape: 'grid', grid: five, seed }).map((x) => (assert.equal(x.kind, 'dealt', what), x.kind === 'dealt' ? x.tile : null!));
    assert.ok(tiles.every((t) => t.hours <= capHours(s)), what);
    const share = tiles.reduce((a, t) => a + t.hours, 0) / budgetHours(s);
    assert.ok(share > 0.5 && share < 2, `${what}: ${share.toFixed(2)} of the time there is`);
  }
});

test('a big team and a long event count on fewer of their players', () => {
  assert.equal(activePlayers({ team: 5, days: 7 }), 5);
  assert.equal(activePlayers({ team: 40, days: 7 }), 24);
  assert.ok(activePlayers({ team: 40, days: 60 }) < 24);
  assert.equal(activePlayers({ team: 1, days: 90 }), 1);
});

test('a tile for five at once is not dealt to a team of five', () => {
  const nex = deal(find('idea:nex-team'), 2);
  assert.ok(!fits(nex, settings({ team: 5 })));
  assert.ok(fits(nex, settings({ team: 20 })));
  const { groups } = dealLadders({ pool, settings: hunt({ team: 4 }), seed: 2 });
  assert.ok(groups.every((g) => !g.task?.crew));
});

test('forty sweaty players with a month get hundreds of raids, not twenty five', () => {
  const big = hunt({ days: 30, team: 40, pace: 'sweaty', perLevel: levelSplit('hard', 100) });
  const small = hunt({ days: 7, team: 5, pace: 'casual', perLevel: levelSplit('hard', 100) });
  const tops = (s: LadderSettings, id: string) => seeds.slice(0, 20).flatMap((seed) => dealLadders({ pool: pacedPool(pool, s.pace), settings: s, seed }).groups.filter((g) => g.task?.id === id && g.steps.length > 2).map((g) => g.steps[g.steps.length - 1]));
  for (const id of ['kc:chambersOfXericChallengeMode', 'kc:theatreOfBloodHardMode']) {
    const most = tops(big, id);
    assert.ok(most.length && Math.min(...most) >= 50 && Math.max(...most) >= 150, `${id}: ${most}`);
    assert.ok(tops(small, id).every((n) => n <= 15), `${id} for a small casual team: ${tops(small, id)}`);
  }
  for (const seed of seeds.slice(0, 12)) {
    const { groups, short } = dealLadders({ pool: pacedPool(pool, 'sweaty'), settings: big, seed });
    assert.ok(short <= 2, `seed ${seed}: ${short} short`);
    const all = groups.reduce((a, g) => a + rungsOf(g).reduce((b, r) => b + r.extra, 0) + g.extras.reduce((b, t) => b + t.hours, 0), 0);
    assert.ok(all > huntHours(big) * 0.5 && all < huntHours(big) * 1.5, `seed ${seed}: ${Math.round(all)} of ${huntHours(big)} hours`);
  }
});

test('a Point Hunt climbs higher for a sweaty clan, a big team and a long event', () => {
  assert.ok(topHours(14, 40) > topHours(14, 10) && topHours(14, 3) < topHours(14, 10) && topHours(60) > topHours(30));
  const most = (pace: BoardSettings['pace']) => {
    const g = dealLadders({ pool: pacedPool(pool, pace), settings: hunt(), seed: 8 }).groups.filter((x) => x.task?.kind === 'xp');
    return g.reduce((a, x) => a + Math.max(...x.steps), 0) / g.length;
  };
  assert.ok(most('sweaty') > most('casual'));
  // What the tile stores stays the ordinary time, whatever pace it was dealt at.
  const each = pacedPool(pool, 'sweaty').find((t) => t.id === 'idea:each-raid')!;
  assert.equal(rowOf(deal(each, 10), null).effortConfig!.expectedHours, rowOf(deal(find('idea:each-raid'), 10), null).effortConfig!.expectedHours);
});

test('skill is paid as well as time: awakened bosses beat Sol Heredit, and all four beat any one', () => {
  const pts = (id: string) => pointsOf(deal(find(id), 1));
  const four = ['duke sucellus', 'vardorvis', 'whisperer', 'leviathan'].map((n) => pts(`feat:${n} (awakened)`));
  const sol = pts('kc:solHeredit');
  assert.ok(four.slice(1).every((p) => p > sol) && four[0] > sol, `${four} against Sol ${sol}`);
  assert.ok(pts('feat:awakened-set') >= four.reduce((a, p) => a + p, 0), 'blood torva is worth the four of them');
  assert.ok(sol < pts('idea:colo-fast') && pts('idea:colo-fast') < pts('idea:inferno-fast'));
  const jads = ['third', 'fourth', 'fifth', 'sixth'].map((n) => pts(`feat:tzhaar-ket-rak's ${n} challenge`));
  assert.deepEqual([...jads].sort((a, b) => a - b), jads, 'each Jad challenge pays more than the last');
  assert.equal(new Set(jads).size, 4);
  // Learning a fight is paid once, not again on every step.
  const hmt = rungsOf({ group: 'x', name: 'x', task: find('kc:theatreOfBloodHardMode'), steps: [1, 2], extras: [], lock: false });
  assert.equal(hmt[0].points, hmt[1].points);
});

test("a boss asks for its big drop, not the one everybody gets", () => {
  assert.ok(!pool.some((t) => /frozen cache|tablet$|quartz$/i.test(t.label) && t.kind === 'drop'));
  const first = (s: LadderSettings, group: string) => seeds.slice(0, 20).flatMap((seed) => dealLadders({ pool: pacedPool(pool, s.pace), settings: s, seed }).groups.filter((g) => g.group === group && g.extras.length).map((g) => g.extras.map((e) => e.label)));
  const small = hunt({}, 100);
  const big = hunt({ days: 30, team: 40, pace: 'sweaty', perLevel: levelSplit('hard', 300) });
  const muspah = [...first(small, 'phantomMuspah'), ...first(big, 'phantomMuspah')];
  assert.ok(muspah.length && muspah.every((l) => l[0] === 'Venator shard'), JSON.stringify(muspah));
  for (const [group, no] of [['krilTsutsaroth', 'Steam battlestaff'], ['commanderZilyana', "Saradomin's light"]]) assert.ok(first(small, group).every((l) => l[0] !== no), group);
  const tob = first(big, 'theatreOfBlood');
  assert.ok(tob.length && tob.every((l) => l[0] === 'Scythe of vitur'), JSON.stringify(tob));
  assert.ok(first(small, 'theatreOfBlood').every((l) => l[0] !== 'Scythe of vitur'), 'ten players in two weeks are not sent for a Scythe');
});

const huntPool = [...pool, ...huntSets(pool)];

test('a set pays piece by piece, each at its own grind, with a bonus for the lot', () => {
  const names = new Set([...clogItemLabels()].map(([, name]) => name.toLowerCase()));
  assert.deepEqual(SET_ITEMS.filter((n) => !names.has(n.toLowerCase())), []);
  const sets = huntSets(pool);
  assert.equal(sets.length, 39, 'every set could be priced');
  for (const t of sets) {
    const p = setPoints(t, 20)!;
    const row = rowOf(deal(t), 1, 20);
    assert.equal(row.points, p.bonus);
    assert.deepEqual(row.parts!.map((x) => x.points), p.pieces);
    assert.equal(p.total, p.bonus + p.pieces.reduce((a, x) => a + x, 0));
    const rule = validateComboRule(row.comboRule, row.parts!.length);
    assert.ok(rule.ok && rule.value.pieces && rule.value.mode === 'all', t.label);
  }
  const soul = setPoints(sets.find((t) => t.id === 'set:soulreaper')!)!;
  assert.ok(soul.pieces.length === 4 && soul.total < 200, 'four pieces priced as one job');
});

test('a Point Hunt never asks for a set and one of its pieces, and still fits its size', () => {
  let without = 0;
  for (const [count, more] of [[60, { team: 5, days: 7 }], [100, {}], [300, { days: 30, team: 40, pace: 'sweaty' as const }]] as const) for (const seed of seeds.slice(0, 12)) {
    const s = hunt(more, count);
    const { groups, short } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed });
    const got = groups.flatMap((g) => g.extras);
    const ids = new Set(got.map((t) => t.id));
    for (const t of got) assert.ok(![...(t.covers ?? []), ...(t.replaces ?? [])].some((id) => ids.has(id)), t.label);
    assert.ok(!ids.has('feat:awakened-set') && !ids.has('idea:hilts'), 'the plain version gives way to the set');
    assert.equal(groups.reduce((a, g) => a + groupSize(g), 0) + short, count);
    assert.ok(short <= count * 0.04, `${count} tiles, seed ${seed}: ${short} short`);
    if (count >= 300) assert.ok(got.some((t) => t.pieces), 'a set on every long list');
    else if (count >= 100 && !got.some((t) => t.pieces)) without++;
  }
  assert.ok(without <= 2, `and on nearly every one of 100: ${without} of 12 without`);
  const { groups } = dealLadders({ pool: huntPool, settings: hunt({ out: ['set:awakened'], perLevel: [0, 0, 0, 0, 0, 60] }), seed: 4 });
  assert.ok(groups.some((g) => g.extras.some((t) => t.id.includes('(awakened)') || t.id === 'feat:awakened-set')), 'left out, its fights come back');
});

test('builds: any one hilt finishes a godsword, crowns take real time, and no two sets share a piece', () => {
  const sets = huntSets(pool);
  const set = (id: string) => sets.find((t) => t.id === `set:${id}`)!;
  const gs = set('godsword').row.parts!;
  assert.deepEqual([gs.length, gs[3].items!.length, gs[3].requiredAmount], [4, 5, 1]);
  assert.ok(set('twinflame').pieces!.every((p) => p.hours > 2 && p.hours < 6), 'about 75 solo kills a crown');
  for (const [a, b] of [['guardian-boots', 'bandos'], ['godsword', 'hilts'], ['spirit-shield', 'elidinis']]) assert.ok(set(a).covers!.includes(`set:${b}`) && set(b).covers!.includes(`set:${a}`), a);
  const total = (id: string) => setPoints(set(id), 20)!.total;
  assert.ok(total('blood-moon') < total('soulreaper') * 0.7 && total('keris') < total('soulreaper'), `${total('blood-moon')} ${total('keris')}`);
  assert.ok(['idea:moons-set', 'set:blue-moon', 'set:eclipse-moon'].every((id) => set('blood-moon').covers!.includes(id)));
  assert.ok(find('idea:build-godsword').covers!.includes('idea:hilts'));
});

test('a bingo deals builds, and never beside a tile for one of the pieces', () => {
  const seen = new Set<string>();
  for (const [much, team, days] of [['steady', 10, 14], ['massive', 25, 30]] as const) for (let seed = 1; seed <= 60; seed++) {
    const slots = dealBoard({ slots: Array.from({ length: 25 }, () => ({ kind: 'empty' as const })), pool, settings: { ...DEFAULT_SETTINGS, much, team, days, pace: days === 30 ? 'sweaty' : 'regular', mix: { ...DEFAULT_SETTINGS.mix, bosses: 2, slayer: 2, wild: 2 } }, shape: 'grid', grid: { rows: 5, cols: 5 }, seed });
    const tasks = slots.flatMap((x) => (x.kind === 'dealt' ? [x.tile.task] : []));
    const ids = new Set(tasks.map((t) => t.id));
    assert.equal(tasks.length, 25);
    for (const t of tasks) {
      if (t.id.startsWith('idea:build-')) seen.add(t.id);
      assert.ok(!(t.covers ?? []).some((id) => ids.has(id)), `${t.label} beside one of its pieces`);
    }
  }
  assert.deepEqual(IDEAS.filter((d) => d.build && !seen.has(`idea:${d.id}`)).map((d) => d.id), ['build-soulreaper'], 'every build turns up but the axe, which is there to be asked for by name');
});

test('a raid ladder starts at a full party, and every raid is on a long list', () => {
  const s = hunt({ days: 30, team: 40, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  const p = pacedPool(huntPool, s.pace);
  assert.deepEqual(['kc:fracturedArchive', 'idea:toa-500', 'idea:hmt-clean', 'kc:chambersOfXeric', 'idea:cm-solo', 'idea:tob-duo', 'idea:any-raid', 'idea:raid-mates', 'kc:zulrah'].map((id) => partyFor(find(id), s)), [8, 8, 5, Math.min(30, activePlayers(s)), 1, 2, 5, 1, 1]);
  assert.equal(partyFor(find('kc:tombsOfAmascut'), hunt({ team: 3 })), 3, 'never more than the team has');
  for (const seed of seeds.slice(0, 12)) {
    const { groups } = dealLadders({ pool: p, settings: s, seed });
    for (const g of groups) if (g.task && g.steps.length && partyFor(g.task, s) > 1) assert.ok(g.steps[0] >= Math.min(8, partyFor(g.task, s)), `${g.name}: ${g.steps}`);
    for (const id of ['chambersOfXeric', 'chambersOfXericChallengeMode', 'theatreOfBlood', 'theatreOfBloodHardMode', 'tombsOfAmascut', 'tombsOfAmascutExpertMode', 'fracturedArchive']) assert.ok(groups.some((g) => g.group === id && g.steps.length), `${id}, seed ${seed}`);
  }
  assert.ok(shortFor('tfa', 'fractured archive') && !shortFor('constructor', 'anything') && searchTasks(pool, 'tfa').some((t) => t.id === 'kc:fracturedArchive'));
});

test('a combo pays what its bosses would as separate tiles, and a bit more for all of them', () => {
  const pts = (id: string, n: number) => pointsOf(deal(find(id), n));
  for (const [id, keys] of [['each-wild', ['callisto', 'venenatis', 'vetion']], ['each-raid', ['chambersOfXeric', 'theatreOfBlood', 'tombsOfAmascut', 'fracturedArchive']]] as const) {
    const apart = keys.reduce((a, k) => a + pts(`kc:${k}`, 100), 0);
    const combo = pts(`idea:${id}`, 100);
    assert.ok(combo > apart && combo < apart * 1.55, `${id}: ${combo} against ${apart}`);
  }
});

test('points stay close together: no step pays less than an easier one, and nothing towers over the list', () => {
  assert.ok(workOf(10) > 3.5 && workOf(10) < 4.5);
  for (const [s, most] of [[hunt({}, 100), 300], [hunt({ days: 30, team: 40, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) }), 975]] as const) for (const seed of seeds.slice(0, 8)) {
    const { groups } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed });
    for (const g of groups) {
      const pts = rungsOf(g).map((r) => r.points);
      assert.deepEqual([...pts].sort((a, b) => a - b), pts, g.name);
      assert.ok(Math.max(0, ...pts, ...g.extras.map((e) => extraPoints(e, dropPay(s)))) <= most, g.name);
    }
  }
});

test('a long list always has a fair few skills on it', () => {
  for (const [d, count, least] of [['hard', 300, 5], ['mid', 300, 8], ['mid', 100, 3], ['hard', 100, 2]] as const) for (const seed of seeds.slice(0, 12)) {
    const s = hunt({ days: 30, team: 40, pace: 'sweaty', steps: 4, perLevel: levelSplit(d, count) });
    const got = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.filter((g) => g.task?.kind === 'xp' && g.steps.length);
    assert.ok(got.length >= least, `${d} ${count}, seed ${seed}: ${got.length} skills`);
  }
});

test('a duo Theatre pays for how hard it is: far over a trio, over any Hard Mode ladder, near an awakened boss', () => {
  const of = (id: string) => pool.find((t) => t.id === id)!;
  const first = (id: string) => pointsOf(deal(of(id), 1));
  assert.ok(first('idea:tob-duo') >= first('idea:tob-trio') * 3);
  assert.ok(first('idea:tob-duo') >= first('kc:theatreOfBloodHardMode') * 2);
  assert.ok(first('idea:tob-duo') >= first('feat:vardorvis (awakened)'));
  assert.ok(first('idea:tob-duo') <= first('feat:leviathan (awakened)'));
  for (const pace of ['sweaty', 'regular'] as const) {
    const ladder = (id: string) => groupPoints({ task: pacedPool(pool, pace).find((t) => t.id === id)!, steps: [2, 8, 20, 50], extras: [] } as never, 20);
    assert.ok(ladder('idea:tob-duo') > ladder('kc:theatreOfBloodHardMode') * 1.3, pace);
  }
});

test('a deathless or in-time raid, or a run to delve 8, is the plain count again: only a search finds it', () => {
  const again = ['raid-clean', 'cox-clean', 'cm-clean', 'cm-time', 'tob-clean', 'hmt-clean', 'hmt-time', 'toa-clean', 'toa-expert-clean', 'tfa-clean', 'doom-8'].map((id) => `idea:${id}`);
  for (const id of again) assert.equal(find(id).star, false, id);
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  for (const seed of seeds.slice(0, 12)) {
    const { groups, short } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed });
    assert.ok(short <= 2, `seed ${seed}: ${short} short`);
    assert.deepEqual(groups.flatMap((g) => [g.task?.id, ...g.extras.map((t) => t.id)]).filter((id) => again.includes(id!)), []);
  }
  assert.equal(titleOf(deal(find('kc:doomOfMokhaiotl'), 25)), '25 Doom of Mokhaiotl delves (level 8 or deeper)');
});

test('player kills are dealt only when the host turns them on, and stay short and cheap', () => {
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  const pks = (settings: LadderSettings) => seeds.slice(0, 12).flatMap((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings, seed }).groups.filter((g) => g.task?.pvp));
  assert.equal(pks(s).length, 0);
  const on = pks({ ...s, off: [] });
  assert.ok(on.length > 0);
  const raid = groupPoints({ task: find('kc:theatreOfBlood'), steps: [5, 25], extras: [] } as never, 20);
  assert.ok(groupPoints({ task: find('idea:pk'), steps: [5, 25], extras: [] } as never, 20) <= raid * 1.1);
});

test('a hunt has a few pets on it, not the same two every time', () => {
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  const lists = seeds.slice(0, 12).map((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.flatMap((g) => g.extras.filter((t) => t.style === 'pet').map((t) => t.id)));
  for (const pets of lists) assert.ok(pets.length >= 5 && pets.length <= 12, `${pets}`);
  assert.ok(lists.every((pets) => pets.some((id) => id.startsWith('idea:'))), 'one anybody can get');
  assert.ok(new Set(lists.flat()).size >= 10);
});

test('combat skills can be left out, and the list still fills', () => {
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  const combat = ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic'].map((x) => `xp:${x}`);
  assert.deepEqual(pool.filter((t) => t.combatXp).map((t) => t.id).sort(), [...combat].sort());
  const skills = (settings: LadderSettings) => seeds.slice(0, 12).flatMap((seed) => {
    const { groups, short } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings, seed });
    assert.ok(short <= 2, `seed ${seed}: ${short} short`);
    return groups.flatMap((g) => (g.task?.kind === 'xp' ? [g.task.id] : []));
  });
  assert.ok(skills(s).some((id) => combat.includes(id)));
  const without = skills({ ...s, off: ['pk', 'combat'] });
  assert.ok(without.length > 0 && !without.some((id) => combat.includes(id)));
  const attack = deal(find('xp:attack'), amountsOf(find('xp:attack'))[4]);
  assert.ok(fits(attack, settings({}), true));
  assert.ok(!fits(attack, settings({ off: ['pk', 'combat'] }), true));
});

test('a harder tile that fills an easier one too is never dealt beside it: a 500 Tombs is also a 400', () => {
  const s = hunt({ days: 14, team: 30, pace: 'sweaty', steps: 4, perLevel: levelSplit('hard', 300) });
  const one = (tasks: typeof pool, what: string) => {
    const of = tasks.flatMap((t) => (t.oneOf ? [t.oneOf] : []));
    assert.equal(new Set(of).size, of.length, `${what}: ${tasks.filter((t) => t.oneOf).map((t) => t.id)}`);
    return of.length;
  };
  let some = 0;
  for (const seed of seeds) {
    const { groups, short } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed });
    assert.ok(short <= 2, `seed ${seed}: ${short} short`);
    some += one(groups.flatMap((g) => (g.task ? [g.task] : [])), `hunt ${seed}`);
    one(dealBoard({ slots: blanks(25), pool, settings: settings(applyTheme(THEMES.find((t) => t.key === 'raids')!, settings())), shape: 'grid', grid: five, seed }).flatMap((x) => (x.kind === 'dealt' ? [x.tile.task] : [])), `board ${seed}`);
  }
  assert.ok(some > 0);
  const picks = new Set(seeds.flatMap((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.flatMap((g) => (g.task?.oneOf === 'any raid' ? [g.task.id] : []))));
  assert.ok(picks.size >= 3, `not always the same one: ${[...picks]}`);
});

test('Nex is a mass: a team gets a full party of kills from one', () => {
  const s = hunt({ days: 30, team: 40, pace: 'sweaty', steps: 4, perLevel: levelSplit('hard', 300) });
  const nex = pacedPool(huntPool, s.pace).find((t) => t.id === 'kc:nex')!;
  assert.equal(partyFor(nex, s), Math.min(30, activePlayers(s)));
  assert.ok(nex.hours * 100 < 2, 'a hundred in under two hours each');
  const tops = seeds.flatMap((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.filter((g) => g.task?.id === 'kc:nex' && g.steps.length).map((g) => g.steps[g.steps.length - 1]));
  assert.ok(tops.length && Math.max(...tops) >= 250, `${tops}`);
});

test('no list asks for a filler drop', () => {
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 3, perLevel: levelSplit('hard', 300) });
  const drops = seeds.slice(0, 20).flatMap((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.flatMap((g) => g.extras.map((t) => t.label)));
  for (const lame of ['Parasitic egg', 'Steel ring', 'Immaculate mole skin', 'Big harpoonfish', 'Mud battlestaff']) {
    assert.ok(pool.some((t) => t.label === lame), `${lame} is still there to search for`);
    assert.ok(!drops.includes(lame), lame);
  }
});

test('a long grind is worth the time it takes, and a drop pays what it did', () => {
  const p = pacedPool(huntPool, 'sweaty');
  const of = (id: string) => p.find((t) => t.id === id)!;
  const pts = (id: string, steps: number[]) => groupPoints({ task: of(id), steps, extras: [] } as never, 20);
  assert.ok(pts('kc:dagannothRex', [100, 300, 750, 2000]) >= 150, '2,000 Rex paid 55');
  assert.ok(pts('idea:mob-lizardman-shaman', [250, 750, 2000, 5000]) >= 240, '5,000 shamans paid about 100');
  assert.ok(pts('xp:woodcutting', [100, 500, 1000, 3000]) >= pts('kc:dagannothRex', [100, 300, 750, 2000]), 'XP still pays over an easy boss');
  assert.ok(pts('idea:tob-duo', [2, 8, 20, 50]) > pts('idea:mob-lizardman-shaman', [250, 750, 2000, 5000]), 'hard still beats long');
  assert.ok(extraPoints(p.find((t) => t.label === 'Scythe of vitur')!, 20) <= 135);
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 4, perLevel: levelSplit('hard', 300) });
  for (const seed of seeds.slice(0, 8)) for (const g of dealLadders({ pool: p, settings: s, seed }).groups) assert.ok(!/Al Kharid|Werewolf|Wyrm \(Basic\)/.test(g.name), g.name);
});

test('the same grind pays the same in one step or five', () => {
  const p = pacedPool(huntPool, 'sweaty');
  for (const [id, steps] of [['kc:dagannothRex', [50, 100, 300, 750, 2000]], ['idea:tob-duo', [2, 8, 20, 35, 50]], ['kc:chambersOfXeric', [8, 20, 50, 100, 150]], ['xp:woodcutting', [100, 250, 500, 1000, 3000]]] as const) {
    const total = (s: readonly number[]) => rungsOf({ group: 'x', name: 'x', task: p.find((t) => t.id === id)!, steps: [...s], extras: [], lock: false }).reduce((a, r) => a + r.points, 0);
    const one = total(steps.slice(-1));
    for (const cut of [steps, steps.slice(-2), steps.slice(-3)]) assert.ok(Math.abs(total(cut) - one) <= 2.5 * cut.length, `${id} in ${cut.length} steps: ${total(cut)} against ${one}`);
  }
});

test('any one kind can be kept off a hunt or a board, and the list still fills', () => {
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300) });
  for (const d of DRAWS) {
    const off: DrawKey[] = ['pk', d.key];
    assert.ok(pool.some((t) => t.star && !t.again && d.is(t)), `${d.key} is something the generator deals`);
    for (const seed of seeds.slice(0, 3)) {
      const { groups, short } = dealLadders({ pool: pacedPool(huntPool, s.pace), settings: { ...s, off }, seed });
      // A group's own kill count is kept for reference on one that only holds a drop.
      const on = groups.flatMap((g) => [...(g.task && g.steps.length ? [g.task] : []), ...g.extras]);
      assert.deepEqual(on.filter(d.is).map((t) => t.id), [], `hunt without ${d.key}`);
      assert.ok(short <= (d.key === 'uniques' ? 15 : 3), `hunt without ${d.key}: ${short} short`);
      const slots = dealBoard({ slots: blanks(25), pool, settings: settings({ off }), shape: 'grid', grid: five, seed });
      assert.ok(slots.every((x) => x.kind === 'dealt' && !d.is(x.tile.task)), `board without ${d.key}`);
    }
  }
});

test('Last Man Standing, player kills and the log are switches of their own', () => {
  const keys = (id: string) => DRAWS.filter((d) => d.is(find(id))).map((d) => d.key);
  assert.deepEqual(['idea:lms', 'idea:pk', 'idea:log', 'idea:ca-elite', 'idea:tob-duo', 'idea:toa-solo'].map(keys), [['lms'], ['wild', 'pk'], ['log'], ['ca'], ['raids', 'small'], ['raids', 'solo']]);
  assert.ok(isOff(find('idea:pk')) && !isOff(find('idea:log')), 'the public page only leaves player kills off');
});

test('with sets off, a build comes back as single drops', () => {
  const off: DrawKey[] = ['pk', 'sets'];
  const s = hunt({ days: 30, team: 30, pace: 'sweaty', steps: 5, perLevel: levelSplit('hard', 300), off });
  assert.ok(seeds.some((seed) => dealLadders({ pool: pacedPool(huntPool, s.pace), settings: s, seed }).groups.some((g) => g.extras.some((t) => t.kind === 'drop'))));
});

test('solo, duo and trio, and big raid tiles are switched off apart', () => {
  const raidTiles = (key: DrawKey) => huntPool.filter((t) => t.mix === 'raids' && DRAWS.find((d) => d.key === key)!.is(t)).map((t) => t.id).sort();
  assert.deepEqual(raidTiles('solo'), ['idea:cm-solo', 'idea:cox-solo-clean', 'idea:toa-solo']);
  assert.deepEqual(raidTiles('small'), ['idea:tob-duo', 'idea:tob-trio']);
  assert.deepEqual(raidTiles('party'), ['idea:cox-big', 'idea:raid-mates', 'idea:tfa-big']);
});

test('the raid team a host picks sets where raid ladders start and drops tiles that need more', () => {
  const s = hunt({ days: 30, team: 40, pace: 'sweaty', steps: 4, perLevel: levelSplit('hard', 300), raidTeam: 3 });
  const full = { ...s, raidTeam: undefined };
  const p = pacedPool(huntPool, s.pace);
  assert.deepEqual(['kc:tombsOfAmascut', 'kc:chambersOfXeric', 'idea:tob-duo'].map((id) => partyFor(find(id), s)), [3, 3, 2]);
  assert.equal(partyFor(find('kc:nex'), s), partyFor(find('kc:nex'), full), 'Nex is a mass whatever the raids are');
  const seen = (x: typeof s) => new Set(seeds.slice(0, 12).flatMap((seed) => dealLadders({ pool: p, settings: x, seed }).groups.flatMap((g) => (g.task ? [g.task.id] : []))));
  const needFive = ['idea:cox-big', 'idea:tfa-big'];
  const trios = seen(s);
  assert.ok(needFive.every((id) => !trios.has(id)), 'five or more inside is too many for a trio');
  assert.ok(needFive.some((id) => seen(full).has(id)), 'and comes up with full teams');
  const duos = seen({ ...s, raidTeam: 2 });
  assert.ok(!duos.has('idea:tob-trio') && !duos.has('idea:raid-mates'));
  const first = (x: typeof s) => seeds.slice(0, 12).map((seed) => dealLadders({ pool: p, settings: x, seed }).groups.find((g) => g.group === 'tombsOfAmascut')!.steps[0]);
  assert.ok(Math.min(...first(full)) >= 8 && first(s).every((n) => n >= 3), 'the first step is one full raid');
});

test('pay goes by the time each player spends: laps like XP, and a clear in company under one alone', () => {
  const s = hunt({ days: 14, team: 30, pace: 'sweaty' });
  const pay = (id: string, n: number, raidTeam?: number) => pointsOf(deal(pacedPool(pool, 'sweaty', { ...s, raidTeam }).find((t) => t.id === id)!, n));
  assert.ok(pay('idea:lap-Prifddinas Agility Course', 2000) >= pay('kc:theatreOfBlood', 75) * 1.25, '2,000 Prifddinas laps over 75 Theatres');
  const sizes = [1, 2, 3, 5, undefined].map((n) => pay('kc:chambersOfXeric', 100, n));
  assert.deepEqual([...sizes].sort((a, b) => b - a), sizes, 'never more for a bigger team');
  assert.ok(sizes[4] >= sizes[0] * 0.7, 'and never cut by the whole party: everyone in it still spends the time');
  assert.equal(pay('idea:toa-solo', 20), pay('idea:toa-solo', 20, 1));
});

test('a kind with a number gets that number, and the rest share what is left', () => {
  const s = hunt({ days: 14, team: 30, pace: 'sweaty', steps: 4, perLevel: levelSplit('hard', 300) });
  const p = pacedPool(huntPool, s.pace, s);
  const deals = (amounts: Partial<Record<Area, number>>, seed: number) => {
    const { groups, short } = dealLadders({ pool: p, settings: { ...s, amounts }, seed });
    const by = Object.fromEntries(AREAS.map((a) => [a.key, 0])) as Record<Area, number>;
    for (const g of groups) {
      if (g.task) by[areaOf(g.task)] += g.steps.length;
      for (const t of g.extras) by[areaOf(t)]++;
    }
    assert.equal(new Set(groups.map((g) => g.group)).size, groups.length, 'one entry to a group');
    return { by, short, size: groups.reduce((a, g) => a + groupSize(g), 0) };
  };
  const asks: Partial<Record<Area, number>>[] = [{ xp: 60 }, { raids: 20 }, { training: 30, xp: 20 }, { drops: 100, pets: 5 }, { drops: 0, pets: 0 }, { bosses: 150, clues: 0, rest: 0 }, { pets: 0, feats: 3 }, { pets: 10 }, { xp: 0, training: 0 }];
  for (const amounts of asks) for (const seed of seeds.slice(0, 5)) {
    const { by, short, size } = deals(amounts, seed);
    for (const [k, n] of Object.entries(amounts)) assert.equal(by[k as Area], n, `${JSON.stringify(amounts)}, seed ${seed}: ${k}`);
    assert.ok(short <= 3 && size + short === 300, `${JSON.stringify(amounts)}, seed ${seed}: ${size} tiles, ${short} short`);
  }
  const small = dealLadders({ pool: huntPool, settings: { ...hunt({}, 300), amounts: { pets: 10 } }, seed: 2 }).groups;
  assert.equal(small.flatMap((g) => g.extras).filter((t) => t.style === 'pet').length, 10, 'a small team gets the pets its host asked for, long shots and all');
  const lots = deals({ clues: 280, rest: 30 }, 3);
  assert.ok(lots.by.clues < 100 && lots.by.rest === 30 && lots.size >= 290, 'what a kind runs out of goes to the others');
});
