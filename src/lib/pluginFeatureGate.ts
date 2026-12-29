/**
 * "Coming soon": tile features the released Anvil plugin can't count yet.
 *
 * The released plugin (RELEASED_PLUGIN) sends no fight encounter, reads no ToA invocations and reports
 * no wave or delve runs. Those arrive with NEXT_PLUGIN. A tile can be set up with them now; it just
 * won't count until players have that plugin, so the editor, the board, the tile detail and the
 * in-game panel all say so.
 *
 * ON RELEASE: when 1.18.0 is live on the plugin hub, set RELEASED_PLUGIN to '1.18.0'. Every
 * "Coming soon" note then disappears by itself (tileComingSoon returns nothing), and the version
 * checks keep naming NEXT_PLUGIN as the minimum for these features.
 *
 * Pure: no database.
 */
import { isCompeteMeasure } from '@/lib/competeRules';
import { normalizeScoreRule, type ScoreRule } from '@/lib/competeScore';
import { normalizeGearRules, type GearRules } from '@/lib/gearRules';
import { isRunId, parseConditions, type TileConditions } from '@/lib/tileConditions';
import { normalizeInvocationRule } from '@/lib/toaInvocations';
import { compareVersions } from '@/lib/tileRequirementChecks';

/** The plugin on the hub today. Bump on release (see above). */
export const RELEASED_PLUGIN = '1.18.0';

/** The first plugin that sends fight encounters, ToA invocations and wave and delve runs. */
export const NEXT_PLUGIN = '1.18.0';

/** The first plugin that sends a drop's items with its value and keeps a Boss Rush's loot quiet. */
export const LOOT_ITEMS_PLUGIN = '1.19.0';

/** True while a Boss Rush's "stacks worth at least" loot rule cannot count yet (it needs the items). */
export function lootItemsPending(released: string = RELEASED_PLUGIN): boolean {
  const cmp = compareVersions(released, LOOT_ITEMS_PLUGIN);
  return cmp == null || cmp < 0;
}

/** True while NEXT_PLUGIN's features are unreleased. */
export function nextPluginPending(released: string = RELEASED_PLUGIN): boolean {
  const cmp = compareVersions(released, NEXT_PLUGIN);
  return cmp == null || cmp < 0;
}

/** The plain feature names a "Coming soon" note lists. */
export const COMING_SOON = {
  limits: 'gear and supply limits',
  measure: 'a contest judged on gear or supplies',
  invocations: 'ToA invocations',
  runs: 'wave and delve tiles',
} as const;

export type ComingSoonFeature = keyof typeof COMING_SOON;

/** The measures judged on the fight's encounter: gear, supplies, fight length. */
const ENCOUNTER_MEASURES = new Set(['cheapest', 'teamgear', 'supplies', 'food', 'longest']);

/** A score that weighs gear or supplies (or breaks ties on gear) needs the encounter too. */
function scoreNeedsEncounter(rule: ScoreRule | null | undefined): boolean {
  const r = normalizeScoreRule(rule);
  if (!r) return false;
  return !!(r.gear || r.team || r.heal || r.pots || r.ties?.includes('gear'));
}

/** Does this contest need the next plugin? */
export function measureComingSoon(compete: string | null | undefined, scoring?: ScoreRule | null, released: string = RELEASED_PLUGIN): boolean {
  if (!nextPluginPending(released) || !isCompeteMeasure(compete)) return false;
  if (ENCOUNTER_MEASURES.has(compete)) return true;
  return compete === 'score' && scoreNeedsEncounter(scoring);
}

export interface ComingSoonTile {
  tileType?: string | null;
  conditions?: string | TileConditions | null;
  compete?: string | null;
  scoring?: string | ScoreRule | null;
}

function parseScoring(raw: ComingSoonTile['scoring']): ScoreRule | null {
  if (!raw) return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as ScoreRule;
  } catch {
    return null;
  }
}

/**
 * Which features of this tile the released plugin can't count, in order; empty when it counts today
 * (or once RELEASED_PLUGIN reaches NEXT_PLUGIN).
 */
export function tileComingSoonFeatures(tile: ComingSoonTile, released: string = RELEASED_PLUGIN): ComingSoonFeature[] {
  if (!nextPluginPending(released)) return [];
  const c = typeof tile.conditions === 'string' || tile.conditions == null ? parseConditions(tile.conditions ?? null) : tile.conditions;
  const out: ComingSoonFeature[] = [];
  if (c?.raids?.some((p) => isRunId(p.raid) || p.depth != null)) out.push('runs');
  if (normalizeGearRules(c?.gear as GearRules | null | undefined)) out.push('limits');
  if (measureComingSoon(tile.compete, parseScoring(tile.scoring), released)) out.push('measure');
  if (normalizeInvocationRule(c?.toaInvos)) out.push('invocations');
  return out;
}

/** The plain reasons, e.g. ["gear and supply limits", "ToA invocations"]. Empty: it counts today. */
export function tileComingSoon(tile: ComingSoonTile, released: string = RELEASED_PLUGIN): string[] {
  return tileComingSoonFeatures(tile, released).map((f) => COMING_SOON[f]);
}

/** Every Coming soon note says the same thing. */
export const COMING_SOON_NOTE = 'Coming soon: this needs the next Anvil plugin update.';
/** The plugin panel row's short line (the row's `take`), text only. */
export const COMING_SOON_PANEL_LINE = 'Coming soon: needs the next plugin update';
export const COMING_SOON_EDITOR_NOTE = 'Coming soon: this needs the next Anvil plugin update. It can be set up now, but it won’t count until players have it.';

/** A "How it's won" start (lib/competeEditor TEMPLATES) that sets something the released plugin can't count. */
export function templateComingSoon(t: { measure?: string | null; scoring?: ScoreRule | null; gear?: GearRules | null }, released: string = RELEASED_PLUGIN): boolean {
  if (!nextPluginPending(released)) return false;
  return measureComingSoon(t.measure, t.scoring ?? null, released) || !!normalizeGearRules(t.gear ?? null);
}
