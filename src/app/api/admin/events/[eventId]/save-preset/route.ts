import { NextResponse } from 'next/server';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { requireClan } from '@/lib/clanContext';
import { eventPresets, events, tiles } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { asc, eq } from 'drizzle-orm';
import { verifyUser } from '@/lib/auth';
import { TILE_CSV_COLUMNS, tileToCsvCells } from '@/lib/csvTiles';
import type { Tile } from '@/lib/types';
import { atLeast } from '@/lib/clanRoles';
import { refusePractice } from '@/lib/practiceGuard';
import { snapshotTiles } from '@/lib/tileCopy';

// Save an existing event as a reusable template. Captures the event's shape (format / scoring /
// size) plus its tiles serialized to the canonical tile CSV, so re-applying the preset runs the
// same tested bulk-import pipeline. Admin-only.
function csvEscape(cell: string): string {
  return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

function tilesToCsv(rows: Tile[]): string {
  const header = TILE_CSV_COLUMNS.join(',');
  const body = [...rows]
    .sort((a, b) => a.position - b.position)
    .map((t) => tileToCsvCells(t).map(csvEscape).join(','));
  return [header, ...body].join('\n');
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as { name?: string } | null;
  const name = body?.name?.trim() || event.name;

  const eventTiles = await db
    .select()
    .from(tiles)
    // Board cells only: a preset is a spreadsheet, which has no place for a combo's parts (lib/combo).
    .where(eventBoardTiles(id))
    .orderBy(asc(tiles.position));

  // The whole board too, parts and contests included: the spreadsheet has no place for either.
  const allTiles = await db.select().from(tiles).where(eq(tiles.eventId, id)).orderBy(asc(tiles.position), asc(tiles.id));
  const clan = await requireClan();
  const [preset] = await db
    .insert(eventPresets)
    .values({
      clanId: clan.id,
      name,
      format: event.format,
      scoringMode: event.scoringMode,
      boardSize: event.boardSize,
      boardCols: event.boardCols,
      rules: event.rules,
      teamFormation: event.teamFormation,
      teamPlacement: event.teamPlacement,
      teamCount: event.teamCount,
      teamCap: event.teamCap,
      tiles: eventTiles.length ? tilesToCsv(eventTiles as Tile[]) : null,
      board: allTiles.length ? snapshotTiles(allTiles) : null,
      createdByUserId: session.userId > 0 ? session.userId : null,
    })
    .returning();

  return NextResponse.json({ preset: { id: preset.id, name: preset.name } });
}
