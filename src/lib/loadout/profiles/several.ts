// Fights with several bosses at once, each weak to something else: the Barrows brothers and the
// Dagannoth Kings. Facts from the OSRS Wiki, our own wording. Nothing here is a reviewed style: every
// style is offered for every target, and a switch comes along when it saves enough time (`fastest`).

import type { BossProfile, PhaseProfile, PresetPlan, SupplyLine } from '../types';

const JOBS: BossProfile['jobs'] = [
  { key: 'main', label: 'Main', style: 'main' },
  { key: 'melee', label: 'Melee', style: 'melee', optional: true },
  { key: 'ranged', label: 'Ranged', style: 'ranged', optional: true },
  { key: 'magic', label: 'Magic', style: 'magic', optional: true },
];
const foe = (key: string, monster: string): PhaseProfile => ({ key, name: monster, monster, share: 1, allowed: ['melee', 'ranged', 'magic'], use: ['main', 'melee', 'ranged', 'magic'] });
const plan = (switchBudget: number, specs: number, slotWorth: number, pieces: number, supplies: SupplyLine[]): PresetPlan => ({
  switchBudget,
  specs,
  slotWorth,
  kitPieces: { melee: pieces, ranged: pieces, magic: pieces },
  supplies: [...supplies, { kind: 'food', count: 28, fill: true }],
});

export const BARROWS: BossProfile = {
  key: 'barrows',
  name: 'Barrows',
  sources: ['https://oldschool.runescape.wiki/w/Barrows/Strategies'],
  fastest: true,
  phases: ['Ahrim the Blighted', 'Dharok the Wretched', 'Guthan the Infested', 'Karil the Tainted', 'Torag the Corrupted', 'Verac the Defiled'].map((n) => foe(n.split(' ')[0].toLowerCase(), n)),
  main: ['magic', 'melee', 'ranged'],
  jobs: JOBS,
  rules: [],
  specs: [{ weapons: ['^dragon claws', '^burning claws', '^voidwaker', '^dragon dagger'], why: 'spec: a big hit to end a brother sooner', quiet: true }],
  boosts: { melee: 'super_combat', ranged: 'ranging', magic: 'magic' },
  presets: { learner: plan(4, 0, 4, 2, []), experienced: plan(10, 1, 2, 4, []), max: plan(15, 1, 1, 6, []) },
  notes: ['The tunnels and their monsters are not modelled.'],
};

export const DKS: BossProfile = {
  key: 'dks',
  name: 'Dagannoth Kings',
  sources: ['https://oldschool.runescape.wiki/w/Dagannoth_Kings/Strategies'],
  fastest: true,
  phases: [foe('supreme', 'Dagannoth Supreme'), foe('rex', 'Dagannoth Rex'), foe('prime', 'Dagannoth Prime')],
  main: ['melee', 'ranged', 'magic'],
  jobs: JOBS,
  rules: [],
  specs: [{ weapons: ['^saradomin godsword'], why: 'spec: heals you and gives prayer back', quiet: true }],
  boosts: { melee: 'super_combat', ranged: 'ranging', magic: 'magic' },
  presets: { learner: plan(7, 0, 4, 2, []), experienced: plan(10, 1, 2, 3, []), max: plan(12, 1, 1, 4, []) },
};
