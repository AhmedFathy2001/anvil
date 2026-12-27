// The landing's stand-in boards, for a format no public event on Anvil shows right now.
//
// THE SAME COMPONENTS, NOT DRAWINGS. Each sample is the data a real board of that format hands its
// own component (BingoBoard, LeaguesBoard, TileRaceBoard, the battleship sea, the elimination pool,
// the territory map, the shortcuts and skulls road), so a sample looks exactly like the real thing and
// keeps looking like it when the component changes. The card says "Sample board" on every one.
//
// Real item sprites only (RuneLite's cache export via itemIconUrl), each id checked against the
// collection log data before it was put here. Team names are obviously made up; no player names.

import type { EventMode } from '@/lib/eventModes';
import { itemIconUrl } from '@/lib/tileIcons';
import { cellName, type ShotView } from '@/lib/gameModes/battleship';
import { DEFAULT_SNAKES, DEFAULT_TERRITORY } from '@/lib/gameModes/rules';
import { JUMP_KINDS, placeJumps, placeRingSteps } from '@/lib/gameModes/snakes';
import { REGIONS, type RegionKey } from '@/lib/gameModes/territoryMap';
import type { SnakesView } from '@/lib/gameModes/snakesDb';
import type { TerritoryView } from '@/lib/gameModes/territoryView';
import type { BoardCompletion, BoardTeam, BoardTile, ShowcaseBoard } from '@/lib/landingShowcaseTypes';

export const SAMPLE_TEAMS: BoardTeam[] = [
  { id: 1, name: 'Team Molten', color: '#d4a017' },
  { id: 2, name: 'Team Quench', color: '#4f9fd4' },
  { id: 3, name: 'Team Ember', color: '#c8553d' },
];

const ITEMS: [string, number][] = [
  ['Dragon warhammer', 13576], ['Nightmare staff', 24422], ['Zenyte shard', 19529], ['Voidwaker blade', 27684], ['Dexterous scroll', 21034],
  ['Pet snakeling', 12921], ['Twisted bow', 20997], ["Tumeken's shadow", 27277], ['Bandos tassets', 11834], ['Dragon pickaxe', 11920],
  ['Justiciar faceguard', 22326], ['Ranger boots', 2577], ["Inquisitor's mace", 24417], ['Venator shard', 27614], ['Occult necklace', 12002],
  ["Zulrah's scales", 12934], ['Abyssal whip', 4151], ["Elidinis' ward", 25985], ["Dizana's quiver", 28947], ['Araxyte fang', 29799],
  ['Ultor vestige', 28285], ['Virtus mask', 26241], ['Sunfire helm', 28933], ["Osmumten's fang", 26219], ['Enhanced seed', 25859],
];

const icon = (i: number) => itemIconUrl(ITEMS[i % ITEMS.length][1]);
const tile = (i: number, extra: Partial<BoardTile> = {}): BoardTile => ({
  id: i + 1,
  position: i,
  label: ITEMS[i % ITEMS.length][0],
  icon: icon(i),
  tileType: 'drop',
  points: 10,
  ...extra,
});

/** Who finished what, spread across the teams and the board rather than in a line. */
function done(pairs: [teamId: number, tileId: number][]): BoardCompletion[] {
  const base = Date.parse('2026-01-01T12:00:00Z');
  return pairs.map(([teamId, tileId], i) => ({ teamId, tileId, completedAt: new Date(base + i * 3_600_000).toISOString() }));
}

const LEAGUE_TASKS: [string, number, number][] = [
  ['Complete a Chambers of Xeric raid', 30, 20997],
  ['Obtain any megarare', 150, 27277],
  ['Reach 90 Slayer', 50, 4151],
  ['Finish 20 hard clues', 40, 21034],
  ['500 Zulrah kills', 60, 12934],
  ['Get a Voidwaker piece', 80, 27684],
];

function base(mode: EventMode, name: string, over: Partial<ShowcaseBoard>): ShowcaseBoard {
  return {
    source: 'sample',
    mode,
    eventId: 0,
    name,
    clanName: '',
    clanSlug: null,
    clanLogoUrl: null,
    href: null,
    status: 'Sample board',
    format: 'bingo',
    pointsMode: false,
    boardSize: 5,
    boardCols: null,
    tiles: [],
    completions: [],
    teams: SAMPLE_TEAMS,
    game: null,
    ...over,
  };
}

const NOW_ISO = '2026-01-10T12:00:00.000Z';

function battleshipSample(): ShowcaseBoard['game'] {
  const n = 6;
  const squares = Array.from({ length: n * n }, (_, cell) => ({ cell, tileId: cell + 1, label: ITEMS[cell % ITEMS.length][0], icon: icon(cell), points: null as number | null, name: cellName(cell, n) }));
  const shot = (id: number, cell: number, result: ShotView['result']): ShotView => ({
    id, shooterTeamId: 1, targetTeamId: 2, tileId: cell + 1, cell, result, via: 'shot', firedAt: NOW_ISO, repaired: false,
  });
  const shots: ShotView[] = [
    shot(1, 2, 'miss'), shot(2, 7, 'hit'), shot(3, 8, 'hit'), shot(4, 9, 'sunk'),
    shot(5, 15, 'miss'), shot(6, 20, 'hit'), shot(7, 27, 'miss'), shot(8, 32, 'miss'), shot(9, 23, 'miss'),
  ];
  return { kind: 'battleship', n, squares, shots, wrecks: [{ teamId: 2, ship: { cell: 7, len: 3, vertical: false } }] };
}

function eliminationSample(): ShowcaseBoard['game'] {
  const pool = Array.from({ length: 15 }, (_, i) => {
    const round = Math.floor(i / 5) + 1;
    const state: 'gone' | 'live' | 'hidden' = round === 1 ? 'gone' : round === 2 ? 'live' : 'hidden';
    return { round, state, label: state === 'hidden' ? null : ITEMS[i][0], icon: state === 'hidden' ? null : icon(i) };
  });
  return { kind: 'elimination', pool, phase: 'live', roundTotal: 3 };
}

/** Who holds what on the sample war map. */
const HOLDS: Partial<Record<RegionKey, number>> = {
  kourend: 2, varlamore: 2, fremennik: 1, kandarin: 1, asgarnia: 1, wilderness: 3, misthalin: 3, morytania: 1, karamja: 2, desert: 2,
};

function territorySample(): ShowcaseBoard['game'] {
  const regions = REGIONS.map((r, i) => {
    const holder = HOLDS[r.key] ?? null;
    return {
      key: r.key, name: r.name, content: '', tileId: i + 1, tileLabel: ITEMS[(i * 3) % ITEMS.length][0], measure: 'Most',
      icon: icon(i * 3), worth: 1, holderTeamId: holder, hidden: false, since: null,
      homeTeamId: r.key === 'fremennik' ? 1 : r.key === 'karamja' ? 2 : r.key === 'wilderness' ? 3 : null,
      best: null, mine: null, challenger: null, attackers: [], canAttack: false, pool: null, poolIndex: null, tomorrow: null,
    };
  });
  const count = (id: number) => regions.filter((r) => r.holderTeamId === id).length;
  const { regions: _r, pools: _p, ...rules } = DEFAULT_TERRITORY;
  void _r;
  void _p;
  const view: TerritoryView = {
    eventId: 0, phase: 'live', startAt: '2026-01-05T12:00:00.000Z', endAt: '2026-01-19T12:00:00.000Z', now: NOW_ISO,
    rules, rotation: null, howTo: '', curtain: null, regions,
    teams: SAMPLE_TEAMS.map((t) => ({ id: t.id, name: t.name, color: t.color, home: null, regions: count(t.id), income: count(t.id), points: count(t.id) * 40, areas: null })),
    areas: [], viewer: { signedIn: false, teamId: null, member: false, decider: false, staff: false },
    focus: null, homeSuggestions: null, feed: [], awards: null,
  };
  return { kind: 'territory', view };
}

function snakesSample(): ShowcaseBoard['game'] {
  const steps = 24;
  // This seed puts a shortcut and a skull in the first nine steps, all the card has room for.
  const jumps = placeJumps(steps, 23);
  const rings = placeRingSteps(steps, jumps);
  const at = new Map(jumps.map((j) => [j.from, j]));
  const road = Array.from({ length: steps }, (_, i) => {
    const step = i + 1;
    const j = at.get(step);
    const k = j ? JUMP_KINDS[j.kind] : null;
    return {
      step, tileId: step, label: ITEMS[i % ITEMS.length][0], icon: icon(i), ring: rings.includes(step),
      jump: j && k ? { to: j.to, kind: j.kind, name: k.name, short: k.short, up: k.up, how: k.how, art: k.art, pixel: k.pixel, scene: k.scene, state: 'live' as const, usedBy: null } : null,
    };
  });
  const view: SnakesView = {
    nowMs: Date.parse(NOW_ISO), steps, started: true, ended: false, startMs: Date.parse('2026-01-05T12:00:00.000Z'), road,
    teams: [
      { id: 1, name: 'Team Molten', color: '#d4a017', step: 9, place: null, rings: 0, mine: false, last: null },
      { id: 2, name: 'Team Quench', color: '#4f9fd4', step: 6, place: null, rings: 1, mine: false, last: null },
      { id: 3, name: 'Team Ember', color: '#c8553d', step: 3, place: null, rings: 0, mine: false, last: null },
    ],
    hiddenTeams: 0, viewer: null,
    rules: { shortUse: DEFAULT_SNAKES.shortUse, shortCap: DEFAULT_SNAKES.shortCap, skullUse: DEFAULT_SNAKES.skullUse, skullCap: DEFAULT_SNAKES.skullCap, ring: DEFAULT_SNAKES.ring, finish: DEFAULT_SNAKES.finish, roll: DEFAULT_SNAKES.roll, stuckHours: DEFAULT_SNAKES.stuckHours, endOnFinish: DEFAULT_SNAKES.endOnFinish },
    staff: false, feed: [],
  };
  return { kind: 'snakes', view };
}

/** The stand-in for one format, built for that format's own component. */
export function sampleBoard(mode: EventMode): ShowcaseBoard {
  switch (mode) {
    case 'classic':
      return base(mode, 'Sample bingo', {
        tiles: ITEMS.map((_, i) => tile(i)),
        // One full row, the thing a bingo is played for.
        completions: done([[1, 1], [2, 3], [1, 5], [1, 6], [3, 7], [1, 7], [1, 8], [1, 9], [1, 10], [2, 13], [1, 14], [1, 17], [3, 19], [2, 20], [1, 24]]),
      });
    case 'leagues':
    case 'ladder':
      return base(mode, mode === 'ladder' ? 'Sample ladder' : 'Sample point hunt', {
        format: mode === 'ladder' ? 'ladder' : 'bingo',
        pointsMode: true,
        tiles: LEAGUE_TASKS.map(([label, points, item], i) => ({ id: i + 1, position: i, label, icon: itemIconUrl(item), tileType: 'standard', points })),
        completions: done([[1, 1], [1, 3], [1, 4]]),
        teams: [SAMPLE_TEAMS[0]],
      });
    case 'race':
      return base(mode, 'Sample tile race', {
        format: 'tilerace',
        boardSize: 10,
        tiles: Array.from({ length: 10 }, (_, i) => tile(i)),
        completions: done([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [2, 1], [2, 2], [2, 3], [2, 4], [3, 1], [3, 2]]),
      });
    case 'showdown':
    case 'luckydraw':
    case 'bounty':
      return base(mode, 'Sample board', {
        boardSize: 2,
        boardCols: 3,
        // Showdown, lucky draw and bounty play on the same grid; what differs is when a tile opens.
        // Each sample shows only the tiles that are out, as a visitor sees them (bounty: five claimed, one open).
        tiles: (mode === 'bounty' ? [12, 2, 22, 8, 17, 24] : mode === 'luckydraw' ? [9, 13, 16, 21, 0, 4] : [5, 6, 7, 10, 14, 18]).map((n, i) => tile(n, { id: i + 1, position: i })),
        completions: done(mode === 'bounty' ? [[1, 1], [2, 2], [3, 3], [1, 4], [2, 5]] : mode === 'luckydraw' ? [[1, 1], [2, 3], [1, 4], [3, 6]] : [[1, 1], [2, 2], [3, 4], [1, 5]]),
      });
    case 'challenge':
      return base(mode, 'Sample challenge', {
        boardSize: 3,
        tiles: Array.from({ length: 9 }, (_, i) => tile(i + 15, { compete: i % 3 === 0 ? 'fastest' : i % 3 === 1 ? 'most' : 'cheapest', tileType: 'timed' })),
        completions: done([[1, 16], [2, 18], [3, 20], [1, 22]]),
      });
    case 'battleship':
      return base(mode, 'Sample battleship', { game: battleshipSample() });
    case 'elimination':
      return base(mode, 'Sample elimination', { game: eliminationSample() });
    case 'territory':
      return base(mode, 'Sample territory war', { game: territorySample() });
    case 'snakes':
      return base(mode, 'Sample road', { game: snakesSample() });
  }
}
