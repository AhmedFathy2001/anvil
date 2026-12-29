// The pre-trip check's tile rules: "your gear breaks this tile's rules", said at the bank before the
// trip. PURE: the tiles, prices and names come in, so the plugin view (pluginUi/tripView) and the tests
// share it.
//
// A gear-ruled tile (lib/tileConditions `gear`, lib/gearRules) is judged on the site from the fight
// the plugin saw. Here only what the bank snapshot can show is looked at, before any fight:
//
//   untradeable   tradeable gear worn or packed ("Tradeable gear: Twisted bow")
//   maxGp         the gear's GE value against the cap ("Over the 50m gear cap: 82m")
//   maxTeamGp     only when the player's own gear is over the team's whole cap
//   noFood        food packed ("Food in inventory: 4 Shark")
//   noPotions     potions packed
//   noHealing     food or a healing drink (brews and the like) packed
//   noRaidSupplies  a raid's own supplies carried in
//   banned        a banned item worn or packed ("Banned on this tile: Twisted bow")
//
// Carrying food on a no-food tile breaks nothing until a bite: those lines say what the run would
// refuse, so the player can bank it. Team size, the raid's rooms and scale, deaths, what is eaten and
// a team's gear total are only known during the run: named under `later`, never judged here. Nothing
// here runs during a fight, and nothing reads the fight: it is a bank-only, pre-trip note.

import { bannedHit, gearRulesSentence, hasGearRules, isHealingSip, isRaidSupply, type GearRules } from './gearRules';

/** A tracked tile from the plugin config (lib/pluginConfigEnrolled), the fields read here. */
export interface ConfigTile {
  tileId: number;
  label: string;
  compete?: string | null;
  conditions?: { gear?: GearRules | null; raids?: { raid: string }[] } | null;
  requiredAmount?: number | null;
  currentAmount?: number | null;
  completed?: boolean;
  /** Kill tiles: the NPCs (or KC names) counted. */
  targetNpcs?: string[] | null;
  /** Timed tiles: the activity timed. */
  activity?: string | null;
  /** Raid tiles: the lower-cased clear-line names. */
  keys?: string[] | null;
  /** Another board's tile (lib/pluginBoardTiles): its name. */
  board?: { name?: string | null; practice?: boolean | null } | null;
}

export interface TrackedLists {
  trackedKills?: ConfigTile[] | null;
  trackedTimed?: ConfigTile[] | null;
  trackedRaids?: ConfigTile[] | null;
  completedTiles?: { tileId: number }[] | null;
}

/** An open tile with gear rules, and the names of what it is for. */
export interface RuledTile {
  tileId: number;
  /** The tile's own label, without another board's " · <board>" suffix. */
  label: string;
  /** Another board's name, when it isn't the player's active one. */
  board: string | null;
  rules: GearRules;
  /** Normalised names (lib `norm`): NPCs, the timed activity, raid clear names. */
  names: string[];
  /** Raid ids ('toa', 'tob', 'cox', 'tfa') a raid tile takes. */
  raids: string[];
}

/** "The Royal Titans" → "royal titans", "Tombs of Amascut: Expert Mode" → "tombs of amascut expert mode". */
export const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, ' ')
    .trim()
    .replace(/^the /, '');

/** Every open gear-ruled tile in a config: competitive ones are always open; others until done. */
export function ruledTiles(cfg: TrackedLists): RuledTile[] {
  const done = new Set((cfg.completedTiles ?? []).map((t) => t.tileId));
  const out = new Map<number, RuledTile>();
  const lists: ConfigTile[][] = [cfg.trackedKills ?? [], cfg.trackedTimed ?? [], cfg.trackedRaids ?? []];
  for (const list of lists) {
    for (const t of list) {
      const rules = t.conditions?.gear;
      if (!hasGearRules(rules) || out.has(t.tileId)) continue;
      if (!t.compete) {
        if (t.completed || done.has(t.tileId)) continue;
        if (t.requiredAmount != null && t.currentAmount != null && t.requiredAmount > 0 && t.currentAmount >= t.requiredAmount) continue;
      }
      const board = t.board?.name?.trim() || null;
      const label = board && t.label.endsWith(` · ${board}`) ? t.label.slice(0, -(board.length + 3)) : t.label;
      const names = [...(t.targetNpcs ?? []), ...(t.activity ? [t.activity] : []), ...(t.keys ?? [])].map(norm).filter(Boolean);
      const raids = [...new Set((t.conditions?.raids ?? []).map((r) => r.raid))];
      out.set(t.tileId, { tileId: t.tileId, label, board, rules, names, raids });
    }
  }
  return [...out.values()];
}

/** The trip being geared for, as lib/tripContent has it. */
export interface TripFor {
  key: string;
  name: string;
  targets: string[];
}

/** Raid trips by their raid id (lib/tileConditions RaidPick.raid). */
const RAID_TRIPS = new Set(['toa', 'tob', 'cox']);

/**
 * The tiles this trip is for: a raid tile on its raid; a kill or timed tile naming the trip or one of
 * its monsters ("Tombs of Amascut: Expert Mode" is a ToA trip, "Barrows Chests" a Barrows one).
 */
export function tilesForTrip(trip: TripFor, tiles: readonly RuledTile[]): RuledTile[] {
  const mine = [trip.name, ...trip.targets.map((t) => t.split('#')[0].split('@')[0])].map(norm).filter(Boolean);
  const hits = (n: string) => mine.some((m) => n === m || n.startsWith(`${m} `));
  return tiles.filter((t) => (RAID_TRIPS.has(trip.key) && t.raids.includes(trip.key)) || t.names.some(hits));
}

export interface HeldItem {
  id: number;
  q?: number;
}

export interface HeldLookup {
  /** GE price, or undefined when it has none (untradeable). */
  price(id: number): number | undefined;
  name(id: number): string | undefined;
  /** A tile's own prices (lib/gearPrices), over the market's: what an item counts for there, or undefined. */
  custom?(tileId: number, id: number): number | undefined;
  /** Worn in an equipment slot (a charged amulet "(4)" is gear, not a potion). */
  slotted?(id: number): boolean;
  /** The id the plugin reports an item under (lib/bannedGear pluginItemId), for banned gear. Absent = the id itself. */
  base?(id: number): number;
}

export type HeldKind = 'food' | 'potion' | 'supply' | 'gear';

const FOOD_RE = /^(blighted )?(shark|manta ray|anglerfish|dark crab|monkfish|karambwan|cooked karambwan|sea turtle|tuna potato|potato with cheese|lobster|swordfish|bass|tuna|salmon|trout|pike|cooked [a-z ]+|curry|.* pie|half an? .* pie|.*pizza|.*cake|purple sweets|.* stew|chocolate bomb|crystal paddlefish|paddlefish|corrupted paddlefish)$/i;
const POTION_RE = /\(\d\)$/;
const RUNE_RE = /^(air|water|earth|fire|mind|body|death|nature|chaos|law|cosmic|blood|soul|astral|wrath|sunfire|aether|mist|dust|mud|smoke|steam|lava) rune$/i;
const STACK_RE = /teleport$|^teleport to |tablet$|\bdarts?$|\barrows?$|\bbolts?( \(e\))?$|\bknife$|\bjavelin$|\bthrownaxe$|chinchompa$|^cannonball$|\bcoins$/i;

/**
 * What an item is, as the plugin sorts a fight's items: food, a potion (anything drunk, by its dose),
 * a stackable supply, else gear. By name and stack size: the site has no item definitions.
 */
export function heldKind(item: HeldItem, look: HeldLookup): HeldKind {
  const n = (look.name(item.id) ?? '').trim();
  if (n && FOOD_RE.test(n)) return 'food';
  if (n && (isHealingSip(n) || (POTION_RE.test(n) && !look.slotted?.(item.id)))) return 'potion';
  if ((item.q ?? 1) > 1 || (n && (RUNE_RE.test(n) || STACK_RE.test(n)))) return 'supply';
  return 'gear';
}

export interface TileRuleVerdict {
  tileId: number;
  label: string;
  board: string | null;
  ok: boolean;
  /** One short line per broken rule: "Over the 50m gear cap: 82m". */
  broken: string[];
  /** What the run itself decides ("team size", "raid rooms"): checked during the run, never here. */
  later: string[];
  /** The tile's rules in words: "untradeable gear only, no food". */
  rules: string;
}

export interface TripRules {
  tiles: TileRuleVerdict[];
  /** The worn and packed gear's GE value (untradeables count nothing). */
  gp: number;
  /** How exact this is: the price source, and that food and potions are read by name. */
  notes: string[];
}

/** "4 Shark, 2 Karambwan" (+N more kinds): what is held of some kind, most first. */
function counted(items: readonly HeldItem[], look: HeldLookup, max = 2): string {
  const by = new Map<string, number>();
  for (const it of items) {
    const n = (look.name(it.id) ?? `item ${it.id}`).replace(/\(\d\)$/, '').trim();
    by.set(n, (by.get(n) ?? 0) + (it.q ?? 1));
  }
  const all = [...by.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const words = all.slice(0, max).map(([n, q]) => `${q} ${n}`);
  return all.length > max ? `${words.join(', ')} and ${all.length - max} more` : words.join(', ');
}

/** The worn and packed gear's GE value: gear only (not supplies), each id once, untradeables 0. */
export function heldGearValue(worn: readonly HeldItem[], inventory: readonly HeldItem[], look: HeldLookup, tileId?: number): number {
  const ids = new Set([...worn, ...inventory].filter((i) => heldKind(i, look) === 'gear').map((i) => i.id));
  let gp = 0;
  for (const id of ids) gp += (tileId != null ? look.custom?.(tileId, id) : undefined) ?? look.price(id) ?? 0;
  return gp;
}

/** One tile's rules against what is worn and packed now. */
export function judgeHeld(tile: RuledTile, worn: readonly HeldItem[], inventory: readonly HeldItem[], look: HeldLookup, fmtGp: (n: number) => string): TileRuleVerdict {
  const r = tile.rules;
  const all = [...worn, ...inventory];
  const kinds = all.map((i) => ({ i, k: heldKind(i, look) }));
  const gear = kinds.filter((x) => x.k === 'gear').map((x) => x.i);
  const food = kinds.filter((x) => x.k === 'food').map((x) => x.i);
  const pots = kinds.filter((x) => x.k === 'potion').map((x) => x.i);
  const gp = heldGearValue(worn, inventory, look, tile.tileId);
  const broken: string[] = [];
  const later: string[] = [];
  const nm = (id: number) => look.name(id) ?? `item ${id}`;
  if (r.untradeable) {
    const traded = [...new Set(gear.map((i) => i.id))].filter((id) => look.price(id) != null);
    if (traded.length) broken.push(`Tradeable gear: ${nm(traded[0])}${traded.length > 1 ? ` and ${traded.length - 1} more` : ''}`);
  }
  if (r.maxGp != null && r.maxGp > 0 && gp > r.maxGp) broken.push(`Over the ${fmtGp(r.maxGp)} gear cap: ${fmtGp(gp)}`);
  if (r.maxTeamGp != null && r.maxTeamGp > 0) {
    if (gp > r.maxTeamGp) broken.push(`Over the team's ${fmtGp(r.maxTeamGp)} gear cap on your own: ${fmtGp(gp)}`);
    else later.push("the team's gear total");
  }
  if (r.noFood && food.length) broken.push(`Food in inventory: ${counted(food, look)}`);
  if (r.noPotions && pots.length) broken.push(`Potions in inventory: ${counted(pots, look)}`);
  if (r.noHealing) {
    // Food already said under no-food, and drinks under no-potions: only what wasn't said yet.
    const heal = [...(r.noFood ? [] : food), ...(r.noPotions ? [] : pots.filter((i) => isHealingSip(look.name(i.id))))];
    if (heal.length) broken.push(`Healing in inventory: ${counted(heal, look)}`);
  }
  if (r.noRaidSupplies) {
    const raid = all.find((i) => isRaidSupply(look.name(i.id)));
    if (raid) broken.push(`Raid supplies carried: ${nm(raid.id)}`);
  }
  if (r.banned?.length) {
    // Any item can be banned (gear, potions, food, teleports): worn and packed alike, said without its dose.
    const hit = bannedHit(r.banned, all.map((i) => i.id), look);
    if (hit != null) broken.push(`Banned on this tile: ${nm(hit).replace(/(?<=\S)\(\d+\)$/, '')}`);
  }
  if (r.maxFood || r.maxPotionDoses || r.maxHealing) later.push('what is eaten and drunk');
  if (r.noSpells?.length) later.push('spells cast');
  if (r.noSpec) later.push('special attacks');
  if (r.survive) later.push('how long the fight lasts');
  if (r.team) later.push('team size');
  if (r.rooms?.need?.length || r.rooms?.avoid?.length) later.push('raid rooms');
  if (r.minExtraScale) later.push('raid scale');
  return { tileId: tile.tileId, label: tile.label, board: tile.board, ok: broken.length === 0, broken, later, rules: gearRulesSentence(r, fmtGp) };
}

/**
 * The trip's gear-ruled tiles judged against what is worn and packed, or null when no open tile with
 * gear rules is for this trip.
 */
export function tripRules(trip: TripFor, tiles: readonly RuledTile[], worn: readonly HeldItem[], inventory: readonly HeldItem[], look: HeldLookup, fmtGp: (n: number) => string): TripRules | null {
  const mine = tilesForTrip(trip, tiles);
  if (!mine.length) return null;
  const verdicts = mine.map((t) => judgeHeld(t, worn, inventory, look, fmtGp));
  const notes: string[] = [];
  if (mine.some((t) => t.rules.maxGp || t.rules.maxTeamGp || t.rules.untradeable)) notes.push('Gear value is from GE prices now, untradeables count nothing unless the clan priced them; the run is judged on the prices that day.');
  if (mine.some((t) => t.rules.noFood || t.rules.noPotions || t.rules.noHealing)) notes.push('Food and potions are read by name. Carrying them is fine until one is eaten or drunk in the run.');
  return { tiles: verdicts, gp: heldGearValue(worn, inventory, look), notes };
}

/** A tile's name for a line: "Vorkath under 50m" or "Vorkath under 50m (Summer bingo)". */
export const tileName = (v: Pick<TileRuleVerdict, 'label' | 'board'>): string => (v.board ? `${v.label} (${v.board})` : v.label);

/**
 * The overlay's answer with the broken tile rules first: one line per tile that breaks, so the player
 * banks the cause before leaving. A setup that is otherwise ready reads "<trip>: breaks tile rules".
 * The overlay comes down in the fight area (the caller's `fight`), as the check's own lines do.
 */
export function withRuleWarn<W extends { ok: boolean; title: string; lines: string[] }>(warn: W | null, rules: TripRules | null, short: string, max = 4): W | { ok: boolean; title: string; lines: string[] } | null {
  const bad = (rules?.tiles ?? []).filter((t) => !t.ok);
  if (!bad.length) return warn;
  const ruleLines = bad.slice(0, 2).map((t) => `${t.label}: ${t.broken[0]}${t.broken.length > 1 ? ` (+${t.broken.length - 1})` : ''}`);
  if (bad.length > 2) ruleLines[1] = `${bad.length - 1} more tiles' rules broken`;
  if (!warn) return { ok: false, title: `${short}: breaks tile rules`, lines: ruleLines };
  const lines = [...ruleLines, ...warn.lines].slice(0, max);
  return { ...warn, ok: false, title: warn.ok ? `${short}: breaks tile rules` : warn.title, lines };
}
