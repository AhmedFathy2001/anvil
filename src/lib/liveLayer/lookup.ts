/**
 * The facts behind an inspect card (server only): an item's name, bonuses and wear slot, an NPC's
 * combat stats and weaknesses, and a short wiki-style line, all from data Anvil already holds:
 *
 *   names        the game cache the 3D viewer is served from (lib/studio/itemFacts, npcNames)
 *   bonuses, NPC the wiki's infobox data we keep for the gear calculator (lib/dps/store: the staff
 *   stats        refresh, else the bundled src/data/gear*.json)
 *   price        our own GE price snapshots (lib/itemPrices)
 *   pictures     our image routes (/img/item, /img/wiki): never the wiki's own host
 *
 * Public game data: nothing about a person is read or kept. The route answers ids only; it never
 * learns whose gear the viewer is looking at.
 */

import bossImages from '@/data/bossImages.json';
import { itemAssetUrl, proxyWikiUrl } from '@/lib/assetUrls';
import { effectiveGearIndex } from '@/lib/dps/store';
import { serverLootOptions } from '@/lib/studio/itemFacts';
import { serverNpcInfo } from '@/lib/studio/npcNames';

import { bonusLines, itemBlurb, npcBlurb, weakStyles, type ItemCard, type NpcCard } from './inspect';

export { LOOKUP_MAX_IDS, readIds } from './inspect';

const bossImage = (name: string): string | null => {
  const url = (bossImages as Record<string, string>)[name.trim().toLowerCase()];
  return url ? proxyWikiUrl(url) : null;
};

export async function itemCards(ids: readonly number[]): Promise<ItemCard[]> {
  if (!ids.length) return [];
  const [facts, gear] = await Promise.all([serverLootOptions(), effectiveGearIndex().catch(() => null)]);
  return ids.map((id) => {
    const f = facts.item(id);
    const row = gear?.item(id) ?? null;
    const name = (row?.n ?? f?.name ?? `Item ${id}`).replace(/<[^>]*>/g, '').slice(0, 60);
    const price = f?.value ?? null;
    return {
      id,
      name,
      wearSlot: row?.s ?? null,
      bonuses: bonusLines(row?.b),
      speed: row?.sp ?? null,
      price,
      blurb: itemBlurb(name, row, price),
      icon: itemAssetUrl(id),
    };
  });
}

export async function npcCards(ids: readonly number[]): Promise<NpcCard[]> {
  if (!ids.length) return [];
  const [info, gear] = await Promise.all([serverNpcInfo().catch(() => () => null), effectiveGearIndex().catch(() => null)]);
  return ids.map((id) => {
    const i = info(id);
    const name = (i?.name && i.name !== 'null' ? i.name : `NPC ${id}`).replace(/<[^>]*>/g, '').slice(0, 60);
    const m = gear?.monster(name) ?? null;
    const weakTo = [...weakStyles(m?.d), ...(m?.ew ? [`${m.ew[0].toUpperCase()}${m.ew.slice(1)} spells`] : [])];
    return {
      id,
      name,
      combat: m?.cb ?? (i?.combatLevel || null),
      hitpoints: m?.hp ?? (i?.hitpoints || null),
      attributes: (m?.a ?? []).map((a) => a[0].toUpperCase() + a.slice(1)),
      weakTo,
      blurb: npcBlurb(m, name, i?.combatLevel ?? null),
      icon: bossImage(name),
    };
  });
}
