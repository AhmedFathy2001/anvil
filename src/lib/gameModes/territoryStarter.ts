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

const STARTERS: Record<RegionKey, Starter> = {
  kourend: { most: 'sarachnis', what: 'most Sarachnis kills' },
  varlamore: { fastest: 'Hueycoatl', what: 'fastest Hueycoatl kill' },
  fremennik: { fastest: 'Vorkath', what: 'fastest Vorkath kill' },
  tirannwn: { most: 'zulrah', what: 'most Zulrah kills' },
  kandarin: { most: 'kraken', what: 'most Kraken kills' },
  asgarnia: { most: 'giantMole', what: 'most Giant Mole kills' },
  wilderness: { most: 'scorpia', what: 'most Scorpia kills' },
  misthalin: { fastest: 'Scurrius', what: 'fastest Scurrius kill' },
  morytania: { most: 'barrows', what: 'most Barrows chests' },
  karamja: { fastest: 'Fight Caves', what: 'fastest Fight Caves' },
  desert: { fastest: 'Kalphite Queen', what: 'fastest Kalphite Queen kill' },
};

/** The eleven starter rows, one per region in TERRITORY_REGION_ORDER; each label starts with the region's name. */
export function territoryStarterRows(): TileCsvRow[] {
  return TERRITORY_REGION_ORDER.map((key) => {
    const s = STARTERS[key];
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
  });
}
