// Territory war's starter board (lib/gameModes/territory): one competitive tile per region, in the
// map's region order, each fought on content found in or near that region. Pure: the create form
// sends these rows to POST /api/events/:id/tiles/import as `{ rows }`.
//
// Every row uses tracking that already works without the host touching it:
//   - "most" rows are hiscores boss KC tiles (statType 'boss'): each player's gain since the start,
//     summed per team (lib/competeMore), so they count with or without the plugin.
//   - "fastest" rows are timed tiles: the plugin reads the game's own kill timer.
// Points are 0: in territory war the regions pay (points an hour), not the tiles themselves.

import type { TileCsvRow } from '@/lib/csvTiles';
import { REGION_KEYS, type RegionKey, regionName } from '@/lib/gameModes/territoryMap';

/**
 * What the starter board's regions earn an hour when they differ from the board's base (1): the
 * raid regions (Chambers of Xeric in Kourend, Theatre of Blood in Morytania, Tombs of Amascut in the
 * desert) are worth 2, so the map has a few prizes worth fighting over.
 */
export const TERRITORY_STARTER_WORTH: Readonly<Partial<Record<RegionKey, number>>> = { kourend: 2, morytania: 2, desert: 2 };

/** The regions in board order: row i of the starter board decides region i. */
export const TERRITORY_REGION_ORDER: readonly RegionKey[] = REGION_KEYS;

type Starter = { most: string; what: string } | { fastest: string; what: string };

const most = (key: string, what: string): Starter => ({ most: key, what });
const fastest = (activity: string, what: string): Starter => ({ fastest: activity, what });

/**
 * Each region's content list, in the order a rotation deals it: the first entry is the starter
 * board's tile (so a war with rotation off plays exactly the board it always did), then "most" and
 * "fastest" take turns so consecutive days play differently. Only tracking that already works: boss
 * KC off the hiscores (lib/constants BOSSES keys) and the plugin's own timers (TIMED_ACTIVITY_SUGGESTIONS).
 * A list shorter than the war repeats from its start, and the host is told (Kandarin, Karamja).
 */
export const TERRITORY_CONTENT: Record<RegionKey, readonly Starter[]> = {
  kourend: [
    most('sarachnis', 'Most Sarachnis kills'),
    fastest('Alchemical Hydra', 'Fastest Alchemical Hydra kill'),
    most('chambersOfXeric', 'Most Chambers of Xeric clears'),
    fastest('Sarachnis', 'Fastest Sarachnis kill'),
    most('alchemicalHydra', 'Most Alchemical Hydra kills'),
    fastest('Chambers of Xeric', 'Fastest Chambers of Xeric'),
    most('wintertodt', 'Most Wintertodt subdued'),
    fastest('Hespori', 'Fastest Hespori kill'),
    most('hespori', 'Most Hespori kills'),
    most('skotizo', 'Most Skotizo kills'),
  ],
  varlamore: [
    fastest('Hueycoatl', 'Fastest Hueycoatl kill'),
    most('amoxliatl', 'Most Amoxliatl kills'),
    fastest('Fortis Colosseum', 'Fastest Fortis Colosseum'),
    most('lunarChests', 'Most Lunar Chests'),
    fastest('Amoxliatl', 'Fastest Amoxliatl kill'),
    most('hueycoatl', 'Most Hueycoatl kills'),
    fastest('Doom of Mokhaiotl', 'Fastest Doom of Mokhaiotl'),
    most('solHeredit', 'Most Sol Heredit kills'),
    most('doomOfMokhaiotl', 'Most Doom of Mokhaiotl kills'),
  ],
  fremennik: [
    fastest('Vorkath', 'Fastest Vorkath kill'),
    most('dagannothRex', 'Most Dagannoth Rex kills'),
    fastest('Phantom Muspah', 'Fastest Phantom Muspah kill'),
    most('dukeSucellus', 'Most Duke Sucellus kills'),
    fastest('Duke Sucellus', 'Fastest Duke Sucellus kill'),
    most('vorkath', 'Most Vorkath kills'),
    fastest('Dagannoth Prime', 'Fastest Dagannoth Prime kill'),
    most('phantomMuspah', 'Most Phantom Muspah kills'),
    most('dagannothSupreme', 'Most Dagannoth Supreme kills'),
  ],
  tirannwn: [
    most('zulrah', 'Most Zulrah kills'),
    fastest('Corrupted Gauntlet', 'Fastest Corrupted Gauntlet'),
    most('zalcano', 'Most Zalcano kills'),
    fastest('Zulrah', 'Fastest Zulrah kill'),
    most('gauntlet', 'Most Gauntlet clears'),
    fastest('The Gauntlet', 'Fastest Gauntlet'),
    most('corruptedGauntlet', 'Most Corrupted Gauntlet clears'),
  ],
  kandarin: [
    most('kraken', 'Most Kraken kills'),
    fastest('Thermonuclear Smoke Devil', 'Fastest Thermonuclear smoke devil kill'),
    most('thermonuclearSmokeDevil', 'Most Thermonuclear smoke devil kills'),
    fastest('Kraken', 'Fastest Kraken kill'),
  ],
  asgarnia: [
    most('giantMole', 'Most Giant Mole kills'),
    fastest('Cerberus', 'Fastest Cerberus kill'),
    most('generalGraardor', 'Most General Graardor kills'),
    fastest('Nex', 'Fastest Nex kill'),
    most('cerberus', 'Most Cerberus kills'),
    fastest('Commander Zilyana', 'Fastest Commander Zilyana kill'),
    most('kreeArra', 'Most Kree’arra kills'),
    fastest('Giant Mole', 'Fastest Giant Mole kill'),
    most('krilTsutsaroth', 'Most K’ril Tsutsaroth kills'),
    most('nex', 'Most Nex kills'),
  ],
  wilderness: [
    most('scorpia', 'Most Scorpia kills'),
    fastest('Chaos Elemental', 'Fastest Chaos Elemental kill'),
    most('callisto', 'Most Callisto kills'),
    fastest('Artio', 'Fastest Artio kill'),
    most('venenatis', 'Most Venenatis kills'),
    fastest('Spindel', 'Fastest Spindel kill'),
    most('vetion', 'Most Vet’ion kills'),
    fastest("Calvar'ion", 'fastest Calvar’ion kill'),
    most('artio', 'Most Artio kills'),
    most('chaosFanatic', 'Most Chaos Fanatic kills'),
    most('kingBlackDragon', 'Most King Black Dragon kills'),
  ],
  misthalin: [
    fastest('Scurrius', 'Fastest Scurrius kill'),
    most('obor', 'Most Obor kills'),
    fastest('Bryophyta', 'Fastest Bryophyta kill'),
    most('scurrius', 'Most Scurrius kills'),
    fastest('Abyssal Sire', 'Fastest Abyssal Sire kill'),
    most('bryophyta', 'Most Bryophyta kills'),
    fastest('Obor', 'Fastest Obor kill'),
    most('abyssalSire', 'Most Abyssal Sire kills'),
  ],
  morytania: [
    most('barrows', 'Most Barrows chests'),
    fastest('Theatre of Blood', 'Fastest Theatre of Blood'),
    most('grotesqueGuardians', 'Most Grotesque Guardians kills'),
    fastest('Nightmare', 'Fastest Nightmare kill'),
    most('theatreOfBlood', 'Most Theatre of Blood clears'),
    fastest('Barrows', 'Fastest Barrows run'),
    most('araxxor', 'Most Araxxor kills'),
    fastest('Araxxor', 'Fastest Araxxor kill'),
    most('nightmare', 'Most Nightmare kills'),
    fastest('Grotesque Guardians', 'Fastest Grotesque Guardians kill'),
  ],
  karamja: [
    fastest('Fight Caves', 'Fastest Fight Caves'),
    most('tzTokJad', 'Most TzTok-Jad kills'),
    fastest('TzHaar-Ket-Rak', 'Fastest TzHaar-Ket-Rak challenge'),
    fastest('Inferno', 'Fastest Inferno'),
    most('tzKalZuk', 'Most TzKal-Zuk kills'),
  ],
  desert: [
    fastest('Kalphite Queen', 'Fastest Kalphite Queen kill'),
    most('tombsOfAmascut', 'Most Tombs of Amascut clears'),
    fastest('Leviathan', 'Fastest Leviathan kill'),
    most('tempoross', 'Most Tempoross kills'),
    fastest('Tombs of Amascut', 'Fastest Tombs of Amascut'),
    most('kalphiteQueen', 'Most Kalphite Queen kills'),
    fastest('Tempoross', 'Fastest Tempoross'),
    most('leviathan', 'Most Leviathan kills'),
  ],
};

/** One region's content entry as an importable row; the label starts with the region's name. */
export function territoryContentRow(key: RegionKey, s: Starter): TileCsvRow {
  const name = regionName(key);
  const label = `${name}: ${s.what}`;
  if ('most' in s) {
    return {
      label,
      description: `The team with the most kill count gained holds ${name}. Counted off the hiscores.`,
      trackedStat: s.most,
      statType: 'boss',
      compete: 'most',
      points: 0,
      category: 'Territory',
    };
  }
  return {
    label,
    description: `The team with the fastest time holds ${name}. Timed by the plugin from the game's own timer.`,
    tileType: 'timed',
    timedActivity: s.fastest,
    compete: 'fastest',
    points: 0,
    category: 'Territory',
  };
}

/** A region's whole content list as rows, in dealing order. */
export function territoryContentRows(key: RegionKey): TileCsvRow[] {
  return TERRITORY_CONTENT[key].map((s) => territoryContentRow(key, s));
}

/** The eleven starter rows, one per region in TERRITORY_REGION_ORDER; each label starts with the region's name. */
export function territoryStarterRows(): TileCsvRow[] {
  return TERRITORY_REGION_ORDER.map((key) => territoryContentRow(key, TERRITORY_CONTENT[key][0]));
}

export interface PoolFillPlan {
  /** Rows to add to the region's pool, in order. */
  add: TileCsvRow[];
  /** The pool's length once filled: never more than its list has, so a short list repeats. */
  size: number;
  /** True when the war needs more tiles than the region's list has: its tiles repeat. */
  repeats: boolean;
}

/**
 * The generator, "stupid simple": the rows that top a region's pool up to `need`, drawn from its
 * content list in order, skipping what the pool already has (by label). It never adds a tile twice:
 * a list that runs out leaves the pool short and its tiles repeat in order (flagged).
 */
export function planPoolFill(key: RegionKey, have: readonly string[], need: number): PoolFillPlan {
  const taken = new Set(have);
  const add: TileCsvRow[] = [];
  for (const row of territoryContentRows(key)) {
    if (have.length + add.length >= need) break;
    if (taken.has(row.label!)) continue;
    taken.add(row.label!);
    add.push(row);
  }
  const size = have.length + add.length;
  return { add, size, repeats: size < need };
}

/**
 * Swap: the next row of the region's list after `current` (by label) that the pool doesn't have.
 * Null when every row of the list is already in the pool.
 */
export function swapRow(key: RegionKey, current: string, have: readonly string[]): TileCsvRow | null {
  const rows = territoryContentRows(key);
  const at = rows.findIndex((r) => r.label === current);
  const taken = new Set(have);
  for (let i = 1; i <= rows.length; i++) {
    const row = rows[(Math.max(at, -1) + i + rows.length) % rows.length];
    if (!taken.has(row.label!)) return row;
  }
  return null;
}
