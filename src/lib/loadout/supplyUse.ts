// What a kill costs in supplies, and how a bag is shared out so nothing runs out early. PURE.
//
// USE: food (one piece), prayer (a 4-dose prayer potion or restore) and brews per kill, with the kills
// an hour they go with, from the wiki's money making guides (Money_making_guide/Killing_<boss>). They
// are what a practised player uses: `atPace` stretches them for a slower kill. A monster not listed is worked out by `estimateUse`.

import type { Monster } from '../dps/engine';
import { incomingPerSecond } from './profiles/auto';

export interface SupplyUse {
  food: number;
  prayer: number;
  brew?: number;
  /** Kills an hour, banking included: how long a kill takes a boost potion's doses. */
  kph: number;
}

const u = (kph: number, food: number, prayer: number, brew?: number): SupplyUse => ({ kph, food, prayer, ...(brew ? { brew } : {}) });

/** By the monster's name, lower case. */
export const USE: Record<string, SupplyUse> = {
  'abyssal sire': u(39, 1.4, 0.36),
  'adamant dragon': u(60, 1.67, 0.25),
  'alchemical hydra': u(25, 2.08, 0.83),
  amoxliatl: u(40, 0.5, 0.3),
  araxxor: u(43, 1.08, 0.5),
  artio: u(52, 1.38, 0.23),
  'basilisk knight': u(85, 0.59, 0.16),
  callisto: u(25, 8.4, 0.24),
  "calvar'ion": u(55, 3, 0.3),
  cerberus: u(50, 1.12, 0.72),
  'chaos elemental': u(60, 2, 0.33),
  'chaos fanatic': u(60, 0, 0.17),
  'commander zilyana': u(27, 0, 0.22, 0.41),
  'corporeal beast': u(10, 5, 0),
  'crazy archaeologist': u(27, 3.7, 0.15),
  'demonic gorilla': u(70, 0.01, 0.23),
  // Delves 1 to 8 are one kill here.
  'doom of mokhaiotl': u(6, 4, 4, 4),
  drake: u(90, 0, 0.16),
  'duke sucellus': u(34, 1.5, 0.4),
  'frost dragon': u(143, 0, 0.11),
  'general graardor': u(27, 2.78, 0.56, 0.56),
  'giant mole': u(85, 0, 0.24),
  hydra: u(80, 0.3, 0.25),
  "k'ril tsutsaroth": u(26, 0.96, 0.46),
  'king black dragon': u(30, 3, 0.5),
  kraken: u(60, 0.57, 0),
  // Its guide heals off the bodyguards (about 53 hitpoints): put back as food, lib/loadout/upkeep takes it off.
  "kree'arra": u(27, 3.2, 0.53, 0.47),
  'lizardman shaman': u(160, 0.02, 0.07),
  'mad angel': u(40, 1, 0.5),
  'maggot king': u(25, 2, 0.5),
  'mithril dragon': u(45, 2.22, 0.33),
  // In a team of about four.
  nex: u(10, 0.25, 2.6, 3),
  'phantom muspah': u(25, 3, 1),
  'rune dragon': u(50, 2, 0.3),
  sarachnis: u(30, 3, 0.5),
  scorpia: u(72, 0.42, 0.21),
  scurrius: u(40, 0.25, 0.25),
  spindel: u(60, 1.33, 0.35),
  'the hueycoatl': u(7, 2, 3.75),
  'the leviathan': u(24, 4.17, 0.67),
  'the whisperer': u(20, 1, 1.4),
  'thermonuclear smoke devil': u(80, 0, 0.24),
  'tormented demon': u(55, 0, 0.29),
  vardorvis: u(32, 4.69, 0.5),
  venenatis: u(26, 2.69, 0.58),
  vorkath: u(30, 3.33, 0.5),
  wyrm: u(150, 0, 0.09),
  yama: u(10, 5, 2.75),
  zulrah: u(20, 3, 0.5),
};

export const FOOD_HEALS = 20;

/** Ticks until a boss is back (its wiki infobox); the instanced ones without a figure are ours, about 15. */
const BACK: Record<string, number> = {
  'abyssal sire': 1, 'alchemical hydra': 43, amoxliatl: 29, araxxor: 15, artio: 11, callisto: 11, "calvar'ion": 14, cerberus: 15, 'chaos elemental': 14, 'chaos fanatic': 15,
  'commander zilyana': 150, 'corporeal beast': 50, 'crazy archaeologist': 15, 'doom of mokhaiotl': 15, 'duke sucellus': 20, 'general graardor': 150, 'giant mole': 16,
  "k'ril tsutsaroth": 150, 'king black dragon': 16, kraken: 12, "kree'arra": 150, 'mad angel': 26, 'maggot king': 9, 'phantom muspah': 50, sarachnis: 17, scorpia: 14,
  scurrius: 30, spindel: 9, 'the leviathan': 15, 'the whisperer': 30, 'thermonuclear smoke devil': 15, vardorvis: 17, venenatis: 10, vorkath: 15, yama: 15, zulrah: 15,
};
/** Killed in a team in their guides: a kill's length says nothing about one player's food. */
const IN_A_TEAM = new Set(['nex', 'the hueycoatl']);
/** Banking in a guide's hour, shared over the kills a bag of its supplies lasts. Ours. */
const GUIDE_BANK = 90;
const GUIDE_BAG = 22;
/** Past this the estimate says nothing more. */
const SLOWEST = 3;

/** Seconds of fighting in one of the guide's kills: its hour, less the boss's return and the banking. */
export function guideSeconds(name: string): number | null {
  const k = name.toLowerCase();
  const g = USE[k];
  if (!g || IN_A_TEAM.has(k)) return null;
  return Math.max(10, 3600 / g.kph - (BACK[k] ?? 3) * 0.6 - (GUIDE_BANK * (g.food + g.prayer + (g.brew ?? 0))) / GUIDE_BAG);
}

/**
 * The guide's supplies for this player's kill: one twice as long takes twice the hits and prayer. A faster
 * one is left as listed, since part of a kill is waiting that no weapon shortens. `guards`: seconds
 * spent on bodyguards, who hit as well, and what the guide's player spends.
 */
export function atPace(name: string, seconds: number, guards?: { own: number; guide: number }): SupplyUse | null {
  const g = USE[name.toLowerCase()];
  const ref = guideSeconds(name);
  if (!g || !ref || !Number.isFinite(seconds) || seconds <= ref) return g ?? null;
  const by = Math.min(SLOWEST, Math.max(1, (seconds + (guards?.own ?? 0)) / (ref + (guards?.guide ?? 0))));
  return { food: g.food * by, prayer: g.prayer * by, ...(g.brew ? { brew: g.brew * by } : {}), kph: 3600 / (3600 / g.kph + seconds - ref) };
}
/**
 * The rough hits a second (profiles/auto) come out about twice what the listed fights cost, whose
 * players dodge and heal; the prayer drain about half, theirs being on before and between kills.
 */
const DODGED = 0.5;
const BETWEEN_KILLS = 2;
/** Prayer points a second: a protection prayer (12) and a top damage prayer (24) over 60 + 2 x a bonus of 20. */
const DRAIN = 36 / (60 + 2 * 20) / 0.6;
/** Points a 4-dose potion gives back: 4 x (7 + a quarter of the level). */
export const potionPoints = (prayer: number) => 4 * (7 + Math.floor(prayer / 4));

/** Seconds between kills: a boss comes back, the next of a room of monsters is a few steps away. */
const NEXT_BOSS = 15;
const NEXT_MOB = 2;

/** `room`: others stand about it; `pile`: how many attack at once while each `seconds` kill goes on. */
export function estimateUse(m: Monster, seconds: number, prayerLevel: number, room = false, pile = 1): SupplyUse {
  const t = Number.isFinite(seconds) ? seconds : 60;
  return {
    food: ((incomingPerSecond(m) ?? 1) * t * pile * DODGED) / FOOD_HEALS,
    prayer: (t * DRAIN * BETWEEN_KILLS) / potionPoints(prayerLevel),
    kph: 3600 / (t + (room ? NEXT_MOB / pile : NEXT_BOSS)),
  };
}

export const supplyUseOf = (m: Monster, seconds: number, prayerLevel: number, room = false, pile = 1, guards?: { own: number; guide: number }): SupplyUse => (pile > 1 ? null : atPace(m.n, seconds, guards)) ?? estimateUse(m, seconds, prayerLevel, room, pile);

export interface ShareLine<K extends string> {
  kind: K;
  /** Slots used up by one kill. */
  perKill: number;
  /** Slots brought whatever the kill costs (a bit of food for a mistake). */
  min: number;
  /** The most the player can bring. */
  max: number;
}

/**
 * `slots` shared so the lines run out together: each slot goes to whatever would run out first. What
 * no kill uses gets its `min` only, and nothing is brought past `maxKills`: those slots stay free. Returns the counts and the kills they last
 * (a line the player has none of says nothing about that).
 */
export function shareSlots<K extends string>(slots: number, lines: ShareLine<K>[], maxKills = Infinity): { counts: Record<K, number>; kills: number } {
  const counts = Object.fromEntries(lines.map((l) => [l.kind, 0])) as Record<K, number>;
  let left = slots;
  for (const l of lines) {
    counts[l.kind] = Math.min(l.min, l.max, left);
    left -= counts[l.kind];
  }
  const lasts = (l: ShareLine<K>) => (l.perKill > 0 ? counts[l.kind] / l.perKill : Infinity);
  while (left > 0) {
    const next = lines.filter((l) => l.perKill > 0 && counts[l.kind] < l.max && lasts(l) < maxKills).sort((a, b) => lasts(a) - lasts(b))[0];
    if (!next) break;
    counts[next.kind]++;
    left--;
  }
  return { counts, kills: Math.min(...lines.filter((l) => l.max > 0).map(lasts)) };
}
