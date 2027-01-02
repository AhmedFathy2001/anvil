// The loadout engine: a boss profile + a preset + a player → a real loadout (worn gear, switches,
// a 28-slot inventory, rune pouch, spellbook), each pick with a short reason. PURE: the gear index
// comes in, nothing reads the database.
//
// The profile is a reviewed REFERENCE loadout (lib/loadout/types): a main style, switches as named
// jobs, spec weapons in order, a supply plan. The engine steps it down to the player's bank:
//   1. the worn kit: for the main style, the owned weapons that can hurt the phases it fights (ammo
//      paired, darts, an autocast spell), then armour by coordinate ascent over each slot's shortlist,
//      with SETS (Void, Inquisitor's, crystal) tried as whole units; empty slots filled with the best
//      defence that costs nothing. Our own ladder: DPS within the style, first owned wins.
//   2. each job: its ladder (DPS on its phases within its style, the profile's order, or its own
//      rule) walked to the first owned item the player can equip; the worn weapon may already do it;
//      nothing owned drops the job with a card line. Then armour pieces for each switch style, by
//      seconds saved, within the plan's piece caps and switch budget.
//   3. each phase: the profile's job for it, another listed one only when at least 15% faster (with a
//      why line). Attack style (stance) is worked out from the assembled gear, every weapon style tried.
//   4. each allowed main style is built this way; another is worn only when at least 15% faster.
//   5. the inventory: specs, switches, the plan's supplies, the rest empty; the rune pouch from the
//      spells carried; then the hard rules (gates, immunities, the profile's rules), never dropped.
//
// Helpers copied from lib/tripCheck (not exported there): slotOf, shortlist/kindScore and SETS.
// Imported from it: ammoFits, usableHeld, raidScaled, calcSpell, SPELL_RUNES, staffRunes.

import { avgAccurateHit, calculate, hitChance, type DpsResult, type GearItem, type Monster, type Stats } from '../dps/engine';
import { canEquip as canWear, missingLine } from '../dps/requirements';
import { POWERED_MAX, SLOTS, givesDefenceXp, spellByName, stylesFor, type AttackType, type Slot, prayerMultipliers } from '../dps/tables';
import { mergeMods, toughness } from '../dps/targets';
import type { GearIndex } from '../dps/summary';
import { SPELL_RUNES, ammoFits, calcSpell, raidScaled, staffRunes, usableHeld } from '../tripCheck';
import { applyDrain, specDrain, specHit } from '../dps/specs';
import { chooseSpecs, type RoomPhase, type SpecUse } from './raidSpecs';
import { factsOf, type Bring, type FightFacts } from './fights';
import { CANNONBALLS, CANNONBALLS_FROM, CANNON_PARTS, areaHits, areaMost, areaSpell, cannonDps, damageToKill, isArea, isCalm, isWild, pileAt, spotFor, spotsOf } from './groups';
import { hitPastPrayer } from './profiles/auto';
import { FOOD_HEALS, USE, atPace, potionPoints, supplyUseOf } from './supplyUse';
import { DEATH_CHARGE, THRALLS, VIGOUR, planUpkeep, runeStacks, type SpecOption, type UpkeepPlan } from './upkeep';
import { BLIGHTED, SUPPLY_FORMS, SUPPLY_LABEL, pickSupplies } from './supplies';
import { CHEAP, gp, KEPT, lossOf } from './risk';
import { forTeam, rolesFor, teamOf, teamScaled, variantOf } from './team';
import { hornHits, iceSlows, wayCost, type FightWay } from './ways';
import { STYLES, type BossProfile, type InvSlot, type JobProfile, type Loadout, type LoadoutJob, type LoadoutPhase, type PhaseProfile, type PlayerInput, type Preset, type PresetPlan, type SpecSlot, type Style, type SupplyLine, type Unmet, type Why } from './types';

export interface EngineInput {
  profile: BossProfile;
  preset: Preset;
  player: PlayerInput;
  idx: GearIndex;
  /**
   * Whether the player can wear an item: null when they can, else the reason ("needs 75 Attack").
   * Unset: the item's level requirements against the player's levels (lib/dps/requirements).
   */
  canEquip?: (it: GearItem) => string | null;
}

type Gear = Partial<Record<Slot, number>>;

interface Kit {
  /** 'melee' | 'ranged' | 'magic' | 'cast:<spell>' */
  key: string;
  style: Style;
  weapon: GearItem;
  gear: Gear;
  spell: string | null;
  dart: number | null;
  cast?: string;
  /** Only these attack types count (a stab switch). */
  types?: AttackType[];
  /** Which set unit the ascent settled on, for the reasons. */
  set?: string;
}

interface Target {
  p: PhaseProfile;
  m: Monster;
  /** Hitpoints dealt in this phase. */
  damage: number;
  /** Killed one after another: the last hit's leftover counts (small monsters, big hits). */
  leftover?: boolean;
  /** Hitpoints held here, for Dharok's set. */
  lowHp?: number;
}

interface Ctx {
  idx: GearIndex;
  stats: Stats;
  prayers: string[];
  boosts: Partial<Record<Style, string>>;
  /** Controlled, defensive and longrange stances (and defensive autocast) left out. */
  avoidDefence: boolean;
  /** On a Slayer task: a Slayer helm's boost counts. */
  onTask: boolean;
  /** dpsOn's answers for this run, by phase, style, spell, darts and gear. */
  memo: Map<string, { dps: number; r: DpsResult } | null>;
}

type Book = UpkeepPlan['book'];

const TICK = 0.6;
const INV = 28;
const EPS = 1e-9;

const kindOfType = (t: AttackType): Style => (t === 'ranged' ? 'ranged' : t === 'magic' ? 'magic' : 'melee');

/** The gear data's slot for an item ('2h' is worn in the weapon slot). Copied from lib/tripCheck. */
const slotOf = (it: GearItem | null): Slot | null => {
  if (!it) return null;
  const s = it.s === '2h' ? 'weapon' : it.s;
  return (SLOTS as readonly string[]).includes(s) ? (s as Slot) : null;
};

/** What a kind of attack reads off a piece. Copied from lib/tripCheck. */
const kindScore = (b: number[], kind: Style) => (kind === 'melee' ? Math.max(b[0], b[1], b[2]) + 1.5 * b[5] : kind === 'ranged' ? b[4] + 1.5 * b[6] : b[3] + 3 * b[7]);

/**
 * Each slot's few likeliest items for one style, by the bonuses it reads; a piece made for another
 * style (a ranged body in a melee kit) is left out. Copied from lib/tripCheck, plus zero-bonus
 * utility pieces kept for the empty-slot fill.
 */
/** Pieces whose bonus isn't in their listed stats (lib/dps/engine): always tried, however low they rank. */
const HIDDEN_BONUS: Record<Style, RegExp> = {
  melee: /^(salve amulet|amulet of avarice|efaritay's aid|berserker necklace|obsidian )/i,
  ranged: /^(salve amulet|amulet of avarice|efaritay's aid|crystal (helm|body|legs)|eclipse moon)/i,
  magic: /^(salve amulet|amulet of avarice|elemental amulet|amulet of (air|water|earth|fire)$|chaos gauntlets|tome of|brimstone ring|confliction gauntlets|virtus )/i,
};

function shortlist(pool: GearItem[], kind: Style): Map<Slot, GearItem[]> {
  const others = (['melee', 'ranged', 'magic'] as const).filter((k) => k !== kind);
  const by = new Map<Slot, GearItem[]>();
  for (const it of pool) {
    const s = slotOf(it);
    if (!s || s === 'weapon' || s === 'ammo') continue;
    const own = Math.max(0, kindScore(it.b, kind));
    if (others.some((k) => kindScore(it.b, k) > 3 * own + 3)) continue;
    by.set(s, [...(by.get(s) ?? []), it]);
  }
  for (const [s, list] of by) {
    const ranked = list.sort((a, b) => kindScore(b.b, kind) - kindScore(a.b, kind) || (b.df ?? 0) - (a.df ?? 0));
    by.set(s, ranked.filter((x, i) => i < 6 || HIDDEN_BONUS[kind].test(x.n)));
  }
  return by;
}

/** Sets whose bonus no single swap shows: tried whole, with the `weapon` they work with. Kept only when faster. */
const voidHelm = (kind: Style) => (kind === 'melee' ? /^void melee helm/i : kind === 'ranged' ? /^void ranger helm/i : /^void mage helm/i);
const SETS: { name: string; kind: Style; pieces: [Slot, RegExp][]; weapon?: RegExp }[] = [
  ...(['melee', 'ranged', 'magic'] as const).map((kind) => ({
    name: 'Elite Void',
    kind,
    pieces: [['head', voidHelm(kind)], ['body', /^elite void top/i], ['legs', /^elite void robe/i], ['hands', /^void knight gloves/i]] as [Slot, RegExp][],
  })),
  ...(['melee', 'ranged', 'magic'] as const).map((kind) => ({
    name: 'Void',
    kind,
    pieces: [['head', voidHelm(kind)], ['body', /^void knight top/i], ['legs', /^void knight robe/i], ['hands', /^void knight gloves/i]] as [Slot, RegExp][],
  })),
  { name: "Inquisitor's", kind: 'melee', pieces: [['head', /^inquisitor's great helm/i], ['body', /^inquisitor's hauberk/i], ['legs', /^inquisitor's plateskirt/i]] },
  { name: 'Blood Moon', kind: 'melee', pieces: [['head', /^blood moon helm/i], ['body', /^blood moon chestplate/i], ['legs', /^blood moon tassets/i]], weapon: /^dual macuahuitl/i },
  { name: 'Eclipse Moon', kind: 'ranged', pieces: [['head', /^eclipse moon helm/i], ['body', /^eclipse moon chestplate/i], ['legs', /^eclipse moon tassets/i]], weapon: /^eclipse atlatl/i },
  { name: 'Obsidian', kind: 'melee', pieces: [['head', /^obsidian helmet/i], ['body', /^obsidian platebody/i], ['legs', /^obsidian platelegs/i]], weapon: /^(tzhaar-|toktz-xil-ak|toktz-mej)/i },
  { name: 'Crystal', kind: 'ranged', pieces: [['head', /^crystal helm/i], ['body', /^crystal body/i], ['legs', /^crystal legs/i]], weapon: /^(crystal bow|bow of faerdhinen)/i },
  // The Blue Moon set needs binds cast in between: not counted on. Dharok's needs low Hitpoints, so it
  // only does anything in the fights that say so (`lowHp`).
  { name: "Dharok's", kind: 'melee', pieces: [['head', /^dharok's helm/i], ['body', /^dharok's platebody/i], ['legs', /^dharok's platelegs/i]], weapon: /^dharok's greataxe/i },
  { name: "Verac's", kind: 'melee', pieces: [['head', /^verac's helm/i], ['body', /^verac's brassard/i], ['legs', /^verac's plateskirt/i]], weapon: /^verac's flail/i },
  { name: "Karil's", kind: 'ranged', pieces: [['head', /^karil's coif/i], ['body', /^karil's leathertop/i], ['legs', /^karil's leatherskirt/i], ['neck', /^amulet of the damned/i]], weapon: /^karil's crossbow/i },
  { name: "Ahrim's", kind: 'magic', pieces: [['head', /^ahrim's hood/i], ['body', /^ahrim's robetop/i], ['legs', /^ahrim's robeskirt/i], ['neck', /^amulet of the damned/i]], weapon: /^ahrim's staff/i },
];

/**
 * The magic attack a freeze needs to always land, where +`goal` does it with nothing else on: the same
 * accuracy roll, reached with a prayer, full void or the Ice ancient sceptre (wiki: Nylocas Matomenos, Corpse (Xarth)).
 */
export function freezeBonus(goal: number, magic: number, prayerAcc: number, inVoid: boolean, sceptre = false): number {
  const level = Math.floor(Math.floor(magic * prayerAcc) * (inVoid ? 1.45 : 1)) + 9;
  return Math.ceil(((magic + 9) * (goal + 64)) / (level * (sceptre ? 1.1 : 1))) - 64;
}

const AMMOLESS = /crystal bow|bow of faerdhinen|craw's bow|webweaver|blowpipe|eclipse atlatl/i;
const needsAmmo = (w: GearItem) => (w.c === 'Bow' && !AMMOLESS.test(w.n)) || w.c === 'Crossbow';
const isPowered = (w: GearItem) => POWERED_MAX.some((p) => p.match.test(w.n));
/** The Ivandis and Blisterwood flails swing like a staff, and cast nothing. */
const canAutocast = (w: GearItem) => (w.c === 'Staff' || w.c === 'Bladed Staff') && !isPowered(w) && !/ flail$/i.test(w.n);
/** Staves that autocast Arceuus spells (each one's wiki page): most can't. */
const ARCEUUS_STAVES = /^(purging staff|kodai wand|ahrim's staff|master wand|slayer's staff|(toxic )?staff of the dead|blue moon spear|skull sceptre)/i;
const castsBook = (w: GearItem, spell: string) => spellByName(spell)?.book !== 'arceuus' || ARCEUUS_STAVES.test(w.n);
/** Slayer helms of every colour, and the black mask. */
export const SLAYER_HELM = /slayer helmet|^black mask/i;
/** Staves that cast Magic Dart; the Mage Arena II bosses' spells and theirs (each spell's wiki page). */
const DART_STAVES = /^(slayer's staff|(toxic )?staff of the dead|staff of (light|balance))/i;
const GOD_SPELLS = [
  { name: /^justiciar zachariah$/i, spell: 'Saradomin Strike', staves: /^(saradomin staff|staff of light)/i },
  { name: /^derwen$/i, spell: 'Claws of Guthix', staves: /^(guthix staff|staff of balance|void knight mace)/i },
  { name: /^porazdir$/i, spell: 'Flames of Zamorak', staves: /^(zamorak staff|(toxic )?staff of the dead|accursed sceptre)/i },
];
const LIGHTBEARER = /^lightbearer$/i;
const QUIVER = /^(blessed )?dizana's quiver/i;
/** Off-hands that block dragonfire (the Twisted buckler does too). */
const DRAGONFIRE_SHIELD = /^(dragonfire (shield|ward)|anti-dragon shield|ancient wyvern shield|twisted buckler)/i;

/** One piece across its forms: "Masori body (f)" and "Masori body" are one piece to carry. */
const defaultFamily = (name: string) => {
  let n = name.trim().toLowerCase();
  for (let i = 0; i < 3 && /\s*\([^()]*\)$/.test(n); i++) n = n.replace(/\s*\([^()]*\)$/, '');
  return n;
};

/** The mean of min(roll, cap) for a uniform roll 0..m. */
const cappedMean = (m: number, cap: number) => {
  if (m <= cap) return m / 2;
  const below = (cap * (cap + 1)) / 2;
  return (below + (m - cap) * cap) / (m + 1);
};

const fmt = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));
const secs = (s: number) => (Number.isFinite(s) ? `${s.toFixed(1)}s` : 'never');

// ── DPS of one gear set on one target ───────────────────────────────────────────────────────

/** A gear set as part of a memo key. */
function gearKey(gear: Gear): string {
  let k = '';
  for (const s of SLOTS) k += `${gear[s] ?? ''},`;
  return k;
}

/** `gk`: the gear's key when the caller already has it (one gear set over many phases). */
type KitLike = Pick<Kit, 'style' | 'spell' | 'dart' | 'types'>;

function dpsOn(gear: Gear, kit: KitLike, t: Target, ctx: Ctx, gk = gearKey(gear)): { dps: number; r: DpsResult } | null {
  const key = `${t.p.key}|${kit.style}|${kit.spell ?? ''}|${kit.dart ?? ''}|${kit.types?.join('/') ?? ''}|${gk}`;
  if (ctx.memo.has(key)) return ctx.memo.get(key)!;
  const out = dpsOnUncached(gear, kit, t, ctx);
  ctx.memo.set(key, out);
  return out;
}

function dpsOnUncached(gear: Gear, kit: KitLike, t: Target, ctx: Ctx): { dps: number; r: DpsResult } | null {
  const weapon = ctx.idx.item(gear.weapon);
  if (!weapon) return null;
  let best: { dps: number; r: DpsResult } | null = null;
  const pile = t.p.pile ?? 1;
  // The phase's own target effects (a style's share, demonbane vulnerability…) over the monster's.
  const m = t.p.mods ? { ...t.m, mods: mergeMods(t.m.mods, t.p.mods) } : t.m;
  const stats = t.lowHp != null ? { ...ctx.stats, currentHp: Math.min(t.lowHp, ctx.stats.hitpoints ?? 99) } : ctx.stats;
  const onFire = !!t.p.fire && kit.style === 'magic' && /^fire /i.test(kit.spell ?? '');
  const stacks = /^(harmonised nightmare|twinflame) staff/i.test(weapon.n) ? 5 : 3;
  const foe = onFire ? { ...m, d: m.d.map((x, i) => (i === 3 ? x - stacks * t.p.fire!.off : x)) } : m;
  // Flying monsters: of the melee weapons only halberds reach.
  if (kit.style === 'melee' && weapon.c !== 'Polearm' && (m.a ?? []).includes('flying')) return null;
  stylesFor(weapon.c).forEach((s, i) => {
    if (kindOfType(s.type) !== kit.style) return;
    if (kit.types && !kit.types.includes(s.type)) return;
    if (ctx.avoidDefence && givesDefenceXp(s)) return;
    const r = calculate(
      { gear, style: i, spell: kit.spell, dart: kit.dart, stats, prayer: ctx.prayers, boost: ctx.boosts[kit.style] ?? null, onTask: ctx.onTask },
      foe,
      ctx.idx.item,
      ctx.idx.rules,
    );
    if (!r || !(r.maxHit > 0)) return;
    // Osmumten's fang's second accuracy roll is the DPS engine's own (lib/dps/engine).
    let dps = r.dps;
    // The fang never rolls past 85% of its max.
    if (t.p.alwaysMaxHit) dps = Math.min(/^osmumten's fang/i.test(weapon.n) ? Math.floor(r.maxHit * 0.85) : r.maxHit, t.p.maxHitCap ?? Infinity) / (r.speed * TICK);
    else if (t.p.accuracyDamage) {
      // The Wardens' shield (P2): 15% of the max hit, up to 40% the further accuracy beats a third of its defence, and up to 20% more.
      const share = Math.max(15, Math.min(40, 15 + Math.trunc((Math.max(0, r.attackRoll - Math.trunc(r.defenceRoll / 3)) / 42000) * 25)));
      dps = (Math.floor((r.maxHit * share) / 100) + Math.floor((r.maxHit * (share + 20)) / 100)) / 2 / (r.speed * TICK);
    }
    else if (t.p.alwaysHits && r.accuracy > 0) dps = r.dps / r.accuracy;
    else if (t.p.maxHitCap && r.maxHit > t.p.maxHitCap && r.maxHit > 0) dps *= cappedMean(r.maxHit, t.p.maxHitCap) / (r.maxHit / 2);
    if (onFire) dps += (r.accuracy * t.p.fire!.burn) / (r.speed * TICK);
    // A free hit on every slam: one each 5 ticks dragging it along, 4 stepping back, and 7-tick weapons
    // fit three to two of their own attacks.
    if (t.p.slams && kit.style === 'melee') {
      const every = r.speed <= 4 ? 4 : r.speed >= 7 ? 14 / 3 : 5;
      const p = hitChance(r.attackRoll, r.style.type === 'crush' ? Math.floor(r.defenceRoll * 0.15) : r.defenceRoll);
      dps += (p * avgAccurateHit(Math.floor(r.firstHit * 1.5))) / (every * TICK);
    }
    // An area hit deals its damage to each of the pile.
    const hits = areaHits(weapon, kit.spell, kit.style, t.m.sz ?? 1, pile);
    if (hits > 1 && isArea(weapon, kit.spell) && /^salve amulet/i.test(ctx.idx.item(gear.neck)?.n ?? '')) {
      // The Salve amulet only works on the one targeted.
      const rest = calculate({ gear: { ...gear, neck: undefined }, style: i, spell: kit.spell, dart: kit.dart, stats: ctx.stats, prayer: ctx.prayers, boost: ctx.boosts[kit.style] ?? null, onTask: ctx.onTask }, m, ctx.idx.item, ctx.idx.rules);
      dps += (hits - 1) * (rest?.dps ?? 0);
    } else dps *= hits;
    if (!best || dps > best.dps) best = { dps, r };
  });
  return best;
}

/** Seconds of the phase at this damage. */
const secondsOf = (t: Target, d: { dps: number; r: DpsResult }) => (t.leftover ? damageToKill(t.damage, d.r.maxHit) : t.p.each ? (t.damage / t.m.hp) * damageToKill(t.m.hp, d.r.maxHit) : t.damage) / d.dps;

const usable = (kit: Pick<Kit, 'style' | 'cast'>, p: PhaseProfile) =>
  kit.cast ? p.cast === kit.cast : !p.cast && p.allowed.includes(kit.style) && !(p.immune ?? []).includes(kit.style);

/**
 * Seconds a gear set needs over the phases it is meant for (Infinity if it can't hurt one). With a
 * `limit`, Infinity as soon as the sum passes it: a trial that can't beat the best so far stops early.
 */
function phaseCost(gear: Gear, kit: KitLike, targets: Target[], ctx: Ctx, limit = Infinity): number {
  let total = 0;
  const gk = gearKey(gear);
  for (const t of targets) {
    const d = dpsOn(gear, kit, t, ctx, gk);
    if (!d || d.dps <= 0) return Infinity;
    total += secondsOf(t, d);
    if (total > limit) return Infinity;
  }
  return total;
}

// ── The engine ──────────────────────────────────────────────────────────────────────────────

/** Another job (or main style) takes over only when it is at least this much faster. */
export const SWITCH_MARGIN = 1.15;
/** What going without the dragonfire shield costs a dragon fight, as a share of the kill: more hits, more food. */
const NO_SHIELD = 1.03;
/** Slots left for a teleport out and the first drops. */
const KEEP_FREE = 2;
/** Staves that autocast Ancient Magicks, the ones with a healing bonus or a useful special first. */
const ANCIENT_STAVES = [/^blood ancient sceptre/i, /^eldritch nightmare staff/i, /^(smoke |shadow |ice )?ancient sceptre/i, /^kodai wand/i, /^(volatile )?nightmare staff/i, /^master wand/i, /^ahrim's staff/i, /^ancient staff/i];
const GUTHANS: [Slot, RegExp][] = [['head', /^guthan's helm/i], ['body', /^guthan's platebody/i], ['legs', /^guthan's chainskirt/i], ['weapon', /^guthan's warspear/i]];
/** A way out, in the order players carry them. */
const TELEPORTS = ['^teleport to house$', '^ring of dueling', '^amulet of glory\\(', '^varrock teleport$', '^falador teleport$', '^lumbridge teleport$', '^camelot teleport$'];
/** The ones that work past level 20. */
const WILD_TELEPORTS = ['^royal seed pod$', '^amulet of glory\\((?!t)', '^ring of wealth \\(\\d'];
const WILD_BRING: Bring[] = [{ items: ['^looting bag$'], why: 'holds the drops: 28 more slots, in the Wilderness only' }];
/** Five slots for a cannon have to take this much off the kill. */
const CANNON_FROM = 1.1;
/** What one spec of a reviewed fight is worth, in seconds: enough to say Death Charge pays. */
const OWN_SPEC_SAVES = 3;
/** Seconds to swap gear, stack the bodyguards and be back in place. Our estimate. */
const GUARDS_SETUP = 10;
/** Seconds a guide's player spends on them: about what good gear takes. Our estimate. */
const GUIDE_GUARDS = 40;
/** A drain spec has to take this share off the kill to earn its slot over a piece of food. */
const SPEC_WORTH = 0.03;

/** Gear slots given up for potions when a task rules out the raid's own supplies. */
const OWN_SUPPLIES = 4;
/** A freezer's piece is packed for at least this much more magic attack. */
const FREEZE_FROM = 10;
/** Seconds a run a piece saves to fill a slot nothing else wants. */
const FREE_SLOT_WORTH = 0.5;

/** Magic levels for the spells a job may ask for by name. */
const SPELL_LEVEL: Record<string, number> = { 'dark demonbane': 82, 'superior demonbane': 62, 'inferior demonbane': 44, 'crumble undead': 39, 'ice barrage': 94, 'ice burst': 70, 'fire surge': 95, 'earth surge': 90, 'fire wave': 75, 'earth wave': 70, 'water wave': 65, 'wind wave': 62 };

/** Hitsplats one swing lands on a target of this size (Doom's punish counts each). */
const hitsplats = (w: GearItem, size: number) => (/^scythe of vitur/i.test(w.n) ? Math.min(3, Math.max(1, size - 1)) : /^dual macuahuitl/i.test(w.n) || /^(dragon|burning) claws/i.test(w.n) ? 2 : 1);

/** A name pattern as words: "^(burning|dragon) claws" → "Burning claws". */
const pretty = (pat: string) => {
  const t = pat
    .replace(/^\^/, '')
    .replace(/\(([^()|]*)\|[^()]*\)/g, '$1')
    .replace(/\\([()])/g, '$1')
    .replace(/[\\$?*+[\]]/g, '')
    .trim();
  return t ? t[0].toUpperCase() + t.slice(1) : pat;
};

interface Job extends Omit<JobProfile, 'style'> {
  style: Style;
}

interface Filled {
  job: Job;
  /** The weapon kit doing it (null: a piece job, or nothing owned). */
  kit: Kit | null;
  /** A piece job's item. */
  piece?: { slot: Slot; id: number };
  /** The worn kit does it: nothing packed. */
  byWorn: boolean;
  stepDown?: string;
  blocked?: string;
}

interface Packed {
  id: number;
  slot: Slot;
  /** The style kit it belongs to ('cast:<spell>' for a caster). */
  kit: string;
  job: string;
  why: string;
}

interface Build {
  main: Style;
  wornKit: Kit;
  worn: Gear;
  filled: Filled[];
  packed: Packed[];
  specs: { it: GearItem; why: string; stepDown?: string }[];
  notes: string[];
  /** Supplies that take the slots of what is missing. */
  extra: { kind: SupplyLine['kind']; count: number }[];
  phases: LoadoutPhase[];
  time: number;
  over: number;
  /** What each phase is fought in, for working out its specials. */
  fights: { t: Target; gear: Gear; kit: Kit; seconds: number }[];
  /** The gear of each style's switch, for a special of another style than the phase's. */
  gearOf: Partial<Record<Style, { gear: Gear; items: number }>>;
  /** Seconds the special attacks take off the run (a raid's, worked out room by room). */
  saved?: number;
}

/** A reviewed fight leaves its guides' style only for a setup this much faster. */
const OTHER_STYLE_FROM = 1.03;

/**
 * The setup that kills the most an hour from what the player owns: built around each style the fight
 * allows, specials, thralls, food and banking counted, and the fastest kept. No weapon wins for what it
 * is: a Twisted bow beats a demonbane bow wherever it deals more.
 */
export function buildLoadout(input: EngineInput): Loadout {
  if (input.profile.ways?.length) return bestWay(input, input.profile.ways);
  let best = buildFor(input);
  if (best.perKill == null) return best;
  const variant = variantOf(input.profile, input.player.mode?.variant, teamOf(input.profile, input.player.mode?.team));
  const allowed = variant?.patch?.main ?? input.profile.main ?? [];
  const guides = best.wornStyle;
  for (const style of allowed) {
    if (style === guides) continue;
    const other = buildFor(input, style);
    if (other.perKill == null || other.wornStyle !== style || other.requirementsUnmet.length > best.requirementsUnmet.length) continue;
    const from = input.profile.auto || input.profile.fastest || best.wornStyle !== guides ? 1 : OTHER_STYLE_FROM;
    if (other.perKill * from >= best.perKill!) continue;
    if (!input.profile.auto && !input.profile.fastest) other.notes = [`Your ${style} setup is faster here than ${guides} (${Math.round((best.perKill! / other.perKill - 1) * 100)}%)`, ...(other.notes ?? [])];
    best = other;
  }
  return best;
}

/** A boss fought in more than one way: each way with each style it takes, and the most kills an hour kept. */
function bestWay(input: EngineInput, ways: FightWay[]): Loadout {
  const { player, idx, preset } = input;
  const team = teamOf(input.profile, player.mode?.team) ?? 1;
  const open = ways.filter((w) => w.teams.includes(team));
  const picked = open.find((w) => w.key === player.mode?.role);
  const owns = (w: FightWay) => (w.needs ?? []).every((p) => player.owned.some((id) => new RegExp(p, 'i').test(idx.item(id)?.n ?? '')));
  const fits = open.filter((w) => !w.asked && owns(w) && !(w.skilled && preset === 'learner'));
  const run = (list: FightWay[]) => {
    let best: Loadout | null = null;
    for (const way of list)
      for (const style of way.styles.filter((s) => input.profile.main?.includes(s) ?? true)) {
        if (style === 'melee' && way.last && best?.perKill != null) continue;
        const got = buildFor({ ...input, player: { ...player, mode: { ...player.mode, role: way.key } } }, style, way);
        if (got.perKill == null || got.wornStyle !== style) best ??= got;
        else if (best?.perKill == null || got.requirementsUnmet.length < best.requirementsUnmet.length || (got.requirementsUnmet.length === best.requirementsUnmet.length && got.perKill < best.perKill)) best = got;
      }
    return best;
  };
  const asked = picked ? run([picked]) : null;
  if (asked?.perKill != null) return asked;
  const first = run(fits.filter((w) => !w.last));
  const best = first?.perKill != null ? first : (run(fits) ?? first ?? buildFor(input));
  if (picked) best.notes = [`Nothing you own can do it as “${picked.label}”`, ...(best.notes ?? [])];
  return best;
}

function buildFor(input: EngineInput, only?: Style, way?: FightWay): Loadout {
  const { preset, player, idx } = input;
  const team = teamOf(input.profile, player.mode?.team);
  const variant = variantOf(input.profile, player.mode?.variant, team);
  const fight = forTeam(variant?.patch ? { ...input.profile, ...variant.patch } : input.profile, team, player.mode?.role, variant?.key);
  // A switch for bosses this route or role doesn't meet is no switch at all.
  const met = new Set(fight.phases.map((p) => p.key));
  const profile: BossProfile = { ...fight, ...(fight.jobs ? { jobs: fight.jobs.filter((j) => (!j.role || (j.role === player.mode?.role && !!team && rolesFor(input.profile, team, variant?.key).some((r) => r.key === j.role))) && (!j.phases || j.phases.some((k) => met.has(k)))) } : {}) };
  const own = profile.presets[preset];
  const few = player.fewSupplies && preset !== 'learner' && !player.constraints?.ownSupplies ? profile.raidSupplies : undefined;
  const plan: PresetPlan = few ? { ...own, switchBudget: INV - few.reduce((n, l) => n + l.count, 0) - (profile.thralls ? 2 : 0), supplies: [...few, { kind: 'brew', count: INV, reserve: true }] } : own;
  const lv = player.levels;
  const unmet: Unmet[] = [];
  const warnings: string[] = [];
  const why: Why[] = [];
  const banned = new Set(player.constraints?.bannedItems ?? []);
  const bannedStyles = new Set(player.constraints?.bannedStyles ?? []);
  const fam = (id: number) => (player.familyOf ? String(player.familyOf(id)) : defaultFamily(idx.item(id)?.n ?? String(id)));
  const nameOf = (id: number | null | undefined) => idx.item(id)?.n ?? `Item ${id}`;

  // Prayers: the best of each style the levels (and unlocks, when known) allow.
  const pray = lv.prayer;
  const unlocked = (k: string) => (player.prayers ? player.prayers.includes(k) : true);
  const prayers = [
    ...(pray >= 70 && lv.defence >= 70 && unlocked('piety') ? ['piety'] : pray >= 31 ? ['ultimate_strength', 'incredible_reflexes'] : pray >= 13 ? ['superhuman', 'improved_reflexes'] : []),
    pray >= 74 && lv.defence >= 70 && unlocked('rigour') ? 'rigour' : pray >= 44 ? 'eagle_eye' : pray >= 26 ? 'hawk_eye' : 'sharp_eye',
    pray >= 77 && lv.defence >= 70 && unlocked('augury') ? 'augury' : pray >= 45 ? 'mystic_might' : pray >= 27 ? 'mystic_lore' : 'mystic_will',
  ];
  const ctx: Ctx = {
    idx,
    stats: { attack: lv.attack, strength: lv.strength, ranged: lv.ranged, magic: lv.magic, hitpoints: lv.hitpoints },
    prayers,
    boosts: profile.boosts ?? {},
    avoidDefence: !!player.avoidDefenceXp,
    onTask: !!player.onTask,
    memo: new Map(),
  };

  // The fight's targets, scaled to the mode (a ToA raid level).
  const raidLevel = profile.modes?.some((m) => m.key === 'raidLevel') ? (player.mode?.raidLevel ?? profile.modes.find((m) => m.key === 'raidLevel')!.default) : null;
  const known = factsOf(input.profile.fastest ? input.profile.key : (input.profile.phases[0]?.monster.split(/[#@]/)[0] ?? ''), variant?.key);
  const share = way ? (team ?? 1) : 1;
  const facts: FightFacts = way ? { ...known, ...way.facts, bring: [...(way.facts?.bring ?? []), ...(known.bring ?? [])], ...(known.bones ? { bones: Math.floor(known.bones / share) } : {}) } : known;
  // Where it is fought: how many an area hit reaches, and whether a cannon can stand there.
  const heldNames = player.supplies ?? [];
  const balls = heldNames.filter((x) => CANNONBALLS.test(x.name) && x.q >= CANNONBALLS_FROM).sort((a, b) => Number(/^granite/i.test(b.name)) - Number(/^granite/i.test(a.name)))[0];
  const cannon = balls && !facts.noCannon ? CANNON_PARTS.map((re) => heldNames.find((x) => re.test(x.name))).filter((x): x is NonNullable<typeof x> => !!x) : [];
  const hasCannon = cannon.length === CANNON_PARTS.length;
  const level = variant ? idx.monster(variant.monsters.main ?? '')?.cb : undefined;
  const spots = profile.spots?.length ? (level ? spotsOf(profile.name, level) : profile.spots) : [];
  const spot = spotFor(spots, player.mode?.spot, hasCannon && !player.noCannon);
  const pile = Math.min(pileAt(spot), facts.pile ?? Infinity);
  const wilderness = !!spot?.wild || isWild(input.profile.phases[0]?.monster.split(/[#@]/)[0] ?? '');
  // In the Wilderness, only what a death leaves you may be worth much.
  const lossById = new Map<number, number>();
  const loss = (id: number) => lossById.get(id) ?? (lossById.set(id, lossOf(idx.item(id)?.n ?? '', player.priceOf?.(id) ?? null)), lossById.get(id)!);
  const lowRisk = wilderness && player.priceOf ? !player.anyRisk : null;
  const dear = (id: number | null | undefined) => id != null && loss(id) > CHEAP;
  const targets: Target[] = [];
  const phaseStyles = player.constraints?.phaseStyles ?? {};
  for (const raw of profile.phases) {
    // A CA's "this phase with melee only": those styles are the phase's, the others ruled out there.
    const only = phaseStyles[raw.key];
    const p: PhaseProfile = only?.length
      ? { ...raw, allowed: [...only], required: (raw.required ?? []).filter((s) => only.includes(s)), immune: STYLES.filter((s) => !only.includes(s)), prefer: undefined }
      : { ...raw };
    const base = idx.monster(variant?.monsters[p.key] ?? p.monster);
    if (!base) {
      unmet.push({ code: 'nothing', message: `${p.name}: the gear data has no ${p.monster}` });
      continue;
    }
    let m: Monster = { ...base, ...(p.asName ? { n: p.asName } : {}), ...(p.size ? { sz: p.size } : {}), ...(p.stats ?? {}) };
    if (pile > 1) p.pile = pile;
    if (variant?.label === 'Awakened') m = { ...m, mods: { ...m.mods, awakened: true } };
    if (team && !p.fixedHp) m = teamScaled(m, profile.team!.scale, team, variant?.key);
    if (wilderness) m = { ...m, mods: { ...m.mods, wilderness: true } };
    if (p.tags?.length) m = { ...m, a: [...new Set([...(m.a ?? []), ...p.tags])] };
    // The horn makes the hit certain: no defence to get past.
    if (way?.horn) m = { ...m, lv: [0, ...m.lv.slice(1)], d: m.d.map(() => -64) };
    if (raidLevel) {
      const hp = m.hp;
      m = raidScaled(m, raidLevel);
      if (p.raidHp != null) m = { ...m, hp: Math.round(hp + (m.hp - hp) * p.raidHp) };
    }
    const lowHp = (p.lowHp ?? facts.lowHp)?.[preset];
    targets.push({ p, m, damage: way ? Math.ceil(m.hp * p.share) : m.hp * p.share, ...(profile.auto ? { leftover: true } : {}), ...(lowHp != null ? { lowHp } : {}) });
  }
  const targetOf = new Map(targets.map((t) => [t.p.key, t]));

  // The pool: what the player holds that main-game PvM can use, and can wear.
  const bannedNames = (player.constraints?.bannedNames ?? []).map((p) => new RegExp(p, 'i'));
  const weaponsOnly = player.constraints?.weaponsOnly?.length ? player.constraints.weaponsOnly.map((p) => new RegExp(p, 'i')) : null;
  const held = [...new Set(player.owned)]
    .filter((id) => !banned.has(id))
    .map((id) => idx.item(id))
    .filter((x): x is GearItem => !!x && !x.hid && usableHeld(x.n))
    .filter((x) => !bannedNames.some((re) => re.test(x.n)) && (!weaponsOnly || slotOf(x) !== 'weapon' || weaponsOnly.some((re) => re.test(x.n))));
  const blockedWhy = new Map<number, string>();
  const wearable =
    input.canEquip ??
    ((it: GearItem) => {
      const c = canWear(it, lv);
      return c.ok ? null : missingLine(c);
    });
  for (const it of held) {
    const r = wearable(it);
    if (r) blockedWhy.set(it.id, r);
  }
  const pool = held.filter((x) => !blockedWhy.has(x.id));
  // Chinchompas are thrown away by the thousand: only where the guides use them, or picked by hand.
  const weapons = pool.filter((x) => slotOf(x) === 'weapon' && (x.c !== 'Chinchompas' || !profile.auto || facts.chins || player.keep?.worn?.weapon === x.id) && (!/^eclipse atlatl/i.test(x.n) || heldNames.some((h) => /^atlatl dart/i.test(h.name))));
  const ammoPool = pool.filter((x) => x.s === 'ammo');
  const darts = pool.filter((x) => /dart$/i.test(x.n) && x.c === 'Thrown').sort((a, b) => b.b[6] - a.b[6]);
  const lists = { melee: shortlist(pool, 'melee'), ranged: shortlist(pool, 'ranged'), magic: shortlist(pool, 'magic') };
  // On a task the Slayer helm's own bonuses say nothing of what it does: always tried (imbued first).
  if (player.onTask) {
    const helms = pool.filter((x) => SLAYER_HELM.test(x.n)).sort((a, b) => Number(/\(i\)/.test(b.n)) - Number(/\(i\)/.test(a.n)) || (b.df ?? 0) - (a.df ?? 0)).slice(0, 2);
    for (const l of Object.values(lists)) l.set('head', [...new Set([...(l.get('head') ?? []), ...helms])]);
  }
  /** The player holds the reference item (any form), wearable or not: a lesser pick is no step-down then. */
  const ownsRef = (ref: string) => held.some((it) => defaultFamily(it.n).startsWith(ref.toLowerCase()));

  const ofStyle = (w: GearItem, style: Style) => stylesFor(w.c).some((s) => kindOfType(s.type) === style) && !(style === 'melee' && (canAutocast(w) || isPowered(w)));
  const typesOk = (w: GearItem, types?: AttackType[]) => !types || stylesFor(w.c).some((s) => types.includes(s.type));
  const pats = (list?: string[]) => (list ?? []).map((p) => new RegExp(p, 'i'));
  const jobSpell = (job: Pick<Job, 'spells'> | undefined, w: GearItem, ts: Target[]): string | null => {
    if (isPowered(w)) return null;
    if (job?.spells?.length) {
      // Demonbane spells only work on demons: the job's spells are for its own phases.
      for (const sp of job.spells) if (lv.magic >= (SPELL_LEVEL[sp.toLowerCase()] ?? 1)) return sp;
      return null;
    }
    // Holding it with ice means Ancient Magicks.
    if (way?.ice) return ANCIENT_STAVES.some((re) => re.test(w.n)) ? areaSpell(lv.magic, null) : null;
    const heaviest = [...ts].sort((a, b) => b.damage - a.damage)[0];
    // The one spell that hurts it, from the staves that cast it.
    const god = GOD_SPELLS.find((g) => g.name.test(heaviest?.m.n ?? ''));
    if (god) return lv.magic >= 60 && god.staves.test(w.n) ? `${god.spell}${lv.magic >= 80 && needed.cape != null ? ' (charged)' : ''}` : null;
    if ((heaviest?.m.a ?? []).includes('leafy')) return lv.magic >= 50 && DART_STAVES.test(w.n) ? 'Magic Dart' : null;
    // A pile, and a staff that casts Ancient Magicks: a burst or barrage.
    if ((heaviest?.p.pile ?? 1) > 1 && ANCIENT_STAVES.some((re) => re.test(w.n))) {
      const area = areaSpell(lv.magic, facts.area ? new RegExp(facts.area, 'i') : null);
      if (area) return area;
    }
    return calcSpell(0, lv.magic, heaviest?.m.ew);
  };

  /** A kit for one weapon: its ammo (best for these targets), darts, spell. Null when it can't fire. */
  function kitOf(w: GearItem, style: Style, ts: Target[], job?: Job): Kit | null {
    const dart = /blowpipe/i.test(w.n) ? (darts[0]?.id ?? null) : null;
    if (/blowpipe/i.test(w.n) && dart == null) return null;
    let spell: string | null = null;
    if (style === 'magic' && !isPowered(w)) {
      if (!canAutocast(w) && w.c !== 'Salamander') return null;
      spell = job?.cast ?? jobSpell(job, w, ts);
      if (!spell || !castsBook(w, spell)) return null;
    }
    const base = { key: job?.cast ? `cast:${job.cast}` : style, style, weapon: w, spell, dart, ...(job?.cast ? { cast: job.cast } : {}), ...(job?.types ? { types: job.types } : {}) };
    let gear: Gear = { weapon: w.id };
    if (style === 'ranged' && needsAmmo(w)) {
      const fits = ammoPool.filter((a) => ammoFits(w, a)).sort((a, b) => b.b[6] - a.b[6]).slice(0, 6);
      let bestA: { id: number; cost: number } | null = null;
      for (const a of fits) {
        const c = ts.length ? phaseCost({ weapon: w.id, ammo: a.id }, base, ts, ctx) : -a.b[6];
        if (!bestA || c < bestA.cost) bestA = { id: a.id, cost: c };
      }
      if (!bestA) return null;
      gear = { ...gear, ammo: bestA.id };
    }
    return { ...base, gear };
  }

  /** The best kit of one style over these targets: weapon candidates, then armour by ascent. */
  /** The worn pieces the player fixed (the worn kit only: a switch may still swap them for its phase). */
  const needed: Gear = {};
  const lacking: string[] = [];
  for (const w of facts.wear ?? []) {
    if (player.keep?.worn?.[w.slot] != null) continue;
    const it = w.items.map((p) => pool.find((x) => slotOf(x) === w.slot && new RegExp(p, 'i').test(x.n))).find((x) => !!x);
    if (it) needed[w.slot] = it.id;
    else if (w.missing) lacking.push(w.missing);
  }
  const fixedWorn: Gear = { ...needed, ...(player.keep?.worn ?? {}) };

  // Void across the styles: the top, robe and gloves stay on, and a switch is its helm and weapon.
  const owned = (slot: Slot, ...res: RegExp[]) => res.map((re) => pool.find((x) => slotOf(x) === slot && re.test(x.n))).find((x) => !!x)?.id;
  const voidBody = { body: owned('body', /^elite void top/i, /^void knight top/i), legs: owned('legs', /^elite void robe/i, /^void knight robe/i), hands: owned('hands', /^void knight gloves/i) };
  const voidHead = (style: Style) => owned('head', voidHelm(style));
  let inVoid = false;
  const shellOf = (style: Style): Gear => (inVoid ? { ...voidBody, ...(voidHead(style) != null ? { head: voidHead(style) } : {}) } : {});

  /** The way it is fought asks for this weapon, or for time between attacks to move. */
  const suits = (w: GearItem, style: Style) => (!way?.weapon || new RegExp(way.weapon, 'i').test(w.n)) && (!way?.slowest || (w.sp ?? 4) - (style === 'ranged' ? 1 : 0) >= way.slowest);

  function kitFor(style: Style, ts: Target[], filter: (w: GearItem) => boolean = () => true, job?: Job, fixed: Gear = {}): Kit | null {
    if (!ts.length) return null;
    const lock: Gear = { ...shellOf(style), ...fixed };
    const cands0 = weapons.filter((w) => ofStyle(w, style) && filter(w) && (lock.weapon == null || w.id === lock.weapon) && (lock.weapon != null || suits(w, style)) && !(w.h2 && fixed === fixedWorn && needed.shield != null) && typesOk(w, job?.types));
    const cands: { kit: Kit; cost: number }[] = [];
    for (const w of cands0) {
      const k = kitOf(w, style, ts, job);
      if (!k) continue;
      for (const s of SLOTS) if (s !== 'weapon' && lock[s] != null && !(s === 'shield' && w.h2)) k.gear[s] = lock[s];
      const cost = phaseCost(k.gear, k, ts, ctx);
      if (Number.isFinite(cost)) cands.push({ kit: k, cost });
    }
    if (!cands.length) return null;
    // A two-hander gives up the dragonfire shield its guides wear.
    const shieldless = !profile.auto && profile.rules.some((r) => r.kind === 'antifire' && r.shield) ? NO_SHIELD : 1;
    const dress = (c: { kit: Kit }) => {
      const kit = (lowRisk ? dressCheap : ascend)(c.kit, ts, lock);
      return { kit, cost: phaseCost(kit.gear, kit, ts, ctx) * (kit.weapon.h2 ? shieldless : 1) };
    };
    // The best bare weapon is dressed first; the rest are ranked in its armour, where what a set or a
    // strength bonus does to each shows, and the closest few are dressed too. Recolours count once.
    cands.sort((a, b) => a.cost - b.cost);
    let best = dress(cands[0]);
    const armour = best.kit.gear;
    const seen = new Set([fam(cands[0].kit.weapon.id)]);
    const rest = cands
      .filter((c) => !seen.has(fam(c.kit.weapon.id)) && !!seen.add(fam(c.kit.weapon.id)))
      .map((c) => {
        const g: Gear = { ...armour, ...c.kit.gear };
        if (c.kit.weapon.h2) delete g.shield;
        if (c.kit.gear.ammo == null) delete g.ammo;
        return { kit: c.kit, cost: Math.min(phaseCost(g, c.kit, ts, ctx), c.cost) };
      })
      .sort((a, b) => a.cost - b.cost)
      // A weapon with its whole set in the bank is dressed too: alone it looks weaker than it is.
      .filter((c, i) => i < 4 || SETS.some((s) => s.kind === style && s.weapon?.test(c.kit.weapon.n) && s.pieces.every(([slot, re]) => pool.some((it) => slotOf(it) === slot && re.test(it.n)))));
    for (const c of rest) {
      const d = dress(c);
      if (d.cost < best.cost) best = d;
    }
    return best.kit;
  }

  /** Dressed in cheap pieces, then the few valuable ones a death leaves you, by what each does for the kill. */
  function dressCheap(kit: Kit, all: Target[], lock: Gear = {}): Kit {
    const out = ascend(kit, all, lock, (c) => !dear(c.id));
    const ts = [...all].sort((a, b) => b.damage - a.damage);
    const gear: Gear = { ...out.gear };
    let cost = phaseCost(gear, out, ts, ctx);
    for (let left = KEPT[preset] - Object.values(gear).filter(dear).length; left > 0; left--) {
      let best: { slot: Slot; id: number; cost: number } | null = null;
      for (const slot of SLOTS) {
        if (slot === 'weapon' || slot === 'ammo' || lock[slot] != null || dear(gear[slot]) || (slot === 'shield' && out.weapon.h2)) continue;
        for (const c of lists[out.style].get(slot) ?? []) {
          if (!dear(c.id)) continue;
          const at = phaseCost({ ...gear, [slot]: c.id }, out, ts, ctx);
          if (at < (best?.cost ?? cost) - EPS) best = { slot, id: c.id, cost: at };
        }
      }
      if (!best) break;
      gear[best.slot] = best.id;
      cost = best.cost;
    }
    return { ...out, gear };
  }

  function ascend(kit: Kit, all: Target[], lock: Gear = {}, ok: (c: GearItem) => boolean = () => true): Kit {
    // The heaviest phases first, so a losing trial passes the limit soonest.
    const ts = [...all].sort((a, b) => b.damage - a.damage);
    const gear: Gear = { ...kit.gear };
    const w = kit.weapon;
    let cost = phaseCost(gear, kit, ts, ctx);
    const list = lists[kit.style];
    const slots = SLOTS.filter((s) => s !== 'weapon' && s !== 'ammo' && lock[s] == null && !(s === 'shield' && w.h2));
    const tryGear = (trial: Gear) => {
      const c = phaseCost(trial, kit, ts, ctx, cost - EPS);
      if (c < cost - EPS) {
        Object.keys(gear).forEach((k) => delete gear[k as Slot]);
        Object.assign(gear, trial);
        cost = c;
        return true;
      }
      return false;
    };
    let set: string | undefined;
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (const slot of slots) {
        for (const c of list.get(slot) ?? []) if (ok(c) && gear[slot] !== c.id && tryGear({ ...gear, [slot]: c.id })) changed = true;
        if (gear[slot] != null) {
          const off = { ...gear };
          delete off[slot];
          if (tryGear(off)) changed = true;
        }
      }
      // Ammo for a ranged weapon that fires it: re-paired once the armour is on.
      if (kit.style === 'ranged' && lock.ammo == null && needsAmmo(w)) for (const a of ammoPool.filter((x) => ammoFits(w, x))) if (gear.ammo !== a.id && tryGear({ ...gear, ammo: a.id })) changed = true;
      for (const s of SETS.filter((x) => x.kind === kit.style && (!x.weapon || x.weapon.test(w.n)) && !x.pieces.some(([slot]) => lock[slot] != null))) {
        const pieces = s.pieces.map(([slot, re]) => [slot, pool.find((it) => slotOf(it) === slot && re.test(it.n) && ok(it))] as const);
        if (pieces.some(([, it]) => !it)) continue;
        if (tryGear({ ...gear, ...Object.fromEntries(pieces.map(([slot, it]) => [slot, it!.id])) })) {
          set = s.name;
          changed = true;
        }
      }
      if (!changed) break;
    }
    if (set && !SETS.find((s) => s.name === set && s.kind === kit.style)!.pieces.every(([slot, re]) => re.test(nameOf(gear[slot])))) set = undefined;
    // An empty slot takes the sturdiest owned piece of the style that costs nothing.
    for (const slot of slots) {
      if (gear[slot] != null) continue;
      const opts = [...(list.get(slot) ?? [])].filter((c) => ok(c) && !LIGHTBEARER.test(c.n) && !/^(mirror shield|lit bug lantern)$/i.test(c.n)).sort((a, b) => (b.df ?? 0) - (a.df ?? 0));
      for (const c of opts) {
        const trial = { ...gear, [slot]: c.id };
        if (phaseCost(trial, kit, ts, ctx, cost + EPS) <= cost + EPS) {
          gear[slot] = c.id;
          break;
        }
      }
    }
    return { ...kit, gear, ...(set ? { set } : {}) };
  }

  // ── The reference's jobs, for one main style ──
  const mainStyles = (): Style[] => {
    const list = only ? [only] : profile.main ?? (profile.worn ? [profile.worn] : STYLES.filter((s) => targets.some((t) => usable({ style: s }, t.p))));
    // A CA's ruled-out style can't be worn; another allowed one can.
    const ok = list.filter((s) => !bannedStyles.has(s));
    return ok.length ? ok : STYLES.filter((s) => !bannedStyles.has(s) && targets.some((t) => usable({ style: s }, t.p)));
  };
  const usesOf = (p: PhaseProfile): string[] => p.use ?? ['main'];
  // Every allowed style is built and compared by the wrapper: here the first one stands.
  const styles = profile.fastest ? mainStyles().slice(0, 1) : mainStyles();

  function jobsFor(main: Style): Job[] {
    const raw = profile.jobs ?? [];
    const out: Job[] = [];
    if (!raw.some((j) => j.key === 'main')) out.push({ key: 'main', label: 'Main', style: main });
    for (const j of raw) {
      if (j.presets && !j.presets.includes(preset)) continue;
      const style = j.style === 'main' ? main : j.style;
      if (bannedStyles.has(style) && !j.cast) continue;
      out.push({ ...j, style });
    }
    // A CA's "this phase with melee only" needs a job of that style for it, if the reference has none.
    for (const [key, styles] of Object.entries(phaseStyles)) {
      const p = profile.phases.find((x) => x.key === key);
      if (!p) continue;
      for (const st of styles) if (!out.some((j) => j.style === st && (j.key === 'main' || (j.phases ?? []).includes(key) || usesOf(p).includes(j.key)))) out.push({ key: `only-${key}-${st}`, label: `${st[0].toUpperCase()}${st.slice(1)} for ${p.name}`, style: st, phases: [key] });
    }
    return out;
  }
  /** The jobs a phase may use: the profile's list, a CA's styles only. */
  function phaseJobs(t: Target, jobs: Job[]): Job[] {
    const only = phaseStyles[t.p.key];
    let keys = usesOf(t.p);
    if (only?.length) keys = [...keys, ...jobs.filter((j) => j.key.startsWith(`only-${t.p.key}-`)).map((j) => j.key)];
    const list = keys.map((k) => jobs.find((j) => j.key === k)).filter((j): j is Job => !!j);
    return only?.length ? list.filter((j) => only.includes(j.style)) : list;
  }
  /** The phases a job is ranked on: its own list, else every phase that lists it. */
  /** The phases each switch really fought in the first build: what its weapon and armour are then picked for. */
  let fought: Map<string, Set<string>> | null = null;
  const jobTargets = (job: Job, jobs: Job[]): Target[] => {
    const own = fought?.get(job.key);
    const keys = own ? [...own] : job.phases ?? targets.filter((t) => phaseJobs(t, jobs).some((j) => j.key === job.key)).map((t) => t.p.key);
    return keys.map((k) => targetOf.get(k)).filter((t): t is Target => !!t && usable({ style: job.style, cast: job.cast }, t.p));
  };

  /** A better owned weapon for the job that the levels don't allow: "Scythe of vitur needs 75 Attack, using …". */
  function blockedFor(job: Job, kit: Kit, ts: Target[], filter: (w: GearItem) => boolean, wornGear: Gear): string | undefined {
    if (!blockedWhy.size) return undefined;
    // Weapon against weapon, in the same armour.
    const armed = (k: Kit): Gear => {
      const g: Gear = { ...wornGear, weapon: k.weapon.id };
      if (k.gear.ammo != null) g.ammo = k.gear.ammo;
      else delete g.ammo;
      if (k.weapon.h2) delete g.shield;
      return g;
    };
    const mine = ts.length ? phaseCost(armed(kit), kit, ts, ctx) : -kindScore(kit.weapon.b, job.style);
    for (const it of held) {
      const reason = blockedWhy.get(it.id);
      if (!reason || slotOf(it) !== 'weapon' || !ofStyle(it, job.style) || !filter(it)) continue;
      const k = kitOf(it, job.style, ts, job);
      if (!k) continue;
      const theirs = ts.length ? phaseCost(armed(k), k, ts, ctx) : -kindScore(it.b, job.style);
      if (theirs < mine - EPS) return `${it.n} ${reason}, using ${kit.weapon.n}`;
    }
    return undefined;
  }

  /** Each job's pick: its ladder walked to the first owned, wearable item. */
  function fillJob(job: Job, jobs: Job[], wornKit: Kit): Filled {
    const ts = jobTargets(job, jobs);
    const allow = pats(job.weapons);
    const filter = (w: GearItem) => !allow.length || allow.some((re) => re.test(w.n));
    const ladderOrder = (list: GearItem[]) => {
      for (const re of allow) {
        const hit = list.find((w) => re.test(w.n));
        if (hit) return hit;
      }
      return null;
    };
    let kit: Kit | null = null;
    if (job.piece) {
      const items = pats(job.piece.items);
      for (const re of items) {
        const it = pool.find((x) => slotOf(x) === job.piece!.slot && re.test(x.n));
        if (it) return { job, kit: null, piece: { slot: job.piece.slot, id: it.id }, byWorn: wornKit.gear[job.piece.slot] === it.id };
      }
      return { job, kit: null, byWorn: false };
    }
    if (job.cast) {
      // A staff that autocasts the spell: weapon only.
      const casters = weapons.filter(canAutocast).filter(filter);
      let best: { k: Kit; d: number } | null = null;
      for (const w of casters) {
        const k = kitOf(w, 'magic', ts, job);
        if (!k) continue;
        const d = ts.length ? (dpsOn(k.gear, k, ts[0], ctx)?.dps ?? 0) : 1;
        if (d > 0 && (!best || d > best.d)) best = { k, d };
      }
      kit = best?.k ?? null;
    } else if (job.rank === 'order') {
      const list = weapons.filter((w) => ofStyle(w, job.style) && typesOk(w, job.types));
      const w = ladderOrder(list);
      kit = w ? kitOf(w, job.style, ts, job) : null;
    } else if (job.rank === 'punish') {
      const size = ts[0]?.m.sz ?? 1;
      const list = weapons.filter((w) => ofStyle(w, 'melee') && filter(w)).sort((a, b) => b.b[5] * hitsplats(b, size) - a.b[5] * hitsplats(a, size) || (a.sp ?? 4) - (b.sp ?? 4));
      kit = list[0] ? kitOf(list[0], 'melee', ts, job) : null;
    } else if (ts.length) {
      kit = kitFor(job.style, ts, filter, job);
    } else {
      // No phase to rank on: the strongest by the bonuses the style reads.
      const list = weapons.filter((w) => ofStyle(w, job.style) && filter(w) && typesOk(w, job.types)).sort((a, b) => kindScore(b.b, job.style) - kindScore(a.b, job.style));
      for (const w of list) if ((kit = kitOf(w, job.style, ts, job))) break;
    }
    if (!kit) return { job, kit: null, byWorn: false };
    const byWorn = !job.cast && kit.style === wornKit.style && fam(kit.weapon.id) === fam(wornKit.weapon.id);
    // The reference pick, when the player's is a lesser one.
    const stepDown = job.ref && !defaultFamily(kit.weapon.n).startsWith(job.ref.toLowerCase()) && !ownsRef(job.ref) ? job.ref : undefined;
    const blocked = blockedFor(job, kit, ts, filter, wornKit.gear);
    return { job, kit, byWorn, ...(stepDown ? { stepDown } : {}), ...(blocked ? { blocked } : {}) };
  }

  const budget = Math.min(plan.switchBudget - (player.constraints?.ownSupplies && plan.slotWorth ? OWN_SUPPLIES : 0), player.constraints?.maxSwitches ?? Infinity);
  const specCount = player.constraints?.noSpec ? 0 : plan.specs;
  const specSlots: SpecSlot[] = profile.specs ?? (profile.spec ? Array.from({ length: specCount }, () => ({ weapons: profile.spec!.prefer, why: profile.spec!.why })) : []);

  /**
   * A main style's build, twice: switches no part of the fight ended up using (the Arclight when the
   * Scorching bow does the shield better) are left in the bank and the slots go back to the rest.
   */
  function build(main: Style): Build | null {
    if (!profile.specRooms || !specCount) return buildWith(main);
    specPicks = [];
    const bare = buildWith(main);
    let best: Build | null = null;
    if (bare) {
      // With the Lightbearer's second helping of energy, and with the ring that hits harder instead.
      for (const ring of plan.lightbearer && fixedWorn.ring == null && pool.some((x) => LIGHTBEARER.test(x.n)) ? [true, false] : [false]) {
        const got = pickSpecs(bare, ring);
        specPicks = got.picks;
        bearer = ring;
        const b = buildWith(main);
        if (!b) continue;
        b.saved = got.saved;
        if (!best || b.time - b.saved < best.time - best.saved!) best = b;
      }
    }
    specPicks = null;
    bearer = true;
    return best ?? bare;
  }

  let specPicks: { it: GearItem; why: string }[] | null = null;
  let bearer = true;

  /** The special attack weapons that save the most over the raid, each worth its slot. */
  function pickSpecs(b: Build, ring: boolean): { picks: { it: GearItem; why: string }[]; saved: number } {
    const fightOf = new Map(b.fights.map((f) => [f.t.p.key, f]));
    const has = new Set([...Object.values(b.worn), ...b.packed.map((p) => p.id)]);
    // Bolts for a crossbow's special go in the ammo slot: only when nothing worn needs it.
    const bolts = needsAmmo(b.wornKit.weapon) ? [] : ammoPool;
    const seen = new Set<string>();
    const never = pats(profile.specNever);
    const cands = weapons.filter((w) => {
      if (never.some((re) => re.test(w.n))) return false;
      if (fam(w.id) === fam(b.wornKit.weapon.id) || seen.has(fam(w.id))) return false;
      seen.add(fam(w.id));
      return true;
    });
    const uses = (f: Build['fights'][number], w: GearItem): SpecUse | null => {
      const { t } = f;
      if (t.p.accuracyDamage || t.p.maxHitCap || t.p.each) return null;
      const style: Style = ofStyle(w, 'ranged') ? 'ranged' : 'melee';
      if ((!t.p.allowed.includes(style) && !t.p.specStyles?.includes(style)) || (t.p.immune ?? []).includes(style)) return null;
      const same = f.kit.style === style;
      const from = same ? { gear: f.gear, items: 0 } : (b.gearOf[style] ?? { gear: f.gear, items: 0 });
      const gear: Gear = { ...from.gear, weapon: w.id };
      if (w.h2) delete gear.shield;
      if (style === 'ranged' && needsAmmo(w)) {
        const ammo = boltsFor(w, bolts);
        if (!ammo) return null;
        gear.ammo = ammo.id;
      }
      const loadout = { gear, style: 0, spell: null, dart: darts[0]?.id ?? null, stats: ctx.stats, prayer: ctx.prayers, boost: ctx.boosts[style] ?? null, onTask: ctx.onTask, avoidDefenceXp: ctx.avoidDefence };
      // Its own swing, and the gear changed there and back.
      const swing = (w.sp ?? 4) * TICK + (same ? 0 : 2 * TICK * Math.ceil((from.items + 1) / 3));
      const hit = specHit(loadout, t.m, idx.item, idx.rules, { raid: true, alwaysMax: t.p.alwaysMaxHit });
      if (hit) return { cost: hit.cost, swing, damage: Math.min(hit.damage, t.m.hp), left: [] };
      const d = specDrain(loadout, t.m, idx.item, idx.rules);
      if (!d) return null;
      // The phase fought after one, two and three of them.
      const left: number[] = [];
      let m = t.m;
      if (!t.p.alwaysMaxHit)
        for (let n = 0; n < 3; n++) {
          const step = specDrain(loadout, m, idx.item, idx.rules)?.expected ?? 0;
          m = applyDrain(m, step);
          const after = m === t.m ? null : dpsOnUncached(f.gear, f.kit, { ...t, m }, ctx);
          left.push(after ? Math.min(f.seconds, secondsOf(t, after)) : f.seconds);
        }
      return { cost: d.spec.cost, swing, damage: Math.min(t.p.alwaysMaxHit ? d.maxHit : (d.hitChance * d.maxHit) / 2, t.m.hp), left };
    };
    const rooms = profile.specRooms!.map((room) => ({
      name: room.name,
      phases: room.phases.flatMap((k): RoomPhase[] => {
        const f = fightOf.get(k);
        if (!f || !Number.isFinite(f.seconds)) return [];
        return [{ seconds: f.seconds, damage: f.t.damage, uses: new Map(cands.flatMap((w) => { const u = uses(f, w); return u ? [[w.id, u] as const] : []; })) }];
      }),
    }));
    const got = chooseSpecs(rooms, { most: specCount, slotWorth: plan.slotWorth ?? 0, barSeconds: ring ? 150 : 300, free: has });
    return { picks: got.picks.map((p) => ({ it: idx.item(p.id)!, why: p.why })), saved: got.saved };
  }

  /** The bolts a crossbow's special is loaded with: ruby where owned, else the hardest. */
  function boltsFor(w: GearItem, from: GearItem[]): GearItem | undefined {
    const ruby = (a: GearItem) => Number(/^zaryte crossbow/i.test(w.n) && /^ruby/i.test(a.n));
    return from.filter((a) => ammoFits(w, a)).sort((a, b) => ruby(b) - ruby(a) || b.b[6] - a.b[6])[0];
  }

  function buildWith(main: Style): Build | null {
    fought = null;
    let first = buildOnce(main, new Set());
    if (!first) return null;
    if (plan.slotWorth && Number.isFinite(first.time)) {
      fought = new Map();
      for (const p of first.phases) if (p.job && p.job !== 'main') fought.set(p.job, (fought.get(p.job) ?? new Set()).add(p.key));
      const again = buildOnce(main, new Set());
      if (again && Number.isFinite(again.time)) first = again;
      else fought = null;
    }
    const used = new Set(first.phases.map((p) => p.job));
    const idle = new Set(first.filled.filter((f) => f.kit && !f.byWorn && f.job.phases?.length && f.job.rank !== 'punish' && !used.has(f.job.key) && !first.filled.some((g) => g !== f && used.has(g.job.key) && g.kit?.weapon.id === f.kit!.weapon.id)).map((f) => f.job.key));
    let best = idle.size ? (buildOnce(main, idle) ?? first) : first;
    // A whole switch earns its slot by the time it saves over the run: without it, what is left does its part.
    // One brought for a moment no phase stands for (a bow for larvae) has no time to save, and stays.
    const worth = plan.slotWorth;
    if (worth && Number.isFinite(best.time))
      for (const f of best.filled.filter((x) => (x.kit || x.piece) && !x.byWorn && !x.job.required && x.job.rank !== 'punish' && !(x.job.rank === 'order' && !x.job.phases))) {
        if (idle.has(f.job.key) || !best.packed.some((p) => p.job === f.job.key)) continue;
        const less = buildOnce(main, new Set([...idle, f.job.key]));
        if (!less || !Number.isFinite(less.time) || less.time > best.time + worth) continue;
        idle.add(f.job.key);
        best = less;
      }
    return best;
  }

  /**
   * The share of the kill one drain spec takes off: the rest fought at the drained Defence, less the
   * swing it costs. A short or soft fight gets nothing from it, and the slot goes to food.
   */
  function drainSaves(w: GearItem, kit: Kit, t: Target | undefined): number {
    if (!t) return 0;
    const cur = phaseCost(kit.gear, kit, [t], ctx);
    if (!Number.isFinite(cur) || cur <= 0) return 0;
    const gear: Gear = { ...kit.gear, weapon: w.id };
    if (w.h2) delete gear.shield;
    const d = specDrain({ gear, style: 0, spell: null, dart: null, stats: ctx.stats, prayer: ctx.prayers, boost: ctx.boosts.melee ?? null, onTask: ctx.onTask, avoidDefenceXp: ctx.avoidDefence }, t.m, idx.item, idx.rules);
    if (!d) return 0;
    const m = applyDrain(t.m, d.expected);
    if (m === t.m) return 0;
    const after = dpsOnUncached(kit.gear, kit, { ...t, m }, ctx);
    if (!after) return 0;
    return (cur - secondsOf(t, after) - (w.sp ?? 4) * TICK) / cur;
  }

  /** The worn gear brought up to a prayer bonus, by whatever costs the least damage for each point. */
  function raisePrayer(kit: Kit, ts: Target[], goal: number): Gear {
    let gear: Gear = { ...kit.gear };
    const bonus = (g: Gear) => Object.values(g).reduce((n, id) => n + (idx.item(id)?.b[8] ?? 0), 0);
    while (bonus(gear) < goal) {
      const now = phaseCost(gear, kit, ts, ctx);
      let best: { gear: Gear; per: number } | null = null;
      for (const it of pool) {
        const slot = slotOf(it);
        if (!slot || slot === 'weapon' || (slot === 'ammo' && (needsAmmo(kit.weapon) || !it.b[8])) || fixedWorn[slot] != null || (slot === 'shield' && kit.weapon.h2)) continue;
        const trial = { ...gear, [slot]: it.id };
        const more = bonus(trial) - bonus(gear);
        const cost = phaseCost(trial, kit, ts, ctx);
        if (more <= 0 || !Number.isFinite(cost)) continue;
        const per = (cost - now) / more;
        if (!best || per < best.per) best = { gear: trial, per };
      }
      if (!best) break;
      gear = best.gear;
    }
    return gear;
  }

  function buildOnce(main: Style, idle: Set<string>): Build | null {
    const jobs = jobsFor(main).filter((j) => !idle.has(j.key));
    const mainJob0 = jobs.find((j) => j.key === 'main')!;
    // The reference item is the reference style's: another main style has its own ladder.
    const mainJob = main === styles[0] ? mainJob0 : { ...mainJob0, ref: undefined };
    const mainTs = jobTargets(mainJob, jobs);
    const mainAllow = pats(mainJob.weapons);
    const wornKit = kitFor(main, mainTs.length ? mainTs : targets.filter((t) => usable({ style: main }, t.p)), (w) => !mainAllow.length || mainAllow.some((re) => re.test(w.n)), mainJob, fixedWorn);
    if (!wornKit) return null;
    const worn: Gear = profile.minPrayerBonus ? raisePrayer(wornKit, mainTs, profile.minPrayerBonus) : { ...wornKit.gear };
    const notes: string[] = [];
    const extra: Build['extra'] = [];

    // Spec weapons, in the order players use them.
    const specs: { it: GearItem; why: string; stepDown?: string }[] = [];
    if (specPicks) specs.push(...specPicks);
    else for (const slot of specSlots.slice(0, specCount)) {
      const res = pats(slot.weapons);
      // A spec saved for a phase a CA limits: only a weapon of the styles left there.
      const only = slot.phase ? phaseStyles[slot.phase] : undefined;
      const fits = (w: GearItem) => (!only?.length || only.some((s) => ofStyle(w, s)));
      let it: GearItem | undefined;
      for (const re of res) {
        it = weapons.find((w) => re.test(w.n) && fits(w) && fam(w.id) !== fam(wornKit.weapon.id) && !specs.some((s) => fam(s.it.id) === fam(w.id)));
        if (it) break;
      }
      if (it) specs.push({ it, why: slot.why, ...(slot.ref && !defaultFamily(it.n).startsWith(slot.ref.toLowerCase()) && !ownsRef(slot.ref) ? { stepDown: slot.ref } : {}) });
      else if (!slot.quiet) {
        notes.push(slot.missing ?? `No ${pretty(slot.weapons[0])} for the spec`);
        if (slot.instead) extra.push(slot.instead);
      }
    }
    // An ammo slot the weapon doesn't use: arrows for a bow brought for its special, else a blessing.
    if (worn.ammo == null && !needsAmmo(wornKit.weapon)) {
      const bow = specs.find((s) => needsAmmo(s.it))?.it;
      const ammo = bow ? boltsFor(bow, ammoPool) : ammoPool.filter((a) => a.b[8] > 0).sort((a, b) => b.b[8] - a.b[8])[0];
      if (ammo) worn.ammo = ammo.id;
    }
    if (plan.lightbearer && bearer && specs.length && fixedWorn.ring == null) {
      const lb = pool.find((x) => LIGHTBEARER.test(x.n));
      if (lb) worn.ring = lb.id;
    }

    // The jobs' picks.
    const filled = jobs.filter((j) => j.key !== 'main').map((j) => fillJob(j, jobs, { ...wornKit, gear: worn }));
    const packed: Packed[] = [];
    const isNew = (id: number) => !packed.some((p) => p.id === id) && !Object.values(worn).includes(id) && !specs.some((s) => s.it.id === id);
    const famTaken = (id: number) => [...Object.values(worn), ...packed.map((p) => p.id), ...specs.map((s) => s.it.id)].some((x) => x != null && x !== id && fam(x) === fam(id));
    for (const f of filled) {
      if (!f.kit && !f.piece) {
        if (!f.job.optional || f.job.missing) notes.push(f.job.missing ?? `${f.job.label}: nothing in your bank does it`);
        if (f.job.required) unmetJobs.add(f.job.key);
        continue;
      }
      if (f.byWorn) continue;
      if (f.piece) {
        if (isNew(f.piece.id) && !famTaken(f.piece.id)) packed.push({ id: f.piece.id, slot: f.piece.slot, kit: 'piece', job: f.job.key, why: `${f.job.label}` });
        continue;
      }
      const k = f.kit!;
      const ids = [k.weapon.id, ...(k.style === 'ranged' && k.gear.ammo != null && k.gear.ammo !== worn.ammo ? [k.gear.ammo] : [])];
      for (const id of ids) if (isNew(id) && !famTaken(id)) packed.push({ id, slot: slotOf(idx.item(id))!, kit: k.key, job: f.job.key, why: f.job.label });
    }
    const weaponSlots = packed.length + specs.length;
    const over = Math.max(0, weaponSlots - budget);
    let piecesLeft = budget - weaponSlots;

    /** The gear a job fights in: the worn kit, its weapon, every packed piece of its style, piece swaps for the phase. */
    const effective = (f: Filled, t: Target | null): Gear | null => {
      if (!f.kit) return null;
      const g: Gear = { ...worn };
      if (!f.byWorn) {
        for (const p of packed) if (p.kit === f.kit.key && slotOf(idx.item(p.id)) !== 'weapon' && slotOf(idx.item(p.id)) !== 'ammo') g[p.slot] = p.id;
        g.weapon = f.kit.weapon.id;
        if (f.kit.gear.ammo != null) g.ammo = f.kit.gear.ammo;
      }
      if (t) for (const pf of filled) if (pf.piece && (pf.job.phases ?? []).includes(t.p.key)) g[pf.piece.slot] = pf.piece.id;
      if (idx.item(g.weapon)?.h2) delete g.shield;
      if (f.kit.style === 'ranged' && needsAmmo(f.kit.weapon) && (g.ammo == null || !ammoFits(f.kit.weapon, idx.item(g.ammo)!))) return null;
      return g;
    };
    const mainBlocked = blockedFor(mainJob, wornKit, mainTs, (w) => !mainAllow.length || mainAllow.some((re) => re.test(w.n)), wornKit.gear);
    const mainFilled: Filled = {
      job: mainJob,
      kit: wornKit,
      byWorn: true,
      ...(mainJob.ref && !defaultFamily(wornKit.weapon.n).startsWith(mainJob.ref.toLowerCase()) && !ownsRef(mainJob.ref) ? { stepDown: mainJob.ref } : {}),
      ...(mainBlocked ? { blocked: mainBlocked } : {}),
    };

    // Armour for each switch: the pieces that save the most seconds on the job's phases, within caps.
    // A switch that can't hurt its phases in the worn armour (a Shadow in Torva) goes first.
    const helpless = (f: Filled) => !Number.isFinite(phaseCost(effective(f, null) ?? {}, f.kit!, jobTargets(f.job, jobs), ctx));
    const order = filled.filter((f) => f.kit && !f.byWorn && !f.job.cast);
    order.sort((a, b) => Number(helpless(b)) - Number(helpless(a)));
    const fits = order
      .map((f) => ({ f, kit: f.kit!, cap: f.job.pieces?.[preset] ?? plan.kitPieces?.[f.kit!.style] ?? 0, ts: jobTargets(f.job, jobs) }))
      .filter((o) => o.cap > 0 && o.ts.length > 0)
      .map((o) => ({ ...o, full: o.f.job.rank === 'dps' || !o.f.job.rank ? o.kit : ascend({ ...o.kit, gear: { ...shellOf(o.kit.style), ...o.kit.gear } }, o.ts, shellOf(o.kit.style)) }));
    /** Magic attack still missing for the role's spells to always land, in this gear. */
    const freezeShort = (g: Gear): number => {
      const { goal, bare } = profile.magicAttack!;
      const has = Object.values(g).reduce((n, id) => n + (idx.item(id)?.b[3] ?? 0), 0);
      if (bare) return Math.max(0, goal - has);
      const setOn = [voidHelm('magic'), /^(elite void top|void knight top)/i, /^(elite void robe|void knight robe)/i, /^void knight gloves/i].every((re, i) => re.test(idx.item(g[(['head', 'body', 'legs', 'hands'] as const)[i]])?.n ?? ''));
      return Math.max(0, freezeBonus(goal, lv.magic, prayerMultipliers(prayers, 'magic').acc, setOn, /^ice ancient sceptre/i.test(idx.item(g.weapon)?.n ?? '')) - has);
    };
    // One piece at a time, whichever switch it does the most for.
    // Slots the plan's supplies leave over cost nothing: any real gain fills them.
    const spare = plan.slotWorth && !player.constraints?.ownSupplies ? INV - plan.supplies.reduce((n, l) => n + (few && l.reserve ? 0 : l.count), 0) - (profile.thralls || profile.cast ? 2 : 0) : 0;
    while (piecesLeft > 0) {
      const from = packed.length + specs.length < spare ? Math.min(FREE_SLOT_WORTH, plan.slotWorth!) : (plan.slotWorth ?? 0.05);
      let best: { o: (typeof fits)[number]; add: { slot: Slot; id: number }[]; gain: number; cur: number; why?: string } | null = null;
      for (const o of fits) {
        const mine = packed.filter((p) => p.kit === o.kit.key && p.slot !== 'weapon' && p.slot !== 'ammo');
        if (mine.length >= o.cap) continue;
        const base = effective(o.f, null)!;
        const cur = phaseCost(base, o.kit, o.ts, ctx);
        // Three clicks a tick, each time the switch goes on.
        const swapOne = (TICK / 3) * o.ts.reduce((n, t) => n + (t.p.entries ?? 1), 0);
        for (const slot of SLOTS) {
          if (slot === 'weapon' || slot === 'ammo') continue;
          const id = o.full.gear[slot];
          // Another switch of this style may carry that slot already.
          if (id == null || base[slot] === id || !isNew(id) || famTaken(id) || mine.some((p) => p.slot === slot)) continue;
          const c = phaseCost({ ...base, [slot]: id }, o.kit, o.ts, ctx);
          // Still helpless: the piece that adds the most of what the style reads.
          const gain = Number.isFinite(cur) ? cur - c - (plan.slotWorth ? swapOne : 0) : Number.isFinite(c) ? 1e6 - c : 1e5 + kindScore(idx.item(id)!.b, o.kit.style) - kindScore(idx.item(base[slot])?.b ?? [0, 0, 0, 0, 0, 0, 0, 0, 0], o.kit.style);
          // A freezer's armour: worth its slot until the freezes always land.
          const toward = profile.magicAttack && o.kit.style === 'magic' ? freezeShort(base) - freezeShort({ ...base, [slot]: id }) : 0;
          const worth = toward >= FREEZE_FROM ? gain + (plan.slotWorth ?? 0) + toward : gain;
          if (worth > from && (!best || worth > best.gain)) best = { o, add: [{ slot, id }], gain: worth, cur, ...(toward >= FREEZE_FROM ? { why: profile.magicAttack!.why } : {}) };
        }
        // A set does nothing until it is whole: its missing pieces are tried together, by what each brings.
        const set = o.full.set && SETS.find((x) => x.name === o.full.set && x.kind === o.kit.style);
        const add = set ? set.pieces.map(([slot]) => ({ slot, id: o.full.gear[slot]! })).filter((p) => base[p.slot] !== p.id) : [];
        if (add.length > 1 && add.length <= Math.min(piecesLeft, o.cap - mine.length) && Number.isFinite(cur) && add.every((p) => p.id != null && isNew(p.id) && !famTaken(p.id) && !mine.some((m) => m.slot === p.slot))) {
          const each = (cur - phaseCost({ ...base, ...Object.fromEntries(add.map((p) => [p.slot, p.id])) }, o.kit, o.ts, ctx)) / add.length - (plan.slotWorth ? swapOne : 0);
          if (each > from && (!best || each > best.gain)) best = { o, add, gain: each, cur };
        }
      }
      if (!best) break;
      const { f, kit } = best.o;
      for (const { id, slot } of best.add) packed.push({ id, slot, kit: kit.key, job: f.job.key, why: best.why ? `${f.job.label}: ${best.why}` : Number.isFinite(best.cur) ? `${f.job.label}: saves ${best.gain.toFixed(1)}s a kill` : `${f.job.label}: the worn armour leaves it unable to hit` });
      piecesLeft -= best.add.length;
    }

    // Each phase: the reference job, another listed one only when clearly faster.
    const all: Filled[] = [mainFilled, ...filled];
    const byKey = new Map(all.map((f) => [f.job.key, f]));
    let time = 0;
    const phases: LoadoutPhase[] = [];
    const fights: Build['fights'] = [];
    for (const t of targets) {
      const opts: { f: Filled; s: number; dps: number; r: DpsResult }[] = [];
      const listed = phaseJobs(t, jobs).map((j) => byKey.get(j.key)).filter((f): f is Filled => !!f && !!f.kit);
      const fallback = all.filter((f) => f.kit && !listed.includes(f));
      const score = (f: Filled) => {
        if (!f.kit || !usable(f.kit, t.p)) return null;
        const g = effective(f, t);
        if (!g) return null;
        const d = dpsOn(g, f.kit, t, ctx);
        if (!d || d.dps <= 0) return null;
        const items = f.byWorn ? 0 : packed.filter((p) => p.kit === f.kit!.key).length + 1;
        const swap = f.byWorn ? 0 : TICK * Math.ceil(items / 3) * (t.p.entries ?? 1);
        return { f, s: secondsOf(t, d) + swap, dps: d.dps, r: d.r };
      };
      for (const f of listed) {
        const o = score(f);
        if (o) opts.push(o);
      }
      let pick = opts[0] ?? null;
      let reason: string | undefined;
      // The reviewed pick stands when the player holds the reference item: another style takes over
      // only from a stepped-down reference (or one the profile names no reference item for).
      const locked = !!pick && !!pick.f.job.ref && !pick.f.stepDown;
      if (pick && !locked) {
        const best = [...opts].sort((a, b) => a.s - b.s)[0];
        if (profile.fastest) pick = best;
        else if (best !== pick && best.s * SWITCH_MARGIN <= pick.s) {
          const lacks = pick.f.stepDown ? `no ${pick.f.stepDown}, so ` : '';
          reason = `${lacks}your ${best.f.kit!.style} setup is faster here${lacks ? '' : ` (${Math.round((pick.s / best.s - 1) * 100)}%)`}`;
          pick = best;
        }
      } else if (!pick && !t.p.gate && !phaseJobs(t, jobs).some((j) => j.required)) {
        // Nothing the profile lists for it can be filled: the fastest carried kit that can (a gate,
        // like the Guardians' pickaxe, has no stand-in).
        const alt = fallback.map(score).filter((o): o is NonNullable<typeof o> => !!o).sort((a, b) => a.s - b.s)[0];
        if (alt) {
          pick = alt;
          const firstListed = phaseJobs(t, jobs)[0];
          reason = firstListed ? `no ${firstListed.label.toLowerCase()} pick, so your ${alt.f.kit!.style} setup` : undefined;
        }
      }
      const s = (pick?.s ?? Infinity) + (t.p.downtime ?? 0);
      time += s;
      const on = pick && effective(pick.f, t);
      if (on) fights.push({ t, gear: on, kit: pick!.f.kit!, seconds: s });
      const w = on ? idx.item(on.weapon) : null;
      phases.push({
        key: t.p.key,
        name: t.p.name,
        kit: pick?.f.kit?.key ?? null,
        job: pick?.f.job.key ?? null,
        stance: pick && w ? { weapon: w.n, type: pick.r.style.type, name: pick.r.style.name } : null,
        ...(reason ? { why: reason } : {}),
        dps: pick?.dps ?? 0,
        seconds: s,
        timeShare: 0,
        ...(pick && w && (t.p.pile ?? 1) > 1 && areaHits(w, pick.f.kit!.spell, pick.f.kit!.style, t.m.sz ?? 1, t.p.pile!) > 1 ? { pile: isArea(w, pick.f.kit!.spell) ? Math.min(t.p.pile!, areaMost(t.m.sz ?? 1)) : Math.min(3, t.p.pile!) } : {}),
      });
    }
    for (const ph of phases) ph.timeShare = Number.isFinite(time) && time > 0 ? ph.seconds / time : 0;
    const gearOf: Build['gearOf'] = { [wornKit.style]: { gear: worn, items: 0 } };
    for (const f of filled) {
      const gear = f.kit && !f.byWorn && !f.job.cast && !gearOf[f.kit.style] ? effective(f, null) : null;
      if (gear) gearOf[f.kit!.style] = { gear, items: packed.filter((p) => p.kit === f.kit!.key && p.slot !== 'weapon' && p.slot !== 'ammo').length };
    }
    return { main, wornKit, worn, filled: [mainFilled, ...filled], packed, specs, notes, extra, phases, time, over, fights, gearOf };
  }
  const unmetJobs = new Set<string>();

  // Every allowed main style, the reference first; another only when clearly faster.
  // In a raid, also in void all through: it hits less than the best of each style, and saves the slots.
  const slotted = (b: Build) => b.time + (plan.slotWorth ?? 0) * (b.packed.length + b.specs.length);
  const voidToo = (m: Style) => !!plan.slotWorth && Object.values(voidBody).every((id) => id != null) && voidHead(m) != null && STYLES.some((s) => s !== m && voidHead(s) != null) && !(['head', 'body', 'legs', 'hands'] as const).some((s) => fixedWorn[s] != null);
  const builds = styles.map((m) => {
    const b = build(m);
    if (!voidToo(m)) return { m, b };
    inVoid = true;
    const v = build(m);
    inVoid = false;
    if (!v || !Number.isFinite(v.time) || (b && slotted(b) <= slotted(v))) return { m, b };
    return { m, b: v };
  });
  const refB = builds.find((x) => x.b && Number.isFinite(x.b.time))?.b ?? builds.find((x) => x.b)?.b ?? null;
  let chosen = refB;
  let mainWhy: string | null = null;
  const sayVoid = (b: Build) => {
    if (!(['body', 'legs', 'hands'] as const).every((s) => b.worn[s] != null && b.worn[s] === voidBody[s])) return;
    const helms = STYLES.filter((s) => s !== b.main && b.packed.some((p) => p.id === voidHead(s)));
    if (helms.length) b.notes.push(`Void all through: the top, robe and gloves stay on, only the helm changes for ${helms.join(' and ')}`);
  };
  if (refB) {
    const alt = builds.map((x) => x.b).filter((b): b is Build => !!b && b !== refB && Number.isFinite(b.time)).sort((a, b) => a.time - b.time)[0];
    const refLocked = !!refB.filled[0].job.ref && !refB.filled[0].stepDown && Number.isFinite(refB.time);
    if (alt && !refLocked && alt.time * (profile.auto ? 1 : SWITCH_MARGIN) <= refB.time) chosen = alt;
    if (profile.auto) mainWhy = null; // no reference style to explain a change from
    else if (chosen !== refB) {
      const lack = refB.filled[0].stepDown;
      mainWhy = `${lack ? `No ${lack}: your` : 'Your'} ${chosen!.main} setup is faster here than ${refB.main} (${Math.round((refB.time / chosen!.time - 1) * 100)}%)`;
    } else if (styles[0] !== refB.main) {
      mainWhy = `Nothing you own fights it with ${styles[0]}: ${refB.main} instead`;
    }
  }
  if (chosen) sayVoid(chosen);
  const low = targets.find((t) => t.lowHp != null);
  if (chosen && low) {
    const on = [...Object.values(chosen.worn), ...chosen.packed.map((p) => p.id)].map(nameOf);
    if (['greataxe', 'helm', 'platebody', 'platelegs'].every((x) => on.some((n) => n.toLowerCase().startsWith(`dharok's ${x}`))))
      chosen.notes.push(`Dharok’s hits harder the lower you are: about ${low.lowHp} Hitpoints for ${low.p.name}, so one mistake kills you`);
  }
  if (chosen && chosen.over) warnings.push(`The switches go ${chosen.over} slot${chosen.over > 1 ? 's' : ''} over the ${preset} budget of ${budget}`);

  if (!chosen) {
    const hurtBy = targets.map((t) => toughness(t.m.n, new Set((t.m.a ?? []).map((x) => x.toLowerCase())), { kind: 'melee', weapon: '', ammo: null, spell: null, ring: '' })?.label).find((x) => !!x);
    unmet.push({ code: 'nothing', message: `Nothing you own can fight ${profile.name}${hurtBy ? `. ${hurtBy}` : ''}` });
    return {
      profile: profile.key,
      preset,
      wornStyle: null,
      worn: {},
      switches: [],
      specs: [],
      inventory: Array(INV).fill(null),
      runePouch: null,
      spells: [],
      spellbook: 'standard',
      quiverAmmo: null,
      phases: targets.map((t) => ({ key: t.p.key, name: t.p.name, kit: null, job: null, stance: null, dps: 0, seconds: Infinity, timeShare: 0 })),
      expectedTime: Infinity,
      killsPerTrip: null,
      why,
      jobs: [],
      notes: [],
      requirementsUnmet: unmet,
      warnings,
    };
  }
  // Only the chosen build's missing gates count.
  unmetJobs.clear();
  for (const f of chosen.filled) if (!f.kit && !f.piece && f.job.required) unmetJobs.add(f.job.key);
  const { wornKit, worn, packed } = chosen;
  const specs = chosen.specs.map((s) => s.it);
  const notes = [...(mainWhy ? [mainWhy] : []), ...chosen.notes, ...(rolesFor(input.profile, team, variant?.key).find((r) => r.key === player.mode?.role)?.notes ?? []), ...(wilderness && !lowRisk ? ['Wilderness: a death keeps 3 items, 4 with Protect Item, so swap out what you can’t lose'] : [])];

  // A worn Dizana's quiver holds a switch's ammo: one slot back.
  let quiverAmmo: number | null = null;
  if (worn.cape != null && QUIVER.test(nameOf(worn.cape))) {
    const ammoSwitch = packed.find((p) => p.slot === 'ammo');
    if (ammoSwitch) {
      quiverAmmo = ammoSwitch.id;
      packed.splice(packed.indexOf(ammoSwitch), 1);
    }
  }

  // ── Reasons for the worn kit ──
  const wornTargets = targets.filter((t) => chosen!.phases.find((p) => p.key === t.p.key)?.job === 'main');
  const wornCost = phaseCost(worn, wornKit, wornTargets, ctx);
  const main = wornTargets.length ? [...wornTargets].sort((x, y) => y.damage - x.damage)[0] : null;
  const mainDps = main ? (dpsOn(worn, wornKit, main, ctx)?.dps ?? 0) : 0;
  why.push({ pick: wornKit.weapon.n, why: `worn ${wornKit.style}: the best you own for ${wornTargets.map((t) => t.p.name).join(', ') || 'this fight'}${main ? ` (${fmt(mainDps)} DPS on ${main.p.name})` : ''}` });
  if (wornKit.set) why.push({ pick: `${wornKit.set} set`, why: 'worn whole: its set bonus beats the best single pieces' });
  for (const slot of SLOTS) {
    const id = worn[slot];
    if (id == null || slot === 'weapon') continue;
    const n = nameOf(id);
    if (LIGHTBEARER.test(n)) {
      why.push({ pick: n, why: 'spec ring: faster special attack energy for the spec weapons' });
      continue;
    }
    const off = { ...worn };
    delete off[slot];
    const without = phaseCost(off, wornKit, wornTargets, ctx);
    const pct = Number.isFinite(without) && wornCost > 0 ? (without / wornCost - 1) * 100 : 0;
    if (slot === 'ammo') why.push({ pick: n, why: needsAmmo(wornKit.weapon) ? `ammo the ${wornKit.weapon.n} fires best here` : (idx.item(id)?.b[8] ?? 0) > 0 ? 'the slot is free: prayer bonus' : 'ammo for the spec weapon' });
    else if (slot === 'shield' && DRAGONFIRE_SHIELD.test(n)) why.push({ pick: n, why: `dragonfire protection, and ${pct > 0.05 ? `${pct.toFixed(1)}% faster than an empty hand` : 'free in the off-hand'}` });
    else why.push({ pick: n, why: pct > 0.05 ? `${slot}: ${pct.toFixed(1)}% slower without it` : `${slot}: no damage to gain here, the sturdiest piece you own` });
  }
  for (const s of chosen.specs) why.push({ pick: s.it.n, why: s.why });
  for (const p of packed) why.push({ pick: nameOf(p.id), why: p.why });

  // ── 3. Inventory ──
  const inventory: (InvSlot | null)[] = [];
  for (const s of specs) inventory.push({ id: s.id, name: s.n, kind: 'spec' });
  for (const p of packed) inventory.push({ id: p.id, name: nameOf(p.id), kind: 'switch' });
  // The player's own picks keep a slot each, ahead of any supply (one already packed is that one).
  const already = inventory.map((s) => s?.id);
  for (const id of player.keep?.packed ?? []) {
    const at = already.indexOf(id);
    if (at >= 0) already.splice(at, 1);
    else if (inventory.length < INV) inventory.push({ id, name: idx.item(id)?.n ?? player.supplies?.find((s) => s.id === id)?.name ?? `Item ${id}`, kind: idx.item(id) ? 'switch' : 'supply' });
  }

  // Spells carried → rune pouch and spellbook.
  const carriedKits = chosen.filled.filter((f) => f.kit && (f.byWorn || packed.some((p) => p.id === f.kit!.weapon.id) || f.kit === wornKit)).map((f) => f.kit!);
  const usedJobs = new Set(chosen.phases.map((p) => p.job));
  const spells = carriedKits.filter((k) => k.spell).map((k) => ({ spell: k.spell!, staff: k.weapon.n }));
  const ruleSpell = profile.rules.find((r) => r.kind === 'spell');
  const books = new Set<Book>(spells.map((s) => spellByName(s.spell)?.book ?? 'standard'));
  const runes = new Map<string, number>();
  for (const s of spells) {
    const cost = SPELL_RUNES[s.spell.toLowerCase()];
    if (!cost) continue;
    const free = new Set(staffRunes(s.staff));
    for (const [r, n] of Object.entries(cost)) if (!free.has(r as never) && n) runes.set(r, Math.max(runes.get(r) ?? 0, n));
  }
  // Demonbane is cast under Mark of Darkness: its runes come too.
  const mark = spells.some((s) => /demonbane$/i.test(s.spell)) && lv.magic >= 59;
  if (mark) for (const [r, n] of Object.entries(SPELL_RUNES['mark of darkness'])) if (n) runes.set(r, Math.max(runes.get(r) ?? 0, n));
  const heldSup = wilderness ? (player.supplies ?? null) : (player.supplies?.filter((x) => !BLIGHTED.test(x.name)) ?? null);
  // The spell the fight is done with, minions, running, a contract's rules: lib/loadout/fights.
  const cons = { ...(player.constraints ?? {}), ...(facts.noConsumables ? { noFood: true, noPrayerPots: true } : {}) };
  const supNamed = (re: RegExp) => heldSup?.find((x) => re.test(x.name)) ?? null;
  const gearNamed = (re: RegExp) => pool.find((x) => re.test(x.n)) ?? null;
  const pouchKinds = supNamed(/^divine rune pouch/i) || !heldSup ? 4 : 3;
  const combos = ['aether', 'smoke', 'lava', 'steam', 'dust', 'mist', 'mud'].filter((c) => supNamed(new RegExp(`^${c} rune$`, 'i')));

  // A cannon where one can stand and it is worth carrying: what it adds, off the kill's time.
  const killPile = chosen.phases[0]?.pile ?? 1;
  let withCannon = false;
  if (profile.auto && spot?.cannon && hasCannon && !player.noCannon && targets[0] && Number.isFinite(chosen.time)) {
    const t = targets[0];
    // It rolls with your own accuracy (melee's or ranged's) against the heavy ranged defence; a staff's is poor.
    const heavy: Target = { p: { ...t.p, key: 'cannon' }, m: { ...t.m, d: t.m.d.map((x, i) => (i === 3 ? x : t.m.d[6])) }, damage: t.damage };
    const accuracy = wornKit.style === 'magic' ? 0.4 : (dpsOnUncached(worn, wornKit, heavy, ctx)?.r.accuracy ?? 0);
    const faster = 1 / (1 / chosen.time + cannonDps(spot, accuracy, /^granite/i.test(balls!.name)) / t.damage);
    if (faster * CANNON_FROM <= chosen.time) {
      withCannon = true;
      chosen.phases[0].seconds *= faster / chosen.time;
      chosen.time = faster;
    }
  }
  const crowded = (spot?.spawns ?? 0) >= 3;

  // The boss's bodyguards, and the seconds the worn setup takes on them.
  const minions = (facts.minions ?? []).map((n) => idx.monster(n)).filter((m): m is Monster => !!m);
  const alone = facts.alone ? idx.monster(facts.alone) : null;
  const on = (m: Monster, gear: Gear, kit: KitLike) => {
    const d = dpsOnUncached(gear, kit, { p: { key: m.n, name: m.n, monster: m.n, share: 1, allowed: [kit.style] }, m, damage: m.hp }, ctx);
    return d ? m.hp / d.dps / share : Infinity;
  };
  const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
  const last = alone ? on(alone, worn, wornKit) : 0;
  const mine = sum(minions.map((m) => on(m, worn, wornKit))) + last;
  const guards = minions.length && Number.isFinite(mine) ? { own: mine, guide: GUIDE_GUARDS } : undefined;

  // What holding it still, or a horn's bar running dry, adds to the kill.
  const caster = ANCIENT_STAVES.map((re) => weapons.find((w) => re.test(w.n) && canAutocast(w) && !(lowRisk && dear(w.id)))).find((w) => !!w);
  const slower = (by: number) => {
    chosen!.time *= by;
    for (const p of chosen!.phases) p.seconds *= by;
  };
  if (way && targets[0] && Number.isFinite(chosen.time)) {
    if (way.ice) {
      const spell = way.facts?.cast?.spells.find((x) => lv.magic >= x.level);
      const gear: Gear = { ...worn, weapon: caster?.id };
      if (caster?.h2) delete gear.shield;
      const hit = caster && spell ? dpsOnUncached(gear, { style: 'magic', spell: spell.spell, dart: null }, targets[0], ctx) : null;
      if (!hit) unmet.push({ code: 'style', message: 'Freezing it takes 82 Magic, Ancient Magicks and a staff that casts them' });
      else {
        const lands = Math.min(1, hit.r.accuracy * (/^ice ancient sceptre/i.test(caster!.n) ? 1.1 : 1));
        slower(iceSlows(lands, caster!.sp ?? 5, spell!.level >= 94));
        notes.push(`${spell!.spell} lands about ${Math.round(lands * 100)}% of the time in this gear`);
      }
    }
    if (way.horn) {
      const real = idx.monster(input.profile.phases[0].monster);
      const sure = dpsOnUncached(worn, wornKit, targets[0], ctx);
      const open = real ? dpsOnUncached(worn, wornKit, { ...targets[0], m: real }, ctx) : null;
      const hits = chosen.time / ((wornKit.weapon.sp ?? 5) * TICK);
      const paid = hornHits(share, chosen.time + (facts.respawn ?? 0), pool.some((x) => LIGHTBEARER.test(x.n)));
      if (sure && open && hits > paid) slower(paid / hits + (1 - paid / hits) * (sure.dps / Math.max(0.01, open.dps)));
    }
  }

  // One kind of kill with a known cost: how you heal, which spells and spec come along and how the
  // slots are shared are picked together (lib/loadout/upkeep). A raid's plan stays its profile's.
  const listed = !targets[0] || cons.noSupplies || !Number.isFinite(chosen.time) ? null : profile.auto ? supplyUseOf(targets[0].m, chosen.time, lv.prayer, crowded, killPile, guards) : (facts.use ?? atPace(targets[0].m.n, chosen.time));
  // A boss with a known return: a kill is your own time and that wait, whatever its guide's kills an hour.
  const spent = way && listed && targets[0] ? wayCost(targets[0].m.n, way, { style: wornKit.style, team: share, boss: chosen.time, guards: Number.isFinite(mine) ? mine : 0, cycle: chosen.time + (facts.respawn ?? 0), prayerLevel: lv.prayer, prayerBonus: Object.values(worn).reduce((n, id) => n + (idx.item(id)?.b[8] ?? 0), 0), topPrayer: prayers.some((p) => p === { melee: 'piety', ranged: 'rigour', magic: 'augury' }[wornKit.style]) }) : null;
  // A third of it in brews where the guides bring them.
  const brewed = spent && USE[targets[0].m.n.toLowerCase()]?.brew ? 1 / 3 : 0;
  const paced = spent && listed ? { ...listed, food: (spent.hp * (1 - brewed)) / FOOD_HEALS, prayer: spent.prayer / potionPoints(lv.prayer), brew: (spent.hp * brewed) / 64 } : listed;
  const use = paced && { ...paced, ...(facts.respawn ? { kph: 3600 / (chosen.time + facts.respawn) } : {}) };
  const BOOST_KIND = { melee: 'combat', ranged: 'ranging', magic: 'magic-boost' } as const;
  /** What the shared slots replace in a reviewed plan. */
  const SHARED = new Set<SupplyLine['kind']>(['food', 'karambwan', 'brew', 'restore', 'prayer', 'boost', BOOST_KIND[wornKit.style]]);
  const fixed: SupplyLine[] = use ? [...plan.supplies.filter((l) => !SHARED.has(l.kind) && !l.reserve), ...(cons.noFood ? [] : (facts.extra ?? [])), ...(cons.moreSupplies ?? [])] : [];
  let upkeep: UpkeepPlan | null = null;
  // The spell the fight is done with, cast by hand beside the worn weapon.
  const byHand = !spells.length || way?.ice ? facts.cast?.spells.find((x) => lv.magic >= x.level) : undefined;
  if (byHand && facts.cast) {
    for (const [r, n] of Object.entries(byHand.runes)) runes.set(r, n);
    books.add(facts.cast.book);
    notes.push(`${byHand.spell}: ${facts.cast.why}`);
  }
  if (use) {
    // What the fight can't go without, when owned.
    const brings: { id: number; name: string; why: string; spent?: true; count?: number }[] = [];
    for (const b of [...(wilderness ? WILD_BRING : []), ...(facts.bring ?? [])]) {
      const have = [...Object.values(worn), ...packed.map((p) => p.id), ...(player.keep?.packed ?? [])].map(nameOf).concat(brings.map((x) => x.name));
      if (b.onlyWith && !have.some((n) => new RegExp(b.onlyWith!, 'i').test(n))) continue;
      if (b.unless && have.some((n) => new RegExp(b.unless!, 'i').test(n))) continue;
      if (b.missing && heldSup && !b.items.some((p) => supNamed(new RegExp(p, 'i')) ?? gearNamed(new RegExp(p, 'i')))) notes.push(b.missing);
      for (const pat of b.items) {
        const re = new RegExp(pat, 'i');
        const it = gearNamed(re) ?? supNamed(re);
        if (!it) continue;
        brings.push({ id: it.id, name: 'n' in it ? it.n : it.name, why: b.why, ...(b.spent ? { spent: true as const } : {}), ...(b.count ? { count: Math.min(b.count, 'q' in it ? it.q : 1) } : {}) });
        break;
      }
    }
    if (withCannon) for (const [i, part] of [...cannon, balls!].entries()) brings.push({ id: part.id, name: part.name, why: i ? 'part of the cannon' : `a cannon works at ${spot!.key}, and adds its own damage` });
    if (killPile > 1 && isCalm(targets[0].m.n)) {
      const lure = supNamed(/^goading potion/i) ?? gearNamed(/^dinh's (blazing )?bulwark/i);
      if (lure) brings.push({ id: lure.id, name: 'n' in lure ? lure.n : lure.name, why: 'they never attack first: this pulls them into a pile' });
      else notes.push("They never attack first: throw a dart or a knife at each to pull them into a pile");
    }
    const tele = (wilderness ? [...WILD_TELEPORTS, ...TELEPORTS] : TELEPORTS).map((t) => supNamed(new RegExp(t, 'i')) ?? gearNamed(new RegExp(t, 'i'))).find((x) => !!x && !Object.values(worn).includes(x.id));
    if (tele && !fixed.some((l) => l.kind === 'teleport-zulrah')) brings.push({ id: tele.id, name: 'n' in tele ? tele.n : tele.name, why: 'a way out', spent: true });
    if (way?.ice && caster && byHand && !Object.values(worn).includes(caster.id)) brings.push({ id: caster.id, name: caster.n, why: `casts ${byHand.spell}` });
    for (const b of brings) {
      if (inventory.some((x) => x?.id === b.id)) continue;
      for (let i = 0; i < Math.min(b.count ?? 1, INV - inventory.length); i++) inventory.push({ id: b.id, name: b.name, kind: idx.item(b.id) ? 'switch' : 'supply' });
      why.push({ pick: b.name, why: b.why });
    }

    const learner = preset === 'learner';
    const has = (kind: SupplyLine['kind']) => pickSupplies(kind, INV, heldSup, new Map()).length;
    const damage = targets.reduce((n, t) => n + t.damage, 0);
    // The spec bar goes to one weapon: a drain, a hard hit or a heal. A reviewed fight has its own.
    const options: SpecOption[] = [];
    if (profile.auto && !learner && !cons.noSpec && !way?.bind && !way?.horn) {
      const t = targets[0];
      const dps = damage / chosen.time;
      const spare = !lowRisk || Object.values(worn).filter(dear).length < KEPT[preset];
      for (const w of weapons) {
        if (!spare && dear(w.id) && w.id !== worn.weapon) continue;
        const carried = w.id === worn.weapon || packed.some((p) => p.id === w.id);
        // In the air: no maul or hammer reaches it.
        const flies = (t.m.a ?? []).includes('flying');
        if (flies && !ofStyle(w, 'ranged') && !ofStyle(w, 'magic') && w.c !== 'Polearm') continue;
        const drain = carried ? 0 : drainSaves(w, wornKit, t);
        if (drain >= SPEC_WORTH) options.push({ id: w.id, name: w.n, why: 'spec: a Defence drain first', cost: 50, saves: drain * chosen.time, heals: 0, prayer: 0, once: true });
        if (flies && !/blowpipe/i.test(w.n)) continue;
        const gear: Gear = { ...worn, weapon: w.id };
        if (w.h2) delete gear.shield;
        const style = ofStyle(w, 'ranged') ? 'ranged' : 'melee';
        const hit = specHit({ gear, style: 0, spell: null, dart: darts[0]?.id ?? null, stats: ctx.stats, prayer: ctx.prayers, boost: style === wornKit.style ? (ctx.boosts[style] ?? null) : null, onTask: ctx.onTask, avoidDefenceXp: ctx.avoidDefence }, t.m, idx.item, idx.rules);
        if (!hit || (style === 'ranged' && !darts.length)) continue;
        options.push({ id: w.id, name: w.n, why: hit.heals ? 'spec: heals you as it hits' : 'spec: a big hit whenever the bar allows', cost: hit.cost, saves: hit.damage / dps - (w.sp ?? 4) * TICK, heals: hit.heals, prayer: hit.prayer, carried });
      }
    }
    const guthans = learner || minions.some((m) => (m.a ?? []).includes('flying')) ? [] : GUTHANS.map(([slot, re]) => pool.find((x) => slotOf(x) === slot && re.test(x.n))).filter((x): x is GearItem => !!x);
    const staff = caster;
    const book = held.find((it) => /^book of the dead$/i.test(it.n));
    const peaches = supNamed(/^bones to peaches/i);
    const named = (it: GearItem) => ({ id: it.id, name: it.n });
    const energyForm = SUPPLY_FORMS.energy.findIndex((f) => (heldSup ? heldSup.some((x) => f.match.test(x.name)) : true));
    // The bodyguards die while the boss is away: only the seconds past its return cost anything.
    const respawn = facts.respawn;
    let clear: { own: number; blood: number; guthans: number } | undefined;
    if (respawn && minions.length) {
      const bloodGear: Gear = { ...worn, weapon: staff?.id };
      if (staff?.h2) delete bloodGear.shield;
      const barrage: KitLike = { style: 'magic', spell: lv.magic >= 92 ? 'Blood Barrage' : 'Blood Burst', dart: null };
      const guthanGear: Gear = { ...worn, ...Object.fromEntries(guthans.map((g) => [slotOf(g), g.id])) };
      delete guthanGear.shield;
      const late = (s: number) => (Number.isFinite(s) ? Math.max(0, s + GUARDS_SETUP - respawn) : respawn);
      // Stacked, one cast hits both: the healthier one says how long.
      clear = {
        own: late(mine),
        blood: staff ? late(Math.max(...minions.map((m) => on(m, bloodGear, barrage))) + last) : 0,
        guthans: guthans.length === GUTHANS.length ? late(sum(minions.map((m) => on(m, guthanGear, { style: 'melee', spell: null, dart: null }))) + last) : 0,
      };
      if (Number.isFinite(mine)) notes.push(`The bodyguards take your gear about ${Math.round(mine)} seconds and the boss is back after ${respawn}: ${clear.own ? 'the last one may still be up when it returns' : 'no switch for them makes a kill faster'}`);
    }
    const ownRunes = Object.fromEntries(runes);
    const fixedSlots = fixed.reduce((n, l) => n + l.count, 0);
    const freed = brings.filter((b) => b.spent).length;
    upkeep = planUpkeep({
      seconds: chosen.time,
      hp: damage,
      use,
      facts,
      minionHp: minions.reduce((n, m) => n + m.hp, 0) / share,
      ...(clear ? { over: clear } : {}),
      hitTaken: hitPastPrayer(targets[0].m),
      ownSpecSaves: !profile.auto && specs.length ? OWN_SPEC_SAVES : 0,
      levels: { magic: lv.magic, prayer: lv.prayer, agility: lv.agility ?? 70 },
      locked: ((): Book | null => {
        const rule = profile.rules.find((r) => r.kind === 'spellbook' || r.kind === 'spell');
        return rule && 'book' in rule ? rule.book : ([...books][0] ?? null);
      })(),
      runes: ownRunes,
      bag: {
        book: book ? named(book) : null,
        ancientStaff: staff ? { ...named(staff), carried: Object.values(worn).includes(staff.id) || inventory.some((x) => x?.id === staff.id) } : null,
        guthans: guthans.length === GUTHANS.length ? guthans.map(named) : null,
        peaches: peaches ? { id: peaches.id, name: peaches.name } : null,
        specs: options,
        pouch: pouchKinds,
        combos,
        energy: energyForm < 0 ? null : { slots: has('energy'), ...([{ dose: 40, stamina: 240 }, { dose: 20, stamina: 120 }, { dose: 40, stamina: 0 }, { dose: 20, stamina: 0 }][energyForm]) },
        max: { boost: has(BOOST_KIND[wornKit.style]), restore: cons.noPrayerPots ? 0 : has('restore'), brew: cons.noFood ? 0 : has('brew'), food: cons.noFood ? 0 : has('food') },
        endlessBoost: wornKit.style === 'magic' && !!supNamed(/^(saturated|imbued) heart$/i),
      },
      slots: INV - inventory.length - fixedSlots - (runes.size ? 1 : 0) - Math.max(0, KEEP_FREE - freed),
      minFood: learner ? 4 : 2,
      foodFactor: learner ? 1.5 : 1,
    });
    for (const it of upkeep.items) {
      why.push({ pick: it.name, why: it.why });
      if (it.kind === 'spec') chosen.specs.push({ it: idx.item(it.id)!, why: it.why });
      if (!inventory.some((x) => x?.id === it.id) && !Object.values(worn).includes(it.id)) inventory.push({ id: it.id, name: it.name, kind: it.kind });
    }
    notes.push(...upkeep.notes);
    notes.push(...(facts.notes ?? []), ...lacking);
    if (facts.noConsumables) notes.push('Food and prayer potions do nothing on this contract: the free slots stay empty');
    if (profile.minPrayerBonus) {
      const got = Object.values(worn).reduce((n, id) => n + (idx.item(id)?.b[8] ?? 0), 0);
      if (got < profile.minPrayerBonus) notes.push(`Prayer bonus ${got}: your damage grows with it up to ${profile.minPrayerBonus} here`);
    }
    if (facts.noThralls && book) notes.push(`No thrall: ${facts.noThralls}`);
    if ((facts.run || facts.energyDrain) && !upkeep.counts.energy && !upkeep.casts.includes('Vile Vigour')) notes.push('A lot of running: a stamina potion or Vile Vigour helps, and you have neither');
    if (upkeep.book !== 'standard' && !books.size) books.add(upkeep.book);
  }
  // A raid's run energy: a potion, or Vile Vigour out of the pouch when there is none.
  const casts = [...(mark ? ['Mark of Darkness'] : []), ...(byHand ? [byHand.spell] : []), ...(upkeep?.casts ?? [])];
  // What the role casts by hand, unless a staff carried already settles another spellbook.
  if (profile.cast && !use) {
    const { book, spells: list } = profile.cast;
    const can = list.filter((x) => lv.magic >= x.level);
    const best = can.filter((x, i) => !x.of || can.findIndex((y) => y.of === x.of) === i);
    if (best.length && [...books].every((b) => b === book)) {
      casts.push(...best.map((x) => x.spell));
      for (const x of best) for (const [r, n] of Object.entries(x.runes)) runes.set(r, Math.max(runes.get(r) ?? 0, n));
      books.add(book);
    } else if (best.length) notes.push(`No ${best[0].spell}: your staff’s spells need the ${[...books][0]} spellbook`);
    else notes.push(`${list[0].spell} needs ${list[0].level} Magic (you have ${lv.magic})`);
  }
  if (!use && plan.supplies.some((l) => l.kind === 'energy') && !cons.noSupplies && heldSup && !pickSupplies('energy', 1, heldSup, new Map()).length && lv.magic >= VIGOUR.level && [...books].every((b) => b === 'arceuus')) {
    casts.push('Vile Vigour');
    for (const [r, n] of Object.entries(VIGOUR.runes)) runes.set(r, Math.max(runes.get(r) ?? 0, n));
    books.add('arceuus');
    notes.push('Run energy: no stamina potion in your bank, so Vile Vigour turns prayer points into it');
  }
  // A raid's thrall: a hit every 4 ticks that never misses, for the book's slot and the pouch's.
  const theBook = profile.thralls && !use && preset !== 'learner' && [...books].every((b) => b === 'arceuus') ? held.find((it) => /^book of the dead$/i.test(it.n)) : undefined;
  const thrall = theBook && THRALLS.find((t) => lv.magic >= t.level);
  if (thrall && inventory.length < INV - 1 && Number.isFinite(chosen.time)) {
    const add = (r: Record<string, number>) => {
      for (const [k, n] of Object.entries(r)) runes.set(k, Math.max(runes.get(k) ?? 0, n));
    };
    casts.unshift(thrall.spell);
    add(thrall.runes);
    // Death Charge gives special energy back at each kill: only when its runes fit the pouch too.
    if (specs.length && lv.magic >= DEATH_CHARGE.level && runeStacks({ ...Object.fromEntries(runes), ...DEATH_CHARGE.runes }, combos).length <= pouchKinds) {
      casts.push('Death Charge');
      add(DEATH_CHARGE.runes);
    }
    books.add('arceuus');
    inventory.push({ id: theBook.id, name: theBook.n, kind: 'switch' });
    why.push({ pick: theBook.n, why: `for ${thrall.spell}: a thrall that always hits, beside your own damage` });
  }
  // Several elements or a thrall beside them: combination runes, and what is over goes loose.
  const packRunes = profile.thralls || profile.cast?.book === 'standard';
  const stacks = upkeep ? [...upkeep.pouch, ...upkeep.loose.map((rune) => ({ rune, perCast: 1 }))] : runeStacks(Object.fromEntries(runes), packRunes ? combos : []);
  // What the pouch has no room for is carried beside it.
  const loose = upkeep?.loose ?? (packRunes ? stacks.slice(pouchKinds).map((s) => s.rune) : []);
  const capital = (r: string) => r[0].toUpperCase() + r.slice(1);
  const runePouch = stacks.length ? stacks.slice(0, upkeep || packRunes ? pouchKinds : undefined).map(({ rune, perCast }) => ({ rune: capital(rune), perCast })) : null;
  if (runePouch) {
    inventory.push({ id: null, name: 'Rune pouch', kind: 'pouch' });
    why.push({ pick: 'Rune pouch', why: `${runePouch.map((r) => r.rune).join(', ')} runes for ${[...new Set([...spells.map((x) => x.spell), ...casts])].join(', ')}` });
    for (const rune of loose) inventory.push({ id: supNamed(new RegExp(`^${rune} rune$`, 'i'))?.id ?? null, name: `${capital(rune)} rune`, kind: 'supply' });
  }
  const bookRule = profile.rules.find((r) => r.kind === 'spellbook');
  const spellbook = (bookRule?.kind === 'spellbook' ? bookRule.book : ruleSpell?.kind === 'spell' ? ruleSpell.book : [...books][0]) ?? 'standard';
  if (books.size > 1) unmet.push({ code: 'spellbook', message: `The spells carried need different spellbooks: ${[...books].join(', ')}` });

  // Supplies: the plan's lines, in order; reserved room; then food into what is left.
  const wearsAny = (pp: string[]) => [...Object.values(worn), ...packed.map((p) => p.id)].some((id) => id != null && pp.some((p) => new RegExp(p, 'i').test(nameOf(id))));
  const venomRule = profile.rules.find((r) => r.kind === 'antivenom');
  const venomCovered = venomRule?.kind === 'antivenom' && wearsAny(venomRule.coveredBy);
  if (venomCovered) why.push({ pick: 'No anti-venom', why: 'the helm you wear blocks venom' });
  if (!heldSup) warnings.push('Supplies not known: the best form of each is assumed');
  const used = new Map<number, number>();
  let healing = 0;
  const picked = new Map<string, number>();
  const room = () => INV - inventory.length;
  const addLine = (want: SupplyLine['kind'], count: number) => {
    const kind = want === 'boost' ? BOOST_KIND[wornKit.style] : want;
    const n = Math.min(count, room());
    if (n <= 0) return 0;
    const got = pickSupplies(kind, n, heldSup, used);
    for (const g of got) {
      inventory.push({ id: g.id, name: g.name, kind: 'supply' });
      healing += g.heals;
    }
    picked.set(kind, (picked.get(kind) ?? 0) + got.length);
    if (got.length) why.push({ pick: `${got.length} × ${SUPPLY_LABEL[kind]}`, why: `${got.map((g) => g.name).filter((x, i, l) => l.indexOf(x) === i).join(', ')} (${preset} plan: ${count})` });
    else if (SUPPLY_FORMS[kind].length) warnings.push(`No ${SUPPLY_LABEL[kind]} in your bank (${SUPPLY_FORMS[kind][0].name})`);
    return got.length;
  };
  // A CA's limits on the plan: lines dropped, room for raid supplies dropped, extra lines added.
  const FOODS = new Set(['food', 'karambwan', 'brew']);
  const PRAYERS = new Set(['prayer', 'restore']);
  const lines: SupplyLine[] = [
    ...(use ? fixed.filter((l) => !(cons.moreSupplies ?? []).includes(l)) : plan.supplies.filter((l) => !l.fill && !(l.kind === 'energy' && casts.includes('Vile Vigour')))),
    ...(cons.moreSupplies ?? []).map((m): SupplyLine => ({ kind: m.kind, count: m.count })),
    ...(use ? [] : chosen.extra).map((m): SupplyLine => ({ kind: m.kind, count: m.count })),
    ...plan.supplies.filter((l) => l.fill).map((l) => (cons.ownSupplies ? { ...l, count: l.count + OWN_SUPPLIES / 2 } : l)),
  ].filter((l) => (l.reserve ? !cons.ownSupplies : !cons.noSupplies && !(cons.noFood && FOODS.has(l.kind)) && !(cons.noPrayerPots && PRAYERS.has(l.kind))));
  for (const line of lines.filter((l) => !l.fill && !l.reserve)) {
    if (line.kind === 'antivenom' && venomCovered) continue;
    if (room() < line.count) warnings.push(`Only room for ${room()} of ${line.count} ${SUPPLY_LABEL[line.kind]}`);
    addLine(line.kind, line.count);
  }
  for (const line of lines.filter((l) => l.reserve)) {
    const n = Math.min(line.count, room());
    for (let i = 0; i < n; i++) inventory.push({ id: null, name: 'Free slot (raid supplies)', kind: 'reserved' });
    if (n) why.push({ pick: `${n} free slots`, why: `${SUPPLY_LABEL[line.kind]} picked up inside` });
  }
  let tripKills: number | null = null;
  if (upkeep) {
    for (const kind of ['boost', 'energy', 'restore', 'brew', 'food'] as const) if (upkeep.counts[kind]) addLine(kind, upkeep.counts[kind]);
    tripKills = !facts.noConsumables && Number.isFinite(upkeep.kills) ? Math.max(1, Math.round(upkeep.kills)) : null;
  } else {
    // The room left is shared by the lines' counts; what the bank has none of goes to food.
    const left = lines.filter((l) => l.fill).map((l) => ({ kind: l.kind, want: l.count, got: 0, have: pickSupplies(l.kind, INV, heldSup, new Map(used)).length }));
    const food = left.find((l) => l.kind === 'food');
    for (const l of left) if (l.kind === 'brew' && l.have < l.want && food) food.want += l.want - l.have;
    for (let n = room(); n > 0; n--) {
      const next = left.filter((l) => l.got < Math.min(l.want, l.have)).sort((a, b) => a.got / a.want - b.got / b.want)[0];
      if (!next) {
        // More room than the plan asks for: the same shares again.
        const more = left.filter((l) => l.got < l.have && l.want > 0).sort((a, b) => a.got / a.want - b.got / b.want)[0];
        if (!more) break;
        more.got++;
        continue;
      }
      next.got++;
    }
    for (const l of left) if (l.got || !l.have) addLine(l.kind, Math.max(1, l.got));
  }
  while (inventory.length < INV) inventory.push(null);
  if (inventory.length > INV) unmet.push({ code: 'budget', message: `The inventory needs ${inventory.length} slots` });

  // ── 4. Hard rules ──
  const phaseOf = new Map(chosen.phases.map((p) => [p.key, p]));
  for (const key of unmetJobs) {
    const f = chosen.filled.find((x) => x.job.key === key)!;
    unmet.push({ code: 'style', message: f.job.missing ?? `${f.job.label}: nothing in your bank does it` });
  }
  for (const t of targets) {
    const ph = phaseOf.get(t.p.key)!;
    if (ph.kit == null && t.p.gate) unmet.push({ code: 'style', message: t.p.gate });
    else if (ph.kit == null && !phaseJobs(t, jobsFor(chosen.main)).some((j) => unmetJobs.has(j.key))) unmet.push({ code: 'nothing', message: `${t.p.name}: nothing you carry can damage it${t.p.cast ? ` (needs ${t.p.cast} from a staff)` : ` (${t.p.allowed.join(' or ')})`}` });
    const kit = ph.job ? chosen.filled.find((f) => f.job.key === ph.job)?.kit : null;
    if (kit && (t.p.immune ?? []).includes(kit.style)) unmet.push({ code: 'immune', message: `${t.p.name} is immune to ${kit.style}` });
    for (const s of t.p.required ?? []) {
      if (t.p.cast && s === 'magic') continue;
      if (!carriedKits.some((k) => k.style === s && !k.cast)) unmet.push({ code: 'style', message: `${t.p.name} needs ${s}: you own no ${s} weapon that works here` });
    }
    if (t.p.minStyles && new Set(carriedKits.filter((k) => usable(k, t.p)).map((k) => k.style)).size < t.p.minStyles) {
      unmet.push({ code: 'style', message: `${t.p.name} needs ${t.p.minStyles} styles carried` });
    }
  }
  for (const r of profile.rules) {
    if (r.kind === 'antifire') {
      const sup = picked.get('antifire-super') ?? 0;
      const any = sup + (picked.get('antifire') ?? 0);
      const shield = worn.shield != null && DRAGONFIRE_SHIELD.test(nameOf(worn.shield));
      if (r.level === 'super' ? sup === 0 : any === 0 && !shield) unmet.push({ code: 'antifire', message: `Dragonfire: a ${r.level === 'super' ? 'super ' : ''}antifire is needed and none is packed` });
      if (r.shield === 'recommended' && !shield) warnings.push('No dragonfire shield worn: pray Protect from Magic against the dragonfire');
    } else if (r.kind === 'antivenom') {
      if (!venomCovered && !(picked.get('antivenom') ?? 0)) unmet.push({ code: 'antivenom', message: 'Venom: no anti-venom packed and no helm that blocks it' });
    } else if (r.kind === 'spell') {
      const ok = carriedKits.some((k) => k.spell === r.spell);
      if (!ok) unmet.push({ code: 'spell', message: lv.magic < r.magic ? `${r.spell} needs ${r.magic} Magic (you have ${lv.magic})` : `${r.spell}: no staff that can autocast it is carried` });
      if (spellbook !== r.book) unmet.push({ code: 'spellbook', message: `${r.spell} needs the ${r.book} spellbook` });
    } else if (r.kind === 'spellbook' && [...books].some((b) => b !== r.book)) {
      unmet.push({ code: 'spellbook', message: `This fight wants the ${r.book} spellbook` });
    }
  }
  for (const s of bannedStyles) if (carriedKits.some((k) => k.style === s && !k.cast && usedJobs.has(chosen.filled.find((f) => f.kit === k)?.job.key ?? ''))) unmet.push({ code: 'constraint', message: `${s} is ruled out but carried` });

  if (lowRisk) {
    const carried = [...new Set([...Object.values(worn), ...inventory.map((s) => s?.id)])].filter((id): id is number => id != null && !!idx.item(id)).sort((a, b) => loss(b) - loss(a));
    const kept = carried.slice(0, KEPT[preset]).filter(dear);
    const bare = (['head', 'cape', 'body', 'legs', 'hands', 'feet'] as Slot[]).filter((s) => worn[s] == null && held.some((it) => slotOf(it) === s && dear(it.id)));
    if (bare.length) notes.push(`Nothing cheap in your bank for ${bare.join(', ')}: black d’hide, a mixed hide cape or rune gear costs little to lose`);
    const rest = carried.slice(KEPT[preset]).reduce((n, id) => n + Math.min(loss(id), 1e9), 0);
    notes.push(`Wilderness: ${kept.length ? `a death leaves you ${kept.map(nameOf).join(', ')}${kept.length > 3 ? ' (the 4th needs Protect Item)' : ''}, and ` : ''}the rest of your gear is worth about ${gp(rest)}. Turn on PK skull prevention`);
  }
  const jobsOut: LoadoutJob[] = chosen.filled.map((f) => ({
    key: f.job.key,
    label: f.job.label,
    style: f.job.style,
    pick: f.kit ? { id: f.kit.weapon.id, name: f.kit.weapon.n } : f.piece ? { id: f.piece.id, name: nameOf(f.piece.id) } : null,
    ...(f.byWorn && f.job.key !== 'main' ? { byWorn: true } : {}),
    pieces: packed.filter((p) => p.job === f.job.key && p.slot !== 'weapon' && p.slot !== 'ammo' && !f.piece).map((p) => ({ id: p.id, name: nameOf(p.id) })),
    ...(f.stepDown ? { stepDown: f.stepDown } : {}),
    ...(f.blocked ? { blocked: f.blocked } : {}),
  }));

  // A reviewed fight says what a kill costs; any other is estimated from how the monster attacks.
  const perKill = profile.incomingPerKill ?? null;
  const killsPerTrip = tripKills ?? (perKill && healing > 0 ? Math.max(1, Math.floor(healing / perKill)) : null);
  return {
    profile: profile.key,
    preset,
    wornStyle: wornKit.style,
    worn,
    switches: packed.map((p) => ({ id: p.id, name: nameOf(p.id), slot: p.slot, kit: p.kit === 'piece' ? (chosen!.filled.find((f) => f.job.key === p.job)?.job.style ?? wornKit.style) : p.kit, job: p.job })),
    specs: chosen.specs.map((s) => ({ id: s.it.id, name: s.it.n, ...(s.stepDown ? { stepDown: s.stepDown } : {}) })),
    inventory: inventory.slice(0, INV),
    runePouch,
    casts,
    spells: [...new Set(spells.map((s) => s.spell))],
    spellbook,
    quiverAmmo,
    spot,
    // Left at home, the spot may be one without a cannon: the choice stays on offer.
    cannon: hasCannon && (spot?.cannon || (player.noCannon && spots.some((s) => s.cannon && !s.wild))) ? withCannon : null,
    lowRisk: wilderness && player.priceOf ? !!lowRisk : null,
    phases: chosen.phases,
    expectedTime: chosen.time,
    killsPerTrip,
    perKill: upkeep && Number.isFinite(chosen.time) ? Math.max(1, chosen.time - upkeep.gain) : null,
    why,
    jobs: jobsOut,
    notes,
    requirementsUnmet: unmet,
    warnings,
  };
}

/** One line per phase: "Zulrah · Tanzanite (blue): ranged 7.2 DPS, 21.0s (30%)". For the demo and tests. */
export const phaseLines = (l: Loadout): string[] => l.phases.map((p) => `${p.name}: ${p.kit ?? 'nothing'} ${fmt(p.dps)} DPS, ${secs(p.seconds)} (${Math.round(p.timeShare * 100)}%)`);
