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

/** What a tile allows. Every field off = no rule. */
export interface GearRules {
  /** Every gear item untradeable; supplies are exempt. */
  untradeable?: boolean;
  /** Nothing eaten. */
  noFood?: boolean;
  /** Nothing drunk. */
  noPotions?: boolean;
  /** No item a raid hands out inside it (ToA's supplies, CoX's potions and fish). */
  noRaidSupplies?: boolean;
  /** The gear's GE value at most this many gp. */
  maxGp?: number | null;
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
}

export interface GearLookup {
  /** GE price of an item, or undefined when it has none (untradeable). */
  price(id: number): number | undefined;
  name(id: number): string | undefined;
}

export interface GearVerdict {
  ok: boolean;
  /** Plain reasons, one per broken rule ("you ate a Shark, and food isn't allowed"). */
  why: string[];
  /** The gear's GE value (untradeables 0). */
  gp: number;
}

export function hasGearRules(r: GearRules | null | undefined): r is GearRules {
  return !!r && !!(r.untradeable || r.noFood || r.noPotions || r.noRaidSupplies || (r.maxGp != null && r.maxGp > 0));
}

/** Keep only known fields; null when no rule is on. */
export function normalizeGearRules(raw: unknown): GearRules | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: GearRules = {};
  if (r.untradeable === true) out.untradeable = true;
  if (r.noFood === true) out.noFood = true;
  if (r.noPotions === true) out.noPotions = true;
  if (r.noRaidSupplies === true) out.noRaidSupplies = true;
  const cap = Number(r.maxGp);
  if (Number.isFinite(cap) && cap > 0) out.maxGp = Math.floor(cap);
  return hasGearRules(out) ? out : null;
}

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0).slice(0, 200) : []);

/** The `enc` of a posted fact, cleaned; null when absent or not an encounter. */
export function parseEncounter(raw: unknown): Encounter | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.g)) return null;
  return { g: ids(r.g), s: ids(r.s), e: ids(r.e), d: ids(r.d) };
}

// The items raids hand out inside them. ToA's supply chest; CoX's brewed potions and cooked fish and
// bats. Matched by name: the variants (doses, (+)/(-), (1)–(4)) are many and all named alike.
const RAID_SUPPLY_NAMES = /^(honey locust|nectar|tears of elidinis|ambrosia|silk dressing|blessed crystal scarab|liquid adrenaline|smelling salts|xeric's aid|revitalisation|prayer enhance|overload|elder|twisted|kodai|(pysk|suphi|leckish|brawk|mycil|roqed|kyren) fish|(guanic|prael|giral|phluxia|kryket|murng|psykk) bat)\b/i;

export function isRaidSupply(name: string | undefined): boolean {
  if (!name) return false;
  return RAID_SUPPLY_NAMES.test(name.trim()) && !/\b(bow|staff|wand|sceptre|robe|hat|top|bottom)\b/i.test(name);
}

const an = (name: string) => (name.startsWith('#') ? `item ${name}` : /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`);

/** The gear's GE value: untradeables count nothing. */
export function gearValue(enc: Encounter, look: GearLookup): number {
  let gp = 0;
  for (const id of new Set(enc.g)) gp += look.price(id) ?? 0;
  return gp;
}

/** Judge one encounter. `enc` null (an older plugin) fails a tile with rules, and says how to fix it. */
export function judgeGear(rules: GearRules | null | undefined, enc: Encounter | null, look: GearLookup, fmtGp: (n: number) => string): GearVerdict {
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
  if (rules.noRaidSupplies) {
    const used = [...enc.g, ...(enc.s ?? []), ...(enc.e ?? []), ...(enc.d ?? [])].find((id) => isRaidSupply(look.name(id)));
    if (used != null) why.push(`you had ${an(nm(used))} (raid supplies aren't allowed)`);
  }
  if (rules.maxGp != null && rules.maxGp > 0 && gp > rules.maxGp) why.push(`your gear was worth ${fmtGp(gp)}, over the ${fmtGp(rules.maxGp)} cap`);
  return { ok: why.length === 0, why, gp };
}

/** The rules as a short phrase for a tile ("untradeable gear, no food"), or ''. */
export function gearRulesSentence(r: GearRules | null | undefined, fmtGp: (n: number) => string): string {
  if (!hasGearRules(r)) return '';
  const parts: string[] = [];
  if (r.untradeable) parts.push('untradeable gear only');
  if (r.noFood) parts.push('no food');
  if (r.noPotions) parts.push('no potions');
  if (r.noRaidSupplies) parts.push('no raid supplies');
  if (r.maxGp) parts.push(`gear under ${fmtGp(r.maxGp)}`);
  return parts.join(', ');
}
