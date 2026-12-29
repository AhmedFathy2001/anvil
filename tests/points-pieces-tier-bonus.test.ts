// Points boards: "Score each piece" sets (lib/combo ComboRule.pieces) and tier bonuses
// (rules.tierBonus), both scored by lib/boardScoring. Both are opt-in: a board that sets neither
// scores exactly as before.
//
// Run: npx tsx --test tests/points-pieces-tier-bonus.test.ts
// (tsx for the `@/` alias; every module here is pure and touches no database.)

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  boardPointsPool,
  bonusSources,
  scoreTeams,
  tierBonusStatus,
  tierBonusText,
  tierPointsOf,
  tileFullPoints,
  type ScoringTile,
} from '../src/lib/boardScoring.ts';
import { parseComboRule, scoresPieces, serializeComboRule, validateComboRule } from '../src/lib/combo.ts';
import {
  DEFAULT_EVENT_RULES,
  parseEventRules,
  parseTierBonus,
  tierBonusOnlyRules,
  validateEventRules,
  type EventRules,
} from '../src/lib/eventRules.ts';
import { tileTierKey } from '../src/lib/tileFilter.ts';
import { computeMemberBreakdown } from '../src/lib/memberBreakdown.ts';
import { computePointsTimeline } from '../src/lib/pointsTimeline.ts';

const TEAMS = [{ id: 1 }, { id: 2 }];
const PIECES = serializeComboRule({ mode: 'all', pieces: true });
const WHOLE = serializeComboRule({ mode: 'all' });

/** A plain tile (10) and a 3-piece set: pieces 20/30/50, set bonus 100. Parts as flat rows. */
const setBoard = (comboRule: string): ScoringTile[] => [
  { id: 1, points: 10 },
  { id: 2, points: 100, tileType: 'combo', comboRule },
  { id: 3, points: 20, parentTileId: 2 },
  { id: 4, points: 30, parentTileId: 2 },
  { id: 5, points: 50, parentTileId: 2 },
];

const score = (tiles: ScoringTile[], completions: { teamId: number; tileId: number; awardedPoints?: number | null }[], over: Partial<Parameters<typeof scoreTeams>[0]> = {}) =>
  scoreTeams({ scoringMode: 'points', rules: DEFAULT_EVENT_RULES, tiles, completions, teams: TEAMS, ...over });

// ─── The flag itself ────────────────────────────────────────────────────────────────────────────

test('combo rule: "pieces" round-trips through validate, parse and serialize, and is off by default', () => {
  assert.equal(parseComboRule(serializeComboRule({ mode: 'any' })).pieces, undefined);
  assert.deepEqual(parseComboRule(serializeComboRule({ mode: 'nOf', n: 2, pieces: true })), { mode: 'nOf', n: 2, pieces: true });
  assert.deepEqual(parseComboRule(PIECES), { mode: 'all', pieces: true });
  // Only a real `true` turns it on.
  const res = validateComboRule({ mode: 'mix', pieces: 'yes' });
  assert.ok(res.ok && res.value.pieces === undefined);
  assert.equal(serializeComboRule({ mode: 'all', pieces: false }), JSON.stringify({ mode: 'all' }));
  assert.equal(scoresPieces({ tileType: 'combo', comboRule: PIECES }), true);
  assert.equal(scoresPieces({ tileType: 'combo', comboRule: WHOLE }), false);
  assert.equal(scoresPieces({ tileType: 'drop', comboRule: PIECES }), false);
});

// ─── Score each piece ───────────────────────────────────────────────────────────────────────────

test('off (the default): parts never score and the combo scores as one tile, exactly as before', () => {
  const tiles = setBoard(WHOLE);
  const [a] = score(tiles, [{ teamId: 1, tileId: 3 }, { teamId: 1, tileId: 4 }]);
  assert.equal(a.boardScore, 0);
  assert.equal(a.total, 110);
  const [b] = score(tiles, [{ teamId: 1, tileId: 2 }, { teamId: 1, tileId: 3 }]);
  assert.equal(b.boardScore, 100);
  assert.equal(boardPointsPool('points', tiles), 110);
  assert.equal(tileFullPoints(tiles[1], tiles.slice(2)), 100);
});

test('on: each piece scores its own points as board points, the set bonus when the set is done', () => {
  const tiles = setBoard(PIECES);
  // Pool = the plain tile + every piece + the set bonus.
  const [start] = score(tiles, []);
  assert.equal(start.total, 10 + 20 + 30 + 50 + 100);
  const [two] = score(tiles, [{ teamId: 1, tileId: 3 }, { teamId: 1, tileId: 4 }]);
  assert.equal(two.boardScore, 50);
  assert.equal(two.bonusScore, 0);
  // The set completes (its parent completion lands): every piece plus the bonus.
  const [all] = score(tiles, [3, 4, 5, 2].map((tileId) => ({ teamId: 1, tileId })));
  assert.equal(all.boardScore, 200);
  assert.equal(all.pct, Math.round((200 / 210) * 100));
  assert.equal(boardPointsPool('points', tiles), 210);
});

test('on, set bonus 0: the set is just the sum of its pieces', () => {
  const tiles = setBoard(PIECES).map((t) => (t.id === 2 ? { ...t, points: 0 } : t));
  const [s] = score(tiles, [3, 4, 5, 2].map((tileId) => ({ teamId: 1, tileId })));
  assert.equal(s.boardScore, 100);
  assert.equal(s.total, 110);
});

test('on: nested parts (the board pages hand over nestParts shapes) score the same', () => {
  const nested: ScoringTile[] = [
    { id: 1, points: 10 },
    { id: 2, points: 100, tileType: 'combo', comboRule: PIECES, parts: [{ id: 3, points: 20 }, { id: 4, points: 30 }, { id: 5, points: 50 }] },
  ];
  const [s] = score(nested, [{ teamId: 1, tileId: 4 }]);
  assert.equal(s.boardScore, 30);
  assert.equal(s.total, 210);
  assert.equal(boardPointsPool('points', nested), 210);
  assert.equal(tileFullPoints(nested[1]), 200);
});

test('on: a frozen award on a piece (decay) wins over its live points', () => {
  const [s] = score(setBoard(PIECES), [{ teamId: 1, tileId: 5, awardedPoints: 35 }]);
  assert.equal(s.boardScore, 35);
});

test('on: a tile-count board ignores pieces entirely', () => {
  const [s] = score(setBoard(PIECES), [{ teamId: 1, tileId: 3 }, { teamId: 1, tileId: 4 }], { scoringMode: 'tiles' });
  assert.equal(s.boardScore, 0);
  assert.equal(s.total, 2);
  assert.equal(boardPointsPool('tiles', setBoard(PIECES)), null);
});

test('on: an optional set lends no pieces, and race easier options are never pieces', () => {
  const optional = setBoard(PIECES).map((t) => (t.id === 2 ? { ...t, optional: 1 } : t));
  const [s] = score(optional, [{ teamId: 1, tileId: 3 }]);
  assert.equal(s.boardScore, 0);
  assert.equal(s.total, 10);
  const withEase = [...setBoard(PIECES), { id: 9, points: 500, parentTileId: 2, easeLevel: 1 }];
  const [e] = score(withEase, [{ teamId: 1, tileId: 9 }]);
  assert.equal(e.boardScore, 0);
  assert.equal(e.total, 210);
});

test('member breakdown: a piece’s points go to whoever did that piece', () => {
  const tiles = [
    { id: 2, points: 0, tileType: 'combo', comboRule: PIECES, parentTileId: null },
    { id: 3, points: 20, tileType: 'drop', parentTileId: 2, requiredAmount: 1 },
    { id: 4, points: 30, tileType: 'drop', parentTileId: 2, requiredAmount: 1 },
  ];
  const players = [{ id: 7, name: 'Ann', teamId: 1 }, { id: 8, name: 'Bo', teamId: 1 }];
  const submissions = [
    { teamId: 1, tileId: 3, creditPlayerId: 7, amount: 1 },
    { teamId: 1, tileId: 4, creditPlayerId: 8, amount: 1 },
  ];
  const completions = [{ teamId: 1, tileId: 3 }, { teamId: 1, tileId: 4 }];
  const pts = Object.fromEntries(
    computeMemberBreakdown({ teamId: 1, scoringMode: 'points', players, tiles, completions, submissions }).map((m) => [m.name, m.points]),
  );
  assert.equal(pts.Ann, 20);
  assert.equal(pts.Bo, 30);
  // The same parts on a whole-set combo score nothing until the combo does.
  const whole = tiles.map((t) => (t.id === 2 ? { ...t, comboRule: WHOLE } : t));
  const none = computeMemberBreakdown({ teamId: 1, scoringMode: 'points', players, tiles: whole, completions, submissions });
  assert.equal(none.reduce((sum, m) => sum + m.points, 0), 0);
});

// ─── Tier bonuses ───────────────────────────────────────────────────────────────────────────────

const BANDS = [['easy', 'Easy', 0], ['medium', 'Medium', 100], ['hard', 'Hard', 250], ['elite', 'Elite', 400], ['master', 'Master', 600], ['grandmaster', 'Grandmaster', 900]].map(([key, label, min]) => ({ key: key as string, label: label as string, min: min as number })); // Easy 0, Medium 100, Hard 250, Elite 400, Master 600, Grandmaster 900
const withBonus = (tierBonus: Record<string, number>, base: EventRules = DEFAULT_EVENT_RULES): EventRules => ({ ...base, tierBonus });

/** Two Elite tiles (400, 450), one Hard (250), an Elite-sized mission and an optional Elite tile. */
const TIER_BOARD: ScoringTile[] = [
  { id: 1, points: 400 },
  { id: 2, points: 450 },
  { id: 3, points: 250 },
  { id: 4, points: 500, mission: 1 },
  { id: 5, points: 420, optional: 1 },
];

test('rules: tierBonus parses, validates and is absent by default', () => {
  assert.equal(DEFAULT_EVENT_RULES.tierBonus, undefined);
  assert.equal(parseEventRules(null).tierBonus, undefined);
  assert.deepEqual(parseTierBonus({ elite: 100, hard: 0, 'Bad Key': 5, master: -3, gm: 12.4 }), { elite: 100, gm: 12 });
  const ok = validateEventRules({ tierBonus: { elite: 100, grandmaster: 500 } });
  assert.ok('rules' in ok && ok.rules);
  assert.deepEqual(parseEventRules((ok as { rules: string }).rules).tierBonus, { elite: 100, grandmaster: 500 });
  // Nothing set (or only zeroes) still stores NULL: classic boards stay bit-identical.
  assert.deepEqual(validateEventRules({ tierBonus: {} }), { rules: null });
  assert.deepEqual(validateEventRules({ tierBonus: { elite: 0 } }), { rules: null });
  assert.ok('error' in validateEventRules({ tierBonus: { elite: 'lots' } }));
  assert.ok('error' in validateEventRules({ tierBonus: [100] }));
  // The single-team surfaces' rules: classic, plus the tier bonus only.
  const only = tierBonusOnlyRules(JSON.stringify({ revealPolicy: 'interval', tierBonus: { elite: 100 } }));
  assert.equal(only.revealPolicy, 'all');
  assert.deepEqual(only.tierBonus, { elite: 100 });
  assert.equal(tierBonusOnlyRules(null), DEFAULT_EVENT_RULES);
});

test('tier bonus: paid as bonus once every tile in the tier is done; board progress stays the board', () => {
  const rules = withBonus({ elite: 100 });
  const [half] = score(TIER_BOARD, [{ teamId: 1, tileId: 1 }], { rules, tierBands: BANDS });
  assert.equal(half.bonusScore, 0);
  const [done, other] = score(TIER_BOARD, [{ teamId: 1, tileId: 1 }, { teamId: 1, tileId: 2 }, { teamId: 2, tileId: 1 }], { rules, tierBands: BANDS });
  assert.equal(done.boardScore, 850);
  assert.equal(done.bonusScore, 100);
  assert.equal(done.score, 950);
  assert.deepEqual(done.tierBonuses, [{ key: 'elite', label: 'Elite', bonus: 100 }]);
  assert.equal(done.total, 1100); // missions and optional tiles out; the bonus never moves it
  assert.ok(done.pct <= 100);
  assert.equal(other.bonusScore, 0);
  assert.equal(other.tierBonuses, undefined);
  assert.equal(bonusSources(done), 'Elite tier bonus +100');
});

test('tier bonus: off by default, and nothing without a tier bonus set', () => {
  const all = [1, 2, 3].map((tileId) => ({ teamId: 1, tileId }));
  const [s] = score(TIER_BOARD, all, { tierBands: BANDS });
  assert.equal(s.bonusScore, 0);
  assert.equal(s.tierBonuses, undefined);
  // And never on a tile-count board.
  const [t] = score(TIER_BOARD, all, { scoringMode: 'tiles', rules: withBonus({ elite: 100 }), tierBands: BANDS });
  assert.equal(t.bonusScore, 0);
});

test('tier bonus: missions never count toward a tier, and their points stay separate', () => {
  // The Elite-sized mission (id 4) is not done, and must not block Elite.
  const rules = withBonus({ elite: 100 });
  const [s] = score(TIER_BOARD, [{ teamId: 1, tileId: 1 }, { teamId: 1, tileId: 2 }, { teamId: 1, tileId: 4 }], { rules, tierBands: BANDS });
  assert.equal(s.bonusScore, 500 + 100);
  assert.equal(bonusSources(s), 'Elite tier bonus +100, missions +500');
  const lines = tierBonusStatus({ scoringMode: 'points', rules, tiles: TIER_BOARD, completions: [], teamId: 1, tierBands: BANDS });
  assert.deepEqual(lines.map((l) => [l.key, l.total]), [['elite', 2]]);
});

test('tier bonus: an empty tier never pays and has no line', () => {
  const rules = withBonus({ grandmaster: 500, elite: 100 });
  const [s] = score(TIER_BOARD, [{ teamId: 1, tileId: 3 }], { rules, tierBands: BANDS });
  assert.equal(s.bonusScore, 0);
  const lines = tierBonusStatus({ scoringMode: 'points', rules, tiles: TIER_BOARD, completions: [], teamId: 1, tierBands: BANDS });
  assert.deepEqual(lines.map((l) => l.key), ['elite']);
});

test('tier bonus: a combo counts once, in the tier of its whole value; its parts are not board tiles', () => {
  const rules = withBonus({ elite: 100, medium: 50 });
  // Pieces 150 + 150 + 100, set bonus 0: 400 in all → Elite, though each piece alone is Medium.
  const tiles: ScoringTile[] = [
    { id: 1, points: 400 },
    { id: 2, points: 0, tileType: 'combo', comboRule: PIECES },
    { id: 3, points: 150, parentTileId: 2 },
    { id: 4, points: 150, parentTileId: 2 },
    { id: 5, points: 100, parentTileId: 2 },
  ];
  assert.equal(tileTierKey(tierPointsOf(tiles[1], tiles.slice(2)), BANDS), 'elite');
  const lines = tierBonusStatus({ scoringMode: 'points', rules, tiles, completions: [], teamId: 1, tierBands: BANDS });
  // No Medium line: the Medium-sized parts are pieces of a set, not board tiles.
  assert.deepEqual(lines.map((l) => [l.key, l.total]), [['elite', 2]]);
  // All three pieces done but not the set itself: Elite is not finished.
  const pieces = [1, 3, 4, 5].map((tileId) => ({ teamId: 1, tileId }));
  assert.equal(score(tiles, pieces, { rules, tierBands: BANDS })[0].bonusScore, 0);
  const [s] = score(tiles, [...pieces, { teamId: 1, tileId: 2 }], { rules, tierBands: BANDS });
  assert.equal(s.boardScore, 800);
  assert.equal(s.bonusScore, 100);
  // A whole-set combo reads its tier from its own points only.
  const whole = tiles.map((t) => (t.id === 2 ? { ...t, comboRule: WHOLE, points: 120 } : t));
  assert.equal(tileTierKey(tierPointsOf(whole[1], whole.slice(2)), BANDS), 'medium');
});

test('tier bonus: on a reveal board only drawn tiles count, as the board score narrows', () => {
  const rules = withBonus({ elite: 100 }, { ...DEFAULT_EVENT_RULES, revealPolicy: 'interval' });
  const tiles: ScoringTile[] = [
    { id: 1, points: 400, revealedAt: '2026-11-01T00:00:00.000Z' },
    { id: 2, points: 450, revealedAt: null },
  ];
  const [s] = score(tiles, [{ teamId: 1, tileId: 1 }], { rules, tierBands: BANDS });
  assert.equal(s.bonusScore, 100);
  const [line] = tierBonusStatus({ scoringMode: 'points', rules, tiles, completions: [{ teamId: 1, tileId: 1 }], teamId: 1, tierBands: BANDS });
  assert.equal(tierBonusText(line), 'Elite tier bonus earned, +100');
  const [open] = tierBonusStatus({ scoringMode: 'points', rules, tiles: [...tiles, { id: 3, points: 420, revealedAt: '2026-11-02T00:00:00.000Z' }], completions: [{ teamId: 1, tileId: 1 }], teamId: 1, tierBands: BANDS });
  assert.equal(tierBonusText(open), '1 of 2 Elite done, +100 when finished');
});

test('tier bonus: the clan’s own band names and keys decide the tier', () => {
  const bands = [
    { key: 'bronze', label: 'Bronze', min: 0 },
    { key: 'rune', label: 'Rune', min: 300 },
  ];
  const [s] = score(TIER_BOARD, [{ teamId: 1, tileId: 1 }, { teamId: 1, tileId: 2 }], { rules: withBonus({ rune: 75, elite: 100 }), tierBands: bands });
  // Elite is no band of this clan's, so only Rune (250 is Bronze; 400 and 450 are Rune) pays.
  assert.deepEqual(s.tierBonuses, [{ key: 'rune', label: 'Rune', bonus: 75 }]);
});

test('points timeline: the curve ends on the score, pieces and tier bonus included', () => {
  const START = Date.parse('2026-11-01T00:00:00.000Z');
  const tiles = [
    { id: 1, points: 400 },
    { id: 2, points: 0, tileType: 'combo', comboRule: PIECES },
    { id: 3, points: 200, parentTileId: 2 },
    { id: 4, points: 200, parentTileId: 2 },
  ];
  const at = (h: number) => new Date(START + h * 3_600_000).toISOString();
  const completions = [
    { teamId: 1, tileId: 3, completedAt: at(1) },
    { teamId: 1, tileId: 4, completedAt: at(2) },
    { teamId: 1, tileId: 2, completedAt: at(2) },
    { teamId: 1, tileId: 1, completedAt: at(3) },
  ];
  const t = computePointsTimeline({
    scoringMode: 'points',
    rules: withBonus({ elite: 100 }),
    tierBands: BANDS,
    startMs: START,
    toMs: START + 4 * 3_600_000,
    teams: [{ id: 1 }],
    players: [],
    tiles,
    completions,
    submissions: [],
  });
  assert.deepEqual(t.teams[0].values, [0, 200, 400, 900, 900]);
});

test('tier bonus: a surface scoring without reveal narrowing still leaves unrevealed tiles out of a tier', () => {
  // The staff team board scores exactly what it was handed (every tile, unrevealed too) with
  // tierBonusOnlyRules: its board total keeps the unrevealed tile, its tier does not.
  const rules = tierBonusOnlyRules(JSON.stringify({ revealPolicy: 'interval', tierBonus: { elite: 100 } }));
  const tiles: ScoringTile[] = [
    { id: 1, points: 400, revealedAt: '2026-11-01T00:00:00.000Z' },
    { id: 2, points: 450, revealedAt: null },
  ];
  const [s] = score(tiles, [{ teamId: 1, tileId: 1 }], { rules, tierBands: BANDS });
  assert.equal(s.total, 850);
  assert.equal(s.bonusScore, 100);
  const [line] = tierBonusStatus({ scoringMode: 'points', rules, tiles, completions: [], teamId: 1, tierBands: BANDS });
  assert.equal(line.total, 1);
  // The scoreboard (real rules) agrees on the tier.
  const real = parseEventRules(JSON.stringify({ revealPolicy: 'interval', tierBonus: { elite: 100 } }));
  assert.equal(score(tiles, [{ teamId: 1, tileId: 1 }], { rules: real, tierBands: BANDS })[0].bonusScore, 100);
  // Never stored: the field is dropped on a round trip.
  assert.equal(parseEventRules(JSON.stringify(rules)).tierBonusReveal, undefined);
});

test('rules post: sets and tier bonuses get a line each on a points board, in every language', async () => {
  const { mechanicsLines } = await import('../src/lib/rulesMechanics.ts');
  const { en, getDiscordDict, DISCORD_LOCALES } = await import('../src/lib/discordI18n/index.ts');
  const event = { scoringMode: 'points', format: 'bingo', tilesRevealed: true, playerCount: 0 };
  const none = { total: 0, announced: 0 };
  const scoring = { pieceSets: true, tierBonuses: [{ label: 'Elite', bonus: 100 }, { label: 'Grandmaster', bonus: 500 }] };
  const lines = mechanicsLines(en, event, DEFAULT_EVENT_RULES, 0, null, none, null, scoring);
  assert.ok(lines.includes(en.rules.pieceSets));
  assert.ok(lines.some((l) => l.includes('Tier bonuses') && l.includes('Elite `+100`, Grandmaster `+500`')));
  // Off by default, and never on a tile-count board.
  const plain = mechanicsLines(en, event, DEFAULT_EVENT_RULES, 0, null, none, null);
  assert.ok(!plain.some((l) => l.includes('Tier bonuses') || l === en.rules.pieceSets));
  const tiles = mechanicsLines(en, { ...event, scoringMode: 'tiles' }, DEFAULT_EVENT_RULES, 0, null, none, null, scoring);
  assert.ok(!tiles.some((l) => l.includes('Tier bonuses') || l === en.rules.pieceSets));
  // Every language has its own wording, with the list slot kept.
  for (const loc of DISCORD_LOCALES) {
    const t = await getDiscordDict(loc.code);
    assert.ok(t.rules.tierBonus.includes('{list}'), loc.code);
    if (loc.code !== 'en') {
      assert.notEqual(t.rules.tierBonus, en.rules.tierBonus, `${loc.code} tierBonus translated`);
      assert.notEqual(t.rules.pieceSets, en.rules.pieceSets, `${loc.code} pieceSets translated`);
    }
  }
});
