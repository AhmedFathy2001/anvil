/**
 * Tile change history. Records who created / updated / deleted / imported / reordered a tile,
 * and (for edits) the exact old→new field diff, into `tile_audit_log`. The event's Tiles tab
 * renders these as a timeline.
 *
 * Writes are fire-and-forget (`.catch(() => {})`) like clan_audit_log — an audit failure must
 * never break the actual tile mutation. Callers pass the acting user from verifyTileEditorForEvent().
 */
import { db } from '@/db';
import { tileAuditLog, type tiles } from '@/db/schema';

type TileRow = typeof tiles.$inferSelect;

export type TileAuditAction = 'created' | 'updated' | 'deleted' | 'duplicated' | 'imported' | 'reordered';

export interface FieldChange {
  field: string;
  label: string;
  from: unknown;
  to: unknown;
}

// The tile columns worth showing in history, with human labels. JSON columns are compared as
// normalised strings so a re-serialisation with the same contents doesn't read as a change.
const AUDITED_FIELDS: { key: keyof TileRow; label: string; json?: boolean }[] = [
  { key: 'label', label: 'Title' },
  { key: 'description', label: 'Description' },
  { key: 'icon', label: 'Icon' },
  { key: 'tileType', label: 'Type' },
  { key: 'points', label: 'Points' },
  { key: 'tier', label: 'Tier' },
  { key: 'effortConfig', label: 'Balance estimate', json: true },
  { key: 'requiredAmount', label: 'Required amount' },
  { key: 'trackedStat', label: 'Tracked stat' },
  { key: 'statType', label: 'Stat type' },
  { key: 'statGoal', label: 'Stat goal' },
  { key: 'trackingMode', label: 'Tracking mode' },
  { key: 'optional', label: 'Optional' },
  { key: 'category', label: 'Category' },
  { key: 'position', label: 'Board position' },
  { key: 'timedActivity', label: 'Timed activity' },
  { key: 'timeThresholdSeconds', label: 'Time cap (s)' },
  { key: 'partySize', label: 'Party size' },
  { key: 'minRaidLevel', label: 'Min raid level' },
  { key: 'partyTeamOnly', label: 'Whole party from the team' },
  { key: 'conditions', label: 'Conditions', json: true },
  { key: 'pvpMinLootValue', label: 'Min loot value (gp)' },
  { key: 'trackedItemIds', label: 'Tracked items', json: true },
  { key: 'itemRequirements', label: 'Item requirements', json: true },
  { key: 'groupMode', label: 'How sets combine' },
  { key: 'setsRequired', label: 'Sets required' },
  { key: 'countMode', label: 'How drops count' },
  { key: 'perKillCap', label: 'Max credits per kill' },
  { key: 'capBy', label: 'Capped by', json: true },
  { key: 'comboRule', label: 'Combo rule', json: true },
  { key: 'coopCredit', label: 'Shared kills' },
  { key: 'coopMinMembers', label: 'Min teammates per kill' },
  { key: 'acceptedSources', label: 'Accepted sources', json: true },
  { key: 'sourceNpcs', label: 'Source NPCs', json: true },
  { key: 'targetNpcs', label: 'Target selectors', json: true },
];

// Normalise a value for comparison: null/undefined/'' all collapse to null so "cleared vs never
// set" doesn't show as a spurious change; JSON strings are re-stringified in a stable form.
function normalize(v: unknown, json: boolean): unknown {
  if (v === undefined || v === null || v === '') return null;
  if (json && typeof v === 'string') {
    try {
      return JSON.stringify(JSON.parse(v));
    } catch {
      return v;
    }
  }
  return v;
}

/** Diff two tile rows over the audited fields. Returns only the fields that actually changed. */
export function diffTiles(before: Partial<TileRow>, after: Partial<TileRow>): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const { key, label, json } of AUDITED_FIELDS) {
    const from = normalize(before[key], !!json);
    const to = normalize(after[key], !!json);
    if (from !== to) {
      changes.push({ field: key as string, label, from: before[key] ?? null, to: after[key] ?? null });
    }
  }
  return changes;
}

/** Compact snapshot of a tile (audited fields only) for created/deleted rows. */
export function snapshotTile(tile: Partial<TileRow>): Record<string, unknown> {
  const snap: Record<string, unknown> = {};
  for (const { key } of AUDITED_FIELDS) {
    const v = tile[key];
    if (v !== undefined && v !== null && v !== '') snap[key as string] = v;
  }
  return snap;
}

export interface TileAuditEntry {
  eventId: number;
  action: TileAuditAction;
  tileId?: number | null;
  tileLabel?: string | null;
  changedFields?: FieldChange[];
  oldValue?: unknown;
  newValue?: unknown;
  actorUserId?: number | null;
  // Set when an 'updated' entry was made through the admin live-event override (editing a normally
  // frozen field on a running board). Stored in the otherwise-unused `newValue` for updated rows so
  // the history timeline can badge it — no schema change needed.
  liveOverride?: boolean;
  // Set when platform staff saved it from /staff/boards (lib/staffBoardEdit). Rides the same
  // `newValue` slot, so the clan's tile history can say Anvil staff made the change.
  platformStaff?: boolean;
}

/**
 * Record a tile-history entry. Fire-and-forget — never awaited on the mutation's happy path,
 * never throws. A 'updated' entry with no changed fields is dropped (nothing happened).
 */
export function logTileAudit(entry: TileAuditEntry): void {
  if (entry.action === 'updated' && (!entry.changedFields || entry.changedFields.length === 0)) {
    return;
  }
  db.insert(tileAuditLog)
    .values({
      eventId: entry.eventId,
      tileId: entry.tileId ?? null,
      tileLabel: entry.tileLabel ?? null,
      action: entry.action,
      changedFields:
        entry.changedFields && entry.changedFields.length ? JSON.stringify(entry.changedFields) : null,
      oldValue: entry.oldValue != null ? JSON.stringify(entry.oldValue) : null,
      // An 'updated' row never carries its own newValue snapshot, so we reuse it to flag a live
      // override (see TileAuditEntry.liveOverride). Any other action keeps its normal newValue.
      newValue: entry.liveOverride || entry.platformStaff
        ? JSON.stringify({ ...(entry.liveOverride ? { liveOverride: true } : {}), ...(entry.platformStaff ? { platformStaff: true } : {}) })
        : entry.newValue != null
          ? JSON.stringify(entry.newValue)
          : null,
      actorUserId: entry.actorUserId ?? null,
    })
    .catch(() => {});
}
