// The quick "New event" screen (admin/events/first): three questions, what are we playing, when,
// and who's playing, and everything else set for you. Pure: the screen and the tests read it.
//
// Each kind is an existing event mode on its defaults (lib/eventModes, lib/gameModes/rules); the full
// wizard (/admin/events/new?format=…) is where every other choice lives, and every default here can
// change later in the event's own settings.

import type { FeatureKey } from '@/lib/features';
import { eliminationLengthHours } from '@/lib/gameModes/elimination';
import { TERRITORY_NEW_ROTATE_HOURS } from '@/lib/gameModes/rules';
import type { EventMode } from '@/lib/eventModes';

export type QuickKind = 'classic' | 'leagues' | 'race' | 'challenge' | 'battleship' | 'territory' | 'elimination' | 'luckydraw' | 'solo';
export type LengthKey = 'weekend' | 'long-weekend' | 'week' | 'fortnight';
export type WhoKey = 'clan' | 'clans' | 'anyone';

export const LENGTHS: Record<LengthKey, { label: string; hours: number }> = {
  weekend: { label: 'Weekend', hours: 48 },
  'long-weekend': { label: 'Long weekend', hours: 72 },
  week: { label: '1 week', hours: 168 },
  fortnight: { label: '2 weeks', hours: 336 },
};

/** Where the ready-made tiles come from (api/admin/library/starter), or none: a blank board. */
export type StarterShape = { kind: 'grid'; size: number } | { kind: 'race'; size: number } | { kind: 'count'; count: number } | { kind: 'territory' } | null;

export interface QuickFormat {
  key: QuickKind;
  /** The format card it matches on the full wizard, for "More options". */
  wizard: string;
  name: string;
  line: string;
  isNew?: boolean;
  format: 'bingo' | 'tilerace';
  scoringMode: 'tiles' | 'points';
  boardSize: number;
  starter: StarterShape;
  /** Teams the even split makes when it starts. */
  teamCount: number;
  solo?: boolean;
  /** Lengths that suit it, the default first. */
  lengths: LengthKey[];
  /** Hidden when the clan has this switched off (Admin, Features). */
  feature?: FeatureKey;
  mode: EventMode;
}

export const QUICK_FORMATS: readonly QuickFormat[] = [
  { key: 'classic', wizard: 'classic', mode: 'classic', name: 'Bingo', line: 'The classic grid. Finish lines and tiles.', format: 'bingo', scoringMode: 'tiles', boardSize: 5, starter: { kind: 'grid', size: 5 }, teamCount: 4, lengths: ['week', 'weekend', 'fortnight'] },
  { key: 'leagues', wizard: 'leagues', mode: 'leagues', name: 'Point Hunt', line: 'A list of tasks, each worth points.', format: 'bingo', scoringMode: 'points', boardSize: 25, starter: { kind: 'count', count: 25 }, teamCount: 4, lengths: ['week', 'fortnight', 'weekend'] },
  { key: 'race', wizard: 'race', mode: 'race', name: 'Tile race', line: 'Race your team along a track.', format: 'tilerace', scoringMode: 'tiles', boardSize: 10, starter: { kind: 'race', size: 10 }, teamCount: 4, lengths: ['week', 'weekend', 'fortnight'] },
  { key: 'challenge', wizard: 'challenge', mode: 'challenge', name: 'Challenge', line: 'Best result wins: fastest, cheapest gear, most kills.', format: 'bingo', scoringMode: 'points', boardSize: 3, starter: null, teamCount: 4, lengths: ['weekend', 'long-weekend', 'week'] },
  { key: 'battleship', wizard: 'battleship', mode: 'battleship', name: 'Battleship', line: 'Bingo with hidden fleets. Your team calls squares to fire at.', isNew: true, format: 'bingo', scoringMode: 'points', boardSize: 49, starter: { kind: 'grid', size: 7 }, teamCount: 4, lengths: ['week', 'weekend', 'fortnight'] },
  { key: 'territory', wizard: 'territory', mode: 'territory', name: 'Territory war', line: 'Hold regions of Gielinor by holding the best result.', isNew: true, format: 'bingo', scoringMode: 'points', boardSize: 11, starter: { kind: 'territory' }, teamCount: 4, lengths: ['week', 'long-weekend'] },
  { key: 'elimination', wizard: 'elimination', mode: 'elimination', name: 'Elimination', line: 'Short rounds, the bottom teams go out.', isNew: true, format: 'bingo', scoringMode: 'points', boardSize: 30, starter: { kind: 'count', count: 30 }, teamCount: 8, lengths: ['weekend', 'long-weekend'] },
  { key: 'luckydraw', wizard: 'luckydraw', mode: 'luckydraw', name: 'Lucky draw', line: 'New tiles drop in over time.', format: 'bingo', scoringMode: 'points', boardSize: 24, starter: { kind: 'count', count: 24 }, teamCount: 4, lengths: ['weekend', 'week'], feature: 'poolFormats' },
  { key: 'solo', wizard: 'solo', mode: 'classic', name: 'Solo bingo', line: 'The same grid, every player for themselves.', format: 'bingo', scoringMode: 'tiles', boardSize: 5, starter: { kind: 'grid', size: 5 }, teamCount: 0, solo: true, lengths: ['week', 'weekend', 'fortnight'] },
];

export function quickFormat(key: QuickKind): QuickFormat {
  return QUICK_FORMATS.find((f) => f.key === key) ?? QUICK_FORMATS[0];
}

/**
 * What a game mode sets up by itself (lib/gameModes/rules defaults), said once so a host knows there
 * is nothing else to do. Every one of these can change later in Settings, Board & play.
 */
export const GAME_MODE_DEFAULTS: Partial<Record<EventMode, string[]>> = {
  battleship: ['Fleets of 5, 4, 3 and 2', 'Captains place them, or one tap for random', 'Team suggests targets, captain calls 3 at a time', '2 points a hit, 5 more for a sink', 'Ends when one fleet is left'],
  territory: ['11 regions with a challenge each', 'Homes dealt at random, spread apart', 'Regions change hands the moment they are beaten', '1 point an hour per region, area bonuses on'],
  snakes: ['Shortcuts and skulls placed along the road for you', 'The die rolls by itself when a tile is done', 'Each shortcut and skull works once, 3 per team at most', 'Some steps hand out a Ring of life', 'First team over the line ends it'],
  elimination: ['8 hour rounds, 5 tiles each', 'Cut plan worked out from your team count', 'Leave the end blank: it runs exactly its rounds', 'Knocked-out players join the lowest teams', 'Staff can undo a cut for 15 minutes'],
};

/** An elimination fills the length it was given: rounds as long as fit, from its team count. */
export function eliminationRoundHours(teamCount: number, lengthHours: number): number {
  const rounds = eliminationLengthHours(teamCount, { cuts: [], roundHours: 1 });
  return Math.max(1, Math.min(72, Math.floor(lengthHours / Math.max(1, rounds))));
}

/** The "Set for you" chips under the three questions. */
export function setForYou(f: QuickFormat, who: WhoKey, lengthHours: number | null): string[] {
  const out: string[] = [];
  const s = f.starter;
  if (s?.kind === 'grid') out.push(`${s.size}x${s.size} board from the library`);
  else if (s?.kind === 'race') out.push(`${s.size} tiles in a row from the library`);
  else if (s?.kind === 'count') out.push(`${s.count} tiles from the library`);
  else if (s?.kind === 'territory') out.push('The 11 regions, each with a challenge');
  else out.push(`${f.boardSize} blank challenges for you to fill in`);
  if (f.solo) out.push('Every player for themselves');
  else if (who === 'clans') out.push('One team per clan');
  else out.push(`Teams split evenly into ${f.teamCount} when it starts`);
  if (f.key === 'elimination') {
    const hours = eliminationRoundHours(f.teamCount, lengthHours ?? LENGTHS.weekend.hours);
    out.push(`${hours} hour rounds, 5 tiles each`, 'Cut plan worked out from the team count', 'Knocked-out players join the lowest teams');
  } else {
    out.push(...(GAME_MODE_DEFAULTS[f.mode] ?? []));
  }
  if (f.key === 'luckydraw') out.push('A new tile every hour, in random order');
  if (who === 'anyone') out.push('Listed publicly, anyone can join');
  out.push('Tiles stay hidden until it starts');
  return out;
}

/** The Saturday after today at 12:00, local time. */
export function nextSaturdayNoon(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const ahead = (6 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + ahead);
  return d;
}

/** A pasted clan link (".../c/iron-wolves/events") or a bare slug, as the slug. Null when it isn't one. */
export function clanSlugFrom(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const m = t.match(/\/c\/([a-z0-9][a-z0-9-]{0,62})(?:[/?#]|$)/i);
  const slug = (m ? m[1] : t).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) ? slug : null;
}

/** The create request (POST /api/events) for the three answers. Tiles ride in afterwards (import). */
export function quickCreateBody(args: {
  f: QuickFormat;
  name: string;
  who: WhoKey;
  startIso: string | null;
  lengthHours: number | null;
  tileLabels: string[] | null;
  friends: boolean;
}): Record<string, unknown> {
  const { f, who, startIso, lengthHours } = args;
  const startMs = startIso ? Date.parse(startIso) : NaN;
  const roundHours = f.key === 'elimination' ? eliminationRoundHours(f.teamCount, lengthHours ?? LENGTHS.weekend.hours) : null;
  // An elimination runs exactly its rounds, so its end follows from them (lib/gameModes/elimination).
  const endHours = roundHours != null ? eliminationLengthHours(f.teamCount, { cuts: [], roundHours }) : lengthHours;
  const endIso = Number.isFinite(startMs) && endHours ? new Date(startMs + endHours * 3_600_000).toISOString() : null;
  const rules =
    f.key === 'challenge' ? { challenge: true }
    : f.key === 'battleship' ? { battleship: {} }
    // A new war rotates its regions daily; Edit tiles fills every region's pool right after.
    : f.key === 'territory' ? { territory: { rotateHours: TERRITORY_NEW_ROTATE_HOURS } }
    : f.key === 'elimination' ? { revealPolicy: 'scheduled', elimination: { roundHours } }
    : f.key === 'luckydraw' ? { revealPolicy: 'interval', revealIntervalMinutes: 60, revealBatchSize: 1, revealOrder: 'random' }
    : null;
  const clans = who === 'clans' && !f.solo && !args.friends;
  return {
    name: args.name.trim(),
    boardSize: f.boardSize,
    format: f.format,
    scoringMode: f.scoringMode,
    ...(rules ? { rules } : {}),
    ...(clans
      ? { teamFormation: 'per_clan', cashPolicy: 'host-holds', visibility: 'invited' }
      : f.solo
        ? { teamPlacement: 'solo' }
        : { teamPlacement: 'auto', teamCount: f.teamCount }),
    ...(who === 'anyone' && !args.friends ? { visibility: 'public' } : {}),
    ...(startIso ? { startDate: startIso } : {}),
    ...(endIso ? { endDate: endIso } : {}),
    ...(args.tileLabels ? { tileLabels: args.tileLabels } : {}),
  };
}
