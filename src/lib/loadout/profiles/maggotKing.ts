// The Maggot King. Facts from the OSRS Wiki, our own wording:
//   https://oldschool.runescape.wiki/w/Maggot_King and /Strategies
//
// - Out of melee's reach until 65% of its hitpoints. Then it comes in after each screech, slams, and
//   goes back; from 20% it stays in melee. How the 45% between splits is our estimate: half and half.
// - From afar: heavy ranged (its lowest ranged defence) or fire spells, which burn it for 5 more a
//   cast and take 20 off its magic defence each, up to five.
// - Up close: an attack timed with a slam is free, deals half as much again and, on crush, rolls
//   against 15% of its Defence (`slams`). So a hard hitter beats a fast weapon.
// - Full Dharok's on very low hitpoints is the fastest of all, for those who can hold them there: any
//   slam or carrion kills. Only counted on the "max" preset.
// - Larvae: one hit of a bow in the air kills each.
// Its Defence comes back after each melee turn: drains aren't worth a slot (lib/dps/targets).

import type { BossProfile, PresetPlan } from '../types';

const plan = (switchBudget: number, specs: number, slotWorth: number, melee: number): PresetPlan => ({
  switchBudget,
  specs,
  slotWorth,
  kitPieces: { melee, ranged: 0, magic: 0 },
  supplies: [{ kind: 'food', count: 28, fill: true }],
});

export const MAGGOT_KING: BossProfile = {
  key: 'maggot king',
  name: 'Maggot King',
  sources: ['https://oldschool.runescape.wiki/w/Maggot_King', 'https://oldschool.runescape.wiki/w/Maggot_King/Strategies'],
  monsters: ['Maggot King'],
  fastest: true,
  phases: [
    { key: 'far', name: 'Maggot King (across the wall)', monster: 'Maggot King#Far', share: 0.575, allowed: ['ranged', 'magic'], immune: ['melee'], fire: { off: 20, burn: 5 }, use: ['main'] },
    { key: 'near', name: 'Maggot King (slamming)', monster: 'Maggot King#Nearby', share: 0.425, allowed: ['melee', 'ranged', 'magic'], slams: true, lowHp: { max: 10 }, use: ['melee', 'main'], entries: 3 },
  ],
  main: ['ranged', 'magic'],
  jobs: [
    // Judged on what it fights: up close his magic defence is 400, and a melee switch does that part.
    { key: 'main', label: 'Main', style: 'main', phases: ['far'] },
    { key: 'melee', label: 'Melee for the slams', style: 'melee', phases: ['near'], optional: true },
    {
      key: 'larvae',
      label: 'Bow for the larvae',
      style: 'ranged',
      rank: 'order',
      weapons: ['^webweaver bow', "^craw's bow", '^bow of faerdhinen', '^magic comp bow', '^scorching bow', '^crystal bow', '^venator bow', '^twisted bow', '^magic shortbow'],
      required: true,
      missing: 'No bow: the larvae have to be shot out of the air',
    },
  ],
  rules: [],
  specs: [{ weapons: ['^crimson kisten', '^voidwaker', '^dragon claws', '^burning claws'], why: 'spec: on a slam, for the free extra damage', quiet: true }],
  boosts: { melee: 'super_combat', ranged: 'ranging', magic: 'magic' },
  presets: { learner: plan(6, 0, 5, 3), experienced: plan(10, 1, 3, 6), max: plan(12, 1, 1.5, 8) },
  notes: ['Attack as its head comes down: that hit is free and half as strong again, most of all on crush.'],
};
