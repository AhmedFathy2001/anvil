// Pure tests for the notify settings that moved off the plugin: prefs resolution (lib/notifyPrefs) and
// the drop judge that replaced the plugin's maybeNotifyRareDrop (lib/notifyDrops). No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTIFY_DEFAULTS,
  NO_CLAN_DROPS,
  diaryTierPasses,
  dropGates,
  normalizeNotifyPrefs,
  parseNotifyPrefs,
  pluginMe,
  prefsFromRuneLite,
  storedCaTier,
  tierGates,
} from '../src/lib/notifyPrefs';
import { DEFAULT_ALWAYS_NOTIFY } from '../src/lib/alwaysNotify';
import { deservesSpoonLine, dropRarity, enrichNotable, freshSiteKc, isGuaranteed, isTrollDrop, judgeDrop, judgeDropFor, rareTable, type JudgeContext } from '../src/lib/notifyDrops';

const ALL_ON = {
  rareDrops: true, deaths: true, combatAchievements: true, pvpKills: true, pets: true,
  levels: true, quests: true, diaries: true, collectionLog: true,
};
const noNames = () => undefined;
const ctx = (over: Partial<JudgeContext> = {}): JudgeContext => ({
  prefs: NOTIFY_DEFAULTS, clan: NO_CLAN_DROPS, mode: null, guaranteed: {}, nameOf: noNames, ...over,
});

test('defaults are the plugin config defaults; junk normalises back to them', () => {
  assert.deepEqual(normalizeNotifyPrefs(null), NOTIFY_DEFAULTS);
  assert.deepEqual(parseNotifyPrefs('{not json'), NOTIFY_DEFAULTS);
  const p = normalizeNotifyPrefs({ dropMin: -5, ca: 'NOPE', quests: 'OFF', deathMsg: '  ', drops: 'false' });
  assert.equal(p.dropMin, 0);
  assert.equal(p.ca, null); // junk reads as never chosen: the clan's default applies
  assert.equal(p.quests, 'OFF');
  assert.equal(p.deathMsg, '{name} just died!');
  assert.equal(p.drops, false);
});

test('RuneLite upload maps the old keys, including the 1/5000 → 1/10000 bump', () => {
  const p = prefsFromRuneLite({
    notifyRareDrops: 'false', rareDropMinValue: '2000000', rareDropMinRarity: '5000', notifyPvpKills: 'true',
    caMinTaskTier: 'ELITE', questAnnounce: 'ALL', deathMessage: 'rip {name}',
  });
  assert.equal(p.drops, false);
  assert.equal(p.dropMin, 2_000_000);
  assert.equal(p.rarity, null); // never migrated: the old shipped default, so it inherits
  assert.equal(p.pvp, true);
  assert.equal(p.ca, 'ELITE');
  assert.equal(p.quests, 'ALL');
  assert.equal(p.deathMsg, 'rip {name}');
  assert.equal(p.clog, true); // missing keys keep the default
  assert.equal(prefsFromRuneLite({ rareDropMinRarity: '5000', configDefaultsVersion: '1' }).rarity, 5000);
});

test('tiers: the person’s own choice, else the clan’s default, else Anvil’s', () => {
  const clan = { ...NO_CLAN_DROPS, ca: 'HARD' as const, quests: 'ALL' as const, diaryTier: 'HARD' as const };
  assert.deepEqual(tierGates(NOTIFY_DEFAULTS), { ca: 'MASTER', quests: 'MASTER', diaryTier: 'EASY' });
  assert.deepEqual(tierGates(NOTIFY_DEFAULTS, clan), { ca: 'HARD', quests: 'ALL', diaryTier: 'HARD' });
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, ca: 'OFF' }, clan).ca, 'OFF', 'a member can still switch theirs off');
  // A tier the clan set is a floor: stricter is the member's call, looser is not.
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, ca: 'ELITE' }, clan).ca, 'ELITE');
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, ca: 'EASY' }, clan).ca, 'HARD');
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, quests: 'OFF' }, clan).quests, 'OFF');
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, diaryTier: 'EASY' }, clan).diaryTier, 'HARD');
  // A clan that set nothing leaves its members free, as before.
  assert.equal(tierGates({ ...NOTIFY_DEFAULTS, ca: 'EASY' }).ca, 'EASY');
  // What the plugin is told follows the clan when the person chose nothing.
  const me = pluginMe(NOTIFY_DEFAULTS, ALL_ON, clan, null);
  assert.deepEqual(me.ca, ['HARD', 'ELITE', 'MASTER', 'GRANDMASTER']);
  assert.deepEqual(me.quests, ['*']);
  assert.deepEqual(pluginMe(NOTIFY_DEFAULTS, ALL_ON, NO_CLAN_DROPS, null).ca, ['MASTER', 'GRANDMASTER']);
  // Diaries: at or above the tier in force; a tier the site doesn't know still posts.
  assert.deepEqual(['Easy', 'Hard', 'Elite', 'Odd'].map((t) => diaryTierPasses(t, 'HARD')), [false, true, true, true]);
  // The old plugin's Master was never a choice; anything else was.
  assert.equal(prefsFromRuneLite({ caMinTaskTier: 'MASTER', questAnnounce: 'MASTER' }).ca, null);
  assert.equal(storedCaTier('elite'), 'ELITE');
  assert.equal(storedCaTier('nope'), null);
});

test('me: person AND clan channel, floors enforced, tiers expanded', () => {
  const me = pluginMe({ ...NOTIFY_DEFAULTS, dropMin: 10, rarity: 200, ca: 'ELITE', quests: 'ALL' }, { ...ALL_ON, deaths: false }, NO_CLAN_DROPS, null);
  assert.equal(me.dropMin, 1_000_000); // never below 1m
  assert.equal(me.floor, 1000); // never looser than 1/1000
  assert.equal(me.deaths, false); // the clan switched deaths off
  assert.equal(me.pets, true); // pets ride the person's switch only
  assert.deepEqual(me.ca, ['ELITE', 'MASTER', 'GRANDMASTER']);
  assert.deepEqual(me.quests, ['*']);
  assert.deepEqual(pluginMe({ ...NOTIFY_DEFAULTS, quests: 'EXPERIENCED' }, ALL_ON, NO_CLAN_DROPS, null).quests, ['EXPERIENCED', 'MASTER', 'GRANDMASTER']);
  assert.deepEqual(pluginMe({ ...NOTIFY_DEFAULTS, ca: 'OFF' }, ALL_ON, NO_CLAN_DROPS, null).ca, []);
  assert.deepEqual(pluginMe(NOTIFY_DEFAULTS, { ...ALL_ON, combatAchievements: false }, NO_CLAN_DROPS, null).ca, []);
  assert.equal(pluginMe(NOTIFY_DEFAULTS, null, NO_CLAN_DROPS, null).drops, false);
});

test('rarity floor: the clan can tighten, never loosen, and off stays off', () => {
  const hard = (n: number) => ({ ...NO_CLAN_DROPS, hardFloor: n });
  assert.equal(dropGates({ ...NOTIFY_DEFAULTS, rarity: 2000 }, hard(50_000)).rarity, 50_000);
  assert.equal(dropGates({ ...NOTIFY_DEFAULTS, rarity: 20_000 }, hard(5_000)).rarity, 20_000);
  assert.equal(dropGates({ ...NOTIFY_DEFAULTS, rarity: 0 }, hard(5_000)).rarity, 0);
  // A mode's own looser thresholds open the gate further.
  const me = pluginMe(NOTIFY_DEFAULTS, ALL_ON, NO_CLAN_DROPS, { dropMinValue: 500_000, dropRarityFloor: 500 });
  assert.equal(me.dropMin, 500_000);
  assert.equal(me.floor, 500);
});

test('value gate: a valuable drop posts alone with its spoon line; a cheap one does not post', () => {
  const big = judgeDrop({ source: 'Goblin', sourceKind: 'npc', items: [{ id: 1, name: 'Shiny', qty: 1, value: 60_000_000 }] }, ctx());
  assert.ok(big);
  assert.equal((big.items as unknown[]).length, 1);
  assert.equal(big.spoon, true);
  assert.equal(big.dropRate, null);
  assert.equal(judgeDrop({ source: 'Goblin', sourceKind: 'npc', items: [{ id: 1, name: 'Bones', qty: 1, value: 100 }] }, ctx()), null);
  // Drops off entirely.
  assert.equal(judgeDrop({ items: [{ id: 1, name: 'Shiny', qty: 1, value: 60_000_000 }] }, ctx({ prefs: { ...NOTIFY_DEFAULTS, drops: false } })), null);
});

test('rarity: a 1/4000 pet-tier roll clears 1/1000; one of two rolls at 1/1024 (~1/512) does not; both rolls do', () => {
  const prefs = { ...NOTIFY_DEFAULTS, rarity: 1000, dropMin: 0 };
  const jar = { id: 12921, name: 'Pet snakeling', qty: 1, value: 0 };
  const rate = dropRarity('npc', 'Zulrah', jar, noNames);
  assert.equal(rate, 1 / 4000);
  const post = judgeDrop({ source: 'Zulrah', sourceKind: 'npc', kc: 3000, items: [jar] }, ctx({ prefs }));
  assert.ok(post);
  assert.equal(post.dropRate, rate);
  assert.equal(post.troll, true); // a rare roll worth nothing
  // At the default 1/10000 it no longer qualifies on rarity.
  assert.equal(judgeDrop({ source: 'Zulrah', sourceKind: 'npc', items: [jar] }, ctx({ prefs: { ...prefs, rarity: 10_000 } })), null);
  const fang = { id: 12922, name: 'Tanzanite fang', qty: 1, value: 0 };
  assert.equal(judgeDrop({ source: 'Zulrah', sourceKind: 'npc', items: [fang] }, ctx({ prefs })), null);
  assert.ok(judgeDrop({ source: 'zulrah', sourceKind: 'npc', items: [{ ...fang, qty: 2 }] }, ctx({ prefs })));
  // Rarity never applies to a source kind without a table.
  assert.equal(dropRarity('event', 'Zulrah', jar, noNames), null);
});

test('several qualifying items make one combined post; the haul total decides the spoon line', () => {
  const post = judgeDrop(
    { source: 'X', sourceKind: 'npc', note: 'roll', items: [{ id: 1, name: 'A', qty: 1, value: 30_000_000 }, { id: 2, name: 'B', qty: 1, value: 25_000_000 }] },
    ctx(),
  );
  assert.ok(post);
  assert.equal((post.items as unknown[]).length, 2);
  assert.equal(post.spoon, true);
  assert.equal(post.note, undefined); // the vestige line rides single posts only, as before
});

test('a mode with its own bars uses its own both/either switch, not the main game’s', () => {
  // One fang of Zulrah's two rolls: about 1 in 512, on the tables, and not rare enough for 1 in 1,000.
  const pricey = { source: 'Zulrah', sourceKind: 'npc', items: [{ id: 12922, name: 'Tanzanite fang', qty: 1, value: 15_000_000 }] };
  const main = { clan: { ...NO_CLAN_DROPS, mode: 'and' as const } };
  // Main game asks for both: a 15m drop that isn't rare enough does not post there…
  assert.equal(judgeDrop(pricey, ctx(main)), null);
  // …but on a mode world whose clan takes either bar, it does, marked as the mode's doing.
  const either = judgeDrop(pricey, ctx({ ...main, mode: { dropMinValue: 1_000_000, dropRarityFloor: 1_000 } }));
  assert.equal(either?.modeOnly, true);
  // A mode that asks for both too still declines it.
  assert.equal(judgeDrop(pricey, ctx({ ...main, mode: { dropMinValue: 1_000_000, dropRarityFloor: 1_000, dropBoth: true } })), null);
});

test('both bars: a drop with no rate on record (a raid chest) posts on its value alone', () => {
  const purple = { source: 'Chambers of Xeric', sourceKind: 'event', items: [{ id: 1, name: 'Twisted bow', qty: 1, value: 1_500_000_000 }] };
  const both = ctx({ clan: { ...NO_CLAN_DROPS, mode: 'and' as const } });
  assert.ok(judgeDrop(purple, both));
  assert.equal(judgeDrop({ ...purple, items: [{ id: 2, name: 'Rune', qty: 1, value: 50_000 }] }, both), null);
});

test('a clan default may be looser than Anvil’s minimums; a guest clan still gets nothing looser', () => {
  const loose = { ...NO_CLAN_DROPS, rarity: 128 };
  assert.equal(dropGates(NOTIFY_DEFAULTS, loose).rarity, 128);
  // A member's own number can go as loose as the clan's, not past it.
  assert.equal(dropGates({ ...NOTIFY_DEFAULTS, rarity: 5 }, loose).rarity, 128);
  const fang = { source: 'Zulrah', sourceKind: 'npc', items: [{ id: 12922, name: 'Tanzanite fang', qty: 1, value: 0 }] };
  const v = judgeDropFor(fang, ctx({ clan: loose }), []);
  assert.deepEqual([v?.clan, v?.shared], [true, false]);
  assert.equal(judgeDropFor(fang, ctx(), []), null);
});

test('loot keys: one post for the lot, gated only by the total', () => {
  const items = [{ id: 1, name: 'Coins', qty: 1, value: 600_000 }, { id: 2, name: 'Rune', qty: 1, value: 500_000 }];
  assert.ok(judgeDrop({ key: true, source: 'Loot key', items }, ctx()));
  assert.equal(judgeDrop({ key: true, source: 'Loot key', items }, ctx({ prefs: { ...NOTIFY_DEFAULTS, keyMin: 2_000_000 } })), null);
  assert.equal(judgeDrop({ key: true, source: 'Loot key', items }, ctx({ prefs: { ...NOTIFY_DEFAULTS, keyMin: 0 } })), null);
});

test('guaranteed drops get no spoon or troll line; modeOnly marks a post only a mode let through', () => {
  const item = { id: 1, name: 'Ancient blood ornament kit', qty: 1, value: 60_000_000 };
  const post = judgeDrop({ source: 'Duke Sucellus', sourceKind: 'npc', items: [item] }, ctx({ guaranteed: { 'ancient blood ornament kit': ['duke sucellus'] } }));
  assert.ok(post);
  assert.equal(post.guaranteed, true);
  assert.equal(post.spoon, false);
  const modeOnly = judgeDrop(
    { source: 'X', sourceKind: 'npc', items: [{ id: 1, name: 'A', qty: 1, value: 500_000 }] },
    ctx({ mode: { dropMinValue: 400_000, dropRarityFloor: null } }),
  );
  assert.equal(modeOnly?.modeOnly, true);
  assert.equal(judgeDrop({ source: 'X', sourceKind: 'npc', items: [{ id: 1, name: 'A', qty: 1, value: 500_000 }] }, ctx()), null);
});

test('lucky-drop rules match the plugin DropLuck', () => {
  assert.equal(isTrollDrop(1 / 10_000, 35_000, 10_000), true);
  assert.equal(isTrollDrop(1 / 10_000, 5_000_000, 10_000), false);
  assert.equal(isTrollDrop(1 / 2_000, 5_000, 10_000), false);
  assert.equal(deservesSpoonLine('Infernal cape', 0, 1, 1), false);
  assert.equal(deservesSpoonLine('Twisted bow', 1_000_000_000, 1 / 512, 1500), true);
  assert.equal(deservesSpoonLine('Dragon spear', 35_000, 1 / 512, 20), true);
  assert.equal(deservesSpoonLine('Dragon spear', 35_000, 1 / 512, 1500), false);
  assert.equal(isGuaranteed({ kit: ['*'] }, 'Kit', null), true);
  assert.equal(isGuaranteed({ kit: ['duke'] }, 'Kit', 'Other'), false);
});

test('the rare screenshot gate lists every item judgeDrop could pass at that floor', () => {
  const t = rareTable(1000, new Map(), noNames);
  assert.ok(t.zulrah.includes(12921));
  assert.ok(t.zulrah.includes(267)); // 1/124.5 a roll, but both rolls at once is ~1/15500
  assert.ok(!t.zulrah.includes(23083)); // 1/50, one roll: never rare
  assert.deepEqual(rareTable(0, new Map(), noNames), {});
  // Variant ids sharing a listed item's name ride along.
  const named = rareTable(1000, new Map([['pet snakeling', [12921, 99999]]]), (id) => (id === 12921 ? 'Pet snakeling' : undefined));
  assert.ok(named.zulrah.includes(99999));
});

test('notable items post past every gate; earned and guaranteed ones get no spoon line', () => {
  const cape = judgeDrop({ source: null, items: [{ id: -1, name: 'Infernal cape', qty: 1, value: 0 }], notable: 'unlock' }, ctx());
  assert.equal(cape?.notable, 'unlock');
  assert.equal(cape?.earned, true);
  assert.equal(cape?.spoon, false);
  const shard = judgeDrop({ source: 'Vardorvis', sourceKind: 'npc', items: [{ id: 5, name: 'Blood shard', qty: 1, value: 0 }], notable: 'loot' }, ctx());
  assert.equal(shard?.spoon, true);
  assert.equal(judgeDrop({ items: [{ id: 5, name: 'Blood shard', qty: 1, value: 0 }], notable: 'loot' }, ctx({ prefs: { ...NOTIFY_DEFAULTS, drops: false } })), null);
});

test('a notable unlock gets its one source, the rate and the site kill count', () => {
  const unlock = { rsn: 'Zezima', notable: 'unlock', spoon: true, source: null, kc: null, items: [{ id: 28281, name: 'Magus vestige', qty: 1, value: 0 }] };
  const asked: string[] = [];
  const out = enrichNotable(unlock, { nameOf: noNames, siteKc: (key) => (asked.push(key), 150) });
  assert.equal(out.source, 'Duke Sucellus');
  assert.equal(out.sourceKind, 'npc');
  assert.ok(Math.abs((out.dropRate as number) - 1 / 720) < 1e-12);
  assert.equal(out.rateRolls, 3); // the vestige lands on the third hidden roll
  assert.equal(out.kc, 150);
  assert.equal(out.kcAbout, true);
  assert.deepEqual(asked, ['dukeSucellus']);
  // Named only (no id on the unlock line): the name index finds the item.
  const byName = enrichNotable({ ...unlock, items: [{ id: -1, name: 'Magus vestige', qty: 1, value: 0 }] }, {
    nameOf: (id) => (id === 28281 ? 'Magus vestige' : undefined),
    idsOf: (name) => (name === 'magus vestige' ? [28281] : undefined),
  });
  assert.equal(byName.source, 'Duke Sucellus');
  assert.ok((byName.dropRate as number) > 0);
  assert.equal(byName.kc, null); // no site reading offered: nothing invented
  assert.equal(byName.kcAbout, undefined);
});

test('an awakened DT2 kill gets the awakened rate and its own count; an ordinary kill keeps the ordinary rate', () => {
  const vestige = { id: 28281, name: 'Magus vestige', qty: 1 };
  const virtus = { id: 26241, name: 'Virtus mask', qty: 1 };
  assert.ok(Math.abs((dropRarity('npc', 'Duke Sucellus', vestige, noNames) as number) - 1 / 720) < 1e-12);
  assert.ok(Math.abs((dropRarity('npc', 'Duke Sucellus (awakened)', vestige, noNames) as number) - 1 / 240) < 1e-12);
  assert.ok(Math.abs((dropRarity('npc', 'Duke Sucellus', virtus, noNames) as number) - 1 / 2160) < 1e-12);
  assert.ok(Math.abs((dropRarity('npc', 'Leviathan (awakened)', virtus, noNames) as number) - 1 / 768) < 1e-12);

  const asked: string[] = [];
  const loot = { notable: 'loot', source: 'Duke Sucellus (awakened)', sourceKind: 'npc', kc: 12, items: [{ ...vestige, value: 0 }] };
  const out = enrichNotable(loot, { nameOf: noNames, siteKc: (key) => (asked.push(key), 900) });
  assert.ok(Math.abs((out.dropRate as number) - 1 / 240) < 1e-12);
  assert.equal(out.rateRolls, 3); // same vestige cadence as the ordinary fight
  assert.equal(out.kc, 12); // the awakened count the plugin sent, never the ordinary boss's
  // No count sent: the hiscores carry no awakened row, so nothing is borrowed from the ordinary boss.
  const bare = enrichNotable({ ...loot, kc: null }, { nameOf: noNames, siteKc: (key) => (asked.push(key), 900) });
  assert.equal(bare.kc, null);
  assert.deepEqual(asked, []);
});

test('a notable unlock with several sources, or none, stays as it was', () => {
  // Abyssal whip: several monsters drop it.
  const whip = { notable: 'unlock', items: [{ id: 4151, name: 'Abyssal whip', qty: 1, value: 0 }] };
  assert.deepEqual(enrichNotable(whip, { nameOf: noNames, siteKc: () => 99 }), whip);
  const cape = { notable: 'unlock', earned: true, items: [{ id: 21295, name: 'Infernal cape', qty: 1, value: 0 }] };
  assert.deepEqual(enrichNotable(cape, { nameOf: noNames, siteKc: () => 99 }), cape);
  // Not a notable post at all: untouched.
  const plain = { source: 'Duke Sucellus', sourceKind: 'npc', items: [{ id: 28281, name: 'Magus vestige', qty: 1, value: 0 }] };
  assert.equal(enrichNotable(plain, { nameOf: noNames, siteKc: () => 99 }), plain);
});

test('a notable loot drop gets its rate; what the plugin sent is kept', () => {
  const loot = { notable: 'loot', source: 'Duke Sucellus', sourceKind: 'npc', kc: 40, items: [{ id: 28321, name: 'Eye of the duke', qty: 1, value: 0 }] };
  const out = enrichNotable(loot, { nameOf: noNames, siteKc: () => 999 });
  assert.ok(Math.abs((out.dropRate as number) - 1 / 720) < 1e-12);
  assert.equal(out.rateRolls, undefined); // an ordinary roll
  assert.equal(out.kc, 40);
  assert.equal(out.kcAbout, undefined);
  assert.equal(enrichNotable({ ...loot, dropRate: 0.5 }, { nameOf: noNames }).dropRate, 0.5);
  // Guaranteed: no rate is looked up. A raid is two hiscores rows: no site count.
  assert.equal(enrichNotable({ ...loot, guaranteed: true }, { nameOf: noNames }).dropRate, undefined);
  const raid = enrichNotable({ notable: 'loot', source: 'Theatre of Blood', sourceKind: 'event', items: [{ id: 25746, name: 'Sanguine dust', qty: 1, value: 0 }] }, { nameOf: noNames, siteKc: () => 412 });
  assert.equal(raid.kc, undefined);
  assert.equal(raid.dropRate, undefined);
});

test('the site kill count is used only when read within the last 24 hours', () => {
  const now = Date.parse('2026-11-17T12:00:00Z');
  // Both stored formats (lib/dbTime).
  assert.equal(freshSiteKc({ hiscores: 140, polledAt: '2026-11-17 02:00:00', live: null, liveAt: null }, now), 140);
  assert.equal(freshSiteKc({ hiscores: 140, polledAt: '2026-11-15T02:00:00.000Z', live: 150, liveAt: '2026-11-17T11:59:00.000Z' }, now), 150);
  // Stale: the hiscores read and the live push are both over a day old.
  assert.equal(freshSiteKc({ hiscores: 140, polledAt: '2026-11-16 11:00:00', live: 150, liveAt: '2026-11-15T09:00:00.000Z' }, now), null);
  assert.equal(freshSiteKc({ hiscores: 140, polledAt: null, live: 150, liveAt: null }, now), null);
  assert.equal(freshSiteKc({ hiscores: 0, polledAt: '2026-11-17 02:00:00', live: null, liveAt: null }, now), null);
});

test('screenshot privacy: PMs hidden by default, old rows and junk keys get the defaults', () => {
  assert.deepEqual(NOTIFY_DEFAULTS.hide, { pm: true, public: false, clanOthers: false, clanSelf: false, channel: false, group: false });
  // A row stored before the setting existed.
  assert.deepEqual(parseNotifyPrefs(JSON.stringify({ drops: false })).hide, NOTIFY_DEFAULTS.hide);
  const p = normalizeNotifyPrefs({ hide: { pm: false, clanSelf: 'true', group: 7, bogus: true } });
  assert.deepEqual(p.hide, { pm: false, public: false, clanOthers: false, clanSelf: true, channel: false, group: false });
  assert.equal('bogus' in p.hide, false);
  assert.deepEqual(normalizeNotifyPrefs({ hide: 'all' }).hide, NOTIFY_DEFAULTS.hide);
});

test('pluginMe sends screenshot privacy whatever the clan switches', () => {
  const prefs = normalizeNotifyPrefs({ hide: { public: true, channel: true } });
  const me = pluginMe(prefs, null, NO_CLAN_DROPS, null);
  assert.deepEqual(me.hide, { pm: true, public: true, clanOthers: false, clanSelf: false, channel: true, group: false });
  assert.notEqual(me.hide, prefs.hide);
  assert.deepEqual(pluginMe(NOTIFY_DEFAULTS, ALL_ON, NO_CLAN_DROPS, null).hide, NOTIFY_DEFAULTS.hide);
});

test('a personal drop webhook keeps drops on when the clan has no drop channel', () => {
  const hook = { id: 1, minValue: 1_000_000, minRarity: null, mode: null };
  const noClanDrops = { ...ALL_ON, rareDrops: false };
  assert.equal(pluginMe(NOTIFY_DEFAULTS, noClanDrops, NO_CLAN_DROPS, null).drops, false);
  const me = pluginMe(NOTIFY_DEFAULTS, noClanDrops, NO_CLAN_DROPS, null, [hook]);
  assert.equal(me.drops, true);
  assert.equal(me.dropMin, 1_000_000);
  // The person's own switch still wins.
  assert.equal(pluginMe({ ...NOTIFY_DEFAULTS, drops: false }, noClanDrops, NO_CLAN_DROPS, null, [hook]).drops, false);
});

test("a repeat Dizana's quiver (uncharged) from the Colosseum chest posts to a clan on the default list, main game and Hardcore Worlds", () => {
  const clanAlways = new Set(DEFAULT_ALWAYS_NOTIFY.map((n) => n.toLowerCase()));
  const quiver = {
    source: 'Fortis Colosseum', sourceKind: 'event',
    items: [{ id: 28947, name: "Dizana's quiver (uncharged)", qty: 1, value: 0 }], notable: 'loot' as const,
  };
  const hcw = { dropMinValue: 5_000_000, dropRarityFloor: 2000, dropBoth: true };
  for (const mode of [null, hcw]) {
    const v = judgeDropFor(quiver, ctx({ mode, clanAlways }), []);
    assert.ok(v, `posts (${mode ? 'HCW' : 'main'})`);
    assert.equal(v.clan, true, `clan channels take it (${mode ? 'HCW' : 'main'})`);
    assert.equal(v.facts.notable, 'loot');
  }
  // An item only on the person's own list still stays off the clan's channels.
  const own = judgeDropFor({ ...quiver, items: [{ id: 1, name: 'Bronze dagger', qty: 1, value: 1 }] }, ctx({ clanAlways }), []);
  assert.equal(own?.clan, false);
});

test('markDrops: on by default, off when switched off, sent to the plugin', () => {
  assert.equal(normalizeNotifyPrefs({}).markDrops, true);
  assert.equal(normalizeNotifyPrefs({ markDrops: false }).markDrops, false);
  assert.equal(normalizeNotifyPrefs({ markDrops: 'junk' }).markDrops, true);
});
