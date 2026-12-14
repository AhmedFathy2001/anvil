/**
 * The plugins a replay redraws, as a viewer's Plugins menu lists them: RuneLite's own, then the Plugin
 * Hub's. Only those the recording had on are offered, and a viewer can only hide one, never show what
 * the streamer's client didn't draw (the recorded settings decide that). Pure.
 */
import { HUBX_PLUGINS } from './hubx/registry';

// The overlay map (which recorded RuneLite overlays each catalog entry redraws) lives in ./overlayMap, import-free for the server.
export { DRAWN_OUTSIDE_CATALOG, OVERLAY_RENDERERS, overlayRenderer, overlaysNotDrawn, pluginsNotDrawn, readOverlayIds } from './overlayMap';
import type { PluginSettings, PluginTick } from './parse';

export type PluginKind = 'core' | 'hub';

export interface PluginEntry {
  id: string;
  label: string;
  kind: PluginKind;
}

/** A PluginSettings field and what it is called in RuneLite's plugin list. */
const CORE: readonly (readonly [keyof PluginSettings, string, string])[] = [
  ['ground', 'groundMarker', 'Ground Markers'],
  ['npcs', 'npcindicators', 'NPC Indicators'],
  ['tiles', 'tileindicators', 'Tile Indicators'],
  ['objects', 'objectindicators', 'Object Markers'],
  ['cursor', 'customcursor', 'Custom Cursor'],
  ['tags', 'inventorytags', 'Inventory Tags'],
  ['charges', 'itemCharge', 'Item Charges'],
  ['pouch', 'runepouch', 'Rune Pouch'],
  ['bars', 'statusbars', 'Status Bars'],
  ['aggro', 'npcUnaggroArea', 'NPC Aggression Timer'],
  ['opponent', 'opponentinfo', 'Opponent Information'],
  ['mouse', 'mousehighlight', 'Mouse Tooltips'],
  ['itemStats', 'itemstat', 'Item Stats'],
  ['regen', 'regenmeter', 'Regeneration Meter'],
  ['interact', 'interacthighlight', 'Interact Highlight'],
  ['players', 'playerindicators', 'Player Indicators'],
];
/** Hub plugins drawn from PluginSettings itself (hub.ts and the older ones in parse.ts). */
const HUB_FIELDS: readonly (readonly [keyof PluginSettings, string, string])[] = [
  ['radius', 'radiusmarkers', 'Radius Markers'],
  ['monsterHp', 'MonsterHP', 'Monster HP Percentage'],
];
const HUB_OLD: readonly (readonly [keyof PluginSettings['hub'], string, string])[] = [
  ['ttt', 'targettruetile', 'Target True Tile'],
  ['bnh', 'BetterNpcHighlight', 'Better NPC Highlight'],
  ['vanguards', 'vanguards', 'CoX Vanguards'],
  ['packs', 'tilepacks', 'Tile Packs'],
];
/** RuneLite's info boxes (every plugin's timers and counters), listed as one. */
export const INFO_BOXES = 'infoboxes';

/**
 * Every entry the menu can show, in its order. Built on first use: the hub modules import the painters,
 * which reach back here through the HUD, so the registry may not be set yet while modules load.
 */
let catalog: readonly PluginEntry[] | null = null;
let known: ReadonlySet<string> | null = null;
export function pluginCatalog(): readonly PluginEntry[] {
  return (catalog ??= [
    ...CORE.map(([, id, label]) => ({ id, label, kind: 'core' as const })),
    { id: INFO_BOXES, label: 'Info boxes', kind: 'core' as const },
    ...HUB_FIELDS.map(([, id, label]) => ({ id, label, kind: 'hub' as const })),
    ...HUB_OLD.map(([, id, label]) => ({ id, label, kind: 'hub' as const })),
    ...HUBX_PLUGINS.map((p) => ({ id: p.id, label: p.label, kind: p.hubName == null ? ('core' as const) : ('hub' as const) })),
  ]);
}
const isKnown = (id: string) => (known ??= new Set(pluginCatalog().map((p) => p.id))).has(id);

/** Only ids the catalog knows, each once, at most all of them (from storage or a saved segment: untrusted). */
export function normalizePluginIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const x of v) if (typeof x === 'string' && isKnown(x)) out.add(x);
  return [...out];
}

/** The ids a tick's settings have on. */
export function pluginsOnAt(t: PluginTick): string[] {
  const s = t.settings;
  const out: string[] = [];
  for (const [f, id] of CORE) if (s[f] != null) out.push(id);
  if (t.boxes.length) out.push(INFO_BOXES);
  for (const [f, id] of HUB_FIELDS) if (s[f] != null) out.push(id);
  for (const [f, id] of HUB_OLD) if (s.hub[f] != null) out.push(id);
  for (const p of HUBX_PLUGINS) if (s.hubx[p.id] != null) out.push(p.id);
  return out;
}

/** The catalog entries a recording had on at any tick (settings change rarely: each new one is read once). */
export function pluginsInRecording(tl: readonly PluginTick[] | null): PluginEntry[] {
  if (!tl) return [];
  const on = new Set<string>();
  let last: PluginSettings | null = null;
  let boxes = false;
  for (const t of tl) {
    if (!boxes && t.boxes.length) {
      boxes = true;
      on.add(INFO_BOXES);
    }
    if (t.settings === last) continue;
    last = t.settings;
    for (const id of pluginsOnAt(t)) on.add(id);
  }
  return pluginCatalog().filter((p) => on.has(p.id));
}

/** A tick with the hidden plugins off, as though the streamer had switched them off (the same tick when none is). */
export function maskTick(t: PluginTick, hidden: ReadonlySet<string>): PluginTick {
  if (!hidden.size) return t;
  return { ...t, settings: maskSettings(t.settings, hidden), boxes: hidden.has(INFO_BOXES) ? [] : t.boxes };
}

export function maskSettings(s: PluginSettings, hidden: ReadonlySet<string>): PluginSettings {
  if (!hidden.size) return s;
  const out: PluginSettings = { ...s, hub: { ...s.hub }, hubx: { ...s.hubx } };
  const o = out as unknown as Record<string, unknown>;
  for (const [f, id] of CORE) if (hidden.has(id)) o[f] = null;
  for (const [f, id] of HUB_FIELDS) if (hidden.has(id)) o[f] = null;
  for (const [f, id] of HUB_OLD) if (hidden.has(id)) (out.hub as unknown as Record<string, unknown>)[f] = null;
  for (const p of HUBX_PLUGINS) if (hidden.has(p.id)) delete (out.hubx as Record<string, unknown>)[p.id];
  return out;
}
