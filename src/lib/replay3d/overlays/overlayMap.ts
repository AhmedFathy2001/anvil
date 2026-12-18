/**
 * THE OVERLAY MAP: which of the RuneLite overlays a recording names (`ov`, Anvil Reel) the site redraws, and with
 * which renderer (a plugin id in the overlays catalog, catalog.ts, which re-exports this). Pure, with no imports,
 * so the server reads it at upload without loading the painters.
 *
 * An overlay id is "<plugin name>/<overlay name>": the plugin's name as RuneLite's plugin list shows it, then
 * the overlay's own name (its class's simple name unless the overlay names itself).
 *
 * TO ADD A REDRAW (one line here, nothing else):
 *   1. Build the renderer and list it in the catalog (catalog.ts CORE/HUB lists, or hubx/registry.ts).
 *   2. Add its overlay ids below, each pointing at that catalog id. Use the exact id from a recording when you
 *      know it ("Ground Items/GroundItemsOverlay"); "<plugin name>/*" covers every overlay of a plugin. An exact
 *      line wins over a "/*" line, so a plugin with one overlay drawn and one not takes the exact line plus a
 *      `null` for the other.
 *   3. /staff/overlays shows the overlays seen but not drawn, by how many people use them: the list to pick from.
 *
 * `null`: seen, deliberately not drawn (counted as drawn, so it never shows as missing).
 * A value is a catalog id, or one of DRAWN_OUTSIDE_CATALOG (redrawn always, not in the viewer's Plugins menu).
 */
export const DRAWN_OUTSIDE_CATALOG: readonly string[] = ['grounditems'];

export const OVERLAY_RENDERERS: Readonly<Record<string, string | null>> = {
  // RuneLite's own plugins (class names checked against the client).
  'Ground Markers/GroundMarkerOverlay': 'groundMarker',
  'Tile Indicators/TileIndicatorsOverlay': 'tileindicators',
  'Object Markers/ObjectIndicatorsOverlay': 'objectindicators',
  'Inventory Tags/InventoryTagsOverlay': 'inventorytags',
  'Item Charges/ItemChargeOverlay': 'itemCharge',
  'Rune Pouch/RunepouchOverlay': 'runepouch',
  'Status Bars/StatusBarsOverlay': 'statusbars',
  'NPC Aggression Timer/NpcAggroAreaOverlay': 'npcUnaggroArea',
  'Opponent Information/OpponentInfoOverlay': 'opponentinfo',
  'Mouse Tooltips/MouseHighlightOverlay': 'mousehighlight',
  'Item Stats/ItemStatOverlay': 'itemstat',
  'Regeneration Meter/RegenMeterOverlay': 'regenmeter',
  'Interact Highlight/InteractHighlightOverlay': 'interacthighlight',
  'Player Indicators/PlayerIndicatorsOverlay': 'playerindicators',
  'Player Indicators/PlayerIndicatorsTileOverlay': 'playerindicators',
  'Ground Items/GroundItemsOverlay': 'grounditems',
  'Party/PartyStatusOverlay': 'partyStatus',
  'XP Globes/XpGlobesOverlay': 'xpGlobes',
  // Prayer: the flick helper on the orb only (its dose ring and prayer bar aren't drawn yet).
  'Prayer/PrayerFlickOverlay': 'prayerFlick',
  'FPS Control/FpsOverlay': 'fpsControl',
  // Agility: obstacle and shortcut clickboxes, traps, marks of grace (its lap counter and Agility Arena timer aren't drawn yet).
  'Agility/AgilityOverlay': 'agility',
  // Plugin Hub plugins, by plugin name (their overlays' class names aren't checked yet: make them exact when known).
  'Radius Markers/*': 'radiusmarkers',
  'Target True Tile/*': 'targettruetile',
  'Better NPC Highlight/*': 'BetterNpcHighlight',
  'Chat Fade/*': 'chatFade',
  'Crab Solver/*': 'crabSolver',
  'Prayer Markers/*': 'prayerMarkers',
  'Unpotted Reminder/*': 'unpottedReminder',
  'Vengeance Helper/*': 'vengeanceHelper',
  'Custom Vital Bars/*': 'vitalBars',
  'Customizable XP Drops/*': 'xpDrops',
  'Tombs of Amascut/*': 'toaQol',
  'CoX Vanguards/CoxVanguardsHighlight': 'vanguards',
  'Wilderness Lines/WildernessLinesOverlay': 'wildernessLines',
  // Line Markers: the lines on the ground (its minimap and world map lines aren't drawn yet).
  'Line Markers/LineMarkerSceneOverlay': 'lineMarkers',
  'Amulet Of Bounty Alerter/AmuletOfBountyOverlay': 'amuletOfBounty',
  'Amulet Of Bounty Alerter/AmuletItemOverlay': 'amuletOfBounty',
  'Protect Item Notify/ProtectItemNotifyOverlay': 'protectItemNotify',
  'Imbued Heart Notifier/ImbuedHeartNotifierOverlay': 'imbuedHeart',
  // Attack Timer Metronome: the tick count over the player (its attack bar, off by default, isn't drawn yet).
  'Attack Timer Metronome/AttackTimerMetronomeTileOverlay': 'attackTimer',
  // Timers CA: the fight times panel, and Duke Sucellus's respawn ticks over the player.
  'Timers CA/TimersCAPanelOverlay': 'timersCa',
  'Timers CA/TimersCAOverlay': 'timersCa',
  'Collection Log Luck/CollectionLogWidgetItemOverlay': 'collectionLogLuck',
  // Anvil's own: never part of the picture.
  'Anvil Reel/*': null,
  'Anvil/*': null,
};

/** An overlay id as Reel writes it: printable, "plugin/overlay", at most 64 characters. */
const OVERLAY_ID = /^[\w .()'-]{1,60}\/[\w .()'-]{1,60}$/;

/** The renderer for an overlay id: a catalog plugin id, null (deliberately not drawn), or undefined (not drawn yet). */
export function overlayRenderer(id: string): string | null | undefined {
  if (id in OVERLAY_RENDERERS) return OVERLAY_RENDERERS[id];
  const plugin = id.slice(0, id.indexOf('/'));
  const any = `${plugin}/*`;
  return any in OVERLAY_RENDERERS ? OVERLAY_RENDERERS[any] : undefined;
}

/** A recorded `ov` list's well-formed ids, each once, at most 60 (the tape is untrusted). */
export function readOverlayIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const x of v) if (typeof x === 'string' && x.length <= 64 && OVERLAY_ID.test(x) && out.size < 60) out.add(x);
  return [...out];
}

/** Of a recording's frames, the overlays it showed drawn that the site doesn't redraw yet, sorted. */
export function overlaysNotDrawn(frames: unknown): string[] {
  const out = new Set<string>();
  if (!Array.isArray(frames)) return [];
  for (const f of frames) {
    const hud = Array.isArray(f) ? f[5] : null;
    if (!hud || typeof hud !== 'object' || Array.isArray(hud) || !('ov' in hud)) continue;
    for (const id of readOverlayIds((hud as { ov: unknown }).ov)) if (overlayRenderer(id) === undefined) out.add(id);
    if (out.size >= 60) break;
  }
  return [...out].sort();
}

/** The recorder's note: "2 plugins on screen aren't shown here yet" (null when none), the names go on hover. */
export function overlayNoteLine(plugins: readonly string[]): string | null {
  if (!plugins.length) return null;
  return plugins.length === 1 ? '1 plugin on screen isn’t shown here yet' : `${plugins.length} plugins on screen aren’t shown here yet`;
}

/** "2 plugins on screen aren't shown here yet": the plugins (not overlays) of a not-drawn list, by name, each once. */
export function pluginsNotDrawn(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.slice(0, id.indexOf('/'))).filter(Boolean))].sort();
}
