// lib/yearlyStoryRules: the yearly Wrapped story. Season, tiers, days, activities, titles, slides.
//
// Run: npx tsx --test tests/yearly-story-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  activitiesHeadline,
  buildStory,
  earnedTitles,
  pickTitle,
  rarityTier,
  shapeYearDays,
  topActivities,
  wrappedSeason,
  type StoryIcons,
  type StoryInput,
  type TitleInput,
} from '../src/lib/yearlyStoryRules';
import { periodHours } from '../src/lib/efficiency';
import type { YearlyWrapped } from '../src/lib/yearlyWrappedRules';

const icons: StoryIcons = {
  skill: (k) => `/s/${k}`,
  boss: (k) => `/b/${k}`,
  item: (id) => `/i/${id}`,
  bossRender: (k) => `/r/${k}`,
  bossHero: (k) => (k === 'none' ? null : `/h/${k}`),
};

test('wrappedSeason: December and January show the year just played', () => {
  assert.equal(wrappedSeason(new Date('2026-12-01T00:00:00Z')), '2026');
  assert.equal(wrappedSeason(new Date('2027-01-31T23:00:00Z')), '2026');
  assert.equal(wrappedSeason(new Date('2027-02-01T00:00:00Z')), null);
  assert.equal(wrappedSeason(new Date('2026-11-30T23:59:00Z')), null);
});

test('rarityTier follows the drop rate bands', () => {
  assert.equal(rarityTier(50), 'common');
  assert.equal(rarityTier(100), 'uncommon');
  assert.equal(rarityTier(512), 'rare');
  assert.equal(rarityTier(1001), 'mega');
  assert.equal(rarityTier(null), 'common');
});

test('shapeYearDays: active days, longest run, months and weeks', () => {
  const rows = [
    { day: '2026-03-01', xpGained: 5000, ehbMilliGained: 0, deltas: JSON.stringify({ skills: { slayer: 5000 } }) },
    { day: '2026-03-02', xpGained: 0, ehbMilliGained: 200, deltas: JSON.stringify({ bosses: { zulrah: 3 } }) },
    { day: '2026-03-03', xpGained: 9000, ehbMilliGained: 0, deltas: JSON.stringify({ skills: { agility: 9000 } }) },
    // Below the floor: not a day played, but its XP still counts toward the month.
    { day: '2026-03-10', xpGained: 10, ehbMilliGained: 0, deltas: null },
    { day: '2025-12-31', xpGained: 99999, ehbMilliGained: 0, deltas: null },
  ];
  const d = shapeYearDays('2026', rows, '2026-12-19');
  assert.deepEqual(d.activeDays, ['2026-03-01', '2026-03-02', '2026-03-03']);
  assert.equal(d.longestRun, 3);
  assert.equal(d.months[2].xp, 14010);
  assert.equal(d.months[2].kills, 3);
  assert.equal(d.bestDayByMonth[2], '2026-03-03');
  assert.equal(d.skillGains.slayer, 5000);
  assert.equal(d.bossGains.zulrah, 3);
  // 1 to 3 March 2026 sit in one game week (Wednesday 25 Feb reset): three days, so it counts.
  assert.equal(d.weeks.filter(Boolean).length, 1);
  assert.ok(d.weeks.length >= 50 && d.weeks.length <= 53);
});

test('topActivities: biggest first, under an hour out, six at most', () => {
  const list = topActivities({ skills: { agility: 41, ranged: 19, cooking: 0.5 }, bosses: { alchemicalHydra: 52, zulrah: 3 } });
  assert.deepEqual(list.map((a) => a.name), ['Alchemical Hydra', 'Agility', 'Ranged training', 'Zulrah']);
  assert.equal(activitiesHeadline(list), 'Hydra, then Agility');
});

test('periodHours estimates a year from its gains, skilling bosses out', () => {
  const xp = new Map([['agility', 13_034_431]]);
  const h = periodHours(xp, { agility: 2_000_000 }, { zulrah: 100, wintertodt: 50 });
  assert.ok(h.skills.agility > 10 && h.skills.agility < 100, `agility ${h.skills.agility}`);
  assert.ok(h.bosses.zulrah > 0);
  assert.equal(h.bosses.wintertodt, undefined);
});

const base: TitleInput = {
  xpGained: 1_000_000,
  skillGains: { agility: 1_000_000 },
  bossGains: {},
  newSlots: 0,
  rarest: null,
  activeWeeks: 0,
  events: 0,
  bossHours: 0,
  skillHours: 10,
};

test('titles: earned in order, with a fallback', () => {
  assert.equal(pickTitle(base).name, 'The Skiller');
  assert.equal(pickTitle({ ...base, skillGains: { slayer: 400_000, attack: 600_000 }, bossHours: 20 }).name, 'The Slayer');
  assert.equal(pickTitle({ ...base, rarest: 5000 }).name, 'The Lucky One');
  const raider = earnedTitles({ ...base, bossGains: { chambersOfXeric: 60, zulrah: 40 } }).map((t) => t.id);
  assert.ok(raider.includes('raider'));
  assert.equal(pickTitle({ ...base, skillGains: { attack: 1_000_000 }, bossHours: 0 }).name, 'The Skiller');
  assert.equal(pickTitle({ ...base, skillGains: { attack: 1_000_000 }, bossHours: 5, skillHours: 10 }).name, 'Boss Hunter');
});

function yearly(over: Partial<YearlyWrapped> = {}): YearlyWrapped {
  return {
    rsn: 'Drenvox',
    monthKey: '2026',
    monthLabel: '2026',
    inProgress: true,
    xpGained: 0,
    kcGained: 0,
    ehpGained: 0,
    ehbGained: 0,
    daysActive: 0,
    topSkills: [],
    topBosses: [],
    maxed: [],
    milestones: [],
    newSlots: 0,
    slots: [],
    pets: [],
    biggestDrop: null,
    pbs: [],
    trackedSince: null,
    busiestMonth: null,
    events: [],
    ...over,
  };
}

const emptyDays = shapeYearDays('2026', [], '2026-12-19');

function input(over: Partial<StoryInput> = {}): StoryInput {
  return { rsn: 'Drenvox', year: '2026', y: yearly(), days: emptyDays, activities: [], bossHours: 0, skillHours: 0, ninetyNines: [], clanName: null, ...over };
}

test('an empty year is the opening and the title, nothing else', () => {
  const slides = buildStory(input(), icons);
  assert.deepEqual(slides.map((s) => s.id), ['opening', 'title']);
});

test('slides follow the story order and skip what has nothing behind it', () => {
  const rows = [
    { day: '2026-03-04', xpGained: 5000, ehbMilliGained: 100, deltas: JSON.stringify({ skills: { slayer: 5000 }, bosses: { alchemicalHydra: 10 } }) },
    { day: '2026-03-05', xpGained: 5000, ehbMilliGained: 0, deltas: null },
    { day: '2026-03-06', xpGained: 5000, ehbMilliGained: 0, deltas: null },
    { day: '2026-05-01', xpGained: 5000, ehbMilliGained: 0, deltas: null },
  ];
  const days = shapeYearDays('2026', rows, '2026-12-19');
  const slides = buildStory(
    input({
      days,
      y: yearly({
        xpGained: 20000,
        kcGained: 10,
        topSkills: [{ key: 'slayer', name: 'Slayer', xp: 5000 }],
        topBosses: [{ key: 'alchemicalHydra', name: 'Alchemical Hydra', kc: 10 }],
        newSlots: 1,
        slots: [{ itemId: 22966, itemName: "Hydra's claw", denominator: 1001, source: 'Alchemical Hydra', valueGp: null }],
        busiestMonth: { key: '2026-03', xp: 15000 },
        trackedSince: '2026-02-03',
      }),
      activities: topActivities({ skills: { slayer: 4, agility: 3 }, bosses: { alchemicalHydra: 5 } }),
    }),
    icons,
  );
  assert.deepEqual(slides.map((s) => s.id), ['opening', 'days', 'activities', 'xp', 'bosses', 'rarest', 'month', 'streak', 'title']);
  assert.match(slides[0].line, /Tracked since 3 February/);
  const rarest = slides.find((s) => s.id === 'rarest')!;
  assert.equal(rarest.big, '1 in 1,001');
  assert.equal(rarest.accent, '#c77aa8');
  assert.match(slides.find((s) => s.id === 'activities')!.sub!, /close, not exact/);
  assert.equal(slides.at(-1)!.big, 'The Slayer');
  // No middle-dot joins anywhere in slide text.
  for (const s of slides) for (const t of [s.kicker, s.big, s.line, s.sub ?? '']) assert.ok(!t.includes(' · '), t);
});

test('the drop slide leads with a big drop and its kill count, over a rarer log slot', () => {
  const slot = { itemId: 1, itemName: 'Dragon med helm', denominator: 12_928, source: 'Alchemical Hydra', valueGp: null };
  const bow = { rsn: 'Drenvox', kind: 'loot', itemId: 20997, itemName: 'Twisted bow', denominator: null, valueGp: 1_396_625_499, kc: 89, source: 'Chambers of Xeric', occurredAt: '2026-11-28T08:07:47.796Z' };
  const slide = (y: Partial<YearlyWrapped>) => buildStory(input({ y: yearly(y) }), icons).find((s) => s.id === 'rarest')!;
  const s = slide({ newSlots: 1, slots: [slot], bestDrop: bow });
  assert.deepEqual([s.kicker, s.big, s.line, s.sub, s.popup], ['You got the megarare', '1.4B gp', 'Twisted bow, from Chambers of Xeric at 89 KC', '1 new log slot this year in all.', undefined]);
  assert.equal(slide({ newSlots: 1, slots: [slot] }).big, '1 in 12,928', 'no big drop: the rarest slot, as before');
  assert.equal(slide({ bestDrop: bow }).big, '1.4B gp', 'a drop needs no new slot');
  assert.match(JSON.stringify(buildStory(input({ y: yearly({ newSlots: 1, slots: [slot], bestDrop: bow }) }), icons).at(-1)), /"name":"Twisted bow","detail":"1.4B gp"/);
});

test('the closing card: who stands on it, and the title in their own numbers', () => {
  const pet = { itemId: 5, itemName: 'Moxi', denominator: 3000, source: 'Amoxliatl', valueGp: null };
  const robe = { rsn: 'Drenvox', kind: 'loot', itemId: 21021, itemName: 'Ancestral robe top', denominator: null, valueGp: 93_500_000, kc: 107, source: null, occurredAt: '2026-11-28T08:07:47.796Z' };
  const card = (y: Partial<YearlyWrapped>) => buildStory(input({ y: yearly(y) }), icons).at(-1)!.card!;
  const boss = (key: string) => [{ key, name: "Calvar'ion", kc: 234 }];
  const full = card({ newSlots: 67, slots: [pet], pets: [pet], bestDrop: robe, topBosses: boss('calvarion') });
  assert.equal(full.title.name, 'Log Hunter');
  assert.equal(full.proof, '67 new log slots, and Moxi came along');
  assert.deepEqual(full.cast.map((c) => c.fallback ?? c.src), ['/h/calvarion', '/i/21021', '/i/5'], 'the pet that is also the rarest slot stands there once');
  assert.deepEqual(card({ topBosses: boss('none'), bestDrop: robe }).cast.map((c) => c.fallback), ['/i/21021'], 'no boss picture: the drop takes the middle');
  assert.deepEqual(card({}).cast, []);
});
