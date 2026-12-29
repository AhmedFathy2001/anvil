// What the generator screen opens with: the pool priced with this clan's own rates, and the board as it
// stands. Server only.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { tiles, type events } from '@/db/schema';
import { analyzeEffort } from '@/lib/balanceEffort';
import { isPart } from '@/lib/combo';
import { eventAxes } from '@/lib/eventAxes';
import { effortOptionsFor } from '@/lib/eventEffort';
import { gridDims, MAX_BOARD_TILES } from '@/lib/gridDims';
import { isPlaceholderTile } from '@/lib/placeholderTile';
import { PRACTICE_MAX_TILES, tilesFrozenByStart } from '@/lib/practiceRules';
import { deriveTileIcon } from '@/lib/tileIcons';
import { listLibrary } from '@/lib/tileLibrary';
import { clanHabits } from './habitsDb';
import { buildPool, familiesOf, ownTasks } from './pool';
import { huntSets } from './sets';
import type { GeneratorData } from './types';

type EventRow = typeof events.$inferSelect;

/** Boards whose shape is the game: they take tiles into their blanks and never grow. */
const FIXED_MODES = new Set(['battleship', 'snakes']);

export async function generatorData(event: EventRow, clanId: number): Promise<GeneratorData> {
  // clan-scope: ok, the route proved the event is this clan's.
  const rows = (await db.select().from(tiles).where(eq(tiles.eventId, event.id))).sort((a, b) => a.position - b.position);
  const board = rows.filter((t) => !isPart(t));
  const { opts } = await effortOptionsFor(event, clanId, board);
  const rates = { ratesOverride: opts.ratesOverride, raidRatesOverride: opts.raidRatesOverride };
  const pool = buildPool(rates);
  // A preset, never worth failing the generator over.
  const [library, habits] = await Promise.all([listLibrary(clanId), clanHabits(clanId).catch(() => null)]);
  const own = ownTasks(library, pool, rates);

  const hours = new Map(analyzeEffort(board, opts).perTile.map((t) => [t.tileId, t.hours?.[1] ?? null]));
  const families = (t: (typeof rows)[number]) => [...new Set([t, ...rows.filter((p) => p.parentTileId === t.id)].flatMap((x) => familiesOf(x, pool)))];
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
      : axes.scoring === 'points' && axes.gameMode === null && !axes.live
        ? 'ladders'
        : 'list';
  const started = tilesFrozenByStart(event);
  const blanks = started ? 0 : squares.filter((s) => s.blank).length;
  const grows = !started && shape !== 'grid' && !FIXED_MODES.has(axes.gameMode ?? '');
  const limit = event.practice ? PRACTICE_MAX_TILES : MAX_BOARD_TILES;

  return {
    // Sets that pay piece by piece need a board that scores points, and one that is a list.
    pool: [...pool, ...(shape === 'ladders' ? huntSets(pool, rates) : []), ...own.tasks],
    squares,
    alsoTaken: board.filter((t) => t.mission).flatMap(families),
    shape,
    grid: shape === 'grid' ? gridDims(event) : null,
    pointsMode: opts.pointsMode,
    room: blanks + (grows ? Math.max(0, limit - rows.length) : 0),
    days: opts.eventDays ?? null,
    teamSize: opts.teamSize ?? null,
    habits,
    ownWithoutTime: own.withoutTime,
  };
}
