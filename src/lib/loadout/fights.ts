// What a fight asks for beyond damage: monsters to heal off, spells that don't work or backfire there,
// running, and the things you can't go without. DATA only, by the monster's name, from the OSRS Wiki's
// strategy pages in our own words. lib/loadout/upkeep decides with it.

import type { SupplyUse } from './supplyUse';
import type { SupplyLine } from './types';

/** Something brought whatever it does for the kill, when the player owns it. */
export interface Bring {
  /** Name patterns, best first: the first owned is packed. */
  items: string[];
  why: string;
  /** Not needed when something worn or already packed matches. */
  unless?: string;
  /** Gone or dropped on the way in, so its slot is free for drops. */
  spent?: true;
  /** Slots of it (up to what is held). Unset: one. */
  count?: number;
  /** Said on the card when the player has none. */
  missing?: string;
}

export interface FightFacts {
  /** Killed with the boss each time, and healed off (blood spells, Guthan's). */
  minions?: string[];
  /** Bones left a kill, for bones to peaches (8 hitpoints each). */
  bones?: number;
  /** Thralls do nothing here, or do harm: why. */
  noThralls?: string;
  /** Rebounded damage does nothing here (Category:Monsters immune to recoil). */
  noVengeance?: true;
  /** The share of the fight spent running (our estimate, checked against the potions its guides pack). */
  run?: number;
  /** Run energy lost a second whatever you do, stamina or not (a Yama contract). Reaching 0 is death. */
  energyDrain?: number;
  /** A spell the fight is done with, cast by hand: it settles the spellbook. */
  cast?: { book: 'standard' | 'ancient' | 'arceuus' | 'lunar'; why: string; spells: { level: number; spell: string; runes: Record<string, number> }[] };
  bring?: Bring[];
  /** What a kill costs here, when it isn't the monster's usual (lib/loadout/supplyUse USE). */
  use?: SupplyUse;
  /** Supplies with a fixed count on top. */
  extra?: SupplyLine[];
  /** Food and prayer potions do nothing. */
  noConsumables?: true;
  /** Card lines about how it is fought. */
  notes?: string[];
}

const gwd = (f: FightFacts): FightFacts => ({ bones: 4, ...f, bring: [...(f.bring ?? []), { items: ['^ecumenical key$'], why: 'skips the kill count', spent: true }] });
const RECOIL_IMMUNE = ['artio', 'callisto', "calvar'ion", 'hespori', 'nex', 'the nightmare', "phosani's nightmare", 'skotizo', 'spindel', 'venenatis', "vet'ion", 'vorkath'];

const FACTS: Record<string, FightFacts> = {
  'general graardor': gwd({ minions: ['Sergeant Strongstack', 'Sergeant Grimspike'], run: 0.3, bring: [{ items: ['^hammer$'], why: 'opens the stronghold door', spent: true }] }),
  "kree'arra": gwd({
    minions: ['Flight Kilisa', 'Flockleader Geerin'],
    bring: [
      { items: ['^mith grapple$'], why: 'to cross to the eyrie' },
      { items: ['^bronze crossbow$', '^iron crossbow$', '^steel crossbow$', '^mithril crossbow$', '^adamant crossbow$', '^rune crossbow$', '^dragon crossbow$', '^armadyl crossbow$', '^zaryte crossbow$'], why: 'fires the grapple', unless: 'crossbow' },
    ],
  }),
  "k'ril tsutsaroth": gwd({ minions: ['Tstanon Karlak', "Zakl'n Gritch"], run: 0.3 }),
  'commander zilyana': gwd({ minions: ['Starlight', 'Bree'], run: 0.6 }),
  cerberus: { bring: [{ items: ['^spectral spirit shield$'], why: 'for the summoned souls: halves the prayer they drain', unless: 'spectral spirit shield' }] },
  'giant mole': { run: 0.5, noThralls: 'a thrall can make her dig' },
  'duke sucellus': { run: 0.55 },
  'phantom muspah': { run: 0.5 },
  'the leviathan': {
    run: 0.45,
    cast: { book: 'ancient', why: 'a shadow spell stuns it out of its barrage', spells: [{ level: 52, spell: 'Shadow Rush', runes: { air: 1, chaos: 2, death: 2, soul: 1 } }] },
  },
  callisto: { run: 0.35 },
  artio: { run: 0.35 },
  venenatis: { run: 0.35 },
  spindel: { run: 0.35 },
  "calvar'ion": { run: 0.35 },
  'lizardman shaman': { run: 0.35 },
  vorkath: { noThralls: 'thralls do no damage to Vorkath' },
  kurask: { noThralls: 'thralls do no damage to it' },
  'king kurask': { noThralls: 'thralls do no damage to it' },
  turoth: { noThralls: 'thralls do no damage to it' },
  'basilisk knight': { noThralls: "thralls can't be summoned in the Jormungand's Prison" },
  basilisk: { noThralls: "thralls can't be summoned in the Jormungand's Prison" },
  'doom of mokhaiotl': { noThralls: 'every hit sprays acid from delve 3 on, and a thrall hits a lot for little damage' },
};

// Yama's contracts (Yama/Strategies#Contracts and each contract's page). A contract is one attempt, so
// what a kill costs is about the bag its setups there fill: food, 4-dose restores, brews.
const contract = (name: string, f: FightFacts): FightFacts => ({
  ...f,
  bring: [{ items: name === 'acquisition' ? ['^contract of (catalyst|worm|shard) acquisition$'] : name === 'solo acquisition' ? ['^contract of (oathplate|harmony) acquisition$'] : [`^contract of ${name}$`], why: 'used up as the fight starts', spent: true, missing: 'No contract for this fight in your bank' }, ...(f.bring ?? [])],
});
const kill = (food: number, prayer: number, brew?: number): SupplyUse => ({ kph: 6, food, prayer, ...(brew ? { brew } : {}) });
const SURGE: Bring = { items: ['^surge potion'], why: 'a quarter of the special bar back' };
const JUDGE = 'The Judge prays against melee and ranged first, then against what you last hit with: take turns with magic and melee';
FACTS.yama = { notes: [JUDGE] };
const YAMA: Record<string, FightFacts> = {
  // Healing and prayer restored are halved: karambwans are eaten straight after the food.
  acquisition: { use: kill(12, 4), extra: [{ kind: 'karambwan', count: 5 }] },
  'solo acquisition': { use: kill(14, 5), extra: [{ kind: 'karambwan', count: 5 }] },
  'familiar acquisition': { noConsumables: true, bring: [SURGE], use: kill(0, 0) },
  // 1% every 4 ticks, and as much again as the damage you take.
  'forfeit breath': { energyDrain: 1 / 2.4, bring: [SURGE], use: kill(11, 4) },
  'glyphic attenuation': { use: kill(2, 7, 6) },
  'sensory clouding': { use: kill(11, 4, 2), bring: [SURGE] },
  'divine severance': { use: kill(16, 4) },
  // Fought at about 16 hitpoints or less: small heals to steer by, food only for the Judge.
  'bloodied blows': {
    use: kill(2, 2),
    bring: [
      { items: ['^locator orb$'], why: 'takes you down to 1 hitpoint for the first two phases' },
      { items: ['^dwarven rock cake'], why: 'brings your hitpoints down a little at a time' },
      { items: ['^guthix rest'], why: 'small heals that keep you alive and still low', count: 7 },
      { items: ['^snowy knight mix'], why: 'small heals between hits', count: 6 },
    ],
  },
};
for (const [n, f] of Object.entries(YAMA)) FACTS[`yama (${n})`] = { ...contract(n, f), notes: [JUDGE] };

for (const n of RECOIL_IMMUNE) FACTS[n] = { ...FACTS[n], noVengeance: true };

export const factsOf = (name: string, variant?: string | null): FightFacts => FACTS[variant ? `${name.toLowerCase()} (${variant})` : name.toLowerCase()] ?? FACTS[name.toLowerCase()] ?? {};
