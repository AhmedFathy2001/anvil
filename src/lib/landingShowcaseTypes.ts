// The shapes the landing's real boards travel in (lib/landingShowcase reads them, lib/landingSamples
// draws the stand-ins, components/landing draws both). Types only: safe on either side.

import type { EventMode } from '@/lib/eventModes';
import type { Ship, ShotView } from '@/lib/gameModes/battleship';
import type { EliminationView } from '@/lib/gameModes/eliminationDb';
import type { SnakesView } from '@/lib/gameModes/snakesDb';
import type { TerritoryView } from '@/lib/gameModes/territoryView';

export interface BoardTile {
  id: number;
  position: number;
  label: string;
  icon: string | null;
  tileType?: string;
  requiredAmount?: number | null;
  trackedStat?: string | null;
  statGoal?: number | null;
  statType?: string | null;
  optional?: number | null;
  points?: number | null;
  compete?: string | null;
  firstOnly?: number | null;
  mission?: number | null;
  raceStep?: number | null;
  raceNext?: number[] | null;
  parentTileId?: number | null;
}

export interface BoardTeam {
  id: number;
  name: string;
  color: string;
}

export interface BoardCompletion {
  teamId: number;
  tileId: number;
  completedAt?: string | null;
}

export interface SeaSquare {
  cell: number;
  /** "C4": the square's chart name. */
  name: string;
  tileId: number;
  label: string;
  icon: string | null;
  points: number | null;
}

/** A game mode's own picture: what its board component needs, stripped of anything personal. */
export type ShowcaseGame =
  | { kind: 'battleship'; n: number; squares: SeaSquare[]; shots: ShotView[]; wrecks: { teamId: number; ship: Ship }[] }
  | { kind: 'elimination'; pool: EliminationView['pool']; phase: EliminationView['phase']; roundTotal: number }
  | { kind: 'territory'; view: TerritoryView }
  | { kind: 'snakes'; view: SnakesView };

export interface ShowcaseBoard {
  /** 'real' = a public board on Anvil right now; 'sample' = the same component, fed a labelled stand-in. */
  source: 'real' | 'sample';
  mode: EventMode;
  eventId: number;
  name: string;
  clanName: string;
  clanSlug: string | null;
  clanLogoUrl: string | null;
  /** The real board's page. Null on a sample. */
  href: string | null;
  /** "Running now", "Finished 3 days ago", or "Sample board". */
  status: string;
  format: string | null;
  pointsMode: boolean;
  boardSize: number;
  boardCols: number | null;
  tiles: BoardTile[];
  completions: BoardCompletion[];
  teams: BoardTeam[];
  game: ShowcaseGame | null;
}

export interface RecentCompletion {
  id: number;
  label: string;
  icon: string | null;
  teamName: string;
  teamColor: string;
  /** The character, only when they are on Anvil (lib/landingShowcaseRules publicCreditName). */
  player: string | null;
  at: string;
}

/** A real share card on the landing: the picture Anvil makes for a page, and the page. */
export interface ShowcaseCard {
  name: string;
  href: string;
  /** The page's own social card (/api/og/...), as a stranger is shown it. */
  image: string;
}

export interface ShowcaseSet {
  /** One real page per audience for "Everything Anvil does", or null when none qualifies. */
  features?: { player: ShowcaseCard | null; clan: ShowcaseCard | null; space: ShowcaseCard | null };
  /** The real board per format. A format missing here draws its sample. */
  boards: Partial<Record<EventMode, ShowcaseBoard>>;
  /** The hero's tabs, real boards only (lib/landingShowcaseRules heroModes). */
  heroModes: EventMode[];
  /** The newest completions on each of the hero's boards. */
  recent: Partial<Record<EventMode, RecentCompletion[]>>;
}
