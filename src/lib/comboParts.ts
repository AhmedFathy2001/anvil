/**
 * A combo's parts as the editor holds them (components/ComboPartsField), and what a saved part sends
 * back in the combo's PUT. Pure: no database, no React, so the tile editor's payload mapping
 * (lib/tileEditorFields) and its tests share it.
 */
import type { ComboMode } from '@/lib/combo';
import type { ComboPartConfig, TileConfig } from '@/lib/types';

/** One part as the combo editor holds it. `key` is local; `id` names a saved part. */
export interface ComboPartDraft extends ComboPartConfig {
  key: string;
}

let seq = 0;
const nextKey = () => `part-${++seq}`;

/** A fresh, kind-less part. */
export function blankPart(base: TileConfig, n: number): ComboPartDraft {
  return {
    ...base,
    key: nextKey(),
    label: `Part ${n}`,
    description: null,
    tileType: 'standard',
    requiredAmount: null,
    trackedStat: null,
    statType: null,
    statGoal: null,
    statBasis: 'gain',
    trackingMode: 'team',
    trackedItemIds: null,
    itemRequirements: null,
    groupMode: null,
    setsRequired: null,
    countMode: null,
    perKillCap: null,
    coopCredit: null,
    coopMinMembers: null,
    sourceNpcs: null,
    targetNpcs: null,
    timedActivity: null,
    timeThresholdSeconds: null,
    partySize: null,
    minRaidLevel: null,
    partyTeamOnly: null,
    pvpMinLootValue: null,
    capBy: null,
    comboRule: null,
    parts: null,
    comboWeight: null,
    mission: false,
    missionRules: null,
    points: 0,
  } as ComboPartDraft;
}

export function draftsFromParts(parts: ComboPartConfig[] | null | undefined): ComboPartDraft[] {
  return (parts ?? []).map((p) => ({ ...p, key: nextKey() }));
}

/** The kind fields a saved part sends back in the combo's PUT (`parts[i]`). */
const PART_FIELDS = [
  'label', 'description', 'tileType', 'requiredAmount', 'trackedStat', 'statType', 'statGoal', 'statBasis', 'trackingMode',
  'trackedItemIds', 'itemRequirements', 'groupMode', 'setsRequired', 'countMode', 'perKillCap', 'coopCredit', 'coopMinMembers',
  'sourceNpcs', 'targetNpcs', 'timedActivity', 'timeThresholdSeconds', 'partySize', 'minRaidLevel', 'partyTeamOnly',
  'pvpMinLootValue', 'capBy', 'autoTrackDisabled', 'effortConfig',
  // A raid, run or kill part's own rules (its raids and waves, a start count): checked like a tile's.
  'conditions',
] as const;

/**
 * `pieces`: the combo scores each piece (lib/combo ComboRule.pieces), so the part's own points go
 * too. Otherwise they're left out and the part keeps whatever it has (never read).
 */
export function partPayload(p: ComboPartDraft, mode: ComboMode, pieces = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PART_FIELDS) if ((p as unknown as Record<string, unknown>)[k] !== undefined) out[k] = (p as unknown as Record<string, unknown>)[k];
  if (p.id != null) out.id = p.id;
  if (pieces) out.points = typeof p.points === 'number' && Number.isFinite(p.points) && p.points > 0 ? Math.round(p.points) : 0;
  out.comboWeight = mode === 'mix' && p.comboWeight != null && p.comboWeight > 0 && p.comboWeight < 1 ? p.comboWeight : null;
  return out;
}

