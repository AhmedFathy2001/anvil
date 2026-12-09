// Territory war's map (lib/gameModes/territory): the eleven regions of Gielinor, which border which,
// the areas that pay a bonus when one team holds all of them, and our own stylised drawing of the
// world. Pure: the board, the tick, the settings panel and the tests all read this one file.
//
// THE DRAWING: region outlines traced over the OSRS world map (the wiki's world map, served through /img/wiki, the
// MAP_VIEWBOX crop of it). Coordinates live in a 1152 × 816 frame; the board tints them over the map.
//
// BORDERS follow real geography where regions touch by land, plus a few sea crossings so the map is
// one connected board that plays well:
//   - Zeah (Kourend, Varlamore) sits west across the sea. Kourend reaches the mainland by the
//     northern sea to Fremennik, Varlamore by the southern sea to Tirannwn: two ways in, so neither
//     end of the map is a dead end and Zeah can be fought over from both sides.
//   - Karamja is an island: boats from Ardougne (Kandarin) and Port Sarim (Asgarnia), and the short
//     crossing to the desert coast.
//   - Morytania is behind the River Salve: it borders Misthalin (Paterdomus) and the desert.

import { REGION_SHAPES } from '@/lib/gameModes/territoryShapes';

export type RegionKey =
  | 'kourend' | 'varlamore' | 'fremennik' | 'tirannwn' | 'kandarin' | 'asgarnia'
  | 'wilderness' | 'misthalin' | 'morytania' | 'karamja' | 'desert';

export interface TerritoryRegion {
  key: RegionKey;
  name: string;
  /** Where the region's badge sits on the drawing (map frame coordinates). */
  at: [number, number];
  /** The region's land as an SVG path (one or more closed subpaths). */
  path: string;
  /** A few words on what is fought there, for the region panel. */
  content: string;
}

/** Closed polygon(s) → an SVG path. */
function poly(...rings: [number, number][][]): string {
  return rings.map((r) => `M${r.map(([x, y]) => `${x} ${y}`).join('L')}Z`).join('');
}

/** The regions, in board order: tile i of a new territory board decides REGIONS[i]. */
export const REGIONS: readonly TerritoryRegion[] = [
  {
    key: 'kourend',
    name: 'Kourend',
    at: [210, 200],
    content: 'Sarachnis, Wintertodt, Alchemical Hydra, Chambers of Xeric',
    path: REGION_SHAPES.kourend,
  },
  {
    key: 'varlamore',
    name: 'Varlamore',
    at: [220, 405],
    content: 'Amoxliatl, the Hueycoatl, Fortis Colosseum, Perilous Moons',
    path: REGION_SHAPES.varlamore,
  },
  {
    key: 'fremennik',
    name: 'Fremennik',
    at: [668, 196],
    content: 'Vorkath, Dagannoth Kings, Phantom Muspah, Duke Sucellus',
    path: REGION_SHAPES.fremennik,
  },
  {
    key: 'tirannwn',
    name: 'Tirannwn',
    at: [462, 340],
    content: 'Zulrah, the Gauntlet, Zalcano',
    path: REGION_SHAPES.tirannwn,
  },
  {
    key: 'kandarin',
    name: 'Kandarin',
    at: [578, 340],
    content: 'Kraken, Thermonuclear smoke devil, Barbarian Assault',
    path: REGION_SHAPES.kandarin,
  },
  {
    key: 'asgarnia',
    name: 'Asgarnia',
    at: [712, 302],
    content: 'Giant Mole, God Wars Dungeon, Cerberus, Nex',
    path: REGION_SHAPES.asgarnia,
  },
  {
    key: 'wilderness',
    name: 'Wilderness',
    at: [828, 172],
    content: 'Callisto, Venenatis, Vet’ion, Scorpia, Revenants',
    path: REGION_SHAPES.wilderness,
  },
  {
    key: 'misthalin',
    name: 'Misthalin',
    at: [830, 336],
    content: 'Scurrius, Obor, Bryophyta, Lumbridge Swamp',
    path: REGION_SHAPES.misthalin,
  },
  {
    key: 'morytania',
    name: 'Morytania',
    at: [978, 318],
    content: 'Barrows, Theatre of Blood, the Nightmare, Grotesque Guardians',
    path: REGION_SHAPES.morytania,
  },
  {
    key: 'karamja',
    name: 'Karamja',
    at: [718, 460],
    content: 'Fight Caves, the Inferno, TzHaar-Ket-Rak',
    path: REGION_SHAPES.karamja,
  },
  {
    key: 'desert',
    name: 'Desert',
    at: [893, 476],
    content: 'Kalphite Queen, Tombs of Amascut, Tempoross, the Leviathan',
    path: REGION_SHAPES.desert,
  },
];

/** The region keys in board order. */
export const REGION_KEYS: readonly RegionKey[] = REGIONS.map((r) => r.key);

/** Who borders whom. `sea: true` = a crossing by boat (drawn dashed further apart). */
export const BORDERS: readonly { a: RegionKey; b: RegionKey; sea?: boolean }[] = [
  { a: 'kourend', b: 'varlamore' },
  { a: 'kourend', b: 'fremennik', sea: true },
  { a: 'varlamore', b: 'tirannwn', sea: true },
  { a: 'tirannwn', b: 'kandarin' },
  { a: 'kandarin', b: 'fremennik' },
  { a: 'kandarin', b: 'asgarnia' },
  { a: 'kandarin', b: 'karamja', sea: true },
  { a: 'fremennik', b: 'asgarnia' },
  { a: 'asgarnia', b: 'wilderness' },
  { a: 'asgarnia', b: 'misthalin' },
  { a: 'asgarnia', b: 'karamja', sea: true },
  { a: 'wilderness', b: 'misthalin' },
  { a: 'misthalin', b: 'morytania' },
  { a: 'misthalin', b: 'desert' },
  { a: 'morytania', b: 'desert' },
  { a: 'karamja', b: 'desert', sea: true },
];

const NEIGHBOURS: Record<string, RegionKey[]> = (() => {
  const out: Record<string, RegionKey[]> = Object.fromEntries(REGION_KEYS.map((k) => [k, [] as RegionKey[]]));
  for (const { a, b } of BORDERS) {
    out[a].push(b);
    out[b].push(a);
  }
  return out;
})();

/** The regions bordering one (by land or sea). */
export function neighbours(key: string): readonly RegionKey[] {
  return NEIGHBOURS[key] ?? [];
}

export function isRegionKey(v: unknown): v is RegionKey {
  return typeof v === 'string' && (REGION_KEYS as readonly string[]).includes(v);
}

export function regionByKey(key: string): TerritoryRegion | undefined {
  return REGIONS.find((r) => r.key === key);
}

export function regionName(key: string): string {
  return regionByKey(key)?.name ?? key;
}

/** Fewest borders crossed between every pair of regions (breadth-first). */
export const DISTANCES: Record<string, Record<string, number>> = (() => {
  const out: Record<string, Record<string, number>> = {};
  for (const from of REGION_KEYS) {
    const d: Record<string, number> = { [from]: 0 };
    const queue: RegionKey[] = [from];
    while (queue.length) {
      const at = queue.shift()!;
      for (const n of NEIGHBOURS[at]) {
        if (d[n] === undefined) {
          d[n] = d[at] + 1;
          queue.push(n);
        }
      }
    }
    out[from] = d;
  }
  return out;
})();

export interface TerritoryArea {
  key: string;
  name: string;
  regions: RegionKey[];
}

/** Hold every region of an area for its bonus. Every region is in exactly one area. */
export const AREAS: readonly TerritoryArea[] = [
  { key: 'zeah', name: 'Zeah', regions: ['kourend', 'varlamore'] },
  { key: 'north', name: 'The north', regions: ['fremennik', 'wilderness'] },
  { key: 'heartlands', name: 'The heartlands', regions: ['asgarnia', 'misthalin'] },
  // Ardougne's charter boat to Brimhaven ties Karamja to the west.
  { key: 'west', name: 'The west', regions: ['tirannwn', 'kandarin', 'karamja'] },
  { key: 'east', name: 'The east', regions: ['morytania', 'desert'] },
];

export function areaOf(key: string): TerritoryArea | undefined {
  return AREAS.find((a) => a.regions.includes(key as RegionKey));
}

/** The drawing's crop: x, y, width, height in the map frame. */
export const MAP_VIEWBOX = { x: 40, y: 50, w: 1040, h: 570 } as const;

/** Small islands and coast scraps that are no region, for the look of the sea. */
export const MAP_ISLETS: readonly string[] = [
  poly([[392, 110], [420, 104], [432, 124], [412, 138], [390, 130]]),
  poly([[500, 120], [540, 116], [548, 140], [520, 150], [500, 142]]),
  poly([[578, 116], [612, 112], [620, 134], [596, 144], [578, 136]]),
  poly([[920, 50], [956, 54], [960, 80], [930, 86], [916, 72]]),
  poly([[1002, 120], [1050, 112], [1066, 150], [1040, 186], [1006, 176]]),
  poly([[652, 528], [690, 524], [700, 552], [676, 572], [650, 560]]),
  poly([[1008, 440], [1060, 436], [1070, 470], [1030, 482], [1006, 470]]),
  poly([[130, 520], [186, 512], [196, 540], [162, 556], [126, 546]]),
];
