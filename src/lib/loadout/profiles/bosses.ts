// Bosses with one main style and a short reference: Araxxor, Yama, the Desert Treasure II bosses
// (Vardorvis aside: the gear data has no row for it) and Nex. Facts from the OSRS Wiki (each boss's
// page and its /Strategies), our own wording. Picked on the trip card by hand (a "m:<monster>" trip):
// `monsters` names them.

import type { BossProfile, PhaseProfile, PresetPlan, ProfileVariant, SpecSlot, Style, SupplyLine } from '../types';

const plan = (switchBudget: number, specs: number, supplies: SupplyLine[], kitPieces: PresetPlan['kitPieces'] = {}): PresetPlan => ({ switchBudget, specs, lightbearer: specs > 0, kitPieces, supplies });
const food: SupplyLine = { kind: 'food', count: 28, fill: true };

// Araxxor: crush melee (its crush defence is +15). Specs: only one defence reduction counts per kill
// (the maul or hammer), then damage specs.
export const ARAXXOR: BossProfile = {
  key: 'araxxor',
  name: 'Araxxor',
  sources: ['https://oldschool.runescape.wiki/w/Araxxor', 'https://oldschool.runescape.wiki/w/Araxxor/Strategies'],
  monsters: ['Araxxor'],
  phases: [
    { key: 'main', name: 'Araxxor', monster: 'Araxxor#In combat', share: 0.75, allowed: ['melee', 'ranged', 'magic'], use: ['main'] },
    { key: 'enrage', name: 'Araxxor (enraged)', monster: 'Araxxor#Enraged', share: 0.25, allowed: ['melee', 'ranged', 'magic'], use: ['main'] },
  ],
  main: ['melee', 'ranged'],
  jobs: [{ key: 'main', label: 'Main', style: 'main' }],
  rules: [],
  specs: [
    { weapons: ['^elder maul', '^dragon warhammer', '^bandos godsword'], why: 'spec: one defence drain a kill counts', missing: 'No drain spec: one more food', instead: { kind: 'food', count: 1 } },
    { weapons: ['^(burning|dragon) claws', '^voidwaker'], why: 'spec: damage after the drain' },
  ],
  boosts: { melee: 'super_combat', ranged: 'ranging' },
  presets: {
    learner: plan(1, 1, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 2 }, food]),
    experienced: plan(2, 1, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 2 }, food]),
    max: plan(3, 2, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 1 }, food]),
  },
  notes: ['The araxytes (mirrorback recoil, acidic pools) are not modelled.'],
};

// Yama: slash melee with demonbane (it is a demon, 120% vulnerable: Emberlight's bonus grows), or
// magic from a purging staff. Its magic defence is -30 to whoever it is fighting with melee and +60 when
// they use magic. Between phases the Judge of Yama, fought twice, prays against melee and ranged first:
// every hit on it is a max hit. Void flares take a max hit from magic or a bow.
const DEMONBANE = ['Dark Demonbane', 'Superior Demonbane', 'Inferior Demonbane'];
const yamaPhases = (o: { main?: PhaseProfile['stats']; p3?: PhaseProfile['stats']; split?: [number, number]; flares: number; allowed?: Style[]; flareRolls?: boolean }): PhaseProfile[] => {
  const allowed = o.allowed ?? (['melee', 'magic'] as Style[]);
  return [
    { key: 'main', name: 'Yama', monster: 'Yama#Normal', share: o.split?.[0] ?? 0.66, allowed, use: ['main'], stats: { d: [100, 80, 333, 60, 333, 220, 333], ...o.main } },
    { key: 'judge', name: 'Judge of Yama', monster: 'Judge of Yama', share: 2, allowed: ['magic', 'melee'], alwaysMaxHit: true, use: ['magic'] },
    { key: 'flares', name: 'Void flares', monster: 'Void Flare#Fire', share: o.flares, allowed: ['magic', 'ranged'], ...(o.flareRolls ? { alwaysHits: true } : { alwaysMaxHit: true }), use: ['magic', 'main'] },
    { key: 'p3', name: 'Yama P3', monster: 'Yama#Phase 3', share: o.split?.[1] ?? 0.34, allowed, use: ['main'], ...(o.p3 ? { stats: o.p3 } : {}) },
  ];
};
/** Every contract raises its levels; two raise its hitpoints. */
const STRONGER = { lv: [247, 275] as [number, number] };
const yamaContract = (o: { hp?: number; flares?: number; allowed?: Style[]; flareRolls?: boolean } = {}) =>
  yamaPhases({ main: { ...STRONGER, ...(o.hp ? { hp: o.hp } : {}) }, p3: { ...STRONGER, ...(o.hp ? { hp: o.hp } : {}) }, split: [0.5, 0.5], flares: o.flares ?? 5, allowed: o.allowed, flareRolls: o.flareRolls });
const yamaJobs = (ref: string): NonNullable<BossProfile['jobs']> => [
  { key: 'main', label: 'Main', style: 'main', ref, spells: DEMONBANE },
  { key: 'magic', label: 'Magic for the Judge and the flares', style: 'magic', phases: ['judge', 'flares'], optional: true, spells: DEMONBANE },
];
const SGS: SpecSlot = { weapons: ['^saradomin godsword'], why: 'for the Judge: heals you and restores prayer when it prays against magic', quiet: true };
const MAGE_DRAINS: SpecSlot[] = [
  { weapons: ['^accursed sceptre'], why: 'spec: drains its Defence and Magic, so your magic lands more', quiet: true },
  { weapons: ['^eye of ayak'], why: 'spec: takes its magic defence down', quiet: true },
];
const contractPlans = (o: { boost?: SupplyLine['kind']; lightbearer?: boolean; magic?: [number, number, number] } = {}): BossProfile['presets'] => {
  const one = (switches: number, specs: number, magic: number): PresetPlan => ({ switchBudget: switches, specs, lightbearer: !!o.lightbearer, kitPieces: { magic }, supplies: [{ kind: o.boost ?? 'magic-boost', count: 1 }, food] });
  const [a, b, c] = o.magic ?? [0, 0, 0];
  return { learner: one(2 + a, 1, a), experienced: one(4 + b, 2, b), max: one(5 + c, 3, c) };
};
/** Magic from range is the way through most contracts: Yama stays put and its melee goes through prayer. */
const mageContract = (o: Parameters<typeof yamaContract>[0] & { notes?: string[] } = {}): NonNullable<ProfileVariant['patch']> => ({
  phases: yamaContract(o), main: ['magic', 'melee'], jobs: yamaJobs('Purging staff'), specs: [SGS, ...MAGE_DRAINS], presets: contractPlans(), notes: o.notes ?? [],
});
export const YAMA: BossProfile = {
  key: 'yama',
  name: 'Yama',
  sources: ['https://oldschool.runescape.wiki/w/Yama', 'https://oldschool.runescape.wiki/w/Yama/Strategies'],
  monsters: ['Yama'],
  // What each contract costs in supplies and what else it asks for: lib/loadout/fights.
  variants: [
    { key: 'normal', label: 'No contract', monsters: {} },
    { key: 'acquisition', label: 'Catalyst, Worm or Shard', monsters: {}, patch: mageContract({ flares: 10 }) },
    { key: 'solo acquisition', label: 'Oathplate or Harmony', monsters: {}, patch: mageContract({ flares: 10 }) },
    {
      // No healing from food or potions; the special bar fills twice as fast and never misses.
      key: 'familiar acquisition',
      label: 'Familiar',
      monsters: {},
      patch: { ...mageContract({ flares: 8 }), specs: [{ ...SGS, why: 'the only way to heal and restore prayer: its special never misses here' }, { weapons: ['^eldritch nightmare staff'], why: 'spec: restores prayer', quiet: true }, ...MAGE_DRAINS] },
    },
    { key: 'forfeit breath', label: 'Forfeit Breath', monsters: {}, patch: mageContract() },
    {
      // +666 to everything but crush, and damage that grows with prayer bonus: 50 or more is full value.
      key: 'glyphic attenuation',
      label: 'Glyphic Attenuation',
      monsters: {},
      patch: {
        phases: yamaPhases({ main: { ...STRONGER, hp: 2875, d: [666, 666, 80, 666, 666, 666, 666] }, p3: { ...STRONGER, hp: 2875, d: [666, 666, 108, 666, 666, 666, 666] }, split: [0.5, 0.5], flares: 5, allowed: ['melee'] }),
        main: ['melee'],
        minPrayerBonus: 50,
        jobs: yamaJobs('Obligator'),
        specs: [{ weapons: ['^elder maul', '^dragon warhammer'], why: 'spec: a Defence drain, crush lands here', quiet: true }, SGS, { weapons: ['^crimson kisten'], why: 'spec: a big crush hit', quiet: true }],
        presets: contractPlans({ boost: 'combat', magic: [0, 1, 2] }),
      },
    },
    {
      // It follows you with melee that goes through prayer: fought from range, the bow's special holds it still.
      key: 'sensory clouding',
      label: 'Sensory Clouding',
      monsters: {},
      patch: {
        ...mageContract({ allowed: ['magic', 'ranged'] }),
        main: ['magic', 'ranged'],
        specs: [{ weapons: ['^scorching bow'], why: 'spec: binds Yama for 12 seconds while you step away and kill the flares', missing: 'No Scorching bow: nothing binds Yama while he chases you' }, SGS, ...MAGE_DRAINS],
        presets: contractPlans({ lightbearer: true }),
      },
    },
    { key: 'divine severance', label: 'Divine Severance', monsters: {}, patch: mageContract({ flares: 8 }) },
    { key: 'bloodied blows', label: 'Bloodied Blows', monsters: {}, patch: mageContract({ hp: 3000, flares: 8, flareRolls: true }) },
  ],
  phases: yamaPhases({ flares: 5 }),
  main: ['melee', 'magic'],
  jobs: yamaJobs('Emberlight'),
  rules: [],
  // A worn Emberlight drains with its own special; a maul rarely lands on +333 crush without a Soulflame horn.
  specs: [SGS],
  boosts: { melee: 'super_combat', magic: 'magic' },
  presets: {
    learner: plan(2, 1, [{ kind: 'boost', count: 1 }, { kind: 'restore', count: 6 }, { kind: 'brew', count: 4 }, food], { magic: 0 }),
    experienced: plan(3, 1, [{ kind: 'boost', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 3 }, food], { magic: 1 }),
    max: plan(5, 1, [{ kind: 'boost', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 2 }, food], { magic: 2 }),
  },
};

// Duke Sucellus: slash melee only (ranged and magic +320/+440, stab and crush poor). A demon at 70%
// vulnerability. Specs dumped at the enrage.
export const DUKE: BossProfile = {
  key: 'duke',
  name: 'Duke Sucellus',
  sources: ['https://oldschool.runescape.wiki/w/Duke_Sucellus', 'https://oldschool.runescape.wiki/w/Duke_Sucellus/Strategies'],
  monsters: ['Duke Sucellus'],
  variants: [
    { key: 'post', label: 'Post-quest', monsters: {} },
    { key: 'awakened', label: 'Awakened', monsters: { main: "Duke Sucellus#Awake@1" } },
    { key: 'quest', label: 'Quest', monsters: { main: "Duke Sucellus#Awake@2" } },
  ],
  phases: [{ key: 'main', name: 'Duke Sucellus', monster: 'Duke Sucellus#Awake@0', share: 1, allowed: ['melee'], use: ['main'] }],
  main: ['melee'],
  jobs: [{ key: 'main', label: 'Melee', style: 'main', ref: 'Scythe of vitur' }],
  rules: [],
  specs: [{ weapons: ['^(burning|dragon) claws', '^voidwaker', '^bandos godsword'], why: 'spec: dumped at the enrage, a quarter of its hitpoints left' }],
  boosts: { melee: 'super_combat' },
  presets: {
    learner: plan(1, 1, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 2 }, food]),
    experienced: plan(1, 1, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 1 }, food]),
    max: plan(1, 1, [{ kind: 'combat', count: 1 }, { kind: 'restore', count: 3 }, { kind: 'brew', count: 1 }, food]),
  },
};

// The Leviathan: ranged (its ranged defence is +50). The Zaryte crossbow's ruby spec is the best
// spec, early while its hitpoints are high.
export const LEVIATHAN: BossProfile = {
  key: 'leviathan',
  name: 'The Leviathan',
  sources: ['https://oldschool.runescape.wiki/w/The_Leviathan', 'https://oldschool.runescape.wiki/w/The_Leviathan/Strategies'],
  monsters: ['The Leviathan'],
  variants: [
    { key: 'post', label: 'Post-quest', monsters: {} },
    { key: 'awakened', label: 'Awakened', monsters: { main: "The Leviathan#Awakened" } },
    { key: 'quest', label: 'Quest', monsters: { main: "The Leviathan#Quest" } },
  ],
  phases: [{ key: 'main', name: 'The Leviathan', monster: 'The Leviathan#Post-quest', share: 1, allowed: ['ranged'], use: ['main'] }],
  main: ['ranged'],
  jobs: [{ key: 'main', label: 'Ranged', style: 'main', ref: 'Twisted bow' }],
  rules: [],
  specs: [{ weapons: ['^zaryte crossbow'], why: 'spec: ruby bolts while its hitpoints are high' }],
  boosts: { ranged: 'ranging' },
  presets: {
    learner: plan(1, 0, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 2 }, food]),
    experienced: plan(1, 1, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 2 }, food]),
    max: plan(1, 1, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 4 }, { kind: 'brew', count: 1 }, food]),
  },
};

// The Whisperer: magic only (magic defence +10, 60% earth weakness: a Tome of earth with earth spells).
export const WHISPERER: BossProfile = {
  key: 'whisperer',
  name: 'The Whisperer',
  sources: ['https://oldschool.runescape.wiki/w/The_Whisperer', 'https://oldschool.runescape.wiki/w/The_Whisperer/Strategies'],
  monsters: ['The Whisperer'],
  variants: [
    { key: 'post', label: 'Post-quest', monsters: {} },
    { key: 'awakened', label: 'Awakened', monsters: { main: "The Whisperer#Awakened" } },
    { key: 'quest', label: 'Quest', monsters: { main: "The Whisperer#Quest" } },
  ],
  phases: [{ key: 'main', name: 'The Whisperer', monster: 'The Whisperer#Post-quest', share: 1, allowed: ['magic'], use: ['main'] }],
  main: ['magic'],
  jobs: [{ key: 'main', label: 'Magic', style: 'main', ref: "Tumeken's shadow" }],
  rules: [],
  boosts: { magic: 'magic' },
  presets: {
    learner: plan(0, 0, [{ kind: 'magic-boost', count: 1 }, { kind: 'restore', count: 6 }, { kind: 'brew', count: 2 }, food]),
    experienced: plan(0, 0, [{ kind: 'magic-boost', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 2 }, food]),
    max: plan(0, 0, [{ kind: 'magic-boost', count: 1 }, { kind: 'restore', count: 5 }, { kind: 'brew', count: 1 }, food]),
  },
  notes: ['The shadow realm souls are a mechanic: not modelled.'],
};

// Nex: ranged is the default in a team (magic +300).
export const NEX: BossProfile = {
  key: 'nex',
  name: 'Nex',
  sources: ['https://oldschool.runescape.wiki/w/Nex', 'https://oldschool.runescape.wiki/w/Nex/Strategies'],
  monsters: ['Nex'],
  team: { default: 5, sizes: [1, 2, 3, 4, 5, 6, 7, 8], scale: 'none' },
  phases: [
    { key: 'main', name: 'Nex', monster: 'Nex', share: 1, allowed: ['ranged', 'melee'], use: ['main'] },
    // One mage ends each of her first four phases, and the blood phase calls reavers.
    ...['Fumus', 'Umbra', 'Cruor', 'Glacies'].map((n): PhaseProfile => ({ key: n.toLowerCase(), name: n, monster: n, share: 1, allowed: ['ranged', 'melee'], use: ['small', 'main'] })),
    { key: 'reavers', name: 'Blood Reavers', monster: "Blood Reaver#Nex's chamber", share: 3, allowed: ['ranged', 'melee'], use: ['small', 'main'] },
  ],
  main: ['ranged'],
  jobs: [
    { key: 'main', label: 'Ranged', style: 'main', ref: 'Twisted bow', phases: ['main'] },
    { key: 'small', label: 'For the mages and reavers', style: 'ranged', phases: ['fumus', 'umbra', 'cruor', 'glacies', 'reavers'], optional: true, pieces: { learner: 0, experienced: 0, max: 0 } },
  ],
  rules: [],
  specs: [{ weapons: ['^zaryte crossbow'], why: 'spec: big bolt hits' }],
  boosts: { ranged: 'ranging' },
  presets: {
    learner: { ...plan(2, 0, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 7 }, { kind: 'brew', count: 6 }, food]), slotWorth: 15 },
    experienced: { ...plan(3, 1, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 6 }, { kind: 'brew', count: 5 }, food]), slotWorth: 10 },
    max: { ...plan(3, 1, [{ kind: 'ranging', count: 1 }, { kind: 'restore', count: 6 }, { kind: 'brew', count: 4 }, food]), slotWorth: 5 },
  },
  notes: ['Her attacks in each phase are not modelled.'],
};
