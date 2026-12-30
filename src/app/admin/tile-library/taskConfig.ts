import type { TileCsvRow } from '@/lib/csvTiles';
import type { ComboPartConfig, ItemRequirement, TileConfig } from '@/lib/types';
import { parseComboRule } from '@/lib/combo';
import { clanFetch } from '@/lib/clanFetch';
import { parseTileEffortConfig } from '@/lib/tileEffortConfig';
import { parseConditions } from '@/lib/tileConditions';

// Bridging the two shapes a task lives in.
//
// Storage keeps the canonical TileCsvRow (what the importer consumes when a task is drawn onto a
// board), while the tile editor works in TileConfig (resolved item ids, parsed arrays). Rather than
// storing both and letting them drift, we convert on the way in and out — and the only lossy step,
// item NAME → item id, is resolved through the same search endpoint the editor's own picker uses.

const EMPTY: TileConfig = {
  label: '',
  description: null,
  tileType: 'standard',
  requiredAmount: null,
  trackedStat: null,
  statType: null,
  statGoal: null,
  trackingMode: 'team',
  optional: false,
  autoTrackDisabled: false,
  trackedItemIds: null,
  itemRequirements: null,
  points: 1,
  effortConfig: null,
  category: null,
  sourceNpcs: null,
  targetNpcs: null,
  timedActivity: null,
  timeThresholdSeconds: null,
  partySize: null,
  minRaidLevel: null,
  partyTeamOnly: null,
  mission: false,
  missionRules: null,
  updatedAt: null,
};

/** A blank task, for "New task". */
export function blankTileConfig(): TileConfig {
  return { ...EMPTY };
}

function asArray(v: unknown): string[] | null {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return v.split(',').map((s) => s.trim()).filter(Boolean);
  return null;
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/**
 * Stored task → editable TileConfig. Item names are resolved to ids one lookup at a time; an item
 * that can't be resolved is dropped rather than saved as a broken reference, since a tile pointing
 * at item #0 would silently never complete.
 */
export async function toTileConfig(
  row: TileCsvRow,
  fallback: { label: string; points: number; category: string | null; description: string | null },
  /** Where item search lives — /api/library in the Anvil library editor (components/AuthoringApi). */
  lookupApi = '/api/admin',
): Promise<TileConfig> {
  const reqs: ItemRequirement[] = [];
  const items = Array.isArray(row.items) ? row.items : [];
  for (const it of items) {
    const count = it.count ?? 1;
    if (it.id) {
      reqs.push({ itemId: it.id, name: it.name || `Item #${it.id}`, requiredAmount: count, group: it.group ?? null, groupRequire: it.groupRequire ?? null });
      continue;
    }
    if (!it.name) continue;
    try {
      const res = await clanFetch(`${lookupApi}/items-search?q=${encodeURIComponent(it.name)}`);
      const results: { id: number; name: string }[] = res.ok ? await res.json() : [];
      const hit =
        results.find((r) => r.name.toLowerCase() === it.name.toLowerCase()) ?? results[0] ?? null;
      if (hit) reqs.push({ itemId: hit.id, name: hit.name, requiredAmount: count, group: it.group ?? null, groupRequire: it.groupRequire ?? null });
    } catch {
      /* unresolvable — skip it rather than persist a dead id */
    }
  }

  // Same reading the importer uses (api tiles/import): a row with a total is a drop POOL — any of the
  // items counts toward it — and one without is a collection where each item needs its own count. A
  // single ungrouped item is a pool of one. Always building itemRequirements made every library drop,
  // "Dragon boots" included, open in the editor as an "Item set (all of these)".
  const amount = asNumber(row.requiredAmount);
  const asPool = reqs.length > 0 && (amount != null || (reqs.length === 1 && !reqs[0].group));
  const poolAmount = amount ?? (asPool ? reqs[0].requiredAmount : null);

  // A combo (lib/combo) carries its rule and its parts, each a whole task of its own. Without these a
  // saved combo reopened as an empty one and went onto a board with no parts.
  const combo = row.tileType === 'combo';
  const parts: ComboPartConfig[] = [];
  if (combo && Array.isArray(row.parts)) {
    for (const part of row.parts) {
      const cfg = await toTileConfig(part, { label: part.label ?? 'Part', points: 0, category: null, description: part.description ?? null }, lookupApi);
      parts.push({ ...cfg, comboRule: null, parts: null, comboWeight: asNumber(part.comboWeight) } as ComboPartConfig);
    }
  }

  return {
    ...EMPTY,
    comboRule: combo ? parseComboRule(row.comboRule) : null,
    parts: combo ? parts : null,
    statBasis: row.statBasis === 'milestone' ? 'milestone' : 'gain',
    capBy: Array.isArray(row.capBy) && row.capBy.length ? row.capBy : null,
    label: row.label ?? fallback.label,
    description: row.description ?? fallback.description,
    tileType: row.tileType || 'standard',
    requiredAmount: asPool ? poolAmount : amount,
    trackedStat: row.trackedStat ?? null,
    statType: row.statType ?? null,
    statGoal: asNumber(row.statGoal),
    optional: !!row.optional,
    points: asNumber(row.points) ?? fallback.points,
    tier: row.tier ?? null,
    effortConfig: parseTileEffortConfig(row.effortConfig),
    category: row.category ?? fallback.category,
    targetNpcs: asArray(row.targetNpcs),
    timedActivity: row.timedActivity ?? null,
    timeThresholdSeconds: asNumber(row.timeThresholdSeconds),
    itemRequirements: reqs.length && !asPool ? reqs : null,
    trackedItemIds: reqs.length ? reqs.map((r) => r.itemId) : null,
    groupMode: row.groupMode === 'all' ? 'all' : null,
    setsRequired: asNumber(row.setsRequired),
    countMode: row.countMode === 'distinct' ? 'distinct' : null,
    perKillCap: asNumber(row.perKillCap),
    coopCredit: row.coopCredit === 'per-kill' ? 'per-kill' : null,
    coopMinMembers: asNumber(row.coopMinMembers),
    conditions: parseConditions(row.conditions),
  };
}

/**
 * The editor's save payload → a stored TileCsvRow. Item ids ride along with their names so a later
 * read doesn't have to re-resolve, and the importer prefers the id when both are present.
 */
export function payloadToCsvRow(payload: Record<string, unknown>): TileCsvRow {
  const reqs = (payload.itemRequirements as ItemRequirement[] | null) ?? null;
  const ids = (payload.trackedItemIds as number[] | null) ?? null;

  const items = reqs?.length
    ? reqs.map((r) => ({
        name: r.name,
        count: r.requiredAmount ?? 1,
        id: r.itemId,
        group: r.group ?? undefined,
        groupRequire: r.groupRequire ?? undefined,
      }))
    : ids?.length
      ? ids.map((id) => ({ name: '', count: 1, id }))
      : null;

  const row: TileCsvRow = {
    label: (payload.label as string) ?? '',
    description: (payload.description as string | null) ?? null,
    tileType: (payload.tileType as string) || 'standard',
    requiredAmount: (payload.requiredAmount as number | null) ?? null,
    points: (payload.points as number | null) ?? null,
    tier: (payload.tier as string | null) ?? null,
    effortConfig: parseTileEffortConfig(payload.effortConfig),
    category: (payload.category as string | null) ?? null,
    optional: !!payload.optional,
    trackedStat: (payload.trackedStat as string | null) ?? null,
    statType: (payload.statType as string | null) ?? null,
    statGoal: (payload.statGoal as number | null) ?? null,
    targetNpcs: (payload.targetNpcs as string[] | null) ?? null,
    timedActivity: (payload.timedActivity as string | null) ?? null,
    timeThresholdSeconds: (payload.timeThresholdSeconds as number | null) ?? null,
    items,
    // Only stored when it isn't the default, so a plain collection's library row is unchanged.
    groupMode: payload.groupMode === 'all' ? 'all' : null,
    setsRequired: typeof payload.setsRequired === 'number' && payload.setsRequired > 1 ? payload.setsRequired : null,
    countMode: payload.countMode === 'distinct' ? 'distinct' : null,
    perKillCap: (payload.perKillCap as number | null) ?? null,
    coopCredit: payload.coopCredit === 'per-kill' ? 'per-kill' : null,
    coopMinMembers: (payload.coopMinMembers as number | null) ?? null,
    statBasis: payload.statBasis === 'milestone' ? 'milestone' : null,
    capBy: Array.isArray(payload.capBy) && payload.capBy.length ? (payload.capBy as string[]) : null,
    conditions: parseConditions(payload.conditions),
  };
  // A combo keeps its rule and its parts, each stored as a row of its own (the importer reads them back).
  if (row.tileType === 'combo') {
    row.comboRule = parseComboRule(payload.comboRule);
    const pieces = row.comboRule.pieces === true;
    row.parts = (Array.isArray(payload.parts) ? (payload.parts as Record<string, unknown>[]) : []).map((part) => {
      const out = payloadToCsvRow(part);
      if (!pieces) delete out.points;
      if (typeof part.comboWeight === 'number') out.comboWeight = part.comboWeight;
      return out;
    });
  }

  // Drop empties so a stored task stays readable as a seed pack.
  (Object.keys(row) as (keyof TileCsvRow)[]).forEach((k) => {
    const v = row[k];
    if (v === null || v === undefined || v === '' || v === false) delete row[k];
  });
  return row;
}
