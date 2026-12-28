// lib/outsideYearRules: a year's Wrapped for a player who isn't on Anvil.
//
// Run: npx tsx --test tests/outside-year-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BOSSES } from '../src/lib/constants';
import { bossKeyOf, gainedNothing, outsideName, outsideStoryInput, placeDays, sameName, skillKeyOf, yearAchievements, type OutsideReading } from '../src/lib/outsideYearRules';
import { buildStory, type StoryIcons } from '../src/lib/yearlyStoryRules';

const icons: StoryIcons = { skill: (k) => `/s/${k}`, boss: (k) => `/b/${k}`, item: (id) => `/i/${id}`, bossRender: (k) => `/r/${k}`, bossHero: (k) => `/h/${k}` };

// Every boss the tracker lists, as of December 2026.
const METRICS =
  'abyssal_sire alchemical_hydra amoxliatl araxxor artio barrows_chests brutus bryophyta callisto calvarion cerberus chambers_of_xeric chambers_of_xeric_challenge_mode chaos_elemental chaos_fanatic commander_zilyana corporeal_beast crazy_archaeologist dagannoth_prime dagannoth_rex dagannoth_supreme deranged_archaeologist doom_of_mokhaiotl duke_sucellus general_graardor giant_mole grotesque_guardians hespori kalphite_queen king_black_dragon kraken kreearra kril_tsutsaroth lunar_chests mad_angel maggot_king mimic nex nightmare obor phantom_muspah phosanis_nightmare sarachnis scorpia scurrius shellbane_gryphon skotizo sol_heredit spindel tempoross the_corrupted_gauntlet the_fractured_archive the_gauntlet the_hueycoatl the_leviathan the_royal_titans the_whisperer theatre_of_blood theatre_of_blood_hard_mode thermonuclear_smoke_devil tombs_of_amascut tombs_of_amascut_expert tzkal_zuk tztok_jad vardorvis venenatis vetion vorkath wintertodt yama zalcano zulrah'.split(' ');

test('every boss they list is one of ours, and no two are the same one', () => {
  const keys = METRICS.map((m) => [m, bossKeyOf(m)] as const);
  assert.deepEqual(keys.filter(([, k]) => !k), []);
  assert.equal(new Set(keys.map(([, k]) => k)).size, METRICS.length);
  assert.deepEqual(BOSSES.map((b) => b.key).filter((k) => !keys.some(([, x]) => x === k)), []);
  assert.equal(bossKeyOf('the_corrupted_gauntlet'), 'corruptedGauntlet');
  assert.equal(bossKeyOf('theatre_of_blood'), 'theatreOfBlood');
  assert.equal(bossKeyOf('clue_scrolls_all'), null);
  assert.equal(skillKeyOf('runecrafting'), 'runecraft');
  assert.equal(skillKeyOf('overall'), null);
});

test('only names the game allows are ever looked up', () => {
  assert.equal(outsideName(' Some_Name '), 'Some Name');
  assert.equal(outsideName('a/../b'), null);
  assert.equal(outsideName('thirteenchars'), null);
  assert.equal(outsideName(''), null);
  for (const n of ['some-name', 'SOME_NAME', 'Some\u00a0Name']) assert.equal(sameName(n), 'some name');
});

/** A reading a day at noon from `from`, gaining `xp` a day. */
const daily = (from: string, n: number, xp: number, start = 1_000_000): OutsideReading[] =>
  Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString(), value: start + i * xp }));

test('placeDays: close readings give days, order does not matter', () => {
  const p = placeDays(daily('2026-03-01', 11, 5000).reverse());
  assert.equal(p.rows.length, 10);
  assert.equal(p.rows.reduce((a, r) => a + r.xpGained, 0), 50_000);
  assert.equal(p.daysKnown, true);
  assert.equal(p.monthsKnown, true);
});

test('placeDays: weekly readings can say months, not days', () => {
  const weekly = daily('2026-01-01', 200, 5000).filter((_, i) => i % 7 === 0);
  const p = placeDays(weekly);
  assert.equal(p.daysKnown, false);
  assert.equal(p.monthsKnown, true);
  const two = placeDays([weekly[0], weekly.at(-1)!]);
  assert.equal(two.monthsKnown, false);
  assert.equal(placeDays([]).daysKnown, false);
});

test('a long quiet gap with no gain costs nothing', () => {
  const a = daily('2026-01-01', 5, 9000);
  const p = placeDays([...a, ...daily('2026-08-01', 5, 9000, a.at(-1)!.value)]);
  assert.equal(p.daysKnown, true);
  assert.equal(p.rows.length, 8);
});

test('yearAchievements: dated, this year, top step only', () => {
  const at = '2026-05-04T10:00:00.000Z';
  const { rows, ninetyNines } = yearAchievements(
    [
      { metric: 'slayer', measure: 'experience', threshold: 13_034_431, createdAt: at, accuracy: 60_000 },
      { metric: 'fishing', measure: 'experience', threshold: 13_034_431, createdAt: '1970-01-01T00:00:00.000Z', accuracy: null },
      { metric: 'mining', measure: 'experience', threshold: 13_034_431, createdAt: at, accuracy: 90 * 86_400_000 },
      { metric: 'zulrah', measure: 'kills', threshold: 500, createdAt: at, accuracy: 0 },
      { metric: 'zulrah', measure: 'kills', threshold: 1000, createdAt: at, accuracy: 0 },
      { metric: 'overall', measure: 'experience', threshold: 500_000_000, createdAt: at, accuracy: 0 },
    ],
    '2026',
  );
  assert.deepEqual(ninetyNines, [{ skill: 'slayer', day: '2026-05-04' }]);
  assert.deepEqual(rows, [
    { kind: 'level', metric: 'slayer', threshold: 99 },
    { kind: 'kc', metric: 'zulrah', threshold: 1000 },
    { kind: 'totalxp', metric: null, threshold: 500 },
  ]);
});

const change = (start: number, end: number) => ({ start, end, gained: end - Math.max(0, start) });
const make = (readings: OutsideReading[], logStart = 400, hp = 90e6) =>
  outsideStoryInput({
    year: '2026',
    now: new Date('2026-12-20T00:00:00Z'),
    player: { displayName: 'Some Name', type: 'ironman' },
    gains: {
      startsAt: '2026-01-06T02:00:00.000Z',
      endsAt: '2026-12-16T17:00:00.000Z',
      data: {
        skills: { overall: { experience: change(50e6, 80e6) }, hitpoints: { experience: change(hp, hp) }, slayer: { experience: change(10e6, 30e6) }, runecrafting: { experience: change(1e6, 11e6) } },
        bosses: { zulrah: { kills: change(100, 1100) }, mad_angel: { kills: { start: -1, end: 60, gained: 60 } }, vorkath: { kills: change(-1, -1) } },
        activities: { collections_logged: { score: change(logStart, 460) } },
        computed: { ehb: { value: { start: 1, end: 31, gained: 30 } } },
      },
    },
    readings,
    achievements: [],
  });

test('the year: totals, bosses, log slots and since when', () => {
  const s = make(daily('2026-01-06', 100, 300_000));
  assert.equal(s.y.xpGained, 30e6);
  assert.equal(s.y.kcGained, 1060);
  assert.deepEqual(s.y.topBosses.map((b) => b.key), ['zulrah', 'madAngel']);
  assert.deepEqual(s.y.topSkills.map((b) => b.key), ['slayer', 'runecraft']);
  assert.equal(s.y.newSlots, 60);
  assert.equal(s.y.trackedSince, '2026-01-06');
  assert.equal(s.y.busiestMonth?.key, '2026-03');
  assert.equal(s.y.ehbGained, 30);
  const slides = buildStory(s, icons);
  assert.deepEqual(slides.map((x) => x.id), ['opening', 'days', 'activities', 'xp', 'bosses', 'month', 'streak', 'title']);
  // A log never read before has no starting line, so its whole size is not this year's.
  assert.equal(make([], -1).y.newSlots, 0);
});

test('sparse readings drop the slides they cannot back up, and still close on a title', () => {
  const slides = buildStory(make([]), icons);
  assert.deepEqual(slides.map((x) => x.id), ['opening', 'activities', 'xp', 'bosses', 'title']);
  assert.ok(!slides.at(-1)!.card!.stats.some((x) => /played/.test(x.label)));
});

test('at 200M Hitpoints kills move no XP, so days and months are left out', () => {
  const ids = buildStory(make(daily('2026-01-06', 100, 300_000), 400, 200e6), icons).map((x) => x.id);
  assert.deepEqual(ids, ['opening', 'activities', 'xp', 'bosses', 'title']);
});

test('a year with no XP, kills or log slots is a quiet one, even when the hours estimate moved', () => {
  const year = (gained: number) =>
    outsideStoryInput({
      year: '2026',
      now: new Date('2026-12-28T00:00:00Z'),
      player: { displayName: 'Zezima' },
      gains: {
        startsAt: '2026-01-01T01:00:00Z',
        endsAt: '2026-12-28T00:00:00Z',
        data: {
          skills: { overall: { experience: { gained, start: 27_957_906, end: 27_957_906 + gained } } },
          bosses: {},
          computed: { ehp: { value: { gained: 0.85, start: 111, end: 112 } } },
        },
      },
      readings: [],
      achievements: [],
    }).y;
  assert.equal(gainedNothing(year(0)), true);
  assert.equal(gainedNothing(year(5_000)), false);
});
