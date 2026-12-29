// What a TARGET does to the player's damage, beyond its stats: a per-style cut (Tekton takes no
// ranged damage and a fifth of magic), what escapes the cut (demonbane at the Ice Demon, corpbane
// spears at Corp), its demonbane vulnerability (Duke 70%, Yama 120%), Awakened rules (no Slayer
// helm, no stat drains) and how far its Defence can be drained.
//
// PURE and import-free (types aside). Facts from the OSRS Wiki's monster pages, in our own words;
// what the wiki leaves unclear is left out rather than guessed (the Tormented Demon's shield, Doom's
// shield).

import type { AttackType } from './tables';

export type DamageKey = 'melee' | 'ranged' | 'magic' | 'stab' | 'slash' | 'crush';

/** What escapes a target's `styleDamage` cut. */
export type Exemption =
  /** A demonbane weapon or spell hitting a demon. */
  | 'demonbane'
  /** A standard-spellbook fire spell (Fire Strike to Fire Surge). */
  | 'fire'
  /** A corpbane weapon (a stab spear or halberd) on a stab style. */
  | 'corpbane'
  /** An abyssal weapon (whip, tentacle, dagger, bludgeon). */
  | 'abyssal';

export interface TargetMods {
  /**
   * The share of damage each style deals: 0 = immune, 0.2 = a fifth. An attack type (stab, slash,
   * crush) wins over its kind (melee). Unset styles deal full damage.
   */
  styleDamage?: Partial<Record<DamageKey, number>>;
  /** Attacks that ignore `styleDamage` here. */
  exempt?: Exemption[];
  /** Demonbane vulnerability: 1 = normal, 0.7 = Duke Sucellus, 1.2 = Yama, 2 = a Void Flare. */
  demonbane?: number;
  /** An Awakened Desert Treasure II boss: the Slayer helm's on-task boost and stat drains don't work. */
  awakened?: boolean;
  /** Fought in the Wilderness: the revenant weapons there hit half again as hard. */
  wilderness?: boolean;
  /** Stat drains do nothing. */
  noDrain?: boolean;
  /** The most Defence levels drains can take off in all. */
  drainLevels?: number;
  /** The lowest drains can take its Defence. */
  drainFloor?: number;
  /** Its magic defence comes from its Defence level, not its Magic (Xarth). */
  magicByDefence?: boolean;
  /** The Twisted bow's magic cap: 250, or 350 inside the Chambers of Xeric. */
  tbowCap?: number;
}

/** Weapons that deal full damage to the Corporeal Beast on a stab style (the wiki's corpbane list). */
export const CORPBANE = /^((bronze|iron|steel|black|mithril|adamant|rune|dragon) spear|(bronze|iron|steel|black|white|mithril|adamant|rune|dragon) halberd|bone spear|gilded spear|leaf-bladed spear|guthan's warspear|zamorakian spear|sunspear|vesta's spear|crystal halberd|noxious halberd|osmumten's fang|thunder khopesh|king's barrage)/i;

/** Abyssal weapons (the Tormented Demon's shield doesn't stop them). */
export const ABYSSAL = /^(abyssal (whip|tentacle|dagger|bludgeon)|volcanic abyssal whip|frozen abyssal whip)/i;

type Default = { name: RegExp; version?: RegExp; mods: TargetMods };

/**
 * Monster-level facts, matched by name (and version where the dataset splits the fight). A profile
 * phase can add to or override these (lib/loadout PhaseProfile.mods).
 */
export const TARGET_DEFAULTS: Default[] = [
  // Chambers of Xeric. Tekton: immune to ranged, 80% less magic damage.
  { name: /^tekton$/i, mods: { styleDamage: { ranged: 0, magic: 0.2 } } },
  // The Great Olm: the head and each claw take 66% less from every style but their own.
  { name: /^great olm$/i, version: /^head/i, mods: { styleDamage: { melee: 0.34, magic: 0.34 } } },
  { name: /^great olm$/i, version: /^left claw/i, mods: { styleDamage: { ranged: 0.34, magic: 0.34 } } },
  { name: /^great olm$/i, version: /^right claw/i, mods: { styleDamage: { melee: 0.34, ranged: 0.34 } } },
  // The Ice Demon: everything deals 67% less, except fire spells and demonbane (115% vulnerable).
  { name: /^ice demon$/i, mods: { styleDamage: { melee: 0.33, ranged: 0.33, magic: 0.33 }, exempt: ['demonbane', 'fire'], demonbane: 1.15 } },
  // Vasa's glowing crystals: immune to ranged, a third of magic damage.
  { name: /^glowing crystal$/i, mods: { styleDamage: { ranged: 0, magic: 1 / 3 } } },
  // The Corporeal Beast: half damage from everything but magic and corpbane weapons on stab.
  { name: /^corporeal beast$/i, mods: { styleDamage: { melee: 0.5, ranged: 0.5 }, exempt: ['corpbane'] } },
  // Krakens sit under water: melee never works (halberds neither), ranged deals a seventh.
  { name: /^(cave )?kraken$/i, mods: { styleDamage: { melee: 0, ranged: 1 / 7 } } },
  // Only a blade reaches these, or only a bow or a spell (each one's page).
  { name: /^(animated (bronze|iron|steel|black|mithril|adamant|rune) armour|cyclops|dusk)$/i, mods: { styleDamage: { ranged: 0, magic: 0 } } },
  { name: /^h\.a\.m\. (archer|mage)$/i, mods: { styleDamage: { melee: 0 } } },
  { name: /^(mother|xamphur)$/i, mods: { styleDamage: { magic: 0 } } },
  // Demonbane vulnerability other than 100% (the wiki's list).
  { name: /^duke sucellus$/i, mods: { demonbane: 0.7 } },
  { name: /^yama$/i, mods: { demonbane: 1.2, drainFloor: 145 } },
  { name: /^void ?flare$/i, mods: { demonbane: 2 } },
  { name: /^ocellus$/i, mods: { demonbane: 0.8 } },
  { name: /^xarth$/i, mods: { demonbane: 0.8, drainFloor: 102, magicByDefence: true } },
  { name: /^dreadnoth the jellied$/i, mods: { demonbane: 0.25 } },
  // Awakened Desert Treasure II bosses (the dataset marks some by version).
  { name: /^(the leviathan|the whisperer|vardorvis|duke sucellus)$/i, version: /awakened/i, mods: { awakened: true } },
  // Defence drain limits.
  { name: /^(kephri|zebak|ba-ba)$/i, mods: { drainLevels: 20 } },
  { name: /^akkha$/i, mods: { drainLevels: 10 } },
  { name: /^obelisk/i, mods: { drainLevels: 40 } },
  { name: /^(tumeken's|elidinis') warden$/i, version: /^damaged/i, mods: { drainLevels: 30 } },
  { name: /^(tumeken's|elidinis') warden$/i, version: /^enraged/i, mods: { drainLevels: 60 } },
  { name: /^nex$/i, mods: { drainLevels: 10 } },
  // Its Defence comes back after every screech.
  { name: /^maggot king$/i, mods: { drainLevels: 0 } },
  { name: /^phantom muspah$/i, mods: { drainFloor: 125 } },
  { name: /^doom of mokhaiotl$/i, mods: { drainFloor: 60 } },
  // The Fractured Archive: down to 60% of their Defence.
  { name: /^archive guardian$/i, mods: { drainFloor: 156 } },
  { name: /^ezekiel$/i, mods: { drainFloor: 120 } },
  { name: /^bork$/i, mods: { drainFloor: 180 } },
  { name: /^moia$/i, mods: { drainFloor: 117 } },
  { name: /^ocellus$/i, version: /^phase 1/i, mods: { drainFloor: 129 } },
  { name: /^ocellus$/i, version: /^phase 3/i, mods: { drainFloor: 150 } },
  { name: /^the nightmare$/i, mods: { drainFloor: 120 } },
  { name: /^verzik vitur$/i, version: /phase 1|p1/i, mods: { noDrain: true } },
];

/** Two sets of mods, the second winning field by field (style shares merged). */
export function mergeMods(a: TargetMods | undefined, b: TargetMods | undefined): TargetMods {
  if (!a) return { ...(b ?? {}) };
  if (!b) return { ...a };
  return {
    ...a,
    ...b,
    ...(a.styleDamage || b.styleDamage ? { styleDamage: { ...a.styleDamage, ...b.styleDamage } } : {}),
    ...(a.exempt || b.exempt ? { exempt: [...new Set([...(a.exempt ?? []), ...(b.exempt ?? [])])] } : {}),
  };
}

/** The defaults for a monster, then whatever the caller set on it. */
export function targetMods(monster: { n: string; v?: string; a?: string[]; mods?: TargetMods }): TargetMods {
  let out: TargetMods = {};
  for (const d of TARGET_DEFAULTS) if (d.name.test(monster.n) && (!d.version || d.version.test(monster.v ?? ''))) out = mergeMods(out, d.mods);
  // Inside the Chambers of Xeric the Twisted bow reads up to 350 Magic.
  if ((monster.a ?? []).some((x) => x.toLowerCase() === 'xerician')) out.tbowCap ??= 350;
  return mergeMods(out, monster.mods);
}

/** The share of damage an attack deals after the target's cut (1 when nothing applies). */
export function styleShare(mods: TargetMods, kind: 'melee' | 'ranged' | 'magic', type: AttackType, escapes: Exemption[]): number {
  const sd = mods.styleDamage;
  if (!sd) return 1;
  const key = type === 'stab' || type === 'slash' || type === 'crush' ? type : null;
  const share = (key != null ? sd[key] : undefined) ?? sd[kind];
  if (share == null) return 1;
  if (escapes.some((e) => mods.exempt?.includes(e))) return 1;
  return Math.max(0, share);
}

/** What an attack is made with, as `toughness` needs it. */
export interface AttackWith {
  kind: 'melee' | 'ranged' | 'magic';
  weapon: string;
  /** The ammo it fires; null for a weapon that ignores the slot. */
  ammo: string | null;
  spell: string | null;
  ring: string;
}

/** Monsters only one thing hurts (each one's wiki page). */
const ONLY: { name: RegExp; what: string; by: (a: AttackWith) => boolean }[] = [
  { name: /^justiciar zachariah$/i, what: 'Saradomin Strike', by: (a) => /^saradomin strike/i.test(a.spell ?? '') },
  { name: /^derwen$/i, what: 'Claws of Guthix', by: (a) => /^claws of guthix/i.test(a.spell ?? '') },
  { name: /^porazdir$/i, what: 'Flames of Zamorak', by: (a) => /^flames of zamorak/i.test(a.spell ?? '') },
  { name: /^guardian \(chambers of xeric\)$/i, what: 'a pickaxe', by: (a) => a.kind === 'melee' && /pickaxe/i.test(a.weapon) },
  { name: /^tanglefoot$/i, what: 'magic secateurs', by: (a) => a.kind === 'melee' && /^magic secateurs/i.test(a.weapon) },
  { name: /^kamil$/i, what: 'fire spells, of all magic', by: (a) => a.kind !== 'magic' || /^fire /i.test(a.spell ?? '') },
];

/** Vampyrebane weapons, the ones that hurt every tier: [weapon, damage %, accuracy %]. */
const VAMPYREBANE: [RegExp, number, number][] = [
  [/^sunspear/i, 50, 25],
  [/^hallowed flail/i, 25, 25],
  [/^blisterwood stake/i, 25, 25],
  [/^blisterwood flail/i, 25, 5],
  [/^ivandis flail/i, 20, 0],
  [/^blisterwood sickle/i, 15, 5],
];
/** Rat bone weapons add 10 to the max hit on rats, and work on nothing else (Rat (attribute)). */
export const RATBANE = /^bone (mace|shortbow|staff)$/i;
/** Weapons with a bonus against one kind of monster: [weapon, attribute, damage, accuracy] (each one's page). */
const BANE: [RegExp, string, number, number][] = [
  [/^barronite mace/i, 'golem', 1.15, 1.15],
  [/^granite hammer/i, 'golem', 1.3, 1.3],
  // A quarter more, and one hit in twenty for double.
  [/^gadderhammer/i, 'shade', 1.25 * 1.05, 1],
];
const SILVER = /^(blessed axe|rod of ivandis|(enchanted )?(silver|emerald|ruby|diamond) sickle|silverlight|darklight|wolfbane)/i;

/**
 * What a hide does to an attack, whatever the style: leafy monsters (Kurask, turoth) are hurt by
 * leaf-bladed weapons, broad ammunition and Magic Dart alone; vampyres by silver or vampyrebane weapons
 * from their second tier on (Silver weaponry, Efaritay's aid). Null: nothing out of the ordinary.
 */
export function toughness(name: string, attrs: ReadonlySet<string>, a: AttackWith): { damage: number; accuracy: number; label: string } | null {
  const only = ONLY.find((o) => o.name.test(name));
  if (only && !only.by(a)) return { damage: 0, accuracy: 1, label: `Only hurt by ${only.what}` };
  if (RATBANE.test(a.weapon) && !attrs.has('rat')) return { damage: 0, accuracy: 1, label: 'Rat bone weapons only work on rats' };
  const bane1 = a.kind === 'melee' ? BANE.find(([re, attr]) => re.test(a.weapon) && attrs.has(attr)) : undefined;
  if (bane1) return { damage: bane1[2], accuracy: bane1[3], label: `${a.weapon}: stronger against ${bane1[1]}s` };
  if (attrs.has('leafy')) {
    const ok = a.kind === 'melee' ? /^leaf-bladed/i.test(a.weapon) : a.kind === 'ranged' ? /broad (arrow|bolt)/i.test(a.ammo ?? '') : /^magic dart/i.test(a.spell ?? '');
    if (!ok) return { damage: 0, accuracy: 1, label: 'Only hurt by leaf-bladed weapons, broad ammunition and Magic Dart' };
    return /^leaf-bladed battleaxe/i.test(a.weapon) ? { damage: 1.175, accuracy: 1, label: 'Leaf-bladed battleaxe: +17.5% damage' } : null;
  }
  const tier = [3, 2, 1].find((t) => attrs.has(`vampyre${t}`));
  if (!tier) return null;
  const bane = a.kind === 'melee' ? VAMPYREBANE.find(([re]) => re.test(a.weapon)) : undefined;
  const silver = !!bane || (a.kind === 'melee' ? SILVER.test(a.weapon) : a.kind === 'ranged' && /^silver bolts/i.test(a.ammo ?? ''));
  const aid = /^efaritay's aid/i.test(a.ring);
  if (tier === 3 && !bane) return { damage: 0, accuracy: 1, label: 'Only hurt by vampyrebane weapons' };
  if (tier === 2 && !silver) return aid ? { damage: 0.5, accuracy: 1, label: "Efaritay's aid: weapons that aren't silver deal half" } : { damage: 0, accuracy: 1, label: 'Only hurt by silver weapons' };
  const pct = bane ? bane[1] : tier === 1 && silver ? 10 : 0;
  const damage = (1 + pct / 100) * (aid ? 1.1 : 1);
  const accuracy = (1 + (bane?.[2] ?? 0) / 100) * (aid && silver ? 1.15 : 1);
  if (damage === 1 && accuracy === 1) return null;
  return { damage, accuracy, label: `Against vampyres: +${Math.round((damage - 1) * 100)}% damage, +${Math.round((accuracy - 1) * 100)}% accuracy` };
}
