/**
 * The player's own interface over a replay (inventory, worn equipment, prayers, orbs, xp drops),
 * from the replay's `ui` data and the game cache's sprites, fonts and item models.
 *
 *   await prefetchHud(cache, replay.frames);              // items' configs and models, sprites, fonts
 *   const assets = new HudAssets(cache);
 *   const timeline = hudTimeline(replay.frames);          // the state at every tick
 *   drawHud(ctx, hudFrame(timeline, t), { width, height, scale, tab: 'inventory', assets }, t);
 */
export { drawHud, drawPointer, drawSide, TAB_BY_INDEX, TAB_GROUP, fitHud, hudFrame, hudRects, hudTabAt, hudTabRects, HudAssets, renderHudRegions, XP_DROP_TICKS } from './draw';
export type { HudFrame, HudLayout, HudRegion, HudTab } from './draw';
export { GlyphFont } from './font';
export { renderItemIcon, stackText, type PixelSprite } from './itemIcon';
export { FONT, hudNeeds, hudObjIds, hudSpriteIds, PRAYERS, SKILL_ICONS, SPRITE, type HudNeeds } from './plan';
export { prefetchHud, type HudPrefetchStats } from './prefetch';
export { chatIconKeys } from './chatIcons';
export { pluginImage } from './pluginSprites';
export { hudExtrasTimeline, maskExtras, type HudExtras } from './runelite';
export { maskSettings } from '../overlays/catalog';
export { decodeSprites, type SpriteFrame } from './sprites';
export { applyHudPatch, parseSide, EMPTY_HUD, hudStateAt, hudTimeline, prayerOn, recentXp } from './state';
export { parseMusic, parseSounds } from './state';
export type { SideItem, HudItem, HudMusic, HudOrbs, HudPatch, HudState, HudXpDrop, HudXpEvent, ReplaySound } from './state';
export { parseScrollLayers, parseScrollSamples, scrollSide, type ScrollLayer, type ScrollSample } from './scroll';
export { Surface } from './surface';
export { IF_CHAT, IF_MODERN, IF_ORBS, minimapOffset, onRecordedInterface, modernLayout, type HudWorld, type MinimapIcon, type MinimapImage, type ModernLayout } from './modern';
export { decodeMapElementSprite, destinationsByTick, DOT, expandedLoadingByTick, expandedSceneOf, pohIconsByTick, groundItemTilesByTick, loadMinimapIcons, lookTeam, mapIconSpots, minimapBounds, minimapImage, minimapImageOf, playerDot, recordedLocsByTick, recordedLocsKey, wideMinimapImage, type MapTiles, type RecordedLocs } from './minimap';
