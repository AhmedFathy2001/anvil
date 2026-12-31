// What the generator screen opens with: the pool priced with this clan's own rates, and the board as it
// stands. Server only.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { tiles, type events } from '@/db/schema';
import { analyzeEffort } from '@/lib/balanceEffort';
import { isPart } from '@/lib/combo';
import { eventAxes, isPointHunt } from '@/lib/eventAxes';
import { effortOptionsFor } from '@/lib/eventEffort';
import { gridDims, MAX_BOARD_TILES } from '@/lib/gridDims';
import { isPlaceholderTile } from '@/lib/placeholderTile';
import { PRACTICE_MAX_TILES, tilesFrozenByStart } from '@/lib/practiceRules';
import { deriveTileIcon } from '@/lib/tileIcons';
import { getTierBands } from '@/lib/pluginConfig';
import { listLibrary } from '@/lib/tileLibrary';
import { guessTeamSize } from '@/lib/expectedTeam';
import { DEFAULT_TEAM, MAX_TEAM } from './board';
import { clanHabits } from './habitsDb';
import { buildPool, familiesOf, ownTasks } from './pool';
import { huntSets, setsOn, withSets } from './sets';
import type { GeneratorData } from './types';

type EventRow = typeof events.$inferSelect;

/** Boards whose shape is the game: they take tiles into their blanks and never grow. */
const FIXED_MODES = new Set(['battleship', 'snakes']);

export async function generatorData(event: EventRow, clanId: number): Promise<GeneratorData> {
  // clan-scope: ok, the route proved the event is this clan's.
  const rows = (await db.select().from(tiles).where(eq(tiles.eventId, event.id))).sort((a, b) => a.position - b.position);
  const board = rows.filter((t) => !isPart(t));
  const { opts, team } = await effortOptionsFor(event, clanId, board);
  const rates = { ratesOverride: opts.ratesOverride, raidRatesOverride: opts.raidRatesOverride };
  const pool = buildPool(rates);
  // A preset, never worth failing the generator over.
  const [library, habits, tiers] = await Promise.all([listLibrary(clanId), clanHabits(clanId).catch(() => null), getTierBands(clanId)]);
  const own = ownTasks(library, pool, rates);
  const sets = opts.pointsMode ? huntSets(pool, rates) : [];

  const hours = new Map(analyzeEffort(board, opts).perTile.map((t) => [t.tileId, t.hours?.[1] ?? null]));
  const families = (t: (typeof rows)[number]) => {
    const all = [t, ...rows.filter((p) => p.parentTileId === t.id)];
    return [...new Set([...all.flatMap((x) => familiesOf(x, pool)), ...setsOn(all, sets)])];
  };
  const squares = board.filter((t) => !t.mission).map((t) => {
    const h = hours.get(t.id);
    const blank = isPlaceholderTile(t);
    return { id: t.id, label: t.label, icon: deriveTileIcon(t), blank, hours: h != null && Number.isFinite(h) ? h : null, points: t.points ?? 1, families: blank ? [] : families(t) };
  });

  const axes = eventAxes(event);
  const shape = axes.shape === 'grid'
    ? 'grid'
    : axes.shape === 'track' || axes.gameMode === 'snakes'
      ? 'track'
      : isPointHunt(axes)
        ? 'ladders'
        : 'list';
  const started = tilesFrozenByStart(event);
  const blanks = started ? 0 : squares.filter((s) => s.blank).length;
  const grows = !started && shape !== 'grid' && !FIXED_MODES.has(axes.gameMode ?? '');
  const placed = squares.filter((s) => !s.blank).length;
  const limit = event.practice ? PRACTICE_MAX_TILES : MAX_BOARD_TILES;

  return {
    // Sets that pay piece by piece need a board that scores points.
    pool: [...(shape === 'ladders' ? [...pool, ...sets] : withSets(pool, sets)), ...own.tasks],
    tiers: tiers.map(({ key, min }) => ({ key, min })),
    squares,
    alsoTaken: board.filter((t) => t.mission).flatMap(families),
    shape,
    grid: shape === 'grid' ? gridDims(event) : null,
    pointsMode: opts.pointsMode,
    room: blanks + (grows ? Math.max(0, limit - rows.length) : 0),
    replace: shape === 'ladders' && grows && !event.practice && placed > 0 ? { tiles: placed, room: limit - (board.length - squares.length) } : null,
    days: opts.eventDays ?? null,
    teamSize: opts.teamSize ?? null,
    teamGuess: Math.min(MAX_TEAM, guessTeamSize(team, DEFAULT_TEAM)),
    habits,
    ownWithoutTime: own.withoutTime,
  };
}
