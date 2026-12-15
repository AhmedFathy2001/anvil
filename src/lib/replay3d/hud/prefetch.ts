/**
 * Fetches what the interface overlay draws: the item configs and inventory models of every item the
 * replay's inventory and equipment hold, the texture definitions and the sprites of the textures item
 * models paint, and the interface sprites and fonts (plan.ts). Groups the scene already
 * fetched are not fetched twice.
 */
import { HUD_FONT_METRICS, HUD_INTERFACES, PIN_INTERFACES } from '../cachePaths';
import { CONFIG, IDX, type ReplayCache } from '../cache';
import type { GroupRef } from '../flatStore';
import { iconModelIds, iconTextureIds } from './itemIcon';
import { hudNeeds, MOD_ICONS, type HudModelNeeds, type HudNeeds } from './plan';
import { PIN_FRAME_SPRITES, PIN_GROUP } from './pinScreen';
import { chatIconNumbers, rankChatIcon } from './chatIcons';
import { HudAssets } from './draw';
import { prefetchPluginSprites } from './pluginSprites';
import { decodeIntEnum, ENUM_GROUP } from '../overlays/players';
import { npcHeadModelIds, playerHeadModelIds } from './modelWidget';
import { prefetchSeqs } from '../prefetch';
import { lookKeyOf, parseLooks, type PlayerLooks } from '../planner';

export interface HudPrefetchStats {
  bytes: number;
  requests: number;
  needs: HudNeeds;
}

export async function prefetchHud(
  cache: ReplayCache,
  frames: readonly (readonly unknown[])[],
  opts: { signal?: AbortSignal; looks?: Record<string, unknown> } = {},
): Promise<HudPrefetchStats> {
  const { store } = cache;
  const b0 = store.bytesFetched;
  const r0 = store.requests;
  const needs = hudNeeds(frames);
  await store.fetchGroups(
    [
      [IDX.META, IDX.CONFIGS],
      [IDX.META, IDX.TEXTURES],
      [IDX.META, IDX.INTERFACES],
    ],
    opts.signal,
  );
  await prefetchFontMetrics(cache, HUD_FONT_METRICS, opts.signal);
  // The game's own layouts (widgets.ts), then the sprites they draw.
  await store.fetchGroups(
    HUD_INTERFACES.map((g) => [IDX.INTERFACES, g] as const),
    opts.signal,
  );
  for (const g of HUD_INTERFACES) for (const w of cache.interfaceWidgets(g).values()) if (w.sprite >= 0 && !needs.spriteIds.includes(w.sprite)) needs.spriteIds.push(w.sprite);
  // The bank PIN (drawn empty from its layout, pinScreen.ts): its layout, the top levels it sits in, its sprites
  // and fonts. A cache that lacks them (fetched by fetch-hud.ts) leaves the PIN undrawn, nothing else.
  if (needs.pin)
    try {
      await store.fetchGroups(
        PIN_INTERFACES.map((g) => [IDX.INTERFACES, g] as const),
        opts.signal,
      );
      for (const w of cache.interfaceWidgets(PIN_GROUP).values())
        for (const s of [w.sprite, w.font]) if (s >= 0 && !needs.spriteIds.includes(s)) needs.spriteIds.push(s);
      for (const s of [...Object.values(PIN_FRAME_SPRITES)].flat()) if (!needs.spriteIds.includes(s)) needs.spriteIds.push(s);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
    }
  // The chat icons (<img=n> in chat lines and names; plan.ts MOD_ICONS, chatIcons.ts): the mod icons, and the
  // rank icons RuneLite numbers after them (their enums, then their sprites).
  if (!needs.spriteIds.includes(MOD_ICONS)) needs.spriteIds.push(MOD_ICONS);
  const icons = chatIconNumbers(frames);
  if (icons.some((n) => n >= 32))
    try {
      await store.fetchGroups([[IDX.SPRITES, MOD_ICONS], [IDX.META, IDX.CONFIGS], [IDX.CONFIGS, ENUM_GROUP]], opts.signal);
      const mod = new HudAssets(cache).frames(MOD_ICONS)?.length ?? 0;
      const enums = (id: number) => {
        const f = cache.configArchive(ENUM_GROUP).getFile(id);
        return f ? decodeIntEnum(f.data) : null;
      };
      for (const n of icons) {
        const r = rankChatIcon(n, mod, enums);
        if (r && !needs.spriteIds.includes(r.sprite)) needs.spriteIds.push(r.sprite);
      }
    } catch (e) {
      if (opts.signal?.aborted) throw e;
    }
  const first: GroupRef[] = needs.spriteIds.map((s) => [IDX.SPRITES, s] as const);
  if (needs.objIds.length) first.push([IDX.CONFIGS, CONFIG.OBJ], [IDX.TEXTURES, 0]);
  await store.fetchGroups(first, opts.signal);
  if (needs.objIds.length) {
    const models = new Set<number>();
    for (const id of needs.objIds) for (const m of iconModelIds(cache, id)) models.add(m);
    await store.fetchGroups(
      [...models].map((m) => [IDX.MODELS, m] as const),
      opts.signal,
    );
    // The sprites of the textures those models paint (icons draw textured faces with the texture).
    const defs = cache.textures.definitions;
    const sprites = new Set<number>();
    for (const id of needs.objIds) for (const t of iconTextureIds(cache, id)) for (const s of defs.get(t)?.spriteIds ?? []) sprites.add(s);
    await store.fetchGroups(
      [...sprites].map((s) => [IDX.SPRITES, s] as const),
      opts.signal,
    );
  }
  await prefetchWidgetModels(cache, frames, needs.models, opts.looks, opts.signal);
  // Plugins' own sprites the interface shows (wsi: Nexus Map's world map) and chat icons (ci: the Anvil plugin's), from the site's image store.
  await prefetchPluginSprites(cache, frames, { signal: opts.signal });
  return { bytes: store.bytesFetched - b0, requests: store.requests - r0, needs };
}

/**
 * The interface models' configs (npcs, items, kits, seqs), their models (npc and player chatheads,
 * plain models, items' inventory models) and their animations' frames and skeletons.
 */
async function prefetchWidgetModels(
  cache: ReplayCache,
  frames: readonly (readonly unknown[])[],
  m: HudModelNeeds,
  looks: Record<string, unknown> | undefined,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = cache;
  // The player's looks its chathead can wear (every look the `me` actor had).
  const mine: PlayerLooks[] = [];
  if (m.playerHead) {
    const keys = new Set<string>();
    for (const f of frames) {
      const me = Array.isArray(f[2]) ? (f[2] as unknown[][]).find((a) => Array.isArray(a) && a[0] === 'me') : undefined;
      if (me) keys.add(lookKeyOf(me));
    }
    for (const k of keys) {
      const l = parseLooks(looks?.[k]);
      if (l) mine.push(l);
    }
  }
  const configs: number[] = [];
  if (m.npcIds.length) configs.push(CONFIG.NPC, CONFIG.VARBIT);
  if (m.objIds.length || mine.length) configs.push(CONFIG.OBJ);
  if (mine.length) configs.push(CONFIG.IDK);
  if (m.seqIds.length) configs.push(CONFIG.SEQ);
  if (!configs.length && !m.modelIds.length) return;
  await store.fetchGroups([[IDX.META, IDX.CONFIGS], [IDX.META, IDX.TEXTURES], [IDX.TEXTURES, 0], ...configs.map((g) => [IDX.CONFIGS, g] as const)], signal);
  const models = new Set<number>(m.modelIds);
  const add = (ids: number[]) => ids.forEach((id) => models.add(id));
  for (const id of m.npcIds) add(npcHeadModelIds(cache, id));
  for (const id of m.objIds) add(iconModelIds(cache, id));
  for (const l of mine) add(playerHeadModelIds(cache, l));
  await store.fetchGroups(
    [...models].map((id) => [IDX.MODELS, id] as const),
    signal,
  );
  await prefetchSeqs(cache, m.seqIds, signal);
}

/** Fetches fonts' metrics (index 13) when the cache serves them; text falls back to estimated spacing otherwise. */
export async function prefetchFontMetrics(cache: ReplayCache, ids: readonly number[], signal?: AbortSignal): Promise<void> {
  try {
    await cache.store.fetchGroups([[IDX.META, IDX.FONT_METRICS]], signal);
    await cache.store.fetchGroups(ids.map((id) => [IDX.FONT_METRICS, id] as const), signal);
  } catch (e) {
    if (signal?.aborted) throw e;
  }
}
