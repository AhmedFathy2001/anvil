import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedCollectionHours } from '@/lib/dropEffort';
import { tileConfigSummary } from '@/lib/tileKinds';
import { huntSets, setsOn, withSets } from '@/lib/boardGen/sets';
import { buildPool } from '@/lib/boardGen/pool';
import { pointsOf, rowOf, toClanTiers } from '@/lib/boardGen/deal';
import { dealBoard, DEFAULT_SETTINGS } from '@/lib/boardGen/board';
import { scoreTeams, tierKeyOf } from '@/lib/boardScoring';
import { parseEventRules, validateEventRules } from '@/lib/eventRules';
import { DEFAULT_TIER_BANDS } from '@/lib/tileFilter';
import { draftPayload, draftToCsvRow, type TileDraft } from '@/lib/tileCreatorConfig';

const pool = buildPool();
const sets = huntSets(pool);
const paying = withSets(pool, sets);

test('a tile keeps its own tier whatever it pays, and one without reads it from its points', () => {
  assert.equal(tierKeyOf({ points: 40, tier: 'grandmaster' }, DEFAULT_TIER_BANDS), 'grandmaster');
  assert.equal(tierKeyOf({ points: 40, tier: null }, DEFAULT_TIER_BANDS), 'easy');
  assert.equal(tierKeyOf({ points: 40, tier: 'gone' }, DEFAULT_TIER_BANDS), 'easy');
});

test('the tier bonus follows the tile’s own tier, and pays nothing while it is off', () => {
  const tiles = [{ id: 1, points: 40, tier: 'grandmaster' }, { id: 2, points: 5, tier: null }];
  const score = (rules: object) => scoreTeams({ scoringMode: 'points', rules: parseEventRules(JSON.stringify(rules)), tiles, completions: [{ teamId: 1, tileId: 1, completedAt: '2026-01-01T00:00:00Z' }], teams: [{ id: 1 }], tierBands: DEFAULT_TIER_BANDS } as never)[0];
  assert.deepEqual(score({ tierBonus: { grandmaster: 100 } }).tierBonuses?.map((b) => b.bonus), [100]);
  assert.equal(score({ tierBonus: { easy: 100 } }).tierBonuses, undefined);
  assert.equal(score({ tierBonusOff: { grandmaster: 100 } }).tierBonuses, undefined);
  const kept = validateEventRules({ tierBonusOff: { grandmaster: 100 } }) as { rules: string };
  assert.deepEqual(parseEventRules(kept.rules).tierBonusOff, { grandmaster: 100 });
});

test('the generator saves how hard a tile is, on the clan’s own tiers', () => {
  const sra = paying.find((t) => t.id === 'set:soulreaper')!;
  const t = { task: sra, n: 1, hours: sra.hours };
  const row = rowOf(t, pointsOf(t));
  assert.equal(row.tier, 'hard');
  assert.equal(toClanTiers([row], DEFAULT_TIER_BANDS)[0].tier, 'hard');
  assert.equal(toClanTiers([row, { ...row, tier: 'grandmaster' }], [{ key: 'low', min: 0 }, { key: 'mid', min: 50 }, { key: 'top', min: 90 }]).map((r) => r.tier).join(), 'mid,top');
});

test('on a points board a build is one tile that pays per piece, with a bonus', () => {
  assert.ok(!paying.some((t) => t.id === 'idea:build-soulreaper'));
  const sra = paying.find((t) => t.id === 'set:soulreaper')!;
  const t = { task: sra, n: 1, hours: sra.hours };
  const row = rowOf(t, pointsOf(t));
  assert.equal(row.tileType, 'combo');
  assert.equal(row.parts!.length, 4);
  assert.ok(row.parts!.every((p) => p.points! > 0) && row.points! > 0);
  assert.equal(row.parts!.reduce((a, p) => a + p.points!, 0) + row.points!, pointsOf(t));
});

test('a set is never beside a tile for one of its pieces, nor dealt when the board has it', () => {
  for (let seed = 1; seed < 20; seed++) {
    const ids = new Set(dealBoard({ slots: Array.from({ length: 25 }, () => ({ kind: 'empty' as const })), pool: paying, settings: { ...DEFAULT_SETTINGS, days: 30, team: 40, difficulty: 'hard' }, shape: 'grid', grid: { rows: 5, cols: 5 }, seed: seed * 977 }).flatMap((s) => (s.kind === 'dealt' ? [s.tile.task.id] : [])));
    for (const t of paying) if (t.pieces && ids.has(t.id)) assert.ok(!t.covers!.some((id) => ids.has(id)), `${t.id}, seed ${seed}`);
  }
  const sra = sets.find((s) => s.id === 'set:soulreaper')!;
  const parts = sra.pieces!.map((p) => ({ trackedItemIds: JSON.stringify(p.row.items!.map((i) => i.id)) }));
  assert.ok(setsOn(parts, sets).includes('set:soulreaper'));
  assert.ok(!setsOn(parts.slice(1), sets).includes('set:soulreaper'));
});

test('a set made by hand sends its tier, its pieces’ points and its bonus', () => {
  const piece = (label: string, id: number) => ({ label, tileType: 'drop', trackedItemIds: [id], requiredAmount: 1, points: 20 });
  const draft = { label: 'SRA', points: 10, tier: 'master', trackingMode: 'team', config: { tileType: 'combo', comboRule: { mode: 'all', pieces: true }, parts: [piece('A', 1), piece('B', 2)] } } as unknown as TileDraft;
  const put = draftPayload(draft, 1, null) as { tier: string; points: number; parts: { points: number }[]; comboRule: { pieces?: boolean } };
  assert.deepEqual([put.tier, put.points, put.parts.map((p) => p.points), put.comboRule.pieces], ['master', 10, [20, 20], true]);
  const row = draftToCsvRow(draft);
  assert.deepEqual([row.tier, row.parts!.map((p) => p.points)], ['master', [20, 20]]);
});

test('a set of one thing from each of several long lists is weighed at once, not by trying every mix', () => {
  const lists = [10, 9, 8];
  const reqs = lists.flatMap((n, g) => Array.from({ length: n }, () => ({ requiredAmount: 1, group: `g${g}`, groupRequire: 1, itemId: 1, name: 'x' })));
  let at = 0;
  const actions = lists.map((n, g) => ({ source: `r${g}`, hours: 1, exclusive: true, outcomes: Array.from({ length: n }, () => ({ requirement: at++, chance: 0.1 / n, quantity: 1 })) }));
  const started = Date.now();
  const hours = expectedCollectionHours(reqs, 'all', actions);
  assert.ok(Math.abs(hours! - 30) < 1e-6, `${hours}`);
  assert.ok(Date.now() - started < 2000);
});

test('the tile list says how many parts a combo has', () => {
  assert.equal(tileConfigSummary({ tileType: 'combo', parts: [{}, {}, {}] }), 'Combo of 3 parts');
});
