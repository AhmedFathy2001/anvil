// The Fractured Archive: five of eight bosses a run. Facts from the OSRS Wiki, our own wording:
//   https://oldschool.runescape.wiki/w/The_Fractured_Archive/Strategies (and each boss's page)
//
// The first and last boss are always fought; the 2nd, 3rd and 4th are a choice of two, so a run is
// one of eight routes. The reference: ranged worn (the wiki's example setups all wear it), with a
// crush switch for what is grounded, stunned or enraged, and a light magic switch for the two jobs
// that need spells:
// - the Dagon'hai channel elements that only the same element's spell stops: one player must be on
//   the Standard spellbook (+75 magic attack always lands it).
// - Dreadnoth and Xarth's corpses are frozen with Ice Barrage (+75 always lands on the corpses).
// Hitpoints are the same for one and two players, then 43.63% more for each after (lib/loadout/team).
// Defence is what a team leaves it at: the wiki's gear tables all assume it drained (60% of it where
// that is the limit; the four without a limit, our estimate).
// Our estimates: how a boss's hitpoints split between its phases, how many minions are killed, how
// much of Bork is done while he is stunned (his flat armour is off then).
// Not modelled: Ezekiel's own swords, the statues' blasts, the void orbs.

import type { BossProfile, PhaseProfile, ProfileRole } from '../types';

const GUARDIAN: PhaseProfile[] = [
  { key: 'guardian-air', name: 'Archive Guardian (in the air)', monster: 'Archive Guardian#Flying', stats: { lv: [156, 250] }, share: 2, allowed: ['ranged', 'magic'], immune: ['melee'], entries: 2, use: ['far', 'main'] },
  { key: 'guardian-ground', name: 'Archive Guardian (grounded)', monster: 'Archive Guardian#Grounded', stats: { lv: [156, 250] }, share: 0.67, allowed: ['melee', 'ranged', 'magic'], entries: 2, use: ['melee', 'main'] },
  { key: 'guardian-enrage', name: 'Archive Guardian (enraged)', monster: 'Archive Guardian#Flying', stats: { lv: [156, 250], hp: 1100 }, share: 0.33, allowed: ['ranged', 'magic'], immune: ['melee'], use: ['far', 'main'] },
];
const EZEKIEL: PhaseProfile[] = [{ key: 'ezekiel', name: 'Ezekiel', monster: 'Ezekiel', stats: { lv: [120, 200] }, share: 1, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'main'] }];
const BORK: PhaseProfile[] = [
  { key: 'smorks', name: 'The Smorks', monster: 'The Smorks', stats: { lv: [100, 185] }, share: 1, allowed: ['ranged', 'melee', 'magic'], use: ['main', 'melee'] },
  { key: 'bork', name: 'Bork', monster: 'Bork', stats: { lv: [180, 90], fa: 11 }, share: 0.4, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'main'] },
  { key: 'bork-stunned', name: 'Bork (stunned)', monster: 'Bork', stats: { lv: [180, 90], fa: 0 }, share: 0.6, alwaysHits: true, allowed: ['melee'], entries: 2, use: ['melee'] },
];
const MOIA: PhaseProfile[] = [
  { key: 'moia', name: 'Moia', monster: 'Moia', stats: { lv: [117, 350] }, share: 0.66, allowed: ['ranged', 'magic'], immune: ['melee'], use: ['far', 'main'] },
  // Ranged always hits the binders, for nearly its max.
  { key: 'binders', name: 'Undead binders', monster: 'Undead binder', share: 12, each: true, pile: 2, alwaysMaxHit: true, allowed: ['ranged'], use: ['venator', 'main'], entries: 3 },
  { key: 'moia-enrage', name: 'Moia (enraged)', monster: 'Moia', stats: { lv: [117, 350] }, share: 0.34, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'main'] },
];
const DREADNOTH: PhaseProfile[] = [
  { key: 'dreadnoth', name: 'Dreadnoth', monster: 'Dreadnoth the Jellied', stats: { lv: [50, 220] }, share: 0.75, allowed: ['ranged', 'magic'], use: ['main'] },
  { key: 'jellies', name: 'Dreadnoth’s jellies', monster: 'Jelly (Dreadnoth)', share: 40, each: true, pile: 9, allowed: ['ranged', 'magic'], use: ['venator', 'main'], entries: 3 },
  { key: 'jellies-ice', name: 'Dreadnoth’s jellies (barrage)', monster: 'Jelly (Dreadnoth)', share: 20, each: true, pile: 9, allowed: ['magic'], required: ['magic'], use: ['freeze'], entries: 3, role: 'freezer' },
  { key: 'dreadnoth-enrage', name: 'Dreadnoth (enraged)', monster: 'Dreadnoth the Jellied', stats: { lv: [50, 220] }, share: 0.25, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'main'] },
];
const DAGONHAI: PhaseProfile[] = [
  // Five shields, one pool for the three of them: a ricochet onto a second one counts in full.
  { key: 'dagonhai', name: 'The Dagon’hai', monster: "Dagon'hai Elder", stats: { lv: [40, 290] }, share: 5, pile: 2, allowed: ['ranged', 'magic', 'melee'], use: ['venator', 'main'] },
  { key: 'dagonhai-spells', name: 'The Dagon’hai’s channels', monster: "Dagon'hai Monk#Staff", share: 0.5, alwaysMaxHit: true, allowed: ['magic'], required: ['magic'], use: ['spells'], entries: 4, role: 'caster' },
];
const XARTH: PhaseProfile[] = [
  { key: 'xarth-shield', name: 'Xarth (shielded)', monster: 'Xarth', stats: { lv: [102, 350] }, share: 0.35, allowed: ['ranged', 'magic'], immune: ['melee'], use: ['main'] },
  { key: 'xarth', name: 'Xarth', monster: 'Xarth', stats: { lv: [102, 350] }, share: 0.65, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'main'], entries: 2 },
  { key: 'corpses', name: 'Xarth’s corpses', monster: 'Corpse (Xarth)#Normal', share: 8, each: true, allowed: ['ranged', 'melee', 'magic'], use: ['main'], entries: 3 },
  { key: 'corpses-ice', name: 'Xarth’s corpses (frozen)', monster: 'Corpse (Xarth)#Normal', share: 4, each: true, pile: 2, allowed: ['magic'], required: ['magic'], use: ['freeze'], entries: 4, role: 'freezer' },
];
const OCELLUS: PhaseProfile[] = [
  { key: 'ocellus-p1', name: 'Ocellus P1', monster: 'Ocellus#Phase 1', stats: { lv: [129, 350] }, share: 1, allowed: ['ranged', 'melee', 'magic'], use: ['main', 'melee'] },
  { key: 'ocellus-p2', name: 'Ocellus P2 (the Blade)', monster: 'Ocellus#Phase 2', stats: { lv: [150, 220] }, share: 1, allowed: ['ranged', 'magic'], immune: ['melee'], use: ['far', 'main'] },
  { key: 'ocellus-p3', name: 'Ocellus P3', monster: 'Ocellus#Phase 3', stats: { lv: [150, 300] }, share: 0.75, allowed: ['melee', 'ranged', 'magic'], required: ['melee'], use: ['melee'] },
  // The last quarter: Deflect Melee, then Deflect Ranged, in turn.
  { key: 'ocellus-p4-ranged', name: 'Ocellus P4 (Deflect Melee)', monster: 'Ocellus#Phase 3', stats: { lv: [150, 300], d: [150, 100, 30, 100, 100, 100, 100] }, share: 0.125, allowed: ['ranged', 'magic'], immune: ['melee'], required: ['ranged'], use: ['main'], entries: 2 },
  { key: 'ocellus-p4-melee', name: 'Ocellus P4 (Deflect Ranged)', monster: 'Ocellus#Phase 3', stats: { lv: [150, 300], d: [150, 100, 30, 100, 100, 100, 100] }, share: 0.125, allowed: ['melee'], immune: ['ranged'], required: ['melee'], use: ['melee'], entries: 2 },
];

const SECOND: [string, string, PhaseProfile[]][] = [['e', 'Ezekiel', EZEKIEL], ['b', 'Bork', BORK]];
const THIRD: [string, string, PhaseProfile[]][] = [['m', 'Moia', MOIA], ['d', 'Dreadnoth', DREADNOTH]];
const FOURTH: [string, string, PhaseProfile[]][] = [['d', 'Dagon’hai', DAGONHAI], ['x', 'Xarth', XARTH]];
/** Every route, "emd" (Ezekiel, Moia, Dagon'hai) first: the one the wiki has a trio take. */
const ROUTES = SECOND.flatMap(([a, an, ap]) => THIRD.flatMap(([b, bn, bp]) => FOURTH.map(([c, cn, cp]) => ({ key: a + b + c, label: `${an}, ${bn}, ${cn}`, monsters: {}, patch: { phases: [...GUARDIAN, ...ap, ...bp, ...cp, ...OCELLUS] } }))));

const TEAMS = [2, 3, 4, 5, 6, 7, 8];
const ALWAYS = 'towards the magic attack where your spells always land';
const CASTER: ProfileRole = {
  key: 'caster',
  label: 'Caster (Standard spells)',
  teams: TEAMS,
  variants: ROUTES.filter((r) => r.key.endsWith('d')).map((r) => r.key),
  split: {},
  thralls: false,
  cast: {
    book: 'standard',
    spells: [
      { level: 95, spell: 'Fire Surge', of: 'fire', runes: { fire: 10, air: 7, wrath: 1 } },
      { level: 75, spell: 'Fire Wave', of: 'fire', runes: { fire: 7, air: 5, blood: 1 } },
      { level: 90, spell: 'Earth Surge', of: 'earth', runes: { earth: 10, air: 7, wrath: 1 } },
      { level: 70, spell: 'Earth Wave', of: 'earth', runes: { earth: 7, air: 5, blood: 1 } },
      { level: 85, spell: 'Water Surge', of: 'water', runes: { water: 10, air: 7, wrath: 1 } },
      { level: 65, spell: 'Water Wave', of: 'water', runes: { water: 7, air: 5, blood: 1 } },
      { level: 81, spell: 'Wind Surge', of: 'wind', runes: { air: 7, wrath: 1 } },
      { level: 62, spell: 'Wind Wave', of: 'wind', runes: { air: 5, blood: 1 } },
    ],
  },
  magicAttack: { goal: 75, why: ALWAYS },
  kitPieces: { magic: 3 },
  notes: ['The Dagon’hai: stop each channel with the element they call out'],
};
const FREEZER: ProfileRole = {
  key: 'freezer',
  label: 'Freezer',
  teams: TEAMS,
  variants: ROUTES.filter((r) => r.key[1] === 'd' || r.key.endsWith('x')).map((r) => r.key),
  split: { jellies: {}, corpses: {} },
  thralls: false,
  cast: {
    book: 'ancient',
    spells: [
      { level: 94, spell: 'Ice Barrage', runes: { water: 6, blood: 2, death: 4 } },
      { level: 92, spell: 'Blood Barrage', runes: { blood: 4, death: 4, soul: 1 } },
    ],
  },
  magicAttack: { goal: 75, augury: 51, why: ALWAYS },
  kitPieces: { magic: 3 },
};
const DAMAGE: ProfileRole = { key: 'damage', label: 'Damage (thralls)', teams: TEAMS, split: {}, thralls: true };

export const TFA: BossProfile = {
  key: 'tfa',
  name: 'The Fractured Archive',
  sources: ['https://oldschool.runescape.wiki/w/The_Fractured_Archive/Strategies'],
  variants: ROUTES,
  // Alone, the wiki has one route: the other bosses take too long or too much food.
  soloVariant: 'edx',
  team: { default: 3, sizes: [1, ...TEAMS], scale: 'tfa' },
  roles: [DAMAGE, CASTER, FREEZER],
  phases: ROUTES[0].patch.phases,
  main: ['ranged'],
  jobs: [
    { key: 'main', label: 'Ranged', style: 'main', ref: 'Twisted bow' },
    { key: 'melee', label: 'Melee', style: 'melee', phases: ['guardian-ground', 'ezekiel', 'bork', 'bork-stunned', 'moia-enrage', 'dreadnoth-enrage', 'xarth', 'ocellus-p3', 'ocellus-p4-melee'], ref: 'Obligator', required: true, missing: 'No melee weapon: Ocellus’s last phase needs one' },
    // The blowpipe and the Ascension crossbows can't always reach: the wiki brings a long bow or crossbow beside them.
    { key: 'far', label: 'Long range', style: 'ranged', weapons: ['^twisted bow', '^bow of faerdhinen', 'crossbow$'], phases: ['guardian-air', 'guardian-enrage', 'moia', 'ocellus-p2'], optional: true, pieces: { learner: 0, experienced: 0, max: 0 } },
    { key: 'venator', label: 'Venator bow for the groups', style: 'ranged', weapons: ['^venator bow'], phases: ['binders', 'jellies', 'dagonhai'], optional: true, pieces: { learner: 0, experienced: 0, max: 0 } },
    { key: 'spells', label: 'Elemental spells', style: 'magic', phases: ['dagonhai-spells'], weapons: ['^(?!tumeken|trident|sanguinesti|eye of ayak|accursed|thammaron|lithic|warped|dawnbringer|crystal staff|corrupted staff)'], spells: ['Fire Surge', 'Earth Surge', 'Fire Wave', 'Earth Wave', 'Water Wave', 'Wind Wave'], missing: 'No staff for the elemental spells: cast them by hand, they miss more' },
    { key: 'freeze', label: 'Freezes', style: 'magic', phases: ['jellies-ice', 'corpses-ice'], spells: ['Ice Barrage', 'Ice Burst'], missing: 'No staff that casts Ancient Magicks: freeze by hand' },
  ],
  rules: [],
  specs: [
    { weapons: ['^elder maul', '^dragon warhammer', '^tonalztics of ralos'], why: 'spec first: a defence drain, every boss here can be drained', missing: 'No Elder maul, Dragon warhammer or Tonalztics of Ralos: no defence drain' },
    { weapons: ['^crimson kisten', '^voidwaker', '^dragon claws', '^burning claws'], why: 'spec: big hits once a boss is drained, and dodging well gives energy back', quiet: true },
    { weapons: ['^zaryte crossbow'], why: 'spec: a sure ruby bolt on a healthy boss', quiet: true },
  ],
  boosts: { melee: 'super_combat', ranged: 'ranging', magic: 'magic' },
  thralls: true,
  // The wiki's example bags. Hitpoints, prayer and specials come back after every boss, and the
  // quartermaster sells more before the fourth.
  presets: {
    learner: {
      switchBudget: 10,
      specs: 1,
      slotWorth: 10,
      kitPieces: { melee: 3, magic: 2, ranged: 0 },
      supplies: [
        { kind: 'combat', count: 1 },
        { kind: 'ranging', count: 1 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 8, fill: true },
        { kind: 'restore', count: 4, fill: true },
        { kind: 'food', count: 3, fill: true },
      ],
    },
    experienced: {
      switchBudget: 14,
      specs: 2,
      slotWorth: 5,
      kitPieces: { melee: 6, magic: 2, ranged: 0 },
      supplies: [
        { kind: 'combat', count: 1 },
        { kind: 'ranging', count: 1 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 5, fill: true },
        { kind: 'restore', count: 3, fill: true },
        { kind: 'food', count: 1, fill: true },
      ],
    },
    max: {
      switchBudget: 18,
      specs: 3,
      slotWorth: 3,
      kitPieces: { melee: 7, magic: 2, ranged: 0 },
      supplies: [
        { kind: 'combat', count: 2 },
        { kind: 'ranging', count: 2 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 3, fill: true },
        { kind: 'restore', count: 3, fill: true },
        { kind: 'food', count: 1, fill: true },
      ],
    },
  },
};
