/**
 * RuneLite's Item Stats plugin (ItemStatOverlay): hovering a food or potion in the inventory or the
 * worn equipment adds tooltips under the mouse tooltip, one line per stat it changes ("+0 (118) Attack",
 * "-10 (40) Hitpoints"), coloured by how much of the change lands, and for antipoisons and antifires how
 * long they last. The stat math (StatBoost and its kinds, the potions and foods with their own rules) is
 * ported here; the table of which item does what is itemStatsTable.ts.
 * Adapted from RuneLite (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 *
 * Not recorded, so not followed: the Leagues combat masteries (their varbits), the spice doses of a
 * spicy stew (varbits: the stew shows nothing). The weight and equipment bonuses tooltip is
 * itemEquipStats.ts. Pure: levels and containers in, text out.
 */
import type { Argb } from './parse';
import { statBonusText, type ItemStatsRow } from './itemEquipStats';

/** What the stat math reads off the client: levels in Skill order, run energy, worn items and the inventory. */
export interface StatSource {
  /** Boosted (current) levels, Skill order (attack 0, defence 1, strength 2, hitpoints 3, ...). */
  boosted: readonly number[];
  /** Real levels, Skill order. */
  real: readonly number[];
  /** Run energy, whole percent (client.getEnergy() / 100). */
  energy: number;
  /** Worn item ids by equipment slot (-1 empty). */
  worn: readonly number[];
  /** Inventory item ids (-1 empty). */
  inv: readonly number[];
}

export interface Stat {
  name: string;
  value(c: StatSource): number;
  max(c: StatSource): number;
}

/** Positivity, in RuneLite's order (worst first). */
export const WORSE = 0, NO_CHANGE = 1, BETTER_CAPPED = 2, BETTER_SOMECAPPED = 3, BETTER_UNCAPPED = 4;
export type Positivity = 0 | 1 | 2 | 3 | 4;

/** One stat's change (StatChange; with `min` a RangeStatChange). */
export interface StatChange {
  stat: Stat;
  relative: number;
  theoretical: number;
  absolute: number;
  positivity: Positivity;
  min?: { relative: number; theoretical: number; absolute: number };
}

export interface Effect {
  calculate(c: StatSource): StatChange[];
}
export interface SingleEffect extends Effect {
  effect(c: StatSource): StatChange;
}
export type DeltaCalculator = (max: number) => number;

const SKILL_NAMES = [
  'Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking',
  'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Slayer', 'Farming', 'Runecraft', 'Hunter', 'Construction', 'Sailing',
] as const;

const level = (a: readonly number[], i: number) => (Number.isInteger(a[i]) ? a[i] : 0);
const skill = (i: number): Stat => ({ name: SKILL_NAMES[i], value: (c) => level(c.boosted, i), max: (c) => level(c.real, i) });

export const ATTACK = skill(0), DEFENCE = skill(1), STRENGTH = skill(2), HITPOINTS = skill(3), RANGED = skill(4), PRAYER = skill(5), MAGIC = skill(6);
export const COOKING = skill(7), WOODCUTTING = skill(8), FLETCHING = skill(9), FISHING = skill(10), FIREMAKING = skill(11), CRAFTING = skill(12);
export const SMITHING = skill(13), MINING = skill(14), HERBLORE = skill(15), AGILITY = skill(16), THIEVING = skill(17), SLAYER = skill(18);
export const FARMING = skill(19), RUNECRAFT = skill(20), HUNTER = skill(21), CONSTRUCTION = skill(22), SAILING = skill(23);
export const RUN_ENERGY: Stat = { name: 'Run Energy', value: (c) => c.energy, max: () => 100 };

/** Equipment slots (EquipmentInventorySlot). */
const CAPE_SLOT = 1, GLOVES_SLOT = 9, RING_SLOT = 12;
const SUNLIGHT_CUFFS = 30386;
const RING_OF_ENDURANCE = 24736;
const DEAL_WRENCH_BLESSED = 6714;
/** ItemVariationMapping.getVariations: the imbued rings of the gods (not the plain one), the prayer capes, the max capes. */
const IMBUED_ROTG = new Set([13202, 25252, 26764]);
const PRAYER_CAPES = new Set([9759, 9760]);
const MAX_CAPES = new Set([13280, 13342]);
const CASTLE_WARS_BRACELETS = new Set([11079, 11081, 11083]);

/** Java's (int) of a double: toward zero. */
const int = Math.trunc;

/** DeltaPercentage: a share of the level plus a flat amount (a negative amount takes the share off). */
export const perc = (p: number, delta: number): DeltaCalculator => (max) => int(max * p) * (delta >= 0 ? 1 : -1) + delta;

const single = (effect: (c: StatSource) => StatChange): SingleEffect => ({ effect, calculate: (c) => [effect(c)] });

/** StatBoost: the change `heals` asks for, capped at the real level (plus the boost itself when `boost`). */
export function statBoost(stat: Stat, boost: boolean, heals: (c: StatSource) => number): SingleEffect {
  return single((c) => {
    const value = stat.value(c);
    let max = stat.max(c);
    let hitCap = false;
    let calced = heals(c);
    // Sunlight cuffs heal twice the hitpoints (the Leagues masteries, not recorded, aren't followed).
    if (calced > 0 && stat === HITPOINTS && c.worn.includes(SUNLIGHT_CUFFS)) calced = int(calced * 2);
    if (boost && calced > 0) max += calced;
    if (value > max) max = value;
    let next = value + calced;
    if (next > max) {
      next = max;
      hitCap = true;
    }
    if (next < 0) next = 0;
    const delta = next - value;
    const positivity: Positivity = delta > 0 ? (hitCap ? BETTER_CAPPED : BETTER_UNCAPPED) : delta === 0 ? NO_CHANGE : WORSE;
    return { stat, relative: delta, theoretical: calced, absolute: next, positivity };
  });
}

/** SimpleStatBoost: from the real level. */
export const simpleStatBoost = (stat: Stat, boost: boolean, d: DeltaCalculator) => statBoost(stat, boost, (c) => d(stat.max(c)));
/** BoostedStatBoost: from the current (boosted or drained) level. */
export const boostedStatBoost = (stat: Stat, boost: boolean, d: DeltaCalculator) => statBoost(stat, boost, (c) => d(stat.value(c)));
/** CappedStatBoost: from the real level, never more than `cap` above it. */
export const cappedStatBoost = (stat: Stat, d: DeltaCalculator, cap: DeltaCalculator) =>
  statBoost(stat, true, (c) => {
    const max = stat.max(c);
    const current = Math.min(stat.value(c), max);
    const delta = d(max);
    const top = cap(max);
    return delta + current <= max + top ? delta : max + top - current;
  });

const calc = (d: number | DeltaCalculator): DeltaCalculator => (typeof d === 'number' ? () => d : d);
/** Builders. */
export const food = (d: number | DeltaCalculator) => simpleStatBoost(HITPOINTS, false, calc(d));
export const boost = (stat: Stat, d: number | DeltaCalculator) => simpleStatBoost(stat, true, calc(d));
export const heal = (stat: Stat, d: number | DeltaCalculator) => simpleStatBoost(stat, false, calc(d));
export const dec = (stat: Stat, n: number) => heal(stat, -n);
export const combo = (...effects: SingleEffect[]): Effect => ({ calculate: (c) => effects.map((e) => e.effect(c)) });

/** RangeStatBoost: either of two changes to one stat (the smaller and larger of each figure). */
export function range(a: SingleEffect, b: SingleEffect): SingleEffect {
  return single((c) => {
    const x = a.effect(c);
    const y = b.effect(c);
    return {
      stat: x.stat,
      relative: Math.max(x.relative, y.relative),
      theoretical: Math.max(x.theoretical, y.theoretical),
      absolute: Math.max(x.absolute, y.absolute),
      positivity: ((x.positivity + y.positivity) >> 1) as Positivity,
      min: { relative: Math.min(x.relative, y.relative), theoretical: Math.min(x.theoretical, y.theoretical), absolute: Math.min(x.absolute, y.absolute) },
    };
  });
}

// Foods with their own rules (food/).
export const anglerfish = () =>
  statBoost(HITPOINTS, true, (c) => {
    const max = HITPOINTS.max(c);
    const k = max <= 24 ? 2 : max <= 49 ? 4 : max <= 74 ? 6 : max <= 92 ? 8 : 13;
    return int(max / 10) + k;
  });
export const cookedBream = () => statBoost(HITPOINTS, false, (c) => Math.max(7, Math.min(int(COOKING.value(c) / 3), int(FISHING.value(c) / 3))));
export const cookedMossLizard = () => statBoost(HITPOINTS, false, (c) => Math.min(int(COOKING.value(c) / 3), int(HUNTER.value(c) / 2)));

// Specials (special/).
export const nettleTeaRunEnergy = () => statBoost(RUN_ENERGY, false, (c) => (HITPOINTS.value(c) < HITPOINTS.max(c) ? 5 : 0));
export const caveNightshade = () =>
  statBoost(HITPOINTS, false, (c) => {
    const hp = HITPOINTS.value(c);
    return hp < 20 ? int(-hp / 2) : -15;
  });
export const locatorOrb = () => statBoost(HITPOINTS, false, (c) => -1 * Math.max(0, Math.min(HITPOINTS.value(c) - 1, 10)));
export const dwarvenRockCake = (): Effect => ({
  calculate: (c) => {
    const hp = HITPOINTS.value(c);
    const eat = hp <= 1 ? 0 : -1;
    const guzzle = hp <= 1 ? 0 : -1 * (int(hp / 10) + 1);
    return [heal(HITPOINTS, eat).effect(c), heal(HITPOINTS, guzzle).effect(c)];
  },
});
export const castleWarsBandage = (): Effect => ({
  calculate: (c) => {
    const p = CASTLE_WARS_BRACELETS.has(c.worn[GLOVES_SLOT]) ? 0.15 : 0.1;
    return [heal(HITPOINTS, perc(p, 0)).effect(c), heal(RUN_ENERGY, 30).effect(c)];
  },
});
/** The spice doses are varbits the replay doesn't carry: as with none added, no changes. */
export const spicyStew = (): Effect => ({ calculate: () => [] });
const RESTORED: readonly Stat[] = [
  ATTACK, DEFENCE, STRENGTH, RANGED, MAGIC, COOKING, WOODCUTTING, FLETCHING, FISHING, FIREMAKING, CRAFTING, SMITHING, MINING,
  HERBLORE, AGILITY, THIEVING, SLAYER, FARMING, RUNECRAFT, HUNTER, CONSTRUCTION,
];
export const sunlightMoth = (p: number, delta: number): Effect => ({
  calculate: (c) => [
    simpleStatBoost(HITPOINTS, false, perc(0, 8)).effect(c),
    ...RESTORED.filter((s) => s.value(c) < s.max(c)).map((s) => simpleStatBoost(s, false, perc(p, delta)).effect(c)),
  ],
});

// Potions (potions/).
/** PrayerPotion: a holy wrench (the blessed wrench, a prayer or max cape, an imbued ring of the gods) adds 2%. */
export const prayerPotion = (delta: number, p = 0.25) =>
  statBoost(PRAYER, false, (c) => {
    const cape = c.worn[CAPE_SLOT];
    let wrench = IMBUED_ROTG.has(c.worn[RING_SLOT]) || PRAYER_CAPES.has(cape) || MAX_CAPES.has(cape);
    if (!wrench) wrench = c.inv.some((id) => id === DEAL_WRENCH_BLESSED || PRAYER_CAPES.has(id) || MAX_CAPES.has(id));
    return perc(wrench ? p + 0.02 : p, delta)(PRAYER.max(c));
  });
export const staminaPotion = (base: number) => statBoost(RUN_ENERGY, false, (c) => (c.worn[RING_SLOT] === RING_OF_ENDURANCE ? base * 2 : base));
export const superRestore = (p: number, delta: number): Effect => ({
  calculate: (c) => [
    prayerPotion(delta, p).effect(c),
    ...RESTORED.filter((s) => s.value(c) < s.max(c)).map((s) => simpleStatBoost(s, false, perc(p, delta)).effect(c)),
  ],
});
export const saradominBrew = (percH: number, percD: number, percSD: number, deltaB: number, deltaR: number): Effect => ({
  calculate: (c) => [
    simpleStatBoost(HITPOINTS, true, perc(percH, deltaB)).effect(c),
    simpleStatBoost(DEFENCE, true, perc(percD, deltaB)).effect(c),
    ...[ATTACK, STRENGTH, RANGED, MAGIC].filter((s) => 1 < s.value(c)).map((s) => boostedStatBoost(s, false, perc(percSD, -deltaR)).effect(c)),
  ],
});
export const ancientBrew = (magicPerc: number, magicAmount: number): Effect => ({
  calculate: (c) => [
    cappedStatBoost(PRAYER, perc(0.1, 2), perc(0.05, 0)).effect(c),
    simpleStatBoost(MAGIC, true, perc(magicPerc, magicAmount)).effect(c),
    ...[ATTACK, STRENGTH, DEFENCE].filter((s) => 0 < s.value(c)).map((s) => boostedStatBoost(s, false, perc(0.1, -2)).effect(c)),
  ],
});
/** MixedPotion (barbarian mixes): the potion plus `heal` hitpoints, folded into its own hitpoints change when it has one. */
export const mixedPotion = (healAmount: number, potion: Effect): Effect => ({
  calculate: (c) => {
    const hp = food(healAmount).effect(c);
    const changes = potion.calculate(c);
    const healing = hp.relative;
    if (!changes.some((ch) => ch.stat === HITPOINTS)) return [hp, ...changes];
    return changes.map((ch) => {
      if (ch.stat !== HITPOINTS || healing === 0 || ch.theoretical >= 0) return ch;
      const max = HITPOINTS.max(c);
      const positivity: Positivity =
        ch.absolute + healing > max ? BETTER_CAPPED : ch.relative + healing > 0 ? BETTER_UNCAPPED : ch.relative + healing === 0 ? NO_CHANGE : WORSE;
      return { ...ch, positivity, absolute: Math.min(max, ch.absolute + healing), relative: ch.relative + healing, theoretical: ch.theoretical + healing };
    });
  },
});
export const ambrosia = (): Effect => ({
  calculate: (c) => {
    const hpToMax = Math.max(0, HITPOINTS.max(c) - HITPOINTS.value(c));
    const prayerToMax = Math.max(0, PRAYER.max(c) - PRAYER.value(c));
    return [boost(HITPOINTS, perc(0.25, 2 + hpToMax)).effect(c), boost(PRAYER, perc(0.2, 5 + prayerToMax)).effect(c), heal(RUN_ENERGY, 100).effect(c)];
  },
});

/** MoonlightPotion: the strongest of each potion its herblore level could make, per stat. */
export function moonlightPotion(pots: { attack: SingleEffect; strength: SingleEffect; defence: SingleEffect; superAttack: SingleEffect; superStrength: SingleEffect; superDefence: SingleEffect }): Effect {
  const prayer = statBoost(PRAYER, false, (c) => {
    const herb = HERBLORE.value(c);
    return herb < 38 ? 0 : int(Math.max(PRAYER.max(c) * 0.25, herb * 0.3)) + 7;
  });
  const effects: readonly (readonly [Stat, number, SingleEffect])[] = [
    [ATTACK, 3, pots.attack],
    [DEFENCE, 30, pots.defence],
    [DEFENCE, 70, simpleStatBoost(DEFENCE, true, perc(0.2, 7))],
    [STRENGTH, 12, pots.strength],
    [ATTACK, 45, pots.superAttack],
    [DEFENCE, 66, pots.superDefence],
    [STRENGTH, 55, pots.superStrength],
    [PRAYER, 38, prayer],
  ];
  return {
    calculate: (c) => {
      const out: StatChange[] = [];
      for (const stat of [ATTACK, DEFENCE, STRENGTH, PRAYER]) {
        let best: (typeof effects)[number] | null = null;
        for (const e of effects) if (e[0] === stat && HERBLORE.value(c) >= e[1] && (!best || e[1] > best[1])) best = e;
        if (best) out.push(best[2].effect(c));
      }
      return out;
    },
  };
}

/** PotionDuration: how long antipoisons and antifires last (a name per part when there are more than one), in seconds. */
const DURATIONS: readonly (readonly [readonly (readonly [string, number, number])[], readonly number[]])[] = [
  [[['', 90, 90]], [2446, 175, 177, 179]],
  [[['', 360, 360]], [2448, 181, 183, 185]],
  [[['', 540, 540]], [5943, 5945, 5947, 5949]],
  [[['', 720, 720]], [5952, 5954, 5956, 5958]],
  [[['Anti-venom', 18, 36], ['Anti-poison', 720, 720]], [12905, 12907, 12909, 12911]],
  [[['Anti-venom', 180, 180], ['Anti-poison', 900, 900]], [12913, 12915, 12917, 12919]],
  [[['Anti-venom', 360, 360], ['Anti-poison', 1020, 1020]], [29824, 29827, 29830, 29833]],
  [[['', 360, 360]], [2452, 2454, 2456, 2458]],
  [[['', 720, 720]], [11951, 11953, 11955, 11957]],
  [[['', 180, 180]], [21978, 21981, 21984, 21987]],
  [[['', 360, 360]], [22209, 22212, 22215, 22218]],
  [[['', 90, 90]], [11435, 11433]],
  [[['', 360, 360]], [11475, 11473]],
  [[['', 540, 540]], [11503, 11501]],
  [[['', 720, 720]], [11962, 11960]],
  [[['', 180, 180]], [21997, 21994]],
  [[['', 360, 360]], [22224, 22221]],
];
const DURATION_OF = new Map<number, (typeof DURATIONS)[number][0]>();
for (const [ranges, ids] of DURATIONS) for (const id of ids) DURATION_OF.set(id, ranges);

/** DurationFormatUtils "m:ss". */
const mss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The duration tooltip for item `id`, or null. */
export function durationText(id: number): string | null {
  const ranges = DURATION_OF.get(id);
  if (!ranges) return null;
  if (ranges.length === 1) return `Duration: ${mss(ranges[0][1])}`;
  return ranges.map(([name, lo, hi]) => `${name}: ${mss(lo)}${lo !== hi ? `~${mss(hi)}` : ''}`).join('</br>');
}

/** Item Stats' settings (group "itemstat"; RuneLite's defaults for any not stored). */
export interface ItemStatSettings {
  consumable: boolean;
  relative: boolean;
  absolute: boolean;
  theoretical: boolean;
  /** Colours by Positivity (WORSE ... BETTER_UNCAPPED). */
  colours: readonly [Argb, Argb, Argb, Argb, Argb];
  /** "Equipment stats" (its weight and bonuses tooltip, itemEquipStats.ts); older tapes: the plugin's default, on. */
  equipment?: boolean;
  /** "Show weight". */
  weight?: boolean;
  /** "Always show base stats". */
  alwaysBase?: boolean;
}

export const ITEM_STAT_DEFAULTS: ItemStatSettings = {
  consumable: true,
  relative: true,
  absolute: true,
  theoretical: false,
  colours: [0xffee3333, 0xffeeeeee, 0xffeeee33, 0xff9cee33, 0xff33ee33],
  equipment: true,
  weight: true,
  alwaysBase: false,
};

/** String.format("%+d"). */
const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));

/** RangeStatChange's "±N", "+MIN~MAX" (sign once when both share it), "-MIN~+MAX", or the one figure. */
export function rangeText(a: number, b: number): string {
  if (a === b) return signed(a);
  if (-a === b) return `±${Math.abs(a)}`;
  const same = (a < 0 && b < 0) || (a >= 0 && b >= 0);
  return `${signed(a)}~${same ? Math.abs(b) : signed(b)}`;
}

const colTag = (c: Argb) => `<col=${(c & 0xffffff).toString(16).padStart(6, '0')}>`;

/** One tooltip line for a stat change (buildStatChangeString, without its trailing break). */
export function statChangeLine(s: ItemStatSettings, ch: StatChange): string {
  let b = colTag(s.colours[ch.positivity]);
  const rel = ch.min ? rangeText(ch.min.relative, ch.relative) : signed(ch.relative);
  const theo = ch.min ? rangeText(ch.min.theoretical, ch.theoretical) : signed(ch.theoretical);
  if (s.relative) b += rel;
  if (s.theoretical) b += (s.relative ? '/' : '') + theo;
  const wrap = s.absolute && (s.relative || s.theoretical);
  if (wrap) b += ' (';
  if (s.absolute) b += String(ch.absolute);
  if (wrap) b += ')';
  return `${b} ${ch.stat.name}`;
}

/**
 * The tooltips Item Stats adds for item `id` under the mouse (each a text with </br> between lines),
 * in its order: the stat changes, then the duration. Empty when it adds none.
 */
export function itemStatTooltips(
  s: ItemStatSettings | null,
  id: number,
  src: StatSource,
  table: ReadonlyMap<number, Effect>,
  equip?: ReadonlyMap<number, ItemStatsRow> | null,
): string[] {
  if (!s || id < 0 || (!s.relative && !s.absolute && !s.theoretical)) return [];
  const out: string[] = [];
  if (s.consumable) {
    const effect = table.get(id);
    if (effect) {
      const lines = effect.calculate(src).map((ch) => statChangeLine(s, ch));
      if (lines.length) out.push(lines.join('</br>'));
    }
    const d = durationText(id);
    if (d) out.push(d);
  }
  // Then the weight and equipment bonuses, against what is worn now.
  const it = s.equipment !== false ? equip?.get(id) : undefined;
  if (it && equip) {
    const t = statBonusText(
      { weight: s.weight !== false, alwaysBase: !!s.alwaysBase, worse: s.colours[WORSE], better: s.colours[BETTER_UNCAPPED] },
      it,
      (slot) => {
        const w = src.worn[slot];
        return w != null && w >= 0 ? (equip.get(w) ?? null) : null;
      },
    );
    if (t) out.push(t);
  }
  return out;
}

/** The item under the mouse and the levels at every tick of a tape (`hi` and `lv`, each carried from the tick it changes on). */
export interface ItemStatTick {
  /** The hovered item (the last menu entry's), -1 none. */
  hovered: number;
  /** Boosted levels then real ones, Skill order (null until recorded). */
  levels: readonly number[] | null;
}

export function itemStatTimeline(frames: readonly (readonly unknown[])[]): ItemStatTick[] {
  let cur: ItemStatTick = { hovered: -1, levels: null };
  return frames.map((f) => {
    const ui = f?.[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
      const u = ui as { hi?: unknown; lv?: unknown };
      if ('hi' in u) cur = { ...cur, hovered: Number.isInteger(u.hi) && (u.hi as number) >= 0 ? (u.hi as number) : -1 };
      if (Array.isArray(u.lv) && u.lv.length >= 2 && u.lv.length <= 64 && u.lv.every((n) => Number.isInteger(n))) cur = { ...cur, levels: u.lv as number[] };
    }
    return cur;
  });
}

/** The stat source from a tick's levels and the interface state, or null without levels. */
export function statSource(levels: readonly number[] | null, energy: number, worn: readonly { id: number }[], inv: readonly { id: number }[]): StatSource | null {
  if (!levels) return null;
  const h = levels.length >> 1;
  return { boosted: levels.slice(0, h), real: levels.slice(h), energy, worn: worn.map((i) => i.id), inv: inv.map((i) => i.id) };
}
