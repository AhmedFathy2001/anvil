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
    most('sarachnis', 'most Sarachnis kills'),
    fastest('Alchemical Hydra', 'fastest Alchemical Hydra kill'),
    most('chambersOfXeric', 'most Chambers of Xeric clears'),
    fastest('Sarachnis', 'fastest Sarachnis kill'),
    most('alchemicalHydra', 'most Alchemical Hydra kills'),
    fastest('Chambers of Xeric', 'fastest Chambers of Xeric'),
    most('wintertodt', 'most Wintertodt subdued'),
    fastest('Hespori', 'fastest Hespori kill'),
    most('hespori', 'most Hespori kills'),
    most('skotizo', 'most Skotizo kills'),
  ],
  varlamore: [
    fastest('Hueycoatl', 'fastest Hueycoatl kill'),
    most('amoxliatl', 'most Amoxliatl kills'),
    fastest('Fortis Colosseum', 'fastest Fortis Colosseum'),
    most('lunarChests', 'most Lunar Chests'),
    fastest('Amoxliatl', 'fastest Amoxliatl kill'),
    most('hueycoatl', 'most Hueycoatl kills'),
    fastest('Doom of Mokhaiotl', 'fastest Doom of Mokhaiotl'),
    most('solHeredit', 'most Sol Heredit kills'),
    most('doomOfMokhaiotl', 'most Doom of Mokhaiotl kills'),
  ],
  fremennik: [
    fastest('Vorkath', 'fastest Vorkath kill'),
    most('dagannothRex', 'most Dagannoth Rex kills'),
    fastest('Phantom Muspah', 'fastest Phantom Muspah kill'),
    most('dukeSucellus', 'most Duke Sucellus kills'),
    fastest('Duke Sucellus', 'fastest Duke Sucellus kill'),
    most('vorkath', 'most Vorkath kills'),
    fastest('Dagannoth Prime', 'fastest Dagannoth Prime kill'),
    most('phantomMuspah', 'most Phantom Muspah kills'),
    most('dagannothSupreme', 'most Dagannoth Supreme kills'),
  ],
  tirannwn: [
    most('zulrah', 'most Zulrah kills'),
    fastest('Corrupted Gauntlet', 'fastest Corrupted Gauntlet'),
    most('zalcano', 'most Zalcano kills'),
    fastest('Zulrah', 'fastest Zulrah kill'),
    most('gauntlet', 'most Gauntlet clears'),
    fastest('The Gauntlet', 'fastest Gauntlet'),
    most('corruptedGauntlet', 'most Corrupted Gauntlet clears'),
  ],
  kandarin: [
    most('kraken', 'most Kraken kills'),
    fastest('Thermonuclear Smoke Devil', 'fastest Thermonuclear smoke devil kill'),
    most('thermonuclearSmokeDevil', 'most Thermonuclear smoke devil kills'),
    fastest('Kraken', 'fastest Kraken kill'),
  ],
  asgarnia: [
    most('giantMole', 'most Giant Mole kills'),
    fastest('Cerberus', 'fastest Cerberus kill'),
    most('generalGraardor', 'most General Graardor kills'),
    fastest('Nex', 'fastest Nex kill'),
    most('cerberus', 'most Cerberus kills'),
    fastest('Commander Zilyana', 'fastest Commander Zilyana kill'),
    most('kreeArra', 'most Kree’arra kills'),
    fastest('Giant Mole', 'fastest Giant Mole kill'),
    most('krilTsutsaroth', 'most K’ril Tsutsaroth kills'),
    most('nex', 'most Nex kills'),
  ],
  wilderness: [
    most('scorpia', 'most Scorpia kills'),
    fastest('Chaos Elemental', 'fastest Chaos Elemental kill'),
    most('callisto', 'most Callisto kills'),
    fastest('Artio', 'fastest Artio kill'),
    most('venenatis', 'most Venenatis kills'),
    fastest('Spindel', 'fastest Spindel kill'),
    most('vetion', 'most Vet’ion kills'),
    fastest("Calvar'ion", 'fastest Calvar’ion kill'),
    most('artio', 'most Artio kills'),
    most('chaosFanatic', 'most Chaos Fanatic kills'),
    most('kingBlackDragon', 'most King Black Dragon kills'),
  ],
  misthalin: [
    fastest('Scurrius', 'fastest Scurrius kill'),
    most('obor', 'most Obor kills'),
    fastest('Bryophyta', 'fastest Bryophyta kill'),
    most('scurrius', 'most Scurrius kills'),
    fastest('Abyssal Sire', 'fastest Abyssal Sire kill'),
    most('bryophyta', 'most Bryophyta kills'),
    fastest('Obor', 'fastest Obor kill'),
    most('abyssalSire', 'most Abyssal Sire kills'),
  ],
  morytania: [
    most('barrows', 'most Barrows chests'),
    fastest('Theatre of Blood', 'fastest Theatre of Blood'),
    most('grotesqueGuardians', 'most Grotesque Guardians kills'),
    fastest('Nightmare', 'fastest Nightmare kill'),
    most('theatreOfBlood', 'most Theatre of Blood clears'),
    fastest('Barrows', 'fastest Barrows run'),
    most('araxxor', 'most Araxxor kills'),
    fastest('Araxxor', 'fastest Araxxor kill'),
    most('nightmare', 'most Nightmare kills'),
    fastest('Grotesque Guardians', 'fastest Grotesque Guardians kill'),
  ],
  karamja: [
    fastest('Fight Caves', 'fastest Fight Caves'),
    most('tzTokJad', 'most TzTok-Jad kills'),
    fastest('TzHaar-Ket-Rak', 'fastest TzHaar-Ket-Rak challenge'),
    fastest('Inferno', 'fastest Inferno'),
    most('tzKalZuk', 'most TzKal-Zuk kills'),
  ],
  desert: [
    fastest('Kalphite Queen', 'fastest Kalphite Queen kill'),
    most('tombsOfAmascut', 'most Tombs of Amascut clears'),
    fastest('Leviathan', 'fastest Leviathan kill'),
    most('tempoross', 'most Tempoross kills'),
    fastest('Tombs of Amascut', 'fastest Tombs of Amascut'),
    most('kalphiteQueen', 'most Kalphite Queen kills'),
    fastest('Tempoross', 'fastest Tempoross'),
    most('leviathan', 'most Leviathan kills'),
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
