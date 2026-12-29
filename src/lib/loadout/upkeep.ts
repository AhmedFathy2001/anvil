// What keeps a trip going, picked by one measure: KILLS AN HOUR, banking included. PURE.
//
// Every way to spend slots, prayer or the spec bar is tried together (a spellbook, a spec weapon,
// healing off the minions, run energy) and the combination with the most kills an hour is the plan.
// Nothing is preferred by hand: a thrall wins where its damage beats the slots, blood spells where
// their healing does, Vengeance where the boss hits hard enough, Vile Vigour where a pouch slot is
// cheaper than a stamina potion. What a fight rules out is in ./fights.
//
// Spell facts: https://oldschool.runescape.wiki/w/Thrall, /w/Death_Charge, /w/Vile_Vigour,
// /w/Vengeance, /w/Blood_Barrage, /w/Energy, /w/Stamina_potion.

import type { FightFacts } from './fights';
import { FOOD_HEALS, potionPoints, shareSlots, type SupplyUse } from './supplyUse';

export type Book = 'standard' | 'ancient' | 'arceuus' | 'lunar';
type Runes = Record<string, number>;

/** Best first, a hit every 4 ticks that never misses: 0 to `max`. */
export const THRALLS: { level: number; spell: string; max: number; runes: Runes }[] = [
  { level: 76, spell: 'Resurrect Greater Ghost', max: 3, runes: { fire: 10, blood: 5, cosmic: 1 } },
  { level: 57, spell: 'Resurrect Superior Ghost', max: 2, runes: { earth: 10, death: 5, cosmic: 1 } },
  { level: 38, spell: 'Resurrect Lesser Ghost', max: 1, runes: { air: 10, mind: 5, cosmic: 1 } },
];
const BLOOD: { level: number; spell: string; runes: Runes }[] = [
  { level: 92, spell: 'Blood Barrage', runes: { blood: 4, death: 4, soul: 1 } },
  { level: 68, spell: 'Blood Burst', runes: { blood: 2, death: 2, chaos: 4 } },
];
export const DEATH_CHARGE: { level: number; runes: Runes } = { level: 80, runes: { death: 1, blood: 1, soul: 1 } };
export const VIGOUR: { level: number; runes: Runes } = { level: 66, runes: { air: 3, soul: 1 } };
const VENGEANCE: { level: number; runes: Runes } = { level: 94, runes: { astral: 4, earth: 10, death: 2 } };

/** Combination runes: one stack for two kinds. */
const COMBOS: Record<string, [string, string]> = {
  aether: ['cosmic', 'soul'], smoke: ['air', 'fire'], lava: ['earth', 'fire'], steam: ['water', 'fire'], dust: ['air', 'earth'], mist: ['air', 'water'], mud: ['water', 'earth'],
};

const TICK = 0.6;
/** A bank and the way back. Ours: the money making guides' kills an hour allow about this. */
const BANK_SECONDS = 90;
/** Supplies for a trip this long at most: past it a player banks the drops anyway. */
const TRIP_SECONDS = 2700;
/** One boost potion: 4 doses of 5 minutes. */
const BOOST_SECONDS = 1200;
const MORE_BOOSTS = 3;
/** The special bar fills in 5 minutes. */
const BAR_SECONDS = 300;
/** Blood spells and Guthan's give back a quarter of the damage; some of it lands on full hitpoints. */
const LEECH = 0.25;
const HEAL_USED = 0.8;
const BREW_HEALS = 64;
/** A spec heals when the bar allows, not when you are hurt: half the food stays, however often it heals. */
const SPEC_HEAL_MOST = 0.5;
/** Brews are drunk mid-fight: healing after the kill replaces only some. */
const BREWS_REPLACED = 0.5;
/** A thrall walks to its target first: a shorter kill than this gets nothing from it. */
const THRALL_WORTH = 20;
/** The least a combination has to add to be worth its clicks. */
const WORTH_IT = 1.01;

export interface SpecOption {
  id: number;
  name: string;
  why: string;
  cost: number;
  /** Seconds one spec takes off a kill, hitpoints and prayer it gives back. */
  saves: number;
  heals: number;
  prayer: number;
  /** An opening drain: once a kill is all it is worth. */
  once?: boolean;
  /** Worn or packed already: no slot. */
  carried?: boolean;
}

/** Things the player owns that a choice needs, already looked up. */
export interface Kitbag {
  book?: { id: number; name: string } | null;
  /** A staff that autocasts Ancient Magicks. */
  ancientStaff?: { id: number; name: string; carried?: boolean } | null;
  guthans?: { id: number; name: string }[] | null;
  peaches?: { id: number; name: string } | null;
  specs: SpecOption[];
  /** Kinds a rune pouch holds (4 divine, 3 plain). */
  pouch: number;
  /** Combination runes held, by name ("aether"). */
  combos: string[];
  /** Energy potions: slots owned, energy a dose, and whether it slows the drain. */
  energy?: { slots: number; dose: number; stamina: number } | null;
  /** The most of each supply. */
  max: { boost: number; restore: number; brew: number; food: number };
  /** A heart: the magic boost never runs out. */
  endlessBoost?: boolean;
}

export interface UpkeepInput {
  /** Seconds a kill takes with the worn setup, and the hitpoints that is. */
  seconds: number;
  hp: number;
  use: SupplyUse;
  facts: FightFacts;
  minionHp: number;
  /** Seconds the bodyguards take past the boss's return: with your own gear, blood spells and Guthan's. */
  over?: { own: number; blood: number; guthans: number };
  /** The mean of a hit that gets past prayer, for Vengeance. */
  hitTaken: number;
  /** Seconds one of the setup's own specs saves (a reviewed fight's), for Death Charge. */
  ownSpecSaves: number;
  levels: { magic: number; prayer: number; agility: number };
  /** The spellbook the setup's own spells need, and their runes. */
  locked: Book | null;
  runes: Runes;
  bag: Kitbag;
  /** Slots left for all of this, and the least food. */
  slots: number;
  minFood: number;
  /** More food for a player still learning. */
  foodFactor: number;
}

export interface UpkeepPlan {
  book: Book;
  thrall: string | null;
  items: { id: number; name: string; kind: 'switch' | 'spec'; why: string }[];
  /** What goes in the pouch, and the stacks that don't fit it. */
  pouch: { rune: string; perCast: number }[];
  loose: string[];
  /** Spells the runes are for. */
  casts: string[];
  counts: { boost: number; energy: number; restore: number; brew: number; food: number };
  kills: number;
  kph: number;
  /** Seconds a kill gains from specials and spells, less its share of the banking. */
  gain: number;
  /** Card lines: how you heal and keep running. */
  notes: string[];
}

/** The fewest stacks for these runes: combination runes the player holds stand in for two. */
export function runeStacks(need: Runes, combos: string[]): { rune: string; perCast: number }[] {
  const left = new Map(Object.entries(need));
  const out: { rune: string; perCast: number }[] = [];
  for (const c of combos) {
    const [a, b] = COMBOS[c] ?? [];
    if (!a || !left.has(a) || !left.has(b)) continue;
    out.push({ rune: c, perCast: Math.max(left.get(a)!, left.get(b)!) });
    left.delete(a);
    left.delete(b);
  }
  return [...out, ...[...left].map(([rune, perCast]) => ({ rune, perCast }))];
}

/** Run energy lost a second (percent) while running this share of the time, with and without stamina. */
export function energyLoss(run: number, agility: number, stamina = 0): number {
  const weight = 30;
  const drain = (60 + (67 * weight) / 64) * (1 - agility / 300) * (1 - stamina);
  const back = Math.floor(agility / 10) + 15;
  return Math.max(0, (run * drain - (1 - run) * back) / 100 / TICK);
}

const merge = (a: Runes, b: Runes): Runes => {
  const out = { ...a };
  for (const [r, n] of Object.entries(b)) out[r] = Math.max(out[r] ?? 0, n);
  return out;
};

export function planUpkeep(inp: UpkeepInput): UpkeepPlan {
  const { seconds, hp, use, facts, levels, bag, locked } = inp;
  const cycle = 3600 / use.kph;
  const dps = hp / seconds;
  const extraDps = (d: number) => seconds - hp / (dps + d);
  const canCast = (b: Book) => !locked || locked === b;

  const pair = (facts.minions ?? []).join(' and ');

  const thrall = canCast('arceuus') && !facts.noThralls && bag.book && seconds >= THRALL_WORTH ? THRALLS.find((t) => levels.magic >= t.level) : undefined;
  const blood = canCast('ancient') && bag.ancientStaff && inp.minionHp > 0 ? BLOOD.find((t) => levels.magic >= t.level) : undefined;
  // Only damage that gets through can be sent back, and a dodged hit sends nothing: the food says how much.
  const damageTaken = (use.food * FOOD_HEALS + (use.brew ?? 0) * BREW_HEALS);
  // With bodyguards about, the next hit is mostly theirs, and it goes back to them.
  const rebound = (0.75 * Math.min((inp.hitTaken * cycle) / 30, damageTaken / 2)) / (1 + (facts.minions?.length ?? 0) + (facts.alone ? 1 : 0));
  const veng = canCast('lunar') && !facts.noVengeance && levels.magic >= VENGEANCE.level && inp.hitTaken > 0;
  const charge = canCast('arceuus') && levels.magic >= DEATH_CHARGE.level;
  const running = facts.run ? energyLoss(facts.run, levels.agility) : 0;
  const needsEnergy = running > 0 || !!facts.energyDrain;
  const vigour = canCast('arceuus') && levels.magic >= VIGOUR.level;

  const tries = (spec: SpecOption | null, main: 'none' | 'thrall' | 'blood' | 'veng', dc: boolean, guthan: boolean, peach: boolean, energy: 'none' | 'potion' | 'vigour'): UpkeepPlan => {
    const items: UpkeepPlan['items'] = [];
    const casts: string[] = [];
    const notes: string[] = [];
    let runes = inp.runes;
    const cast = (spell: string, r: Runes) => {
      casts.push(spell);
      runes = merge(runes, r);
    };
    let saved = 0;
    let healed = 0;
    let prayed = 0;
    if (spec) {
      if (!spec.carried) items.push({ id: spec.id, name: spec.name, kind: 'spec', why: spec.why });
      const bars = cycle / BAR_SECONDS + (dc ? 0.15 * Math.min(1, cycle / 60) : 0);
      const n = Math.min(spec.once ? 1 : Infinity, (bars * 100) / spec.cost);
      saved += n * spec.saves;
      healed += Math.min(n * spec.heals * HEAL_USED, use.food * FOOD_HEALS * SPEC_HEAL_MOST);
      prayed += n * spec.prayer;
      if (spec.heals) notes.push(`Healing: ${spec.name} special attacks`);
    }
    if (dc) {
      cast('Death Charge', DEATH_CHARGE.runes);
      if (!spec) saved += 0.3 * Math.min(1, cycle / 60) * inp.ownSpecSaves;
    }
    if (main === 'thrall') {
      items.push({ ...bag.book!, kind: 'switch', why: `for ${thrall!.spell}: a thrall that always hits, beside your own damage` });
      cast(thrall!.spell, thrall!.runes);
      saved += extraDps(thrall!.max / 2 / (4 * TICK));
    } else if (main === 'blood') {
      if (!bag.ancientStaff!.carried) items.push({ id: bag.ancientStaff!.id, name: bag.ancientStaff!.name, kind: 'switch', why: `casts ${blood!.spell} on the bodyguards: heals a quarter of the damage` });
      cast(blood!.spell, blood!.runes);
      healed += inp.minionHp * LEECH * HEAL_USED * (/ancient sceptre/i.test(bag.ancientStaff!.name) ? 1.1 : 1);
      notes.push(`Healing: ${blood!.spell} on ${pair}, stacked, once the boss is dead`);
    } else if (main === 'veng') {
      cast('Vengeance', VENGEANCE.runes);
      saved += rebound / dps;
    }
    if (guthan) {
      for (const g of bag.guthans!) items.push({ ...g, kind: 'switch', why: "Guthan's set: heals off the bodyguards" });
      healed += inp.minionHp * LEECH * HEAL_USED;
      notes.push(`Healing: Guthan's set on ${pair} once the boss is dead`);
    }
    if (peach) {
      items.push({ ...bag.peaches!, kind: 'switch', why: `the bones of each kill become peaches: ${(facts.bones ?? 0) * 8} hitpoints` });
      healed += (facts.bones ?? 0) * 8 * HEAL_USED;
    }

    // Run energy: doses that also slow the drain, or prayer turned into energy.
    const forced = facts.energyDrain ? facts.energyDrain * cycle + use.food * FOOD_HEALS : 0;
    let energySlots = 0;
    let prayer = use.prayer * potionPoints(levels.prayer);
    if (energy === 'potion') {
      const { dose, stamina } = bag.energy!;
      const slowed = stamina ? running - energyLoss(facts.run ?? 0, levels.agility, 0.7) : 0;
      energySlots = ((running * cycle) / (dose + slowed * stamina) + forced / dose) / 4;
    } else if (energy === 'vigour') {
      cast('Vile Vigour', VIGOUR.runes);
      prayer += running * cycle + forced;
      notes.push('Run energy: Vile Vigour turns prayer points into it');
    }
    prayer = Math.max(0, prayer - prayed);

    // Healing replaces food first, then brews.
    const foodHp = (use.food + (use.brew && !bag.max.brew ? (use.brew * BREW_HEALS) / FOOD_HEALS : 0)) * FOOD_HEALS;
    const brewHp = use.brew && bag.max.brew ? use.brew * BREW_HEALS : 0;
    const food = Math.max(0, foodHp - healed) / FOOD_HEALS;
    const brew = Math.max(0, brewHp - Math.max(0, healed - foodHp) * BREWS_REPLACED) / BREW_HEALS;

    const stacks = runeStacks(runes, bag.combos);
    const pouch = stacks.slice(0, bag.pouch);
    const loose = stacks.slice(bag.pouch).map((s) => s.rune);
    // The setup's own spells brought their pouch already: `slots` counts it.
    const own = Object.keys(inp.runes).length > 0;
    const slots = inp.slots - items.length - loose.length - (pouch.length && !own ? 1 : 0);
    const late = !inp.over ? 0 : guthan ? inp.over.guthans : main === 'blood' ? inp.over.blood : inp.over.own;
    const time = Math.max(Math.min(10, cycle), cycle - saved) + late;
    const { counts, kills } = shareSlots(
      Math.max(0, slots),
      [
        { kind: 'boost', perKill: bag.endlessBoost ? 0 : time / BOOST_SECONDS, min: Math.min(1, bag.max.boost), max: Math.min(MORE_BOOSTS, bag.max.boost) },
        { kind: 'energy', perKill: energySlots, min: energySlots ? 1 : 0, max: energy === 'potion' ? bag.energy!.slots : 0 },
        { kind: 'restore', perKill: prayer / potionPoints(levels.prayer), min: prayer > 0 ? 1 : 0, max: bag.max.restore },
        { kind: 'brew', perKill: brew, min: 0, max: bag.max.brew },
        { kind: 'food', perKill: food * inp.foodFactor, min: inp.minFood, max: bag.max.food },
      ],
      Math.max(1, TRIP_SECONDS / time),
    );
    const real = Math.max(0.25, Math.min(kills, TRIP_SECONDS / time));
    const book: Book = locked ?? (main === 'blood' ? 'ancient' : main === 'veng' ? 'lunar' : main === 'thrall' || dc || energy === 'vigour' ? 'arceuus' : 'standard');
    return { book, thrall: main === 'thrall' ? thrall!.spell : null, items, pouch, loose, casts, counts, kills: real, kph: slots < 0 ? 0 : 3600 / (time + BANK_SECONDS / real), gain: Math.min(saved, cycle - (time - late)) - late - BANK_SECONDS / real, notes };
  };

  const mains = ['none', ...(thrall ? ['thrall'] : []), ...(blood ? ['blood'] : []), ...(veng ? ['veng'] : [])] as ('none' | 'thrall' | 'blood' | 'veng')[];
  const energies = !needsEnergy ? (['none'] as const) : ([...(bag.energy?.slots ? ['potion' as const] : []), ...(vigour ? ['vigour' as const] : [])] as ('none' | 'potion' | 'vigour')[]);
  // Fewest extras first: a later one has to beat it by a little.
  let best: UpkeepPlan | null = null;
  for (const energy of energies.length ? energies : (['none'] as const))
    for (const main of mains)
      for (const spec of [null, ...bag.specs])
        for (const dc of charge && (spec || inp.ownSpecSaves > 0) && (main === 'none' || main === 'thrall') ? [false, true] : [false])
          for (const guthan of bag.guthans?.length && inp.minionHp > 0 ? [false, true] : [false])
            for (const peach of bag.peaches && facts.bones ? [false, true] : [false]) {
              if (energy === 'vigour' && (main === 'blood' || main === 'veng')) continue;
              const got = tries(spec, main, dc, guthan, peach, energy);
              // A spell out of a pouch you carry anyway is free; anything that takes a slot has to earn it.
              const slotsOf = (p: UpkeepPlan) => p.items.length + p.loose.length + Number(p.pouch.length > 0);
              const more = slotsOf(got) > (best ? slotsOf(best) : 0);
              if (!best || got.kph > best.kph * (more ? WORTH_IT : 1)) best = got;
            }
  return best!;
}
