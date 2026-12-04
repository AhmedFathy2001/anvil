/**
 * Gear rules on a tile (lib/tileConditions `gear`) judged against one encounter as the plugin saw it.
 *
 * An encounter is one fight: a boss from the player's first hit to the kill, a raid or minigame from
 * entry to completion. The plugin sends every item id that was worn or held at any point in it, split
 * into gear and supplies (food, potions, anything stackable: runes, ammo, tabs), and every item eaten
 * or drunk. Pure: prices and names come in, so tests need no database.
 *
 * Eating and drinking are judged by the clicks, never by hitpoints going up: regeneration and
 * lifesteal heal too, and would fail runs that never touched food. A healing weapon is a gear rule.
 */

import type { ItemWorth } from '@/lib/gearWorth';
import { isSpellFamily, judgeSpells, spellRulesWords } from '@/lib/spellRules';

/** What a tile allows. Every field off = no rule. */
export interface GearRules {
  /** Every gear item untradeable; supplies are exempt. */
  untradeable?: boolean;
  /** Nothing eaten. */
  noFood?: boolean;
  /** Nothing drunk. */
  noPotions?: boolean;
  /** Nothing that heals: no bite, and no healing sip (brews, nectar, ambrosia, Guthix rest…). */
  noHealing?: boolean;
  /** At most this many bites (every click to eat is one, repeats included). */
  maxFood?: number | null;
  /** At most this many potion doses drunk (every sip is one, brews included). */
  maxPotionDoses?: number | null;
  /** At most this many heals: bites plus healing sips (brews, nectar…). */
  maxHealing?: number | null;
  /** CoX: scaled at least this many above the players inside (1 scaled to 100 = 99). */
  minExtraScale?: number | null;
  /** The team's gear for one run (every member's report added up), gp. Judged once all have reported. */
  maxTeamGp?: number | null;
  /** No item a raid hands out inside it (ToA's supplies, CoX's potions and fish). */
  noRaidSupplies?: boolean;
  /** The gear's GE value at most this many gp. */
  maxGp?: number | null;
  /**
   * Fight rules, judged from the same encounter. Team size at a boss: the players seen fighting what
   * you fought (you included). Best effort: a late joiner can be missed, a tagger counted.
   */
  team?: { op: 'eq' | 'gte' | 'lte'; n: number } | null;
  /** Raid rooms (ROOMS keys): ones the raid must have, and ones it must not. */
  rooms?: { need?: string[]; avoid?: string[] } | null;
  /** A run whose rooms couldn't all be confirmed (a CoX scout with unknown rooms) counts anyway. */
  unsure?: boolean;
  /** Spell families not allowed (lib/spellRules SPELL_FAMILIES keys). Best effort: clicks and autocast. */
  noSpells?: string[] | null;
  /** A fight whose autocast spell Anvil doesn't know counts anyway for a family rule. */
  spellsUnsure?: boolean;
  /** No special attack used. */
  noSpec?: boolean;
  /** The fight lasted at least this many seconds (first hit to the kill, or to your death). */
  survive?: number | null;
  /**
   * Items not allowed, by item id: gear, potions, food, teleports, anything (lib/bannedGear picks a
   * whole family: potion doses, recolours, imbued and plain). Worn, carried, eaten or drunk at any
   * point in the fight fails it. Judged on the plugin's ids (GearLookup.base). Stored as `banned`
   * since it began as banned gear.
   */
  banned?: number[] | null;
}

/** The most item ids one tile can ban. */
export const MAX_BANNED_ITEMS = 200;

/**
 * Rooms a raid tile can ask for. CoX from RuneLite's own Chambers of Xeric scouting (exact, when that
 * plugin is on); TFA's choice bosses from the NPCs the player hit (one of each level's pair is fought).
 */
export const ROOMS: { key: string; raid: 'cox' | 'tfa'; label: string; match: string; npc?: string; level?: number }[] = [
  // CoX: RuneLite's room name, and the NPC that proves the room when the scout missed it (puzzles have none).
  ...([
    ['Tekton', 'tekton'], ['Muttadiles', 'muttadile'], ['Guardians', 'guardian'], ['Vespula', 'vespula'], ['Shamans', 'lizardman shaman'],
    ['Vasa', 'vasa nistirio'], ['Vanguards', 'vanguard'], ['Mystics', 'skeletal mystic'], ['Ice Demon', 'ice demon'], ['Crabs'], ['Tightrope'], ['Thieving'],
  ] as [string, string?][]).map(([n, npc]) => ({ key: `cox:${n.toLowerCase()}`, raid: 'cox' as const, label: n, match: n.toLowerCase(), ...(npc ? { npc } : {}) })),
  { key: 'tfa:ezekiel', raid: 'tfa', label: 'Ezekiel', match: 'ezekiel', level: 2 },
  { key: 'tfa:bork', raid: 'tfa', label: 'Bork and the Smorks', match: 'bork', level: 2 },
  { key: 'tfa:moia', raid: 'tfa', label: 'Moia', match: 'moia', level: 3 },
  { key: 'tfa:dreadnoth', raid: 'tfa', label: 'Dreadnoth the Jellied', match: 'dreadnoth', level: 3 },
  { key: 'tfa:dagonhai', raid: 'tfa', label: "The Dagon'hai", match: "dagon'hai", level: 4 },
  { key: 'tfa:xarth', raid: 'tfa', label: 'Xarth', match: 'xarth', level: 4 },
];
const ROOM = new Map(ROOMS.map((r) => [r.key, r]));

/** Why a room rule can't be met (both bosses of one TFA level asked for), or null. */
export function roomsError(rooms: GearRules['rooms']): string | null {
  const need = (rooms?.need ?? []).map((k) => ROOM.get(k)).filter((r) => r?.level != null);
  for (const a of need) for (const b of need) if (a !== b && a!.level === b!.level) return `${a!.label} and ${b!.label} are the same level's choice: a raid has one or the other.`;
  const both = (rooms?.need ?? []).find((k) => (rooms?.avoid ?? []).includes(k));
  return both ? `${ROOM.get(both)?.label ?? both} can't be both needed and avoided.` : null;
}

/** One encounter as the plugin reports it (the `enc` of a kill, raid or timed fact). */
export interface Encounter {
  /** Gear: worn or held, not a supply. */
  g: number[];
  /** Supplies held: food, potions, stackables. */
  s?: number[];
  /** Eaten. */
  e?: number[];
  /** Drunk. */
  d?: number[];
  /** NPC names the player hit. */
  n?: string[];
  /** Players fighting what they fought, themselves included. */
  p?: number;
  /** CoX: the raid's rooms as RuneLite scouted them. */
  r?: string[];
  /** Spells cast, in order: a clicked spell's name, or "autocast N" (varbit 276, lib/spellRules). */
  c?: string[];
  /** Special attacks used. */
  sa?: number;
  /** Fight length in seconds: first hit to the kill, or to the player's death. */
  t?: number;
}

/** Item names to say banned items by, when the caller has them (lib/bannedGear, the editor's picks). */
export type ItemNameOf = (id: number) => string | undefined;

export interface GearLookup {
  /**
   * GE price of an item, or undefined when it has none (untradeable). The `untradeable` rule reads
   * this and only this: a kitted or charged copy the game won't let you trade is untradeable here
   * too, whatever its base item costs.
   */
  price(id: number): number | undefined;
  name(id: number): string | undefined;
  /**
   * What the item counts for in the gear's value (lib/gearWorth): its price, or for an untradeable
   * copy of a tradeable item, that item plus its kit. Absent = the price, untradeables 0.
   */
  worth?(id: number): ItemWorth;
  /**
   * The id the plugin reports an item under (RuneLite's item variations: imbued, recoloured and
   * charged forms share one), lib/bannedGear pluginItemId. Absent = the id itself.
   */
  base?(id: number): number;
}

export interface GearVerdict {
  ok: boolean;
  /** Plain reasons, one per broken rule ("you ate a Shark, and food isn't allowed"). */
  why: string[];
  /** The gear's GE value (gearValue). */
  gp: number;
}

export function hasGearRules(r: GearRules | null | undefined): r is GearRules {
  return !!r && !!(r.untradeable || r.noFood || r.noPotions || r.noHealing || r.noRaidSupplies || r.maxFood || r.maxPotionDoses || r.maxHealing || (r.maxGp != null && r.maxGp > 0) || (r.maxTeamGp != null && r.maxTeamGp > 0) || (r.minExtraScale != null && r.minExtraScale > 0) || r.team || r.rooms?.need?.length || r.rooms?.avoid?.length || r.noSpells?.length || r.noSpec || (r.survive != null && r.survive > 0) || !!r.banned?.length);
}

/** The highest supply limit a tile can set (bites, doses or heals in one fight). */
export const MAX_SUPPLY_LIMIT = 1000;

/** Keep only known fields; null when no rule is on. */
export function normalizeGearRules(raw: unknown): GearRules | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: GearRules = {};
  if (r.untradeable === true) out.untradeable = true;
  if (r.noFood === true) out.noFood = true;
  if (r.noPotions === true) out.noPotions = true;
  if (r.noHealing === true) out.noHealing = true;
  for (const k of ['maxFood', 'maxPotionDoses', 'maxHealing'] as const) {
    const n = Number(r[k]);
    if (r[k] != null && Number.isInteger(n) && n >= 1 && n <= MAX_SUPPLY_LIMIT) out[k] = n;
  }
  const teamCap = Number(r.maxTeamGp);
  if (Number.isFinite(teamCap) && teamCap > 0) out.maxTeamGp = Math.floor(teamCap);
  const extra = Number(r.minExtraScale);
  if (Number.isInteger(extra) && extra > 0 && extra <= 99) out.minExtraScale = extra;
  if (r.noRaidSupplies === true) out.noRaidSupplies = true;
  const cap = Number(r.maxGp);
  if (Number.isFinite(cap) && cap > 0) out.maxGp = Math.floor(cap);
  const t = r.team as Record<string, unknown> | null | undefined;
  if (t && (t.op === 'eq' || t.op === 'gte' || t.op === 'lte') && Number.isInteger(t.n) && (t.n as number) >= 1 && (t.n as number) <= 100) out.team = { op: t.op, n: t.n as number };
  const rm = r.rooms as Record<string, unknown> | null | undefined;
  const keys = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === 'string' && ROOM.has(k)))] : []);
  if (r.unsure === true) out.unsure = true;
  if (rm) {
    const need = keys(rm.need);
    const avoid = keys(rm.avoid);
    if (need.length || avoid.length) out.rooms = { ...(need.length ? { need } : {}), ...(avoid.length ? { avoid } : {}) };
  }
  if (Array.isArray(r.noSpells)) {
    const fams = [...new Set(r.noSpells.filter(isSpellFamily))];
    if (fams.length) out.noSpells = fams.includes('any') ? ['any'] : fams;
  }
  if (r.spellsUnsure === true) out.spellsUnsure = true;
  if (r.noSpec === true) out.noSpec = true;
  const survive = Number(r.survive);
  if (Number.isInteger(survive) && survive > 0 && survive <= 86_400) out.survive = survive;
  if (Array.isArray(r.banned)) {
    const banned = [...new Set(r.banned.filter((n): n is number => Number.isInteger(n) && n > 0))].slice(0, MAX_BANNED_ITEMS);
    if (banned.length) out.banned = banned;
  }
  return hasGearRules(out) ? out : null;
}

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0).slice(0, 500) : []);

/** The `enc` of a posted fact, cleaned; null when absent or not an encounter. */
export function parseEncounter(raw: unknown): Encounter | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.g)) return null;
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 60) : undefined);
  const p = Number.isInteger(r.p) && (r.p as number) >= 1 && (r.p as number) <= 500 ? (r.p as number) : undefined;
  const cast = Array.isArray(r.c) ? r.c.filter((x): x is string => typeof x === 'string' && x.length <= 48).slice(0, 300) : undefined;
  const sa = Number.isInteger(r.sa) && (r.sa as number) >= 0 && (r.sa as number) <= 10_000 ? (r.sa as number) : undefined;
  const t = Number.isInteger(r.t) && (r.t as number) >= 0 && (r.t as number) <= 86_400 ? (r.t as number) : undefined;
  return { g: ids(r.g), s: ids(r.s), e: ids(r.e), d: ids(r.d), ...(names(r.n) ? { n: names(r.n) } : {}), ...(p ? { p } : {}), ...(names(r.r) ? { r: names(r.r) } : {}), ...(cast ? { c: cast } : {}), ...(sa != null ? { sa } : {}), ...(t != null ? { t } : {}) };
}

// The items raids hand out inside them. ToA's supply chest; CoX's brewed potions and cooked fish and
// bats. Matched by name: the variants (doses, (+)/(-), (1)–(4)) are many and all named alike.
const RAID_SUPPLY_NAMES = /^(honey locust|nectar|tears of elidinis|ambrosia|silk dressing|blessed crystal scarab|liquid adrenaline|smelling salts|xeric's aid|revitalisation|prayer enhance|overload|elder|twisted|kodai|(pysk|suphi|leckish|brawk|mycil|roqed|kyren) fish|(guanic|prael|giral|phluxia|kryket|murng|psykk) bat)\b/i;

// Drinks that heal: a sip of one counts as healing, like a bite.
/** The drinks that heal, by the start of their name (the plugin gets these to count heals live). */
export const HEALING_SIP_NAMES = ['saradomin brew', "xeric's aid", 'nectar', 'ambrosia', 'guthix rest', 'jug of wine', 'tears of elidinis', 'egniol potion'];
const HEALING_SIPS = new RegExp(`^(${HEALING_SIP_NAMES.join('|')})\\b`, 'i');

export function isHealingSip(name: string | undefined): boolean {
  return !!name && HEALING_SIPS.test(name.trim());
}

/**
 * Bites plus healing sips, and the other doses drunk, in one encounter (each click is one), and the
 * bites alone (`food`). heal + pots is every bite and sip: the "fewest supplies" count.
 */
export function supplyCounts(enc: Encounter, look: GearLookup): { heal: number; pots: number; food: number } {
  const d = enc.d ?? [];
  const sips = d.filter((id) => isHealingSip(look.name(id))).length;
  const food = (enc.e ?? []).length;
  return { heal: food + sips, pots: d.length - sips, food };
}

/**
 * A run's encounter cut to a depth (lib/runKinds): the first `bites` eaten and `sips` drunk, the
 * plugin's running counts at that delve / wave (its `se` / `sd`). Eaten and drunk are kept in the
 * order they happened, so the cut is what was used up to that depth; gear stays whole. A count of
 * -1 or none means the fight wasn't followed there: `unseen` names which, and that list is kept whole.
 */
export function encounterUpTo(enc: Encounter, bites: number | null | undefined, sips: number | null | undefined): { enc: Encounter; unseen: ('food' | 'drinks')[] } {
  const unseen: ('food' | 'drinks')[] = [];
  const cut = (list: number[] | undefined, n: number | null | undefined, what: 'food' | 'drinks') => {
    if (n == null || n < 0) {
      unseen.push(what);
      return list;
    }
    return (list ?? []).slice(0, n);
  };
  return { enc: { ...enc, e: cut(enc.e, bites, 'food'), d: cut(enc.d, sips, 'drinks') }, unseen };
}

export function isRaidSupply(name: string | undefined): boolean {
  if (!name) return false;
  return RAID_SUPPLY_NAMES.test(name.trim()) && !/\b(bow|staff|wand|sceptre|robe|hat|top|bottom)\b/i.test(name);
}

const an = (name: string) => (name.startsWith('#') ? `item ${name}` : /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`);

/**
 * The gear's GE value: each item's worth (an untradeable copy of a tradeable item counts as that
 * item and its kit, lib/gearWorth); an item that is untradeable through and through counts nothing.
 */
export function gearValue(enc: Encounter, look: GearLookup): number {
  let gp = 0;
  for (const id of new Set(enc.g)) gp += look.worth ? look.worth(id).gp : look.price(id) ?? 0;
  return gp;
}

/** Judge one encounter. `enc` null (an older plugin) fails a tile with rules, and says how to fix it. */
export function judgeGear(rules: GearRules | null | undefined, enc: Encounter | null, look: GearLookup, fmtGp: (n: number) => string, run?: { party?: number | null; scale?: number | null }): GearVerdict {
  if (!enc) {
    return hasGearRules(rules)
      ? { ok: false, why: ["your gear wasn't seen; update the Anvil plugin"], gp: 0 }
      : { ok: true, why: [], gp: 0 };
  }
  const gp = gearValue(enc, look);
  if (!hasGearRules(rules)) return { ok: true, why: [], gp };
  const why: string[] = [];
  // "a Shark"; an item with no known name is said by its id, with no article.
  const nm = (id: number) => look.name(id) ?? `#${id}`;
  if (rules.untradeable) {
    const traded = [...new Set(enc.g)].filter((id) => look.price(id) != null);
    if (traded.length) why.push(`you had ${an(nm(traded[0]))}${traded.length > 1 ? ` and ${traded.length - 1} more tradeable` : ''} (only untradeable gear is allowed)`);
  }
  if (rules.noFood && enc.e?.length) why.push(`you ate ${an(nm(enc.e[0]))} (no food is allowed)`);
  if (rules.noPotions && enc.d?.length) why.push(`you drank ${an(nm(enc.d[0]))} (no potions are allowed)`);
  if (rules.noHealing) {
    const sip = enc.d?.find((id) => isHealingSip(look.name(id)));
    if (enc.e?.length) why.push(`you ate ${an(nm(enc.e[0]))} (no healing is allowed)`);
    else if (sip != null) why.push(`you drank ${an(nm(sip))} (no healing is allowed)`);
  }
  // Amount limits: every bite and sip the plugin saw in the fight, repeats included.
  const bites = enc.e?.length ?? 0;
  const doses = enc.d?.length ?? 0;
  if (rules.maxFood && bites > rules.maxFood) why.push(`you ate ${bites} times, the limit is ${rules.maxFood}`);
  if (rules.maxPotionDoses && doses > rules.maxPotionDoses) why.push(`you drank ${doses} doses, the limit is ${rules.maxPotionDoses}`);
  if (rules.maxHealing) {
    const heals = bites + (enc.d ?? []).filter((id) => isHealingSip(look.name(id))).length;
    if (heals > rules.maxHealing) why.push(`you healed ${heals} times (bites and healing sips), the limit is ${rules.maxHealing}`);
  }
  if (rules.minExtraScale && run) {
    const extra = run.scale != null && run.party != null ? run.scale - run.party : null;
    if (extra == null) why.push("the raid's scale wasn't seen");
    else if (extra < rules.minExtraScale) why.push(`scaled ${run.party}+${Math.max(0, extra)}, needs ${rules.minExtraScale} or more above the party`);
  }
  if (rules.noRaidSupplies) {
    const used = [...enc.g, ...(enc.s ?? []), ...(enc.e ?? []), ...(enc.d ?? [])].find((id) => isRaidSupply(look.name(id)));
    if (used != null) why.push(`you had ${an(nm(used))} (raid supplies aren't allowed)`);
  }
  if (rules.maxGp != null && rules.maxGp > 0 && gp > rules.maxGp) why.push(`your gear was worth ${fmtGp(gp)}, over the ${fmtGp(rules.maxGp)} cap`);
  if (rules.team) {
    const t = rules.team;
    if (enc.p == null) why.push("the team size wasn't seen; update the Anvil plugin");
    else if (!(t.op === 'eq' ? enc.p === t.n : t.op === 'gte' ? enc.p >= t.n : enc.p <= t.n)) {
      why.push(`${enc.p} ${enc.p === 1 ? 'player' : 'players'} fought it, needs ${t.op === 'eq' ? 'exactly' : t.op === 'gte' ? 'at least' : 'at most'} ${t.n}`);
    }
  }
  if (rules.rooms) {
    const hit = (enc.n ?? []).map((n) => n.toLowerCase());
    const scout = enc.r?.map((n) => n.toLowerCase());
    // A CoX scout can leave rooms "unknown": then a room's absence isn't known, only its presence.
    const fullScout = !!scout && !scout.some((n) => n.includes('unknown'));
    const unsure: string[] = [];
    // true: it was there; false: it wasn't; null: can't tell.
    const had = (key: string): boolean | null => {
      const room = ROOM.get(key)!;
      if (room.raid === 'tfa') return hit.some((n) => n.includes(room.match));
      if (scout?.includes(room.match) || (room.npc && hit.some((n) => n.includes(room.npc!)))) return true;
      return fullScout ? false : null;
    };
    for (const k of rules.rooms.need ?? []) {
      const h = had(k);
      if (h === false) why.push(`the raid had no ${ROOM.get(k)!.label}${ROOM.get(k)!.raid === 'tfa' ? ' (or you never hit it)' : ''}`);
      else if (h === null) unsure.push(ROOM.get(k)!.label);
    }
    for (const k of rules.rooms.avoid ?? []) {
      const h = had(k);
      if (h === true) why.push(`the raid had ${ROOM.get(k)!.label}`);
      else if (h === null) unsure.push(ROOM.get(k)!.label);
    }
    if (unsure.length && !rules.unsure) {
      why.push(scout ? `the layout wasn't fully scouted, so ${unsure.join(', ')} couldn't be checked` : "the raid's rooms weren't seen; turn on RuneLite's Chambers of Xeric plugin");
    }
  }
  if (rules.banned?.length) {
    // A bite or a sip says more than carrying it, so those are named first.
    const said = (id: number) => doseless(nm(id));
    const drunk = bannedHit(rules.banned, enc.d ?? [], look);
    const eaten = drunk == null ? bannedHit(rules.banned, enc.e ?? [], look) : null;
    const had = drunk == null && eaten == null ? bannedHit(rules.banned, [...enc.g, ...(enc.s ?? [])], look) : null;
    if (drunk != null) why.push(`you drank ${said(drunk)} (it's banned on this tile)`);
    else if (eaten != null) why.push(`you ate ${said(eaten)} (it's banned on this tile)`);
    else if (had != null) why.push(`you had ${said(had)} (it's banned on this tile)`);
  }
  why.push(...judgeFight(rules, enc));
  return { ok: why.length === 0, why, gp };
}

/**
 * The first of `seen` (gear, supplies, bites or sips) that is banned, or null. Both sides go through
 * the plugin's id (GearLookup.base): the plugin reports a Slayer helmet (i) under the plain helmet's
 * id and a Stamina potion(3) under the (4), while bites and sips arrive unmapped.
 */
export function bannedHit(banned: readonly number[], seen: readonly number[], look: Pick<GearLookup, 'base'>): number | null {
  const base = (id: number) => look.base?.(id) ?? id;
  const set = new Set<number>();
  for (const id of banned) {
    set.add(id);
    set.add(base(id));
  }
  return seen.find((id) => set.has(id) || set.has(base(id))) ?? null;
}

/** An item's name without its dose or charge count: "Stamina potion(3)" is a Stamina potion. */
export function doseless(name: string): string {
  return name.replace(/(?<=\S)\(\d+\)$/, '');
}

/**
 * Banned items in words: "no Slayer helmet", "no Stamina potion or Black mask", "no banned items (5
 * kinds)". A family is said once, by its shortest name (Black slayer helmet (i) is a Slayer helmet),
 * doses dropped (Stamina potion(4) is a Stamina potion). Without names: "no banned items".
 */
export function bannedItemsWords(banned: readonly number[] | null | undefined, name?: ItemNameOf): string {
  if (!banned?.length) return '';
  const names = [...new Set(banned.map((id) => name?.(id)?.trim()).filter((n): n is string => !!n).map(doseless))];
  if (!names.length) return 'no banned items';
  const low = names.map((n) => n.toLowerCase());
  const roots = names.filter((n, i) => !low.some((m, j) => j !== i && m.length < low[i].length && low[i].includes(m)));
  if (roots.length > 2) return `no banned items (${roots.length} kinds)`;
  return `no ${roots.join(' or ')}`;
}

/** The old name, kept for callers. */
export const bannedGearWords = bannedItemsWords;

/** The rules as a short phrase for a tile ("untradeable gear, no food"), or ''. */
export function gearRulesSentence(r: GearRules | null | undefined, fmtGp: (n: number) => string, itemName?: ItemNameOf): string {
  if (!hasGearRules(r)) return '';
  const parts: string[] = [];
  if (r.untradeable) parts.push('untradeable gear only');
  if (r.noFood) parts.push('no food');
  if (r.noPotions) parts.push('no potions');
  if (r.noHealing) parts.push('no healing (food or brews)');
  if (r.maxFood) parts.push(`at most ${r.maxFood} ${r.maxFood === 1 ? 'bite' : 'bites'} of food`);
  if (r.maxPotionDoses) parts.push(`at most ${r.maxPotionDoses} potion ${r.maxPotionDoses === 1 ? 'dose' : 'doses'}`);
  if (r.maxHealing) parts.push(`at most ${r.maxHealing} ${r.maxHealing === 1 ? 'heal' : 'heals'} (bites and brew sips)`);
  if (r.minExtraScale) parts.push(`scaled ${r.minExtraScale}+ above the party`);
  if (r.maxTeamGp) parts.push(`team gear under ${fmtGp(r.maxTeamGp)}`);
  if (r.noRaidSupplies) parts.push('no raid supplies');
  if (r.maxGp) parts.push(`gear under ${fmtGp(r.maxGp)}`);
  if (r.team) parts.push(`${r.team.op === 'eq' ? 'exactly' : r.team.op === 'gte' ? 'at least' : 'at most'} ${r.team.n} fighting (best effort)`);
  if (r.rooms?.need?.length) parts.push(`with ${r.rooms.need.map((k) => ROOM.get(k)?.label ?? k).join(', ')}`);
  if (r.rooms?.avoid?.length) parts.push(`without ${r.rooms.avoid.map((k) => ROOM.get(k)?.label ?? k).join(', ')}`);
  if (r.noSpells?.length) parts.push(`${spellRulesWords(r.noSpells)} (best effort)`);
  if (r.noSpec) parts.push('no special attacks');
  if (r.survive) parts.push(`lasting ${clock(r.survive)} or more`);
  if (r.banned?.length) parts.push(bannedItemsWords(r.banned, itemName));
  return parts.join(', ');
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/**
 * Spell, special attack and fight-length rules (lib/spellRules). A plugin that reports any of the
 * fight's new fields (`c`, `sa`, `t`) reports them all, so one missing there means none happened;
 * none of them at all is an older plugin.
 */
function judgeFight(rules: GearRules, enc: Encounter): string[] {
  const why: string[] = [];
  const seen = enc.c != null || enc.sa != null || enc.t != null;
  if ((rules.noSpells?.length || rules.noSpec) && !seen) return ["your spells and special attacks weren't seen; update the Anvil plugin"];
  if (rules.noSpells?.length) {
    const v = judgeSpells(rules.noSpells, enc.c ?? []);
    why.push(...v.why);
    if (v.unsure.length && !rules.spellsUnsure) why.push(`you autocast a spell Anvil doesn't know yet, so the ${v.unsure.join(', ')} rule couldn't be checked`);
  }
  if (rules.noSpec && (enc.sa ?? 0) > 0) why.push('you used a special attack');
  if (rules.survive) {
    if (enc.t == null) why.push("the fight's length wasn't seen; update the Anvil plugin");
    else if (enc.t < rules.survive) why.push(`the fight lasted ${clock(enc.t)}, needs ${clock(rules.survive)} or more`);
  }
  return why;
}
