import { eq } from 'drizzle-orm';

import type { db } from '@/db';
import { tiles } from '@/db/schema';
import { encodePlaces } from '@/lib/challengePrizes';
import { parsePlaces } from '@/lib/competeRules';
import { withoutMissionGp } from '@/lib/eventRules';

// One board's tiles onto another: a copied event ("Run it again") and a saved template both land here,
// so neither can forget a column the other keeps. Everything a tile IS comes along (its kind, contest,
// mission rules, combo parts, easier options, race links); everything that happened to it doesn't.

type TileRow = typeof tiles.$inferSelect;
type Tx = Pick<typeof db, 'insert' | 'update'>;

/** A tile as a template stores it: its config, plus the ids its links and the event's rules use. */
export type TileSnapshot = Partial<TileRow> & Pick<TileRow, 'id' | 'position' | 'label'>;

/** Identity, links and run state: set again for the new board, or not at all. */
const NOT_COPIED = ['id', 'eventId', 'updatedAt', 'revealAt', 'revealedAt', 'closedAt', 'revealStats', 'parentTileId', 'raceNext', 'goalDue'] as const;

/**
 * A mission's rules without the weekend multipliers stamped on it when it was announced, and without
 * its coin prizes: those are a treasurer's to set (lib/eventRules MISSION_GP_TREASURER_ERROR), and a
 * copy or a template is made by whoever may make an event.
 */
function missionRules(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const { multiplier: _stamped, prizeMultiplier: _prizes, ...rest } = JSON.parse(raw) as Record<string, unknown>;
    void _stamped;
    void _prizes;
    return withoutMissionGp(JSON.stringify(rest));
  } catch {
    return raw;
  }
}

function copyOf(t: TileSnapshot, eventId: number): typeof tiles.$inferInsert {
  const row: Partial<TileRow> = { ...t };
  for (const k of NOT_COPIED) delete row[k];
  return {
    ...(row as Partial<typeof tiles.$inferInsert>),
    eventId,
    position: t.position,
    label: t.label,
    rules: missionRules(t.rules),
    // Points by place only: a coin prize is set and held again on the new board (lib/challengePrizes).
    places: encodePlaces(parsePlaces(t.places), null),
  };
}

/** A board's tiles (parts and easier options included) as a template keeps them. */
export function snapshotTiles(rows: TileRow[]): string {
  return JSON.stringify(
    rows.map((t) =>
      Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== null && !['eventId', 'updatedAt', 'revealAt', 'revealedAt', 'closedAt', 'revealStats', 'goalDue'].includes(k))),
    ),
  );
}

/** A stored template's tiles, or null when it has none it can use. */
export function parseTileSnapshot(raw: string | null | undefined): TileSnapshot[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length === 0) return null;
    const ok = v.every((t) => t && typeof t === 'object' && Number.isInteger(t.id) && Number.isInteger(t.position) && typeof t.label === 'string');
    return ok ? (v as TileSnapshot[]) : null;
  } catch {
    return null;
  }
}

/**
 * Write these tiles onto `eventId`: board tiles first, then the parts pointed at the copy of their
 * parent, and race links re-pointed. Returns each board tile's new id by its old one.
 */
export async function insertTileCopies(tx: Tx, source: TileSnapshot[], eventId: number): Promise<Map<number, number>> {
  const board = source.filter((t) => t.parentTileId == null);
  if (board.length === 0) return new Map();
  const inserted = await tx.insert(tiles).values(board.map((t) => copyOf(t, eventId))).returning({ id: tiles.id });
  const newIdOf = new Map(board.map((t, i) => [t.id, inserted[i].id]));
  for (const t of board) {
    const links = Array.isArray(t.raceNext) ? t.raceNext.map((id) => newIdOf.get(id)).filter((id): id is number => id != null) : null;
    if (links && links.length) await tx.update(tiles).set({ raceNext: links }).where(eq(tiles.id, newIdOf.get(t.id)!));
  }
  const parts = source
    .filter((p) => p.parentTileId != null && newIdOf.has(p.parentTileId))
    .map((p) => ({ ...copyOf(p, eventId), parentTileId: newIdOf.get(p.parentTileId!)! }));
  if (parts.length > 0) await tx.insert(tiles).values(parts);
  return newIdOf;
}
