// The loadout engine's data shapes: a boss PROFILE (what the fight is, from game mechanics) and the
// LOADOUT the engine builds from it for one player. PURE, import-free apart from types.
//
// A profile is data, not code, so it can later be edited as a guide piece: every field is plain
// JSON (regexes are written as strings). Facts in the seeded profiles come from the OSRS Wiki's
// strategy pages (cited in each file); the wording is ours.
//
// The model (agreed 2026-11-27): a profile is a REVIEWED REFERENCE LOADOUT per allowed main style.
// Its structure is fixed by hand: the worn kit, switches as named JOBS (a stab switch for Vasa's
// crystals, a melee punish at Doom, a demonbane weapon for its shield), spec weapons in the order
// players bring them, the supply plan. Each job is then stepped down for the player: the items that
// do that job, ranked by our DPS engine within the job's style (or by the job's own rule), first owned
// wins; nothing owned drops the job with a card line. Which job fights a phase is the profile's
// (`use`, the reference first), never raw DPS: another listed job takes over only when it is at least
// 15% faster with what the player owns, and the card says why.

import type { AttackType, Slot } from '../dps/tables';
import type { TargetMods } from '../dps/targets';
import type { Spot } from './groups';
import type { FightWay } from './ways';

export type Style = 'melee' | 'ranged' | 'magic';
export type Preset = 'learner' | 'experienced' | 'max';
export const PRESETS: readonly Preset[] = ['learner', 'experienced', 'max'];
export const STYLES: readonly Style[] = ['melee', 'ranged', 'magic'];

/** One stretch of the fight against one target. */
export interface PhaseProfile {
  key: string;
  /** "Wardens P2 (Elidinis')" */
  name: string;
  /** A DPS dataset monster key, "Name#Version". */
  monster: string;
  /**
   * How much of that monster's hitpoints is dealt in this phase: Zulrah's three forms split one
   * 500 HP pool (0.4 / 0.3 / 0.3), a raid boss killed once is 1, a phase fought twice is 2. The
   * engine turns it into each phase's real share of the time (`LoadoutPhase.timeShare`).
   */
  share: number;
  /** The monster's numbers here when the dataset's aren't it (a Yama contract): hitpoints, [Defence, Magic], defence bonuses. */
  stats?: { hp?: number; lv?: [number, number]; d?: number[]; fa?: number };
  /** Only this role's work (the Dagon'hai's channels): left out for the others, and for a team with no role picked. */
  role?: string;
  /** Styles that can damage it here. */
  allowed: Style[];
  /** Styles a special attack can be used with here beside `allowed` (a godsword on Zebak). */
  specStyles?: Style[];
  /** Styles the phase cannot be done without: each gets at least a weapon switch. */
  required?: Style[];
  /** Styles that cannot reach or hurt it (Zulrah in its pool: no melee). Never used here. */
  immune?: Style[];
  /** The phase needs this many different good styles carried (Akkha prays against his current one). */
  minStyles?: number;
  /** A spell the phase must be done with (Vorkath's spawn: Crumble Undead), from a staff that autocasts it. */
  cast?: string;
  /** Monsters in reach of an area hit here, on average (lib/loadout/groups). Unset: one. */
  pile?: number;
  /** Extra monster attributes the item effects read (dragon, demon, undead, kalphite…). */
  tags?: string[];
  /** A per-hit damage cap (Zulrah: 50). */
  maxHitCap?: number;
  /**
   * What this phase does to damage beyond the monster's own defaults (lib/dps/targets): a style's
   * share ({ magic: 0.2 }), what escapes it, demonbane vulnerability, Awakened rules, drain limits.
   */
  mods?: TargetMods;
  /** Every hit that lands is a max hit (the Wardens' core): accuracy and the roll don't matter. */
  alwaysMaxHit?: boolean;
  /** Every hit lands and accuracy sets how hard it hits (the Wardens' shield in P2). */
  accuracyDamage?: boolean;
  /** Many small ones (`share` of them): what a hit has over each one's hitpoints is wasted. */
  each?: boolean;
  /** Its hitpoints are the same whatever the team. */
  fixedHp?: boolean;
  /** How much of a ToA raid level's extra hitpoints it gets (the core: a quarter). Default 1. */
  raidHp?: number;
  /** Every hit lands (demonbane on Doom's shield): accuracy doesn't matter, the roll does. */
  alwaysHits?: boolean;
  /**
   * It slams, and a melee attack timed with one is free: half as much damage again on its first hit,
   * against 15% of its Defence on crush (the Maggot King).
   */
  slams?: boolean;
  /**
   * Fire spells burn it: each cast that lands adds `burn` damage and takes `off` its magic defence, up to
   * five times. The staves that cast fast hold all five; the others about three (our estimate).
   */
  fire?: { off: number; burn: number };
  /** The hitpoints its guides hold in full Dharok's, by plan. Unset: Dharok's set is worth nothing here. */
  lowHp?: Partial<Record<Preset, number>>;
  /** The target's size for multi-hit weapons, when the phase's target isn't the dataset monster's. */
  size?: number;
  /** The name the DPS engine should see (its ToA rules match names: "Obelisk"). */
  asName?: string;
  /**
   * The style the strategy pages say to use, for mechanics the DPS calc can't see (Kephri's shield
   * swarms, Ba-Ba's boulders): any other style's time there is multiplied by `offStyle`.
   */
  prefer?: Style[];
  /** Default 1.5. */
  offStyle?: number;
  /** Seconds of the phase nobody deals damage in (Vorkath's acid walk). Doesn't change picks. */
  downtime?: number;
  /** How many times a kill enters the phase: each entry with a switch costs a tick. */
  entries?: number;
  /**
   * The jobs that fight this phase, the reference first ('main' is the worn kit). The first one the
   * player can fill is used; a later one only when it is at least 15% faster. Unset: ['main'].
   */
  use?: string[];
  /** One static line for the card about this phase ("Freeze the crabs with Ice Barrage"). */
  tip?: string;
  /**
   * Only the listed jobs can do it (Doom's shield takes only demonbane): none filled is a broken
   * rule with this message, and no other kit stands in.
   */
  gate?: string;
  notes?: string[];
}

/**
 * A switch in the reference loadout, by what it is FOR. The worn kit is the job 'main' (its style is
 * the main style being built); every other job is carried as a switch unless the worn weapon already
 * does it.
 */
export interface JobProfile {
  key: string;
  /** Only this role brings it (the Theatre ranger's chinchompas). */
  role?: string;
  /** The card's name for it: "Stab for the crystals", "Melee punish". */
  label: string;
  /** 'main': the worn style. */
  style: Style | 'main';
  /** Phases its ladder is ranked on (a DPS job) and that may use it. */
  phases?: string[];
  /** Weapons that may do it, as name patterns (a gate: demonbane, pickaxes); for `rank: 'order'` also the order. */
  weapons?: string[];
  /** Only these attack types count (Vasa's crystals: stab). */
  types?: AttackType[];
  /**
   * How the ladder is ranked: 'dps' (default) by DPS on its phases within the style; 'order' by the
   * `weapons` order; 'punish' by Strength bonus times hitsplats (Doom's melee punish).
   */
  rank?: 'dps' | 'order' | 'punish';
  /** Armour pieces the switch may carry per plan (weapon and ammo aside). Unset: the plan's kitPieces for its style. */
  pieces?: Partial<Record<Preset, number>>;
  /** Plans that bring it. Unset: every plan. */
  presets?: Preset[];
  /** A piece swapped in for its phases instead of a weapon (Salve on the Mystics), items in order. */
  piece?: { slot: Slot; items: string[] };
  /** The spell it autocasts (Crumble Undead on Vorkath's spawn): staves that can autocast it. */
  cast?: string;
  /** Spells a magic job casts from a staff, best first: the first the Magic level allows (Dark Demonbane). */
  spells?: string[];
  /** The reference pick, named on the card when the player has a lesser one ("Scythe of vitur"). */
  ref?: string;
  /** Nothing owned for it: the card's line ("No pickaxe: buy a rune one inside"). */
  missing?: string;
  /** Unfilled is a broken rule (Guardians need a pickaxe), not just a line. */
  required?: boolean;
  /** Only for those who own it (the Shadow on the Mystics): unfilled says nothing. */
  optional?: boolean;
}

/** One spec weapon slot, the weapons in the order players bring them (first owned wins). */
export interface SpecSlot {
  weapons: string[];
  /** The reference pick, named on the card when the player brings a lesser one. */
  ref?: string;
  /** The card's reason: "Tekton first: the hammer's drain". */
  why: string;
  /** Nothing owned: the card's line ("No Zaryte crossbow: skip the spec, one more food"). */
  missing?: string;
  /** Supplies that take its slot when nothing is owned. */
  instead?: { kind: SupplyKind; count: number };
  /** The phase it is saved for: a CA that limits that phase's styles limits this spec too. */
  phase?: string;
  /** Brought only when it helps: owning none says nothing. */
  quiet?: boolean;
}

export type SupplyKind =
  | 'food'
  | 'karambwan'
  | 'brew'
  | 'restore'
  | 'prayer'
  | 'antifire-super'
  | 'antifire'
  | 'antivenom'
  | 'antipoison'
  | 'ranging'
  | 'magic-boost'
  | 'combat'
  | 'teleport-zulrah'
  /** Run energy: staminas first. A raid's one falls back to Vile Vigour (lib/loadout/engine). */
  | 'energy'
  | 'raid-supplies'
  /** The worn style's own boost (a combat, ranging or magic one), known once the style is picked. */
  | 'boost';

export interface SupplyLine {
  kind: SupplyKind;
  /** Inventory slots for it. */
  count: number;
  /** Takes whatever room is left, up to `count` (food, last). Several share the room by their counts. */
  fill?: true;
  /** Slots kept empty for something picked up inside (ToA's supply chests). */
  reserve?: true;
}

export interface PresetPlan {
  /** Inventory slots for gear switches, spec weapons included. */
  switchBudget: number;
  /** Spec weapons to bring (best owned first, from the profile's `spec.prefer`). 0 = none. */
  specs: number;
  /** Wear Lightbearer when a spec weapon comes along (owned). */
  lightbearer?: boolean;
  /**
   * The most armour pieces (weapon and ammo aside) a style's switch may carry: a ToB mage switch
   * is its weapon and a piece or two, never a full robe set. Unset: no cap beyond the budget.
   */
  kitPieces?: Partial<Record<Style, number>>;
  /** Seconds a run a switch has to save to be packed over a supply. Unset: any gain, up to the budget. */
  slotWorth?: number;
  supplies: SupplyLine[];
}

export type BossRule =
  /** Dragonfire: a super antifire always, or `level: 'any'` plus a dragonfire shield worn. */
  | { kind: 'antifire'; level: 'super' | 'any'; shield: 'recommended' | 'optional' }
  /** Venom: an anti-venom unless a piece that blocks it is worn (Serpentine helm). */
  | { kind: 'antivenom'; coveredBy: string[] }
  /** A spell that has to be cast, from this spellbook. */
  | { kind: 'spell'; spell: string; book: 'standard' | 'ancient' | 'arceuus' | 'lunar'; magic: number }
  | { kind: 'spellbook'; book: 'standard' | 'ancient' | 'arceuus' | 'lunar' };

/** A setting the fight has (ToA's raid level). */
export interface ProfileMode {
  key: 'raidLevel';
  label: string;
  default: number;
  values: readonly number[];
}

/** How a raid's monsters grow with its team (lib/loadout/team); 'none': the same for any number. */
export type TeamScale = 'toa' | 'cox' | 'tob' | 'tfa' | 'none';

/** Spells cast by hand beside the fighting, from one spellbook: the best the player's Magic allows of each list. */
export interface HandCast {
  book: 'standard' | 'ancient' | 'arceuus' | 'lunar';
  /** `of`: only the first castable one of each is brought (an element's surge, else its wave). */
  spells: { level: number; spell: string; of?: string; runes: Record<string, number> }[];
}

/** What one player of a raid team does (the Theatre's melee, ranger and freezers). */
export interface ProfileRole {
  key: string;
  label: string;
  /** The team sizes that have it. */
  teams: number[];
  /** The versions of the fight that have it (a route's bosses). Unset: every one. */
  variants?: string[];
  /** Phase key → how many players share it, by team size (none: not this role's). Phases not named are everyone's. */
  split: Record<string, Partial<Record<number, number>>>;
  cast?: HandCast;
  thralls?: boolean;
  /** Magic attack its spells want: armour is packed towards it. */
  /**
   * What its spells need to always land: the roll +`goal` magic attack gives with no prayer or set, so
   * Augury, void and the Ice ancient sceptre bring the bonus needed down. `bare`: the wiki only gives the plain bonus.
   */
  magicAttack?: { goal: number; bare?: boolean; why: string };
  kitPieces?: PresetPlan['kitPieces'];
  supplies?: SupplyLine[];
  notes?: string[];
}

/**
 * A version of the fight with other monsters (ToB's Entry and Hard Mode, CoX's Challenge Mode): each
 * phase's monster key swapped. The first variant is the default.
 */
export interface ProfileVariant {
  key: string;
  label: string;
  /** Phase key → the DPS dataset monster key for this variant (phases not named keep theirs). */
  monsters: Record<string, string>;
  /** What this version changes in the profile itself: other phases, a different main style, its own specs and plans. */
  patch?: Partial<Pick<BossProfile, 'phases' | 'main' | 'jobs' | 'specs' | 'presets' | 'notes'>> & { minPrayerBonus?: number };
}

export interface BossProfile {
  /** The trip content key (lib/tripContent). */
  key: string;
  name: string;
  /** Where it is fought (lib/loadout/groups): multi-combat makes area damage count, a cannon adds its own. */
  spots?: Spot[];
  /** Worked out from the monster's data alone (profiles/auto): the fastest main style is worn, no margin. */
  auto?: boolean;
  /** Several bosses each weak to something else: whatever is faster fights each, with no reviewed style to beat. */
  fastest?: boolean;
  /** The wiki pages the facts came from. */
  sources: string[];
  modes?: ProfileMode[];
  /** What still comes along when the player lives off the supplies found inside (the card's "Few supplies"). */
  raidSupplies?: SupplyLine[];
  /** Fought in a team: the sizes offered, and how it scales. */
  team?: { default: number; sizes: readonly number[]; scale: TeamScale };
  roles?: ProfileRole[];
  /** The ways it is fought (lib/loadout/ways): `roles` lists the same, for the card. */
  ways?: FightWay[];
  /** From the role picked. */
  cast?: HandCast;
  magicAttack?: ProfileRole['magicAttack'];
  variants?: ProfileVariant[];
  /** The version a player on their own gets when none is picked. */
  soloVariant?: string;
  phases: PhaseProfile[];
  /**
   * The style the strategy pages wear between switches (ToB: melee, the Scythe rooms; CoX: ranged,
   * the Twisted bow). Worn whenever the player owns a kit of it; unset, the fastest style is.
   */
  worn?: Style;
  rules: BossRule[];
  /**
   * The main (worn) styles the fight allows, the reference first. Another is built too, and worn
   * instead only when its stepped-down loadout is at least 15% faster. Unset: [`worn`] or every style.
   */
  main?: Style[];
  /** Worn prayer bonus to reach, whatever it costs in damage by our count (Glyphic Attenuation). */
  minPrayerBonus?: number;
  /** The reference switches. */
  jobs?: JobProfile[];
  /** Spec weapon slots in the order they are used; the plan's `specs` says how many come along. */
  specs?: SpecSlot[];
  /** Spec weapons in the order the fight wants them (case-insensitive name patterns). Older form of `specs`. */
  spec?: { prefer: string[]; why: string };
  /**
   * A raid that fills the special bar after every boss: each boss's phases, fought on one bar. Its specs
   * are then worked out from what each owned weapon saves (./raidSpecs), and `specs` is not read.
   */
  specRooms?: { name: string; phases: string[] }[];
  /** Specials left out of that sum: what its guides say not to bring. */
  specNever?: string[];
  /** A raid whose guides bring a thrall: the Book of the Dead and its runes, when owned. */
  thralls?: boolean;
  /** Other names the fight is picked by on the trip card (monster keys of a boss picked by hand). */
  monsters?: string[];
  /** The potion each style's numbers assume (lib/dps/tables BOOSTS keys). */
  boosts?: Partial<Record<Style, string>>;
  /** Rough hitpoints lost per kill with the right prayers, for the kills-per-trip estimate. */
  incomingPerKill?: number;
  presets: Record<Preset, PresetPlan>;
  notes?: string[];
}

// ── The player ───────────────────────────────────────────────────────────────────────────────

export interface PlayerLevels {
  attack: number;
  strength: number;
  defence: number;
  ranged: number;
  magic: number;
  prayer: number;
  hitpoints: number;
  /** Run energy lasts longer with it; unset: 70. */
  agility?: number;
}

export interface OwnedSupply {
  id: number;
  name: string;
  q: number;
}

/** Combat Achievement limits ("melee only", "no prayer potions"…), optional (lib/loadout/caRules). */
export interface LoadoutConstraints {
  bannedItems?: number[];
  bannedStyles?: Style[];
  maxSwitches?: number;
  noSpec?: boolean;
  /** Phase key → the only styles used there (Zebak with melee only): replaces the phase's own. */
  phaseStyles?: Record<string, Style[]>;
  /** Item name patterns (case-insensitive) never picked: "^scythe of vitur". */
  bannedNames?: string[];
  /** Weapons are only these (name patterns): Barrows weapons only. */
  weaponsOnly?: string[];
  /** No prayer potions or restores packed. */
  noPrayerPots?: boolean;
  /** No food, karambwans or brews packed. */
  noFood?: boolean;
  /** Nothing from the supply plan but the room kept for supplies picked up inside. */
  noSupplies?: boolean;
  /** No room kept for supplies picked up inside: the player brings their own. */
  ownSupplies?: boolean;
  /** Extra supply slots, packed before the food fills what is left. */
  moreSupplies?: { kind: SupplyKind; count: number }[];
}

export interface PlayerInput {
  /** Only the profile's `raidSupplies` packed: the other slots go to gear, or stay free for what the raid gives. */
  fewSupplies?: boolean;
  levels: PlayerLevels;
  /** Unlocked prayer keys ('rigour', 'augury'); unset: any the Prayer level allows. */
  prayers?: string[];
  /** Gear ids the player holds (bank, worn, inventory). */
  owned: number[];
  /** Consumables the player holds; unset: assumed (named in `warnings`). */
  supplies?: OwnedSupply[];
  /** An id's family key: two ids with one key are the same piece (cosmetic kits, (f)/(i) upgrades). */
  familyOf?: (id: number) => number | string;
  constraints?: LoadoutConstraints;
  /** The player's own picks, never changed: worn pieces by slot, and items that keep an inventory slot. */
  keep?: { worn?: Partial<Record<Slot, number>>; packed?: number[] };
  /** The fight's settings (ToA raid level). */
  mode?: { raidLevel?: number; variant?: string; spot?: string; team?: number; role?: string };
  /** An item's price in gp, null when it has none. Unset: prices unknown, so nothing is held back in the Wilderness. */
  priceOf?: (id: number) => number | null;
  /** In the Wilderness: bring the best whatever a death costs. */
  anyRisk?: boolean;
  /** Leave the cannon in the bank. */
  noCannon?: boolean;
  /**
   * Never train Defence: controlled and defensive melee, longrange and defensive autocast are left out
   * of every stance (default on at Defence 1, off otherwise, in lib/tripLoadout).
   */
  avoidDefenceXp?: boolean;
  /** Fighting it on a Slayer task: a Slayer helm's boost counts. */
  onTask?: boolean;
}

// ── The answer ───────────────────────────────────────────────────────────────────────────────

export interface InvSlot {
  /** The game id when the player holds it (supplies not held are named, without an id). */
  id: number | null;
  name: string;
  kind: 'switch' | 'spec' | 'supply' | 'pouch' | 'reserved';
}

export interface Why {
  pick: string;
  why: string;
}

export interface LoadoutPhase {
  key: string;
  name: string;
  /** The kit used: 'magic', 'ranged', 'melee' or 'cast:<spell>'; null: nothing carried can do it. */
  kit: string | null;
  /** The job used ('main' is the worn kit). */
  job?: string | null;
  /** The weapon and attack style used, worked out from the assembled gear ("Scythe of vitur", crush, "Jab"). */
  stance?: { weapon: string; type: AttackType; name: string } | null;
  /** Why it isn't the reference job ("no Scythe of vitur, so your ranged setup is faster here"). */
  why?: string;
  dps: number;
  seconds: number;
  timeShare: number;
  /** Monsters each attack hits here, when more than one. */
  pile?: number;
}

/** A job as filled for this player. */
export interface LoadoutJob {
  key: string;
  label: string;
  style: Style;
  /** The weapon (or piece) picked; null: nothing owned does it. */
  pick: { id: number; name: string } | null;
  /** The worn kit does it already: nothing packed for it. */
  byWorn?: boolean;
  /** Armour packed with it. */
  pieces: { id: number; name: string }[];
  /** The reference pick when the player's is a lesser one. */
  stepDown?: string;
  /** A better owned pick it can't use ("Scythe of vitur needs 80 Attack"). */
  blocked?: string;
}

export interface Unmet {
  code: 'style' | 'immune' | 'antifire' | 'antivenom' | 'spell' | 'spellbook' | 'nothing' | 'budget' | 'constraint';
  message: string;
}

export interface Loadout {
  profile: string;
  preset: Preset;
  /** The style worn between switches. */
  wornStyle: Style | null;
  worn: Partial<Record<Slot, number>>;
  switches: { id: number; name: string; slot: Slot; kit: string; job?: string }[];
  specs: { id: number; name: string; stepDown?: string }[];
  inventory: (InvSlot | null)[];
  runePouch: { rune: string; perCast: number }[] | null;
  /** Spells cast beside the fighting ones (a thrall, Vengeance, Blood Barrage). */
  casts?: string[];
  /** The spells the carried staves autocast ("Fire Surge"). */
  spells: string[];
  spellbook: 'standard' | 'ancient' | 'arceuus' | 'lunar';
  /** The place it is set up for, and whether a cannon comes along (null: none owned, or none allowed there). */
  spot?: Spot | null;
  cannon?: boolean | null;
  /** Wilderness gear kept cheap past what a death leaves you; null: not in the Wilderness, or no prices. */
  lowRisk?: boolean | null;
  /** A second ammo held in a worn Dizana's quiver. */
  quiverAmmo: number | null;
  phases: LoadoutPhase[];
  /** Seconds per kill (or per raid's bosses), downtime included. */
  expectedTime: number;
  /** From the inventory's healing and the profile's rough incoming damage. */
  killsPerTrip: number | null;
  /** Seconds a kill costs with specials, spells and banking counted: what setups are compared by. Null for a raid. */
  perKill?: number | null;
  why: Why[];
  /** The reference jobs as filled (the worn kit first). */
  jobs?: LoadoutJob[];
  /** Plain card lines: jobs dropped, spec step-downs, a main style changed and why. */
  notes?: string[];
  /** Hard rules this loadout breaks: never dropped silently. */
  requirementsUnmet: Unmet[];
  warnings: string[];
}
