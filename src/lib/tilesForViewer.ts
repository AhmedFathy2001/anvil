import { verifyAdminOrModerator, verifyTileEditorForEvent } from '@/lib/auth';
import { hasRevealPolicy, isMissionTile, parseEventRules, visibleTiles } from '@/lib/eventRules';
import { maskRaceTilesForSession, type RaceHideEvent } from '@/lib/raceHideAheadDb';
import { tileWorkKeptOff } from '@/lib/boardOwner';
import { db } from '@/db';
import { events } from '@/db/schema';
import { eq } from 'drizzle-orm';

type Tile = Parameters<typeof visibleTiles>[1][number] & { id: number; label?: string | null; parentTileId?: number | null };

/**
 * The tiles of a board the CURRENT caller may see: all of them for staff and this board's tile
 * editors; for everyone else nothing until the board is revealed, then its reveal policy's subset.
 *
 * One gate for every public read that lists tiles or rows keyed by them (the board, its submissions,
 * its completions), so a hidden tile cannot leak through whichever read forgot the check — the event
 * GET checked only the policy and served a whole unrevealed default board to anyone.
 */
export async function tilesForViewer<T extends Tile>(
  event: { id: number; tilesRevealed: number | boolean | null; rules: string | null } & Partial<RaceHideEvent>,
  all: T[],
): Promise<T[]> {
  const shown = await revealedForViewer(event, all);
  // A tile race hiding the tiles past each team's next step (lib/raceHideAhead): those come back as
  // locked "?" cells, same id and place, nothing else.
  // A race's easier options that aren't live for the caller (lib/raceEase) are dropped the same way,
  // whether or not the race hides tiles ahead.
  if (event.clanId != null && event.format === 'tilerace') {
    return maskRaceTilesForSession(event as RaceHideEvent, shown);
  }
  return shown;
}

async function revealedForViewer<T extends Tile>(
  event: { id: number; tilesRevealed: number | boolean | null; rules: string | null },
  all: T[],
): Promise<T[]> {
  const rules = parseEventRules(event.rules);
  // Revealed classic board with no missions: everything is public, no need to ask who's calling.
  if (event.tilesRevealed && !hasRevealPolicy(rules) && !all.some(isMissionTile)) return all;
  const staff = (await verifyAdminOrModerator()) || (await verifyTileEditorForEvent(event.id));
  // "Hide the tiles from other staff" (lib/boardOwner): the staff it keeps off read as members.
  if (staff && !(await tileWorkKeptOff(event.id))) return all;
  return memberView(event, rules, all);
}

function memberView<T extends Tile>(event: { tilesRevealed: number | boolean | null }, rules: ReturnType<typeof parseEventRules>, all: T[]): T[] {
  return event.tilesRevealed ? visibleTiles(rules, all) : [];
}

/**
 * The tiles a staff page under /admin/events/<id> (Manage, a team's page, stats) shows: all of them,
 * less a race's hidden ones (lib/raceHideAhead), unless "Hide the tiles from other staff" keeps this
 * caller off, when it is what a member sees.
 */
/** tilesForStaffPage without the race mask, by board id: for staff tools that only read tile facts. */
export async function tilesForStaffTool<T extends Tile>(eventId: number, all: T[]): Promise<T[]> {
  if (!(await tileWorkKeptOff(eventId))) return all;
  // clan-scope: global -- callers have already scoped the id to their clan.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { tilesRevealed: true, rules: true } });
  return event ? memberView(event, parseEventRules(event.rules), all) : [];
}

export async function tilesForStaffPage<T extends Tile>(
  event: { id: number; tilesRevealed: number | boolean | null; rules: string | null } & RaceHideEvent,
  all: T[],
): Promise<T[]> {
  const shown = (await tileWorkKeptOff(event.id)) ? memberView(event, parseEventRules(event.rules), all) : all;
  return maskRaceTilesForSession(event, shown);
}
