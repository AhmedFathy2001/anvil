// The classic tile form (the docked side panel's editor, components/TileTrackingConfig 'classic'):
// the long, set-it-by-hand form. It edits the same fields and saves through the same payload builder
// (lib/tileEditorFields buildTilePayload) as the large editor; it only leaves some of them off the
// page. Those are never reset: the form holds every field the tile loaded with and sends them back
// untouched. This names the ones it doesn't show, so the panel can say so.

import { COMPETE_LABEL, isCompeteMeasure } from '@/lib/competeRules';
import { normalizeGearRules, type GearRules } from '@/lib/gearRules';

/** The saved shape this reads: a tile payload from buildTilePayload (or a tile row parsed the same way). */
export interface ClassicPayloadView {
  tileType?: unknown;
  compete?: unknown;
  firstOnly?: unknown;
  places?: unknown;
  conditions?: unknown;
}

/** The raid and wave picker shows these gear keys (its rooms and bosses); every other one is a Limit. */
const RAID_FORM_GEAR_KEYS: (keyof GearRules)[] = ['rooms', 'unsure'];

/**
 * The settings a tile will save with that the classic form has no control for, in plain words, in the
 * order the large editor shows them. Empty when the classic form shows everything the tile uses.
 */
export function classicHiddenSettings(payload: ClassicPayloadView): string[] {
  const out: string[] = [];
  if (payload.firstOnly === true) out.push('First to finish');
  if (isCompeteMeasure(payload.compete)) out.push(COMPETE_LABEL[payload.compete]);
  if (Array.isArray(payload.places) && payload.places.length > 0) out.push('Points by place');
  const conditions = conditionsOf(payload.conditions);
  const gear = conditions?.gear ? { ...conditions.gear } : null;
  if (gear && payload.tileType === 'raid') for (const k of RAID_FORM_GEAR_KEYS) delete gear[k];
  if (gear && normalizeGearRules(gear)) out.push('Limits');
  return out;
}

function conditionsOf(raw: unknown): { gear?: GearRules | null } | null {
  if (typeof raw === 'string') {
    try {
      return conditionsOf(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return raw && typeof raw === 'object' ? (raw as { gear?: GearRules | null }) : null;
}

/** The panel's note for those settings, or null when there are none. */
export function classicHiddenNote(hidden: string[], canOpenLarge: boolean): string | null {
  if (hidden.length === 0) return null;
  const list = hidden.join(', ');
  return canOpenLarge
    ? `This tile uses settings only the large editor shows: ${list}. They are kept as they are when you save here. Open large to change them.`
    : `This uses settings this form doesn't show: ${list}. They are kept as they are when you save.`;
}
