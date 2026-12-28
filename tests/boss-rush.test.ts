// Boss Rush (lib/bossRushRules, lib/itemHunt rule 'rush'): the rules as stored, its targets, the
// standings (kills + each listed drop's points + Clan Synergy + staff adjustments - deaths) and
// where a death counts.
//
// Run: TESTS_OK=1 npx tsx --test tests/boss-rush.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_RUSH,
  SYNERGY_WINDOW_MS,
  isGroupTarget,
  isRaidRepeat,
  oneRaidEach,
  raidOfTarget,
  rushFromInput,
  rushRuleLines,
  rushRulesWords,
  rushSynergy,
  rushTargetShort,
  rushTargetsLine,
  rushTotal,
  targetsFromInput,
  rushTakesRaidMode,
  togetherRuns,
  rushInOrder,
  rushHiscoresCheck,
  rushKillProofAt,
  type RushEvent,
} from '@/lib/bossRushRules';
import { type HuntDrop, defaultHuntTitle, huntFromInput, huntPanelLine, isRush, matchHuntReport, rankHunt, rushBossKeys, rushTallyWords, rushTargets, serializeHunt, parseHunt } from '@/lib/itemHunt';
import { itemStillScores, dropScored } from '../src/lib/itemHunt.ts';

const T0 = Date.parse('2026-11-01T00:00:00Z');
const window = { startMs: T0, endMs: T0 + 7 * 86_400_000 };

function rush(extra: Record<string, unknown> = {}, rules: Record<string, unknown> = {}) {
  const r = huntFromInput({
    v: 2,
    rule: 'rush',
    rush: { targets: ['Vorkath', 'Zulrah', 'Tormented Demon', 'Theatre of Blood: Entry Mode'], ...rules },
    items: [
      { id: 22006, name: 'Skeletal visage', sources: ['Vorkath'], points: 10 },
      { id: 12922, name: 'Tanzanite fang', sources: ['Zulrah'], points: 5 },
      { id: 21992, name: 'Vorki', points: 0 },
    ],
    ...extra,
  });
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.config;
}

function drop(rsn: string, itemId: number, at: number, status = 'counted'): HuntDrop {
  return {
    id: at,
    rsnKey: rsn.toLowerCase(),
    itemId,
    itemName: String(itemId),
    quantity: 1,
    source: null,
    kc: null,
    xp: null,
    statSkill: null,
    statBasis: null,
    occurredAt: new Date(at).toISOString(),
    origin: 'plugin',
    status,
    confirmed: false,
    flagReason: null,
    approvedBy: null,
    screenshotUrl: null,
    note: null,
  };
}

test('a rush is stored with its targets, its scoring and the points the host gave each drop', () => {
  const c = rush({ ends: { kind: 'drops', n: 3, by: 'all' }, repeat: 'first' }, { kcPoints: 2, deathPoints: 3, kcSource: 'any', deaths: false, floorZero: false });
  assert.ok(isRush(c));
  assert.deepEqual(rushTargets(c), ['Vorkath', 'Zulrah', 'Tormented Demon', 'Theatre of Blood: Entry Mode']);
  // Only the targets the hiscores keep are kept as keys.
  assert.deepEqual(rushBossKeys(c), ['vorkath', 'zulrah']);
  assert.deepEqual(c.rush, {
    kcPoints: 2, kcSource: 'any', deaths: false, deathPoints: 3, floorZero: false,
    synergy: { on: true, mode: 'flat', points: 1, max: 3 },
    loot: { on: false, mode: 'all', floorGp: 50_000, gpPerPoint: 100_000, reviewGp: 20_000_000 },
    targets: ['Vorkath', 'Zulrah', 'Tormented Demon', 'Theatre of Blood: Entry Mode'],
  });
  // It always runs to its date; a duplicate drop scores once when asked.
  assert.deepEqual(c.ends, { kind: 'date' });
  assert.equal(c.repeat, 'first');
  assert.equal(c.items.find((i) => i.id === 21992)?.points, 0);
  assert.equal(c.items.find((i) => i.id === 21992)?.pet, true);
  assert.deepEqual(parseHunt(serializeHunt(c)), c);
  assert.equal(defaultHuntTitle(c), 'Boss Rush: Vorkath + Zulrah + Tormented Demon + 1 more');
});

test('a rush needs a target; one stored with boss keys reads back as their names', () => {
  assert.equal(huntFromInput({ v: 2, rule: 'rush', rush: { targets: [] } }).ok, false);
  const old = huntFromInput({ v: 2, rule: 'rush', bosses: ['vorkath', 'tombsOfAmascut'], rush: { synergy: { on: true, perMate: 1, max: 3 } } }, { lenient: true });
  assert.ok(old.ok);
  assert.deepEqual(old.ok && old.config.rush?.targets, ['Vorkath', 'Tombs of Amascut']);
  // The synergy it was stored with: per clanmate.
  assert.deepEqual(old.ok && old.config.rush?.synergy, { on: true, mode: 'perMate', points: 1, max: 3 });
  assert.deepEqual(targetsFromInput([' Vorkath ', 'vorkath', '', 7, 'Tormented  Demon']), ['Vorkath', 'Tormented Demon']);
  assert.deepEqual(rushFromInput({}), DEFAULT_RUSH);
});

test('the rules read out plainly', () => {
  assert.equal(rushRulesWords(DEFAULT_RUSH), '1 kill = 1 pt, each death -1, plugin kills only, Clan Synergy +1 pt a kill done together');
  const rows = rushRuleLines({ ...DEFAULT_RUSH, targets: ['Tombs of Amascut', 'Nex'] });
  assert.deepEqual(rows.map((r) => `${r.k} ${r.v}`), ['Kill +1 pt', 'Death -1 pt', 'Together +1 pt', 'Drops listed below', 'Kills plugin only', 'Score never below 0']);
  assert.equal(rows[1].note, 'Puzzles and mechanics count too.');
  const loose = rushRuleLines({ ...DEFAULT_RUSH, deaths: false, floorZero: false, kcSource: 'any', synergy: { on: true, mode: 'perMate', points: 1, max: 3 } });
  assert.deepEqual(loose.map((r) => `${r.k} ${r.v}`), ['Kill +1 pt', 'Death free', 'Together +1 pt a mate', 'Drops listed below', 'Kills all count']);
});

test('raid modes and group targets', () => {
  assert.equal(raidOfTarget('Theatre of Blood: Entry Mode'), 'tob-entry');
  assert.equal(raidOfTarget('tombs of amascut: entry mode'), 'toa-entry');
  assert.equal(raidOfTarget('Tombs of Amascut: Expert Mode'), 'toa');
  assert.equal(raidOfTarget('Vorkath'), null);
  // A rush made before targets were named carries the hiscores' short labels.
  assert.equal(raidOfTarget('ToA: Expert'), 'toa');
  assert.equal(raidOfTarget('CoX: CM'), 'cox');
  assert.equal(raidOfTarget('ToB: HM'), 'tob');
  assert.equal(raidOfTarget('Chambers of Xeric: Challenge Mode'), 'cox');
  assert.ok(isGroupTarget('Theatre of Blood: Entry Mode', null));
  assert.ok(isGroupTarget('Nex', 'nex'));
  assert.ok(!isGroupTarget("Phosani's Nightmare", 'phosanisNightmare'));
  assert.ok(!isGroupTarget('Tormented Demon', null));
});

test('a listed drop counts from its source; anything else does not', () => {
  const c = rush();
  assert.ok(matchHuntReport(c, { kind: 'drop', itemId: 22006, itemName: 'Skeletal visage', source: 'Vorkath', occurredAt: '', dedupKey: 'k' }));
  assert.equal(matchHuntReport(c, { kind: 'drop', itemId: 22006, itemName: 'Skeletal visage', source: 'Zulrah', occurredAt: '', dedupKey: 'k' }), null);
  assert.equal(matchHuntReport(c, { kind: 'drop', itemId: 536, itemName: 'Dragon bones', source: 'Vorkath', occurredAt: '', dedupKey: 'k' }), null);
  assert.equal(matchHuntReport(c, { kind: 'death', source: 'Vorkath', occurredAt: '', dedupKey: 'k' }), null);
});

test('standings: kills + drop points + synergy + staff - deaths, never below 0 unless the host lets it', () => {
  const c = rush();
  const entrants = [
    { rsn: 'Alice', statGain: 999, rush: { kc: 100, deaths: 4, synergy: 2 } },
    { rsn: 'Bob', statGain: 999, rush: { kc: 90, deaths: 0, adjust: 10 } },
    { rsn: 'Cara', statGain: 0, rush: { kc: 1, deaths: 9 } },
  ];
  const drops = [drop('Bob', 22006, T0 + 1000), drop('Alice', 12922, T0 + 2000), drop('Alice', 21992, T0 + 3000), drop('Bob', 12922, T0 + 4000, 'review')];
  const rows = rankHunt(c, entrants, drops, window);
  assert.deepEqual(rows.map((r) => [r.rsn, r.count]), [['Bob', 110], ['Alice', 103], ['Cara', 0]]);
  assert.deepEqual(rows[1].rush, { kc: 100, deaths: 4, bonus: 5, synergy: 2, adjust: 0, total: 103, kcPts: 100, deathPts: 4, drops: 1, floor: 0 });
  assert.equal(huntPanelLine(c, rows[0], null).figure, '110 pts');
  // Drops read as drops with their points beside them, never "+10 drops" (that was points).
  assert.equal(huntPanelLine(c, rows[0], null).sub, '90 kc, 1 drop (+10), +10 by staff');
  assert.equal(huntPanelLine(c, rows[1], null).sub, '100 kc, 1 drop (+5), +2 synergy, 4 deaths');
  // Cara's 9 deaths would take her to -8: the floor keeps her at 0, and the line says so.
  assert.equal(rushTallyWords(rows[2].rush!), '1 kc, 9 deaths');

  const below = rush({}, { floorZero: false });
  assert.equal(rankHunt(below, entrants, [], window).find((r) => r.rsn === 'Cara')?.count, -8);
  const deathless = rush({}, { deaths: false });
  assert.equal(rankHunt(deathless, entrants, [], window).find((r) => r.rsn === 'Alice')?.count, 102);
});

test('duplicates: every drop scores, or only each player\'s first of an item', () => {
  const drops = [drop('Bob', 22006, T0 + 1000), drop('Bob', 22006, T0 + 2000)];
  const e = [{ rsn: 'Bob', statGain: 0, rush: { kc: 0, deaths: 0 } }];
  assert.equal(rankHunt(rush(), e, drops, window)[0].count, 20);
  assert.equal(rankHunt(rush({ repeat: 'first' }), e, drops, window)[0].count, 10);
});

test('a row can count once (a kit) while the others score every time', () => {
  const drops = [drop('Bob', 22006, T0 + 1000), drop('Bob', 22006, T0 + 2000), drop('Bob', 12922, T0 + 3000), drop('Bob', 12922, T0 + 4000)];
  const e = [{ rsn: 'Bob', statGain: 0, rush: { kc: 0, deaths: 0 } }];
  const c = rush({
    items: [
      { id: 22006, name: 'Skeletal visage', sources: ['Vorkath'], points: 10, once: true },
      { id: 12922, name: 'Tanzanite fang', sources: ['Zulrah'], points: 5 },
    ],
  });
  assert.equal(c.items.find((it) => it.id === 22006)?.once, true);
  assert.equal(c.items.find((it) => it.id === 12922)?.once, undefined);
  assert.equal(rankHunt(c, e, drops, window)[0].count, 10 + 5 + 5);
});

test('an Entry Mode chest scores only when that Entry Mode is a target', () => {
  assert.equal(rushTakesRaidMode(['Theatre of Blood'], 'tob', 'entry'), false);
  assert.equal(rushTakesRaidMode(['Theatre of Blood', 'Theatre of Blood: Entry Mode'], 'tob', 'entry'), true);
  assert.equal(rushTakesRaidMode(['Theatre of Blood'], 'tob', 'hard'), true);
  assert.equal(rushTakesRaidMode(['Theatre of Blood'], null, null), true);
  assert.equal(rushTakesRaidMode(['Tombs of Amascut'], 'toa', 'entry'), false);
});

test('a tie on points goes to the one with more kills', () => {
  const rows = rankHunt(rush(), [{ rsn: 'A', statGain: 0, rush: { kc: 10, deaths: 0 } }, { rsn: 'B', statGain: 0, rush: { kc: 0, deaths: 0 } }], [drop('B', 22006, T0 + 1)], window);
  assert.deepEqual(rows.map((r) => r.rsn), ['A', 'B']);
});

test('rush targets as one short line, each once', () => {
  const raids = ['Chambers of Xeric', 'Chambers of Xeric Challenge Mode', 'Theatre of Blood', 'Theatre of Blood: Hard Mode', 'Tombs of Amascut', 'Tombs of Amascut: Expert Mode', 'Theatre of Blood: Entry Mode'];
  assert.equal(rushTargetShort('Chambers of Xeric Challenge Mode'), 'CoX: CM');
  assert.equal(rushTargetShort('Vorkath'), 'Vorkath');
  assert.equal(rushTargetsLine(raids, 200), 'CoX, CoX: CM, ToB, ToB: HM, ToA, ToA: Expert, ToB: Entry');
  assert.equal(rushTargetsLine(raids), 'CoX, CoX: CM, ToB, ToB: HM, ToA and 2 more');
  assert.ok(rushTargetsLine(raids).length <= 44);
  assert.equal(rushTargetsLine(['Chambers of Xeric', 'CoX', 'Vorkath']), 'CoX, Vorkath');
});

test('rushTotal', () => {
  assert.deepEqual(rushTotal({ ...DEFAULT_RUSH, kcPoints: 2, deathPoints: 5 }, 10, 3, 7, 0, 0, undefined, 2), { kc: 10, deaths: 3, bonus: 7, synergy: 0, adjust: 0, total: 12, kcPts: 20, deathPts: 15, drops: 2, floor: 0 });
  // Kills and deaths worth other than 1 show their points: the parts add up to the total.
  assert.equal(rushTallyWords(rushTotal({ ...DEFAULT_RUSH, kcPoints: 2, deathPoints: 5 }, 10, 3, 7, 0, 0, undefined, 2)), '10 kc (+20), 2 drops (+7), 3 deaths (-15)');
  assert.equal(rushTallyWords(rushTotal({ ...DEFAULT_RUSH, deathPoints: 0 }, 4, 2, 0)), '4 kc, 2 deaths (no cost)');
  // The live event's Yakatak: 7 kills, two drops at +3, five deaths at -1 = 8.
  const yak = rushTotal(DEFAULT_RUSH, 7, 5, 6, 0, 0, undefined, 2);
  assert.equal(yak.total, 8);
  assert.equal(rushTallyWords(yak), '7 kc, 2 drops (+6), 5 deaths');
  assert.equal(rushTotal(DEFAULT_RUSH, 10, 0, 0, 6).total, 16);
  assert.equal(rushTotal({ ...DEFAULT_RUSH, synergy: { ...DEFAULT_RUSH.synergy, on: false } }, 10, 0, 0, 6).total, 10);
  assert.equal(rushTotal(DEFAULT_RUSH, 0, 1, 0, 0, 10).total, 9);
});

test('a raid death is the raid’s, whatever monster the plugin named', async () => {
  const { raidOfNpc, raidKeys } = await import('@/lib/raidNpcs');
  const { settleDeathSource } = await import('@/lib/deathSource');
  assert.equal(raidOfNpc('Great Olm'), 'cox');
  assert.equal(raidOfNpc('Great Olm (Left claw)'), 'cox');
  assert.equal(raidOfNpc('Deathly mage'), 'cox');
  assert.equal(raidOfNpc('Verzik Vitur'), 'tob');
  assert.equal(raidOfNpc('Nylocas Hagios'), 'tob');
  assert.equal(raidOfNpc("Tumeken's Warden"), 'toa');
  assert.equal(raidOfNpc('Baboon Brawler'), 'toa');
  assert.equal(raidOfNpc('Vorkath'), null);
  assert.equal(raidOfNpc('Corea'), null);
  // Also outside raids (Kebos, Sophanem): never guessed.
  assert.equal(raidOfNpc('Lizardman shaman'), null);
  assert.equal(raidOfNpc('Scarab swarm'), null);
  assert.deepEqual(raidKeys('toa'), ['tombsOfAmascut', 'tombsOfAmascutExpertMode']);
  assert.deepEqual(raidKeys('nonsense'), []);

  // A lingering scarab: the feed blanks the killer, the raid is still known.
  const scarab: Record<string, unknown> = { kind: 'death', source: 'Agile Scarab', sourceKind: 'npc' };
  settleDeathSource(scarab);
  assert.equal(scarab.source, null);
  assert.equal(scarab.raid, 'toa');
  // A guess from the fight (an acid pool at Olm): not a boss, so the feed drops it; still Chambers.
  const acid: Record<string, unknown> = { kind: 'death', source: 'Great Olm', sourceKind: 'fought' };
  settleDeathSource(acid);
  assert.equal(acid.raid, 'cox');
  // A current plugin says which raid, however the death came (a Warden skull names nobody).
  const skull: Record<string, unknown> = { kind: 'death', source: null, sourceKind: null, raid: 'toa' };
  settleDeathSource(skull);
  assert.equal(skull.raid, 'toa');
  // Entry Mode Tombs is its own tag: only a rush over Entry Mode counts it.
  const entry: Record<string, unknown> = { kind: 'death', source: 'Akkha', sourceKind: 'npc', raid: 'toa-entry' };
  settleDeathSource(entry);
  assert.equal(entry.raid, 'toa-entry');
  const tobEntry: Record<string, unknown> = { kind: 'death', source: null, sourceKind: null, raid: 'tob-entry' };
  settleDeathSource(tobEntry);
  assert.equal(tobEntry.raid, 'tob-entry');
  // Anything else it sends there is dropped.
  // A client that sent where it stood checked the raid state: no tag means no raid, whatever killed it.
  const outside: Record<string, unknown> = { kind: 'death', source: 'Deathly mage', sourceKind: 'npc', regionId: 6192 };
  settleDeathSource(outside);
  assert.equal(outside.raid, undefined);
  const older: Record<string, unknown> = { kind: 'death', source: 'Deathly mage', sourceKind: 'npc' };
  settleDeathSource(older);
  assert.equal(older.raid, 'cox');
  const junk: Record<string, unknown> = { kind: 'death', source: 'Jad', sourceKind: 'npc', raid: 'inferno' };
  settleDeathSource(junk);
  assert.equal(junk.raid, undefined);
  // A player kill is a player kill.
  const pk: Record<string, unknown> = { kind: 'death', source: 'Kephri', sourceKind: 'player' };
  settleDeathSource(pk);
  assert.equal(pk.raid, undefined);
});

test('Clan Synergy: kills of one group target landing together', () => {
  const t = T0;
  const seats = new Map<string, [string, number][]>([
    // A five-man ToA: everyone's kill fact within a few seconds.
    ['a', [['Tombs of Amascut', t], ['General Graardor', t + 600_000]]],
    ['b', [['Tombs of Amascut', t + 3_000], ['general graardor', t + 600_000 + 4_000]]],
    ['c', [['Tombs of Amascut', t + 6_000]]],
    ['d', [['Tombs of Amascut', t + 9_000]]],
    ['e', [['Tombs of Amascut', t + 12_000], ['Tombs of Amascut', t + 3_600_000]]],
    // A ToA finished well after: alone.
    ['f', [['Tombs of Amascut', t + SYNERGY_WINDOW_MS + 1]]],
  ]);
  // Flat (the default): +1 a kill done together, however many joined.
  const flat = rushSynergy(DEFAULT_RUSH, seats);
  assert.equal(flat.get('a'), 2);
  assert.equal(flat.get('c'), 1);
  assert.equal(flat.get('e'), 1);
  assert.equal(flat.get('f'), undefined);
  // Per clanmate, capped: ToA 5 together -> 4 each, capped at 3; Bandos duo -> 1.
  const per = rushSynergy({ synergy: { on: true, mode: 'perMate', points: 1, max: 3 } }, seats);
  assert.equal(per.get('a'), 4);
  assert.equal(per.get('c'), 3);
  assert.equal(rushSynergy({ synergy: { on: false, mode: 'flat', points: 1, max: 3 } }, seats).size, 0);
});

test('kills finished together: same target, within the window, two or more people', () => {
  const runs = togetherRuns(new Map<string, [string, number][]>([
    ['Ann', [['Nex', 1_000], ['Vorkath', 5_000]]],
    ['Bob', [['nex', 6_000]]],
    ['Cy', [['Nex', 900_000]]],
  ]));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].target, 'Nex');
  assert.deepEqual(runs[0].who, ['Ann', 'Bob']);
});

test("a raid's chest after its completion line is the same run: one kill, one Clan Synergy", () => {
  // Two entrants' ToA Expert run as prod saw it: each completion line, then each chest's loot as plain ToA.
  const t = 1795953229519;
  const djole: [string, number][] = [['Tombs of Amascut: Expert Mode', t], ['Tombs of Amascut', t + 23_417]];
  const dead: [string, number][] = [['Tombs of Amascut: Expert Mode', t + 15], ['Tombs of Amascut', t + 36_057]];
  assert.deepEqual(oneRaidEach(djole), [['Tombs of Amascut: Expert Mode', t]]);
  const runs = togetherRuns(new Map([['djole', djole], ['dead', dead]]));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].target, 'Tombs of Amascut: Expert Mode');
  assert.equal(rushSynergy(DEFAULT_RUSH, new Map([['djole', djole], ['dead', dead]])).get('dead'), 1);
  // The next run, and other raids and bosses, are their own kills.
  assert.equal(isRaidRepeat(djole, 'Tombs of Amascut: Expert Mode', t + 30 * 60_000), false);
  assert.equal(isRaidRepeat(djole, 'Chambers of Xeric', t + 60_000), false);
  assert.equal(isRaidRepeat([['Nex', t]], 'Nex', t + 1_000), false);
  assert.equal(isRaidRepeat(djole, 'Tombs of Amascut', t + 60_000), true);
});

test('never below 0, played in order: deaths at 0 cost nothing, the next kill counts', () => {
  const at = (n: number) => T0 + n * 60_000;
  const tenDeaths: RushEvent[] = Array.from({ length: 10 }, (_, i) => ({ at: at(i + 1), pts: -1, kind: 'death' }));
  assert.equal(rushInOrder([...tenDeaths, { at: at(20), pts: 1, kind: 'kill' }]), 1);
  // Points held when the deaths land are taken; a kill at the same moment as a death comes first.
  assert.equal(rushInOrder([{ at: at(0), pts: 5, kind: 'kill' }, ...tenDeaths, { at: at(30), pts: 2, kind: 'kill' }]), 2);
  assert.equal(rushInOrder([{ at: at(1), pts: -1, kind: 'death' }, { at: at(1), pts: 1, kind: 'kill' }]), 0);

  const e = [{ rsn: 'Bob', statGain: 1, rush: { kc: 1, deaths: 10, events: [...tenDeaths, { at: at(20), pts: 1, kind: 'kill' as const }] } }];
  assert.equal(rankHunt(rush(), e, [], window)[0].count, 1);
  // A drop after the deaths counts in full too.
  assert.equal(rankHunt(rush(), [{ rsn: 'Bob', statGain: 0, rush: { kc: 0, deaths: 10, events: tenDeaths } }], [drop('Bob', 22006, at(40))], window)[0].count, 10);
  // Without times (an older caller), the old sum stands.
  assert.equal(rankHunt(rush(), [{ rsn: 'Bob', statGain: 1, rush: { kc: 1, deaths: 10 } }], [], window)[0].count, 0);
});

test('"first player only": the first drop by anyone scores, every later one is 0', () => {
  const c = rush({
    items: [
      { id: 22006, name: 'Skeletal visage', sources: ['Vorkath'], points: 10, first: true },
      { id: 12922, name: 'Tanzanite fang', sources: ['Zulrah'], points: 5 },
    ],
  });
  assert.equal(c.items[0].first, true);
  const e = [{ rsn: 'Ann', statGain: 0, rush: { kc: 0, deaths: 0 } }, { rsn: 'Bob', statGain: 0, rush: { kc: 0, deaths: 0 } }];
  const rows = rankHunt(c, e, [drop('Bob', 22006, T0 + 1000), drop('Ann', 22006, T0 + 2000), drop('Bob', 22006, T0 + 3000), drop('Ann', 12922, T0 + 4000)], window);
  assert.equal(rows.find((r) => r.rsn === 'Bob')?.count, 10);
  assert.equal(rows.find((r) => r.rsn === 'Ann')?.count, 5);
});

test('"plugin only" kills ahead of the hiscores are held, target by target', () => {
  const keyOf = (t: string) => ({ 'Chambers of Xeric': 'chambersOfXeric', Vorkath: 'vorkath' } as Record<string, string>)[t] ?? null;
  const r = rushHiscoresCheck(
    { 'Chambers of Xeric': 5, Vorkath: 3, 'Tormented Demon': 40 },
    keyOf,
    { chambersOfXeric: 100, vorkath: 0 },
    { chambersOfXeric: 103, vorkath: 0 },
  );
  // CoX: 5 reported, 3 on the hiscores -> 3 score, 2 held. Vorkath: not listed -> unverifiable, all held.
  // Tormented Demons: not on the hiscores at all -> as reported (their proof is screenshots).
  assert.equal(r.scored, 3 + 0 + 40);
  assert.equal(r.held, 2 + 3);
  assert.deepEqual(r.rows, [{ target: 'Chambers of Xeric', plugin: 5, hiscores: 3 }, { target: 'Vorkath', plugin: 3, hiscores: 0 }]);
  // No start reading (or no hiscores reading yet): nothing at a hiscores target is assumed.
  assert.equal(rushHiscoresCheck({ 'Chambers of Xeric': 4 }, keyOf, null, { chambersOfXeric: 500 }).held, 4);
  assert.equal(rushHiscoresCheck({ 'Chambers of Xeric': 4 }, keyOf, { chambersOfXeric: 100 }, null).held, 4);
});

test('kill proofs: the 1st kill at a target, then every 25th', () => {
  assert.equal(rushKillProofAt(0, 1), 1);
  assert.equal(rushKillProofAt(1, 2), null);
  assert.equal(rushKillProofAt(24, 25), 25);
  assert.equal(rushKillProofAt(25, 26), null);
  assert.equal(rushKillProofAt(48, 52), 50);
  assert.equal(rushKillProofAt(0, 30), 25);
});

test('kills carried over a switch to plugin only survive a re-read, and junk is dropped', () => {
  const raw = { kcSource: 'plugin', carry: { yakatak: 12, taurak: 5, nobody: 0, bad: 'x', neg: -3 }, carriedAt: '2026-11-29T10:00:00.000Z' };
  const r = rushFromInput(raw, { stored: true });
  assert.deepEqual({ ...r.carry }, { yakatak: 12, taurak: 5 });
  // A post never sets it: only the switch itself does.
  assert.equal(rushFromInput(raw).carry, undefined);
  assert.equal(r.carriedAt, '2026-11-29T10:00:00.000Z');
  assert.equal(rushFromInput({ kcSource: 'plugin' }).carry, undefined);
});

test('carried kills are a plain object, so the settings page can be sent them', () => {
  const r = rushFromInput({ kcSource: 'plugin', carry: { constructor: 3, __proto__x: 1, yakatak: 2 } }, { stored: true });
  // Server Components refuse objects without Object.prototype (the prod crash on 2026-12-02).
  assert.equal(Object.getPrototypeOf(r.carry), Object.prototype);
  assert.equal(Object.hasOwn(r.carry!, 'constructor'), true);
  assert.equal(r.carry!.constructor as unknown, 3);
  const evil = JSON.parse('{"__proto__": 9, "ok": 1}');
  const e = rushFromInput({ kcSource: 'plugin', carry: evil }, { stored: true });
  assert.equal(Object.getPrototypeOf(e.carry), Object.prototype);
  assert.equal(({} as Record<string, unknown>).ok, undefined);
});

test('a once-only row, a first-only row and a plain row: what can still score, and which drops scored', () => {
  const config = { rule: 'rush', repeat: 'every', items: [{ id: 1, name: 'Phalanx', once: true }, { id: 2, name: 'Bow', first: true }, { id: 3, name: 'Dust' }] } as unknown as Parameters<typeof itemStillScores>[0];
  const a1 = { id: 10, itemId: 1, rsnKey: 'dead person' };
  const a2 = { id: 11, itemId: 1, rsnKey: 'dead person' };
  const b1 = { id: 12, itemId: 2, rsnKey: 'irs gov' };
  const d1 = { id: 13, itemId: 3, rsnKey: 'dead person' };
  const d2 = { id: 14, itemId: 3, rsnKey: 'dead person' };
  const counted = [a1, b1, d1, a2, d2];
  assert.equal(itemStillScores(config, 'dead person', 1, counted), false, 'already has the once-only item');
  assert.equal(itemStillScores(config, 'irs gov', 1, counted), true, 'another player still can');
  assert.equal(itemStillScores(config, 'dead person', 2, counted), false, 'first-only item taken by someone');
  assert.equal(itemStillScores(config, 'dead person', 3, counted), true, 'a plain row always scores');
  assert.deepEqual(counted.map((d) => dropScored(config, d, counted)), [true, true, true, false, true]);
});

// ── Loot value ────────────────────────────────────────────────────────────────────────────────

import { ANY_BOSS, DEFAULT_LOOT, lootEvents, lootPoints, lootRuleWords, rushHaulGp, rushRowGp, type RushLoot } from '@/lib/bossRushRules';
import { anyBossTargets, rushLootTarget } from '@/lib/itemHunt';

const PRICES = new Map<number, number>([
  [554, 5], // fire rune
  [22006, 4_000_000], // skeletal visage
  [11286, 9_000_000], // draconic visage
  [536, 2_000], // dragon bones
]);
const price = (id: number) => PRICES.get(id);
const loot = (patch: Partial<RushLoot> = {}): RushLoot => ({ ...DEFAULT_LOOT, on: true, ...patch });

test('loot is off unless the host turns it on, and its numbers are kept in bounds', () => {
  assert.deepEqual(rushFromInput({}).loot, DEFAULT_LOOT);
  assert.equal(DEFAULT_LOOT.on, false);
  const l = rushFromInput({ loot: { on: true, mode: 'floor', floorGp: -5, gpPerPoint: 0 } }).loot;
  assert.deepEqual(l, { on: true, mode: 'floor', floorGp: 1, gpPerPoint: 1, reviewGp: 20_000_000 });
  assert.equal(rushFromInput({ loot: { on: true, mode: 'nonsense' } }).loot.mode, 'all');
});

test('a drop is priced at the rush prices: all of it, only the big stacks, or the client total without items', () => {
  const haul = { gp: 123, items: [[554, 1000], [22006, 1], [536, 2]] as [number, number][] };
  // 5k runes + 4m visage + 4k bones
  assert.equal(rushHaulGp(loot(), haul, price), 4_009_000);
  // Stacks under 50k drop out: only the visage.
  assert.equal(rushHaulGp(loot({ mode: 'floor', floorGp: 50_000 }), haul, price), 4_000_000);
  // An older plugin sends only its total: 'all' takes it, 'floor' cannot see the stacks.
  assert.equal(rushHaulGp(loot(), { gp: 777_000 }, price), 777_000);
  assert.equal(rushHaulGp(loot({ mode: 'floor' }), { gp: 777_000 }, price), 0);
  // An item with no price is worth nothing; uniques never score a whole drop; off scores nothing.
  assert.equal(rushHaulGp(loot(), { gp: 1, items: [[99999, 1]] }, price), 0);
  assert.equal(rushHaulGp(loot({ mode: 'uniques' }), haul, price), 0);
  assert.equal(rushHaulGp({ ...DEFAULT_LOOT }, haul, price), 0);
  // A lie is capped.
  assert.equal(rushHaulGp(loot(), { gp: 1e15 }, price), 2_000_000_000);
  assert.equal(rushRowGp(1_000_000_000, undefined, 1e9), 2_000_000_000, 'a host figure is capped too');
});

test('a unique row is its own gp when the host set one, else its price', () => {
  assert.equal(rushRowGp(undefined, 4_000_000, 1), 4_000_000);
  assert.equal(rushRowGp(25_000_000, undefined, 1), 25_000_000);
  assert.equal(rushRowGp(0, 4_000_000, 1), 0);
  assert.equal(rushRowGp(undefined, undefined, 1), 0);
});

test('loot points are whole points on the running total, so small drops add up', () => {
  const l = { gpPerPoint: 100_000 };
  assert.equal(lootPoints(l, 99_999), 0);
  assert.equal(lootPoints(l, 250_000), 2);
  const ev = lootEvents(l, [[T0 + 2, 60_000], [T0 + 1, 60_000], [T0 + 3, 90_000]]);
  assert.deepEqual(ev, [{ at: T0 + 2, pts: 1, kind: 'loot' }, { at: T0 + 3, pts: 1, kind: 'loot' }]);
  assert.equal(ev.reduce((n, e) => n + e.pts, 0), lootPoints(l, 210_000));
});

test('loot adds to the rush score beside kills and deaths, and says so', () => {
  const rules = { ...DEFAULT_RUSH, loot: loot({ gpPerPoint: 1_000_000 }) };
  const t = rushTotal(rules, 10, 2, 0, 0, 0, undefined, 0, 12_500_000);
  assert.equal(t.lootPts, 12);
  assert.equal(t.total, 10 + 12 - 2);
  assert.equal(rushTallyWords(t), '10 kc, 12.5m loot (+12), 2 deaths');
  assert.equal(rushTotal(DEFAULT_RUSH, 10, 0, 0, 0, 0, undefined, 0, 12_500_000).total, 10, 'off: loot is ignored');
  assert.equal(lootRuleWords(loot({ mode: 'floor', floorGp: 50_000 })), '1 pt per 100k of loot (stacks of 50k or more)');
  assert.ok(rushRulesWords(rules).includes('1 pt per 1m of loot'));
  assert.ok(rushRuleLines(rules).some((r) => r.k === 'Loot'));
});

test('standings: a pure loot race ranks by gp, uniques at their price or the host figure', () => {
  const c = rush({}, { kcPoints: 0, deathPoints: 0, loot: { on: true, mode: 'all', gpPerPoint: 1_000_000 } });
  const rows = rankHunt(
    c,
    [
      { rsn: 'Alice', statGain: null, rush: { kc: 50, deaths: 0, events: [], loot: [[T0 + 1, 30_000_000]] } },
      { rsn: 'Bob', statGain: null, rush: { kc: 90, deaths: 0, events: [], loot: [[T0 + 1, 10_000_000], [T0 + 2, 25_000_000]] } },
    ],
    [],
    window,
  );
  assert.deepEqual(rows.map((r) => [r.rsn, r.count]), [['Bob', 35], ['Alice', 30]]);

  const u = rush({}, { kcPoints: 0, deathPoints: 0, loot: { on: true, mode: 'uniques', gpPerPoint: 1_000_000 } });
  u.items = u.items.map((it) => (it.id === 21992 ? { ...it, gp: 50_000_000 } : it));
  const prices = new Map([[22006, 4_000_000], [12922, 2_000_000]]);
  const ranked = rankHunt(
    u,
    [
      { rsn: 'Alice', statGain: null, rush: { kc: 0, deaths: 0, events: [], prices } },
      { rsn: 'Bob', statGain: null, rush: { kc: 0, deaths: 0, events: [], prices } },
    ],
    [drop('Alice', 22006, T0 + 1), drop('Alice', 12922, T0 + 2), drop('Bob', 21992, T0 + 3)],
    window,
  );
  // Bob's pet at the host's 50m beats Alice's visage + fang at 6m (plus the rows' own points: 10 + 5).
  assert.deepEqual(ranked.map((r) => [r.rsn, r.count]), [['Bob', 50], ['Alice', 6 + 15]]);
});

test('"Any boss" stands alone, covers the fighting bosses and raids, and takes no unique-only loot', () => {
  const r = huntFromInput({ v: 2, rule: 'rush', rush: { targets: ['Vorkath', ANY_BOSS], loot: { on: true, mode: 'all' } }, items: [] });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.config.rush?.targets, [ANY_BOSS]);
  const all = rushTargets(r.config);
  assert.ok(all.includes('Vorkath') && all.includes('Chambers of Xeric') && all.includes('Tombs of Amascut: Expert Mode'));
  assert.ok(!all.includes('Wintertodt') && !all.includes('Tempoross') && !all.includes('Theatre of Blood: Entry Mode'));
  assert.equal(all, anyBossTargets());
  assert.ok(rushBossKeys(r.config).includes('vorkath'));
  const bad = huntFromInput({ v: 2, rule: 'rush', rush: { targets: [ANY_BOSS], loot: { on: true, mode: 'uniques' } }, items: [] });
  assert.equal(bad.ok, false);
});

test('a drop is matched to the target it came from; a raid chest to any picked mode of that raid', () => {
  const c = rush();
  assert.equal(rushLootTarget(c, 'Vorkath'), 'Vorkath');
  assert.equal(rushLootTarget(c, 'vorkath'), 'Vorkath');
  assert.equal(rushLootTarget(c, 'Goblin'), null);
  assert.equal(rushLootTarget(c, null), null);
  // Only Entry ToB picked: the chest (named after the raid) goes to it.
  assert.equal(rushLootTarget(c, 'Theatre of Blood'), 'Theatre of Blood: Entry Mode');
  const cm = rush({}, { targets: ['Chambers of Xeric Challenge Mode'] });
  assert.equal(rushLootTarget(cm, 'Chambers of Xeric'), 'Chambers of Xeric Challenge Mode');
  const any = huntFromInput({ v: 2, rule: 'rush', rush: { targets: [ANY_BOSS] }, items: [] });
  assert.ok(any.ok);
  if (any.ok) {
    assert.equal(rushLootTarget(any.config, 'Zulrah'), 'Zulrah');
    assert.equal(rushLootTarget(any.config, 'Tombs of Amascut'), 'Tombs of Amascut');
    assert.equal(rushLootTarget(any.config, 'Wintertodt'), null);
  }
});

test('a rush says only what it scores', async () => {
  const { huntRuleWords, huntFromInput } = await import('../src/lib/itemHunt.ts');
  const { DEFAULT_HUNT, huntPayload } = await import('../src/lib/huntForm.ts');
  const { RUSH_KINDS, rushKindOf } = await import('../src/lib/bossRushRules.ts');
  const said = RUSH_KINDS.map((k) => {
    const rush = { ...DEFAULT_HUNT.rush, targets: ['Zulrah'], ...k.rules };
    assert.equal(rushKindOf(rush), k.key);
    const made = huntFromInput(huntPayload({ ...DEFAULT_HUNT, rule: 'rush', rush }));
    assert.ok(made.ok, k.key);
    return huntRuleWords(made.config);
  });
  assert.deepEqual(said, ['kills - deaths', 'most kills', 'most loot']);
});
