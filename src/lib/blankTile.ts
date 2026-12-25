import { getTableColumns } from 'drizzle-orm';
import { tiles } from '@/db/schema';

/** What belongs to the square rather than to the task on it, and so survives blanking. */
const STAYS = new Set(['id', 'eventId', 'position', 'label', 'points', 'region', 'mission', 'revealAt', 'revealedAt', 'closedAt', 'parentTileId', 'easeLevel', 'raceStep', 'raceNext', 'updatedAt']);

/** Every task column back at its schema default: a tile as a new board seeds it. */
export function blankTileColumns(): Partial<typeof tiles.$inferInsert> {
  const out: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(getTableColumns(tiles))) if (!STAYS.has(key)) out[key] = column.default ?? null;
  return out;
}
