/**
 * Fetches what the interface overlay draws: the item configs and inventory models of every item the
 * replay's inventory and equipment hold, the texture definitions (textured item faces take their
 * texture's average colour), and the interface sprites and fonts (plan.ts). Groups the scene already
 * fetched are not fetched twice.
 */
import { HUD_FONT_METRICS, HUD_INTERFACES } from '../cachePaths';
import { CONFIG, IDX, type ReplayCache } from '../cache';
import type { GroupRef } from '../flatStore';
import { iconModelIds } from './itemIcon';
import { hudNeeds, type HudNeeds } from './plan';

export interface HudPrefetchStats {
  bytes: number;
  requests: number;
  needs: HudNeeds;
}

export async function prefetchHud(
  cache: ReplayCache,
  frames: readonly (readonly unknown[])[],
  opts: { signal?: AbortSignal } = {},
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
  }
  return { bytes: store.bytesFetched - b0, requests: store.requests - r0, needs };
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
