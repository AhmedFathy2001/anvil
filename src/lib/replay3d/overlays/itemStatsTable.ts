/**
 * Item Stats' table of consumables (ItemStatChanges): which item ids change which stats, and how.
 * Machine-translated from RuneLite's ItemStatChanges.java, its ItemID names resolved to ids (gameval
 * ItemID); the effects themselves are itemStats.ts.
 * Adapted from RuneLite (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 */
import {
  AGILITY, ATTACK, COOKING, CRAFTING, DEFENCE, FARMING, FIREMAKING, FISHING, FLETCHING, HERBLORE, HITPOINTS, HUNTER, MAGIC, MINING, PRAYER, RANGED, RUNECRAFT, RUN_ENERGY, SAILING, SLAYER, SMITHING, STRENGTH, THIEVING, WOODCUTTING,
  ambrosia, ancientBrew, anglerfish, boost, boostedStatBoost, cappedStatBoost, castleWarsBandage, caveNightshade, combo, cookedBream, cookedMossLizard, dec, dwarvenRockCake, food, heal, locatorOrb, mixedPotion, moonlightPotion, nettleTeaRunEnergy, perc, prayerPotion, range, saradominBrew, simpleStatBoost, spicyStew, staminaPotion, sunlightMoth, superRestore,
  itemStatTooltips, statSource,
  type Effect, type ItemStatSettings, type ItemStatTick,
} from './itemStats';
import { itemStatsTable } from './itemEquipStats';

export const ATTACK_POT = boost(ATTACK, perc(.10, 3));
export const STRENGTH_POT = boost(STRENGTH, perc(.10, 3));
export const DEFENCE_POT = boost(DEFENCE, perc(.10, 3));
export const SUPER_ATTACK_POT = boost(ATTACK, perc(.15, 5));
export const SUPER_STRENGTH_POT = boost(STRENGTH, perc(.15, 5));
export const SUPER_DEFENCE_POT = boost(DEFENCE, perc(.15, 5));

let table: Map<number, Effect> | null = null;

/** Item id to its effect (built on first use). */
export function itemStatChanges(): ReadonlyMap<number, Effect> {
  if (table) return table;
  const effects = new Map<number, Effect>();
  const add = (effect: Effect, ...items: number[]) => {
    for (const item of items) effects.set(item, effect);
  };
  add(food(-5), 3146);
  add(food(1), 1942, 1957, 1965, 2130, 1871, 319, 4237, 2128,
    7943, 4291, 4293);
  add(food(2), 1982, 1869, 1963, 3162, 2108, 2112, 2110,
    2118, 2116, 7072, 1985, 1969, 2102, 2104, 2106,
    2120, 2122, 2124, 2126, 2162, 7070, 9994, 4485);
  add(food(3), 315, 2142, 2140, 11324, 1973, 1861, 2152, 1875,
    9996, 11916, 9052, 11439, 11437, 11435,
    11433);
  add(food(4), 325, 1891, 1893, 1895, 1977, 6701, 403, 2955,
    5817, 5815, 5813, 5811, 4012);
  add(food(5), 2309, 347, 1897, 1899, 1901, 3228, 7062,
    7082, 7084, 2325, 2333, 11326, 20856, 24785,
    7078, 4014, 7573, 7575, 7572, 7574);
  add(food(6), 355, 2327, 2331, 20871, 9980, 6965,
    6963, 6961, 6962, 337, 5749, 5897, 5895, 5893,
    5891, 25631, 4517, 11507, 11505, 11962,
    11960, 21997, 21994, 22224,
    22221, 11475, 11473, 11503, 11501);
  add(food(7), 6794, 333, 339, 2289, 2291, 2323, 2335, 7223,
    2239, 2209, 2241, 2213);
  add(food(8), 351, 9988, 2293, 2295, 2237, 2205, 2243,
    2217, 7064, 20873, 6883, 20858, 31689);
  add(food(9), 2036, 2048, 2034, 2084, 329, 2297,
    2299);
  add(food(10), 361, 7521, 7086, 2878, 7934, 22929,
    26149);
  add(food(11), 10136, 2003, 2301, 2303, 7530,
    2227, 2281, 2219, 2253, 2221, 2255, 2223,
    2259, 2225, 2277, 7066, 20875, 2149, 20860, 4016);
  add(food(12), 379, 2233, 2191, 2235, 2195);
  add(food(13), 365, 7068);
  add(food(14), 6703, 7054, 373, 20877, 1959, 1961, 20862,
    2343, 31695);
  add(food(15), 2231, 2187, 2229, 2185, 7568, 31556);
  add(food(16), 7946, 6705, 7056, 25960, 25958);
  add(food(17), 20864, 20879, 32312, 31564);
  add(food(18), 3144, 24595, 23533, 33820);
  add(food(19), 2011, 1883, 1885, 31703);
  add(food(20), 7058, 385, 20866, 20881, 7579, 20390, 23874, 31174, 32336);
  add(food(21), 397);
  add(food(22), 391, 24589, 11936, 7060, 33802);
  add(food(23), 20868, 20883);
  add(food(24), 32352);
  add(food(26), 33628);
  add(anglerfish(), 13441, 24592);
  add(food((maxHP: number) => Math.ceil(maxHP * .06)), 5504);
  add(food((maxHP: number) => Math.ceil(maxHP * .05)), 5984);
  add(food(perc(.1, 1)), 5988, 7088);
  add(cookedBream(), 29217);
  add(cookedMossLizard(), 29077);
  add(combo(food(1), boost(DEFENCE, perc(.02, 1))), 1967);
  add(combo(food(8), heal(RUN_ENERGY, 5)), 5972);
  add(combo(food(3), boost(ATTACK, perc(.02, 2))), 1978);
  add(combo(food(3), nettleTeaRunEnergy()), 4239, 4240, 4242, 4243);
  add(range(food(5), food(7)), 3369);
  add(range(food(5), food(8)), 3371);
  add(range(food(7), food(9)), 3373);
  add(range(food(7), food(10)), 6297, 6299);
  add(combo(food(8), food(6)), 29149);
  add(combo(food(9), food(8)), 29152);
  add(combo(food(11), food(8)), 29137);
  add(combo(food(13), food(10), heal(RUN_ENERGY, 10)), 29134);
  add(combo(food(12), food(9)), 29140);
  add(combo(food(14), food(12)), 29143);
  add(cappedStatBoost(HITPOINTS, () => 18, (max: number) => Math.min(Math.trunc(max * 0.2), 10)), 32320);
  add(combo(food(19), heal(RUN_ENERGY, 20)), 32328);
  add(combo(food(22), heal(PRAYER, 5)), 32344);
  add(combo(food(9), boost(STRENGTH, 2)), 33109);

  // Dorgeshuun Cuisine
  add(food(2), 10964, 10963, 10969, 10965, 10962, 10961, 10960,
    10966, 10968, 10967);
  add(food(3), 10970);
  add(range(food(3), food(6)), 5004);
  add(range(food(6), food(10)), 3381);
  add(range(food(8), food(12)), 5003);
  add(food(10), 10971);

  // Alcoholic Beverages
  // Many of these retrieved from https://oldschool.runescape.wiki/w/Temporary_skill_drain
  add(combo(food(11), dec(ATTACK, 2)), 1993);
  add(combo(food(14), dec(ATTACK, 3)), 7919);
  add(combo(food(7), dec(ATTACK, 2)), 1989);
  add(dec(ATTACK, 3), 1991);
  add(combo(food(5), simpleStatBoost(STRENGTH, true, perc(.05, 1)), boostedStatBoost(ATTACK, false, perc(.02, -3))), 2038, 2080, 2021, 2019, 2015, 2017);
  add(combo(food(7), simpleStatBoost(STRENGTH, true, perc(.05, 2)), boostedStatBoost(ATTACK, false, perc(.02, -3))), 2028, 2064);
  add(combo(food(5), simpleStatBoost(STRENGTH, true, perc(.05, 2)), boostedStatBoost(ATTACK, false, perc(.02, -3))), 2032, 2092, 2030, 2074);
  add(combo(food(5), simpleStatBoost(STRENGTH, true, perc(.06, 1)), boostedStatBoost(ATTACK, false, perc(.02, -3))), 2040, 2054);
  add(combo(food(3), simpleStatBoost(STRENGTH, true, perc(.04, 1)), boostedStatBoost(ATTACK, false, perc(.05, -3))), 1915);
  add(combo(food(1), boost(STRENGTH, perc(.02, 1)), boostedStatBoost(ATTACK, false, perc(.06, -1))), 1917, 7740);
  add(combo(food(4), boost(STRENGTH, perc(.04, 2)), boostedStatBoost(ATTACK, false, perc(.1, -2))), 3803);
  add(combo(food(15), boost(STRENGTH, perc(.1, 2)), boostedStatBoost(ATTACK, false, perc(.5, -4))), 3801);
  add(combo(boost(ATTACK, 5), boost(STRENGTH, 5), heal(MAGIC, -5), heal(PRAYER, -5)), 24774);
  add(combo(food(1), boost(STRENGTH, 2), boostedStatBoost(ATTACK, false, perc(.05, -2))), 1905, 5779, 5781, 5783, 5785, 7744);
  add(combo(food(1), boost(STRENGTH, 3), boostedStatBoost(ATTACK, false, perc(.05, -3))), 5739, 5859, 5861, 5863, 5865);
  add(combo(food(1), boost(WOODCUTTING, 1), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2))), 5751, 5819, 5821, 5823, 5825);
  add(combo(food(2), boost(WOODCUTTING, 2), boostedStatBoost(ATTACK, false, perc(.02, -3)), boostedStatBoost(STRENGTH, false, perc(.02, -3))), 5753, 5899, 5901, 5903, 5905);
  add(combo(food(1), boost(THIEVING, 1), boost(ATTACK, 1),  boostedStatBoost(DEFENCE, false, perc(.06, -3)), boostedStatBoost(STRENGTH, false, perc(.06, -3))), 4627);
  add(combo(food(1), simpleStatBoost(COOKING, true, perc(.05, 1)), boostedStatBoost(ATTACK, false, perc(.05, -2)), boostedStatBoost(STRENGTH, false, perc(.05, -2))), 5755, 5827, 5829, 5831, 5833, 7754);
  add(combo(food(2), simpleStatBoost(COOKING, true, perc(.05, 2)), boostedStatBoost(ATTACK, false, perc(.05, -3)), boostedStatBoost(STRENGTH, false, perc(.05, -3))), 5757, 5907, 5909, 5911, 5913);
  add(combo(food(1), boost(FARMING, 1), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2))), 5763, 5843, 5845, 5847, 5849, 7752);
  add(combo(food(2), boost(FARMING, 2), boostedStatBoost(ATTACK, false, perc(.02, -3)), boostedStatBoost(STRENGTH, false, perc(.02, -3))), 5765, 5923, 5925, 5927, 5929);
  add(combo(food(1), boost(STRENGTH, 2), boostedStatBoost(ATTACK, false, perc(.05, -2))), 1911, 5803, 5805, 5807, 5809, 7748);
  add(combo(food(2), boost(STRENGTH, 3), boostedStatBoost(ATTACK, false, perc(.05, -2))), 5745, 5883, 5885, 5887, 5889);
  add(combo(food(1), boost(MINING, 1), boost(SMITHING, 1), boostedStatBoost(ATTACK, false, perc(.04, -2)), boostedStatBoost(DEFENCE, false, perc(.04, -2)), boostedStatBoost(STRENGTH, false, perc(.04, -2))), 1913, 5771, 5773, 5775, 5777);
  add(combo(food(2), boost(MINING, 2), boost(SMITHING, 2), boostedStatBoost(ATTACK, false, perc(.04, -3)), boostedStatBoost(DEFENCE, false, perc(.04, -3)), boostedStatBoost(STRENGTH, false, perc(.04, -3))), 5747, 5851, 5853, 5855, 5857);
  add(combo(food(1), boost(SMITHING, 4), dec(ATTACK, 2), dec(RANGED, 2), dec(MAGIC, 2)), 27014);
  add(combo(food(1), boost(HERBLORE, 1), boostedStatBoost(ATTACK, false, perc(.04, -2)), boostedStatBoost(DEFENCE, false, perc(.04, -2)), boostedStatBoost(STRENGTH, false, perc(.04, -2))), 1909, 5787, 5789, 5791, 5793, 7746);
  add(combo(food(2), boost(HERBLORE, 2), boostedStatBoost(ATTACK, false, perc(.04, -3)), boostedStatBoost(DEFENCE, false, perc(.04, -3)), boostedStatBoost(STRENGTH, false, perc(.04, -3))), 5743, 5867, 5869, 5871, 5873);
  add(combo(food(1), boost(SLAYER, 2), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(DEFENCE, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2))), 5759, 5835, 5837, 5839, 5841);
  add(combo(food(2), boost(SLAYER, 4), boostedStatBoost(ATTACK, false, perc(.02, -3)), boostedStatBoost(DEFENCE, false, perc(.02, -3)), boostedStatBoost(STRENGTH, false, perc(.02, -3))), 5761, 5915, 5917, 5919, 5921);
  add(combo(food(1), simpleStatBoost(MAGIC, true, perc(.02, 2)), boostedStatBoost(ATTACK, false, perc(.05, -1)), boostedStatBoost(DEFENCE, false, perc(.05, -1)), boostedStatBoost(STRENGTH, false, perc(.05, -1))), 1907, 5795, 5797, 5799, 5801);
  add(combo(food(2), simpleStatBoost(MAGIC, true, perc(.02, 3)), boostedStatBoost(ATTACK, false, perc(.05, -2)), boostedStatBoost(DEFENCE, false, perc(.05, -2)), boostedStatBoost(STRENGTH, false, perc(.05, -2))), 5741, 5875, 5877, 5879, 5881);
  add(combo(food(14), boost(STRENGTH, 3), boost(MINING, 1), heal(PRAYER, perc(.06, -1)), boostedStatBoost(AGILITY, false, perc(.09, -3)), boostedStatBoost(ATTACK, false, perc(.06, -1)), boostedStatBoost(DEFENCE, false, perc(.08, -2)), boostedStatBoost(HERBLORE, false, perc(.06, -1)), boostedStatBoost(MAGIC, false, perc(.05, -1)), boostedStatBoost(RANGED, false, perc(.06, -1))), 7157);
  add(combo(food(2), heal(PRAYER, perc(.04, -2))), 22430);
  add(combo(food(1), boost(AGILITY, 1), heal(STRENGTH, -1)), 23948);
  add(combo(boost(RANGED, 4), boostedStatBoost(STRENGTH, false, perc(.04, -2)), boostedStatBoost(MAGIC, false, perc(.04, -2))), 25826);
  add(combo(food(1), boost(HUNTER, 2), dec(STRENGTH, 1), dec(ATTACK, 2)), 29277);
  add(combo(food(1), boost(AGILITY, 1), boost(STRENGTH, 1), boostedStatBoost(ATTACK, false, perc(.05, -1))), 29409);
  add(combo(food(5), boost(STRENGTH, perc(.05, 1)), boostedStatBoost(ATTACK, false, perc(0.02, -3))), 29418);
  add(combo(food(5), boost(STRENGTH, perc(.05, 1)), boostedStatBoost(ATTACK, false, perc(0.02, -3))), 29421);
  add(combo(food(5), boost(STRENGTH, 5), boostedStatBoost(ATTACK, false, perc(.02, -3))), 28896);
  add(combo(food(16), boost(WOODCUTTING, 1), heal(ATTACK, -5), heal(FLETCHING, -1)), 29415);
  add(combo(food(1), boost(MAGIC, 1), boost(MINING, 1), boostedStatBoost(ATTACK, false, perc(.05, -3)), boostedStatBoost(DEFENCE, false, perc(.05, -3))), 29412);
  add(combo(food(16), boost(HUNTER, 1), dec(ATTACK, 5), dec(SLAYER, 1)), 29944);
  add(combo(food(16), boost(FIREMAKING, 1), dec(ATTACK, 5), dec(COOKING, 1)), 29947);
  add(combo(food(16), boost(FARMING, 1), dec(ATTACK, 5), dec(HERBLORE, 1)), 29952);
  add(combo(food(16), boost(RUNECRAFT, 1), dec(ATTACK, 5), dec(FIREMAKING, 1)), 29955);
  add(combo(food(16), boost(PRAYER, 1), dec(ATTACK, 5), dec(THIEVING, 1)), 29958);
  add(combo(food(16), boost(HERBLORE, 1), dec(ATTACK, 5), dec(FARMING, 1)), 29963);
  add(combo(food(16), boost(SLAYER, 1), dec(ATTACK, 5), dec(AGILITY, 1)), 29966);
  add(combo(boost(SAILING, 1), boost(MAGIC, 2), dec(ATTACK, 2)), 31814);
  add(combo(boost(SAILING, 1), boost(RANGED, 2), boost(STRENGTH, 2), dec(MAGIC, 2)), 31817);
  add(combo(boost(SAILING, 2), boost(FISHING, 2), dec(ATTACK, 2)), 31820);
  add(combo(boost(SAILING, 3), boost(COOKING, 2), dec(AGILITY, 2)), 31811);
  add(combo(boost(SAILING, 4), dec(THIEVING, 2)), 31823);
  add(combo(boost(SLAYER, 1), boostedStatBoost(SAILING, false, perc(.02, -2)), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2)), boostedStatBoost(DEFENCE, false, perc(.02, -2))), 31258);
  add(combo(boost(FISHING, 1), boostedStatBoost(SAILING, false, perc(.02, -2)), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2)), boostedStatBoost(DEFENCE, false, perc(.02, -2))), 31255);
  add(combo(boost(HUNTER, 1), boostedStatBoost(SAILING, false, perc(.02, -2)), boostedStatBoost(ATTACK, false, perc(.02, -2)), boostedStatBoost(STRENGTH, false, perc(.02, -2)), boostedStatBoost(DEFENCE, false, perc(.02, -2))), 31261);

  // Sq'irk Juice
  add(heal(RUN_ENERGY, 5), 10851);
  add(combo(heal(RUN_ENERGY, 10), boost(THIEVING, 1)), 10848);
  add(combo(heal(RUN_ENERGY, 15), boost(THIEVING, 2)), 10850);
  add(combo(heal(RUN_ENERGY, 20), boost(THIEVING, 3)), 10849);

  // Combat potions
  const combatPot = combo(ATTACK_POT, STRENGTH_POT);
  const magicEssence = boost(MAGIC, 3);
  const magicPot = boost(MAGIC, 4);
  const imbuedHeart = boost(MAGIC, perc(.10, 1));
  const rangingPot = boost(RANGED, perc(.10, 4));
  const superMagicPot = boost(MAGIC, perc(.15, 5));
  const superRangingPot = boost(RANGED, perc(.15, 5));
  const divinePot = heal(HITPOINTS, -10);
  const zamorakBrew = combo(boost(ATTACK, perc(.20, 2)), boost(STRENGTH, perc(.12, 2)), heal(PRAYER, perc(.10, 0)), boostedStatBoost(DEFENCE, false, perc(.10, -2)), boostedStatBoost(HITPOINTS, false, perc(-.12, 0)));
  const ancientBrewPot = ancientBrew(.05, 2);
  add(ATTACK_POT, 125, 123, 121, 2428);
  add(STRENGTH_POT, 119, 117, 115, 113);
  add(DEFENCE_POT, 137, 135, 133, 2432);
  add(magicPot, 3046, 3044, 3042, 3040);
  add(rangingPot, 173, 171, 169, 2444,
    23551, 23553, 23555, 23557);
  add(combatPot, 9745, 9743, 9741, 9739,
    26150, 26151, 26152, 26153);
  add(SUPER_ATTACK_POT, 149, 147, 145, 2436);
  add(SUPER_STRENGTH_POT, 161, 159, 157, 2440);
  add(SUPER_DEFENCE_POT, 167, 165, 163, 2442);
  add(magicEssence, 9024, 9023, 9022, 9021);
  add(combo(SUPER_ATTACK_POT, SUPER_STRENGTH_POT, SUPER_DEFENCE_POT), 12701, 12699, 12697, 12695,
    33818, 33817, 33816, 33815);
  add(zamorakBrew, 193, 191, 189, 2450);
  add(saradominBrew(0.15, 0.2, 0.1, 2, 2), 6691, 6689, 6687,
    6685, 23575, 23577, 23579, 23581);
  add(superRangingPot, 11725, 11724, 11723, 11722);
  add(superMagicPot, 11729, 11728, 11727, 11726);
  add(combo(rangingPot, SUPER_DEFENCE_POT), 22470, 22467, 22464, 22461);
  add(combo(magicPot, SUPER_DEFENCE_POT), 22458, 22455, 22452, 22449);
  add(combo(magicPot, divinePot), 23754, 23751, 23748, 23745);
  add(combo(rangingPot, divinePot), 23742, 23739, 23736, 23733);
  add(combo(SUPER_ATTACK_POT, divinePot), 23706, 23703, 23700, 23697);
  add(combo(SUPER_STRENGTH_POT, divinePot), 23718, 23715, 23712, 23709);
  add(combo(SUPER_DEFENCE_POT, divinePot), 23730, 23727, 23724, 23721);
  add(combo(SUPER_ATTACK_POT, SUPER_STRENGTH_POT, SUPER_DEFENCE_POT, divinePot), 23694, 23691, 23688, 23685);
  add(combo(rangingPot, SUPER_DEFENCE_POT, divinePot), 24644, 24641, 24638, 24635);
  add(combo(magicPot, SUPER_DEFENCE_POT, divinePot), 24632, 24629, 24626, 24623);
  add(combo(SUPER_ATTACK_POT, SUPER_STRENGTH_POT, SUPER_DEFENCE_POT, rangingPot, imbuedHeart),
    25159, 25160, 25161, 25162);
  add(combo(SUPER_ATTACK_POT, SUPER_STRENGTH_POT),
    23543, 23545, 23547, 23549);
  add(ancientBrewPot, 26346, 26344, 26342, 26340);
  add(ancientBrew(.08, 3), 27638, 27635, 27632, 27629);
  add(moonlightPotion({ attack: ATTACK_POT, strength: STRENGTH_POT, defence: DEFENCE_POT, superAttack: SUPER_ATTACK_POT, superStrength: SUPER_STRENGTH_POT, superDefence: SUPER_DEFENCE_POT }), 29083, 29082, 29081, 29080);
  add(combo(boost(HITPOINTS, perc(.10, 2)), boost(RANGED, perc(.10, 4)), boostedStatBoost(ATTACK, false, perc(.10, -2)), boostedStatBoost(STRENGTH, false, perc(.10, -2)), boostedStatBoost(DEFENCE, false, perc(.10, -2)), boostedStatBoost(MAGIC, false, perc(.10, -2))),
    31659, 31656, 31653, 31650);
  add(saradominBrew(0.15, 0.2, 0.0, 2, 1), 33814, 33813, 33812, 33811);

  // Mixed combat potions
  add(mixedPotion(3, ATTACK_POT), 11431, 11429);
  add(mixedPotion(3, STRENGTH_POT), 11441, 11443);
  add(mixedPotion(3, combatPot), 11447, 11445);
  add(mixedPotion(6, DEFENCE_POT), 11459, 11457);
  add(mixedPotion(6, magicPot), 11515, 11513);
  add(mixedPotion(6, rangingPot), 11511, 11509);
  add(mixedPotion(6, SUPER_ATTACK_POT), 11471, 11469);
  add(mixedPotion(6, SUPER_STRENGTH_POT), 11487, 11485);
  add(mixedPotion(6, SUPER_DEFENCE_POT), 11499, 11497);
  add(mixedPotion(6, magicEssence), 11491, 11489);
  add(mixedPotion(6, zamorakBrew), 11523, 11521);
  add(mixedPotion(6, ancientBrewPot), 26353, 26350);

  // Regular overload (NMZ)
  add(combo(SUPER_ATTACK_POT, SUPER_STRENGTH_POT, SUPER_DEFENCE_POT, superRangingPot, superMagicPot, heal(HITPOINTS, -50)), 11733, 11732, 11731, 11730);
  // Blighted overload (DMM)
  add(combo(boost(ATTACK, perc(.15, 8)), boost(STRENGTH, perc(.15, 8)), boostedStatBoost(DEFENCE, false, perc(.1, -1)), boost(RANGED, perc(.1, 7)), boost(MAGIC, perc(.1, 1)), heal(HITPOINTS, -10)), 29640, 29637, 29634, 29631);

  // Bandages (Castle Wars)
  add(castleWarsBandage(), 4049);

  // Bandages (Theatre of Blood entry mode)
  add(combo(food(20), heal(PRAYER, perc(0.25, 5)), heal(RUN_ENERGY, 20), boost(ATTACK, perc(0.15, 4)), boost(STRENGTH, perc(0.15, 4)), boost(DEFENCE, perc(0.15, 4)), rangingPot, magicPot), 25730);

  // Recovery potions
  const restorePot = combo(heal(ATTACK, perc(.30, 10)), heal(STRENGTH, perc(.30, 10)), heal(DEFENCE, perc(.30, 10)), heal(RANGED, perc(.30, 10)), heal(MAGIC, perc(.30, 10)));
  const energyPot = heal(RUN_ENERGY, 15);
  const prayerPot = prayerPotion(7);
  const superEnergyPot = heal(RUN_ENERGY, 20);
  const superRestorePot = superRestore(.25, 8);
  const staminaPot = staminaPotion(20);
  const remedyHeal = perc(0.16, 6);
  add(restorePot, 131, 129, 127, 2430);
  add(energyPot, 3014, 3012, 3010, 3008);
  add(prayerPot, 143, 141, 139, 2434);
  add(superEnergyPot, 3022, 3020, 3018, 3016);
  add(superRestorePot, 3030, 3028, 3026, 3024,
    24605, 24603, 24601, 24598,
    23567, 23569, 23571, 23573,
    33810, 33809, 33808, 33807);
  add(superRestore(.30, 4), 10931, 10929, 10927, 10925,
    23559, 23561, 23563, 23565);
  add(combo(heal(ATTACK, remedyHeal), heal(STRENGTH, remedyHeal), heal(DEFENCE, remedyHeal), heal(RANGED, remedyHeal), heal(MAGIC, remedyHeal)), 27211, 27208, 27205, 27202);
  add(staminaPot, 12631, 12629, 12627, 12625,
    33806, 33805, 33804, 33803);
  add(staminaPotion(40), 31647, 31644, 31641, 31638);
  add(heal(RUN_ENERGY, 40), 31623, 31620, 31617, 31614);
  add(combo(heal(HITPOINTS, 99), heal(PRAYER, 99), heal(RUN_ENERGY, 100)), 33819);

  // Mixed recovery potions
  add(mixedPotion(3, restorePot), 11451, 11449);
  add(mixedPotion(3, energyPot), 11455, 11453);
  add(mixedPotion(6, prayerPot), 11467, 11465);
  add(mixedPotion(6, superEnergyPot), 11483, 11481);
  add(mixedPotion(6, superRestorePot), 11495, 11493);
  add(mixedPotion(6, staminaPot), 12635, 12633);

  // Chambers of Xeric potions (+)
  const coxPlusPotionBoost = perc(.16, 6);
  add(combo(boost(ATTACK, coxPlusPotionBoost), boost(STRENGTH, coxPlusPotionBoost), boost(DEFENCE, coxPlusPotionBoost), boost(RANGED, coxPlusPotionBoost), boost(MAGIC, coxPlusPotionBoost), heal(HITPOINTS, -50)), 20993, 20994, 20995, 20996);
  add(combo(boost(ATTACK, coxPlusPotionBoost), boost(STRENGTH, coxPlusPotionBoost), boost(DEFENCE, coxPlusPotionBoost)), 20921, 20922, 20923, 20924);
  add(combo(boost(RANGED, coxPlusPotionBoost), boost(DEFENCE, coxPlusPotionBoost)), 20933, 20934, 20935, 20936);
  add(combo(boost(MAGIC, coxPlusPotionBoost), boost(DEFENCE, coxPlusPotionBoost)), 20945, 20946, 20947, 20948);
  add(superRestore(.30, 11), 20957, 20958, 20959, 20960);
  add(saradominBrew(0.15, 0.2, 0.1, 5, 4), 20981, 20982, 20983, 20984);

  // Chambers of Xeric potions
  const coxPotionBoost = perc(.13, 5);
  add(combo(boost(ATTACK, coxPotionBoost), boost(STRENGTH, coxPotionBoost), boost(DEFENCE, coxPotionBoost), boost(RANGED, coxPotionBoost), boost(MAGIC, coxPotionBoost), heal(HITPOINTS, -50)), 20989, 20990, 20991, 20992);
  add(combo(boost(ATTACK, coxPotionBoost), boost(STRENGTH, coxPotionBoost), boost(DEFENCE, coxPotionBoost)), 20917, 20918, 20919, 20920);
  add(combo(boost(RANGED, coxPotionBoost), boost(DEFENCE, coxPotionBoost)), 20929, 20930, 20931, 20932);
  add(combo(boost(MAGIC, coxPotionBoost), boost(DEFENCE, coxPotionBoost)), 20941, 20942, 20943, 20944);

  // Chambers of Xeric potions (-)
  const coxMinusPotionBoost = perc(.10, 4);
  add(combo(boost(ATTACK, coxMinusPotionBoost), boost(STRENGTH, coxMinusPotionBoost), boost(DEFENCE, coxMinusPotionBoost), boost(RANGED, coxMinusPotionBoost), boost(MAGIC, coxMinusPotionBoost), heal(HITPOINTS, -50)), 20985, 20986, 20987, 20988);
  add(combo(boost(ATTACK, coxMinusPotionBoost), boost(STRENGTH, coxMinusPotionBoost), boost(DEFENCE, coxMinusPotionBoost)), 20913, 20914, 20915, 20916);
  add(combo(boost(RANGED, coxMinusPotionBoost), boost(DEFENCE, coxMinusPotionBoost)), 20925, 20926, 20927, 20928);
  add(combo(boost(MAGIC, coxMinusPotionBoost), boost(DEFENCE, coxMinusPotionBoost)), 20937, 20938, 20939, 20940);

  // Tombs of Amascut consumables
  const nectarDrain = perc(0.2, -5);
  const saltBoost = perc(.16, 11);
  const tearsRestore = perc(.25, 3);
  add(combo(boost(HITPOINTS, 20), prayerPot), 27351);
  add(ambrosia(), 27349, 27347);
  add(combo(heal(PRAYER, 8), heal(PRAYER, (8 * 9))), 27337, 27335);
  add(combo(simpleStatBoost(HITPOINTS, true, perc(.15, 3)), boostedStatBoost(ATTACK, false, nectarDrain), boostedStatBoost(STRENGTH, false, nectarDrain), boostedStatBoost(DEFENCE, false, nectarDrain), boostedStatBoost(RANGED, false, nectarDrain), boostedStatBoost(MAGIC, false, nectarDrain)), 27321, 27319, 27317, 27315);
  add(combo(heal(HITPOINTS, 5), heal(HITPOINTS, 5 * 20)), 27325, 27323);
  add(combo(simpleStatBoost(ATTACK, true, saltBoost), simpleStatBoost(STRENGTH, true, saltBoost), simpleStatBoost(DEFENCE, true, saltBoost), simpleStatBoost(RANGED, true, saltBoost), simpleStatBoost(MAGIC, true, saltBoost)), 27345, 27343);
  add(combo(heal(PRAYER, perc(.25, 10)), heal(ATTACK, tearsRestore), heal(STRENGTH, tearsRestore), heal(DEFENCE, tearsRestore), heal(RANGED, tearsRestore), heal(MAGIC, tearsRestore)), 27333, 27331, 27329, 27327);

  // Skill potions
  const agilityPot = boost(AGILITY, 3);
  const fishingPot = boost(FISHING, 3);
  const hunterPot = boost(HUNTER, 3);
  add(agilityPot, 3038, 3036, 3034, 3032);
  add(fishingPot, 155, 153, 151, 2438);
  add(boost(FISHING, 6), 31611, 31608, 31605, 31602);
  add(hunterPot, 10004, 10002, 10000, 9998);
  add(boost(HUNTER, 6), 31635, 31632, 31629, 31626);
  add(combo(boost(HITPOINTS, 5), heal(RUN_ENERGY, 5)), 4423, 4421, 4419, 4417);

  // Mixed skill potions
  add(mixedPotion(6, agilityPot), 11463, 11461);
  add(mixedPotion(6, fishingPot), 11479, 11477);
  add(mixedPotion(6, hunterPot), 11519, 11517);

  // Misc/run energy
  add(combo(food(3), range(heal(RUN_ENERGY, 5), heal(RUN_ENERGY, 10))), 6469);
  add(heal(RUN_ENERGY, 30), 464);
  add(heal(RUN_ENERGY, 50), 9475);
  add(combo(food(12), heal(RUN_ENERGY, 50)), 6311);

  // Pies
  add(combo(heal(HITPOINTS, 6), boost(FARMING, 3)), 7178, 7180);
  add(combo(heal(HITPOINTS, 6), boost(FISHING, 3)), 7188, 7190);
  add(combo(heal(HITPOINTS, 7), boost(HERBLORE, 4)), 19662, 19659);
  add(combo(heal(HITPOINTS, 8), boost(CRAFTING, 4)), 21690, 21687);
  add(combo(heal(HITPOINTS, 8), boost(FISHING, 5)), 7198, 7200);
  add(combo(heal(HITPOINTS, 11), boost(SLAYER, 5), boost(RANGED, 4)), 7208, 7210);
  add(combo(heal(HITPOINTS, 11), boost(AGILITY, 5), heal(RUN_ENERGY, 10)), 7218, 7220);
  add(combo(heal(HITPOINTS, 10), boost(FLETCHING, 4)), 22795, 22792);

  // Other
  add(combo(range(food(1), food(3)), heal(RUN_ENERGY, 10)), 10476);
  add(spicyStew(), 7479);
  add(imbuedHeart, 20724);
  add(boost(MAGIC, perc(.10, 4)), 27641);
  add(combo(boost(ATTACK, 2), boost(STRENGTH, 1), heal(PRAYER, 1), heal(DEFENCE, -1)), 247);
  add(caveNightshade(), 2398);
  add(combo(food(15), heal(PRAYER, perc(.25, 0)), staminaPot), 28443);
  add(dwarvenRockCake(), 7510);
  add(locatorOrb(), 22081);

  // Gauntlet
  add(combo(heal(PRAYER, perc(.25, 7)), heal(RUN_ENERGY, 40)), 23882, 23883, 23884, 23885);

  // Soul Wars
  add(combo(heal(HITPOINTS, perc(.15, 1)), heal(RUN_ENERGY, 100)), 25202);
  add(combo(boost(ATTACK, perc(.15, 5)), boost(STRENGTH, perc(.15, 5)), boost(DEFENCE, perc(.15, 5)), boost(RANGED, perc(.15, 5)), boost(MAGIC, perc(.15, 5)), heal(PRAYER, perc(.25, 8))), 25206, 25205, 25204, 25203);

  // Moths & Butterflies
  add(sunlightMoth(.2, 6), 28890, 29210, 29192);
  add(heal(PRAYER, 22), 28893, 29213, 29195);
  add(heal(HITPOINTS, 15), 10016);
  add(heal(HITPOINTS, 8), 29201, 29183);
  add(boost(ATTACK, perc(.15, 4)), 10020, 29204, 29186);
  add(boost(STRENGTH, perc(.15, 4)), 10014, 29207, 29189);
  add(boost(DEFENCE, perc(.15, 4)), 10018, 29198, 29180);
  return (table = effects);
}

/** Whether a menu entry's target is an item (the client colours item names ff9040): Item Stats reads the item off it. */
export function menuTargetIsItem(top: readonly [string, string] | null | undefined): boolean {
  return !!top && /<col=ff9040>/i.test(top[1]);
}

/**
 * What Item Stats adds under the mouse tooltip at a moment: nothing while the menu is open, nothing is
 * hovered or the top entry at that moment isn't an item (`hi` is sampled once a tick, the menu entries
 * within it: the mouse may be off the item for part of the tick), else the hovered item's tooltips (itemStats.ts itemStatTooltips) from the recorded levels,
 * run energy and containers.
 */
export function hoveredItemTooltips(
  s: ItemStatSettings | null | undefined,
  tick: ItemStatTick | undefined,
  run: number,
  worn: readonly { id: number }[],
  inv: readonly { id: number }[],
  menuOpen: boolean,
  onItem = true,
): string[] {
  if (!s || !tick || menuOpen || !onItem || tick.hovered < 0) return [];
  const src = statSource(tick.levels, run, worn, inv);
  return src ? itemStatTooltips(s, tick.hovered, src, itemStatChanges(), s.equipment !== false ? itemStatsTable() : null) : [];
}
