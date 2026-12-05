// A clan admin marking a team's progress by hand from a tile's window (TileDetailModal), the pure half
// (lib/boardMarks does the reads and writes). No database import, so the rules are testable alone.
//
// Two marks:
//   - 'item': one piece of an item list (tiles.itemRequirements) got, for one team. It is filed as a
//     staff credit (source 'staff', no screenshot) of exactly what the piece still needs, so the
//     ordinary per-item count ticks it and the tile completes the ordinary way when the list is full.
//     The case it exists for: an item that is not an NPC drop (a coffin, a reward chest) the plugin
//     cannot credit. Undo is removing that credit, as any other.
//   - 'done' / 'not-done': the whole tile for one team, through the same toggle the clan's own
//     completions route and platform staff use (lib/completionToggle).

export const MARK_REASON_MAX = 300;

export type BoardMark =
  | { action: 'item'; teamId: number; itemId: number; reason: string | null }
  | { action: 'done' | 'not-done'; teamId: number; reason: string | null };

export type ParsedMark = { ok: true; value: BoardMark } | { ok: false; error: string };

function positiveId(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

function reasonOf(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, MARK_REASON_MAX) : null;
}

export function parseBoardMark(body: unknown): ParsedMark {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Expected a JSON body' };
  const b = body as Record<string, unknown>;
  const teamId = positiveId(b.teamId);
  if (!teamId) return { ok: false, error: 'teamId is required' };
  const reason = reasonOf(b.reason);
  if (b.action === 'item') {
    const itemId = positiveId(b.itemId);
    if (!itemId) return { ok: false, error: 'itemId is required' };
    return { ok: true, value: { action: 'item', teamId, itemId, reason } };
  }
  if (b.action === 'done' || b.action === 'not-done') return { ok: true, value: { action: b.action, teamId, reason } };
  return { ok: false, error: "Expected { action: 'item' | 'done' | 'not-done' }" };
}

export interface MarkableItem {
  itemId: number;
  name: string;
  /** What this piece needs on its own (at least 1). */
  requiredAmount: number;
}

/** The tile's item list, as the per-item count reads it. Empty for a tile without one (or a bad one). */
export function markableItems(itemRequirements: string | null | undefined): MarkableItem[] {
  if (!itemRequirements) return [];
  try {
    const parsed = JSON.parse(itemRequirements) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is { itemId: number; name?: unknown; requiredAmount?: unknown } => !!r && typeof r === 'object' && positiveId((r as { itemId?: unknown }).itemId) != null)
      .map((r) => ({
        itemId: r.itemId,
        name: typeof r.name === 'string' && r.name.trim() ? r.name : `Item ${r.itemId}`,
        requiredAmount: typeof r.requiredAmount === 'number' && r.requiredAmount >= 1 ? Math.floor(r.requiredAmount) : 1,
      }));
  } catch {
    return [];
  }
}

/** How much a "Mark got" files: what the piece still needs. 0 = already got, nothing to file. */
export function itemMarkAmount(item: Pick<MarkableItem, 'requiredAmount'>, current: number): number {
  return Math.max(0, Math.max(1, item.requiredAmount) - Math.max(0, current));
}

/** The credit's note: what it is, who, and why. Read on the proof list and in the Discord trail. */
export function itemMarkNote(itemName: string, by: string, reason: string | null): string {
  return `[Staff] Marked got: ${itemName}, by ${by}${reason ? `. Reason: ${reason}` : ''}`.slice(0, 1000);
}

/** The clan audit line. */
export function boardMarkLine(
  mark: { kind: 'item'; itemName: string; amount: number } | { kind: 'done' | 'not-done' },
  names: { team: string; tile: string },
  reason: string | null,
): string {
  const what =
    mark.kind === 'item'
      ? `marked ${mark.itemName} got${mark.amount > 1 ? ` (${mark.amount})` : ''} for ${names.team} on ${names.tile}`
      : `marked ${names.tile} ${mark.kind === 'done' ? 'done' : 'not done'} for ${names.team}`;
  return `${what}${reason ? `. Reason: ${reason}` : ''}`;
}
