// EVENT TYPE ROLLOUT. Each kind of event on "What are you running?" (lib/formatCatalog FORMAT_CARDS)
// can be held back from clans while it is tried out: open to everyone (the default, nothing stored),
// only to the clans staff list (try it on our own clan first), or to nobody. Platform staff set it at
// /staff/rollouts. Beta is for trying a build at all; this is for trying a type on real clans on
// production before the rest get it.
//
// What a held-back type hides: its card on both New event pickers, and creating one (the event and
// weekly APIs refuse it). Boards already made keep working; this only stops new ones.
//
// Pure: no database. lib/eventTypeRollout reads and writes the stored value.

import type { FormatKey } from '@/lib/formatCatalog';
import { modeKeyFor } from '@/lib/eventModes';

export type RolloutStage = 'everyone' | 'clans' | 'nobody';

export interface TypeRollout {
  stage: RolloutStage;
  /** The clans that have it while `stage` is 'clans'. */
  clans: number[];
}

/** Only the types held back are stored; a type missing from the map is open to everyone. */
export type RolloutMap = Partial<Record<FormatKey, TypeRollout>>;

/** The platform_settings key holding the map, as JSON. */
export const EVENT_TYPE_ROLLOUT_KEY = 'event_type_rollout';
export const EVENT_TYPE_ROLLOUT_AUDIT = 'platform_event_type_rollout';
export const EVENT_TYPE_HELD_ERROR = 'That event type isn’t open to your clan yet.';

const STAGES: readonly RolloutStage[] = ['everyone', 'clans', 'nobody'];

export function isRolloutStage(v: unknown): v is RolloutStage {
  return typeof v === 'string' && (STAGES as readonly string[]).includes(v);
}

function cleanClans(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

/** Parse the stored map. Anything unreadable is dropped, so a bad row opens a type rather than hiding it. */
export function parseRolloutMap(raw: string | null | undefined, known: readonly string[]): RolloutMap {
  if (!raw) return {};
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out: RolloutMap = {};
  for (const [key, v] of Object.entries(obj as Record<string, unknown>)) {
    if (!known.includes(key) || !v || typeof v !== 'object') continue;
    const r = v as { stage?: unknown; clans?: unknown };
    if (!isRolloutStage(r.stage) || r.stage === 'everyone') continue;
    out[key as FormatKey] = { stage: r.stage, clans: cleanClans(r.clans) };
  }
  return out;
}

/** The map with one type set. Setting 'everyone' removes it. */
export function withRollout(map: RolloutMap, key: FormatKey, next: TypeRollout): RolloutMap {
  const out: RolloutMap = { ...map };
  if (next.stage === 'everyone') delete out[key];
  else out[key] = { stage: next.stage, clans: cleanClans(next.clans) };
  return out;
}

/** May this clan create this type? */
export function typeOpenTo(map: RolloutMap, key: FormatKey, clanId: number | null | undefined): boolean {
  const r = map[key];
  if (!r) return true;
  if (r.stage === 'nobody') return false;
  return clanId != null && r.clans.includes(clanId);
}

/**
 * The picker card a new board is, from what the event API is sent: the same resolution a stored
 * board gets (lib/eventModes modeKeyFor), with a solo classic board as its own card.
 */
export function formatKeyForBoard(input: { format?: unknown; scoringMode?: unknown; rules?: unknown; teamPlacement?: unknown }): FormatKey {
  const rules = input.rules && typeof input.rules === 'object' ? JSON.stringify(input.rules) : typeof input.rules === 'string' ? input.rules : null;
  const mode = modeKeyFor(typeof input.format === 'string' ? input.format : null, typeof input.scoringMode === 'string' ? input.scoringMode : null, rules);
  if (mode === 'classic' && input.teamPlacement === 'solo') return 'solo';
  return mode;
}

/** The picker card a new weekly competition is (api/admin/weekly `type`, and a hunt's rule). */
export function formatKeyForWeekly(type: unknown, huntRule?: unknown): FormatKey | null {
  if (type === 'skill') return 'sotw';
  if (type === 'boss') return 'botw';
  if (type === 'efficiency') return 'efficiency';
  if (type === 'hunt') return huntRule === 'rush' ? 'rush' : 'hunt';
  return null;
}
