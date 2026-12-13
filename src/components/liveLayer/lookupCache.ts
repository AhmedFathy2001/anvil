'use client';

import { useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import type { ItemCard, NpcCard } from '@/lib/liveLayer/inspect';
import type { StatsPart } from '@/lib/liveLayer/stats';
import type { ItemFacts } from '@/lib/studio/loot';

/**
 * The inspect cards' facts, fetched by id from /api/live/layer/lookup and kept for the visit. Public
 * game data only: ids go out, never whose they are.
 */

const items = new Map<number, ItemCard | null>();
const npcs = new Map<number, NpcCard | null>();
let pending: { items: Set<number>; npcs: Set<number> } = { items: new Set(), npcs: new Set() };
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function flush(): void {
  timer = null;
  const want = pending;
  pending = { items: new Set(), npcs: new Set() };
  const its = [...want.items].filter((id) => !items.has(id)).slice(0, 40);
  const ns = [...want.npcs].filter((id) => !npcs.has(id)).slice(0, 40);
  if (!its.length && !ns.length) return;
  for (const id of its) items.set(id, null);
  for (const id of ns) npcs.set(id, null);
  const q = new URLSearchParams();
  if (its.length) q.set('items', its.join(','));
  if (ns.length) q.set('npcs', ns.join(','));
  void clanFetch(`/api/live/layer/lookup?${q}`)
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<{ items?: ItemCard[]; npcs?: NpcCard[] }>;
    })
    .then((j) => {
      for (const c of j?.items ?? []) items.set(c.id, c);
      for (const c of j?.npcs ?? []) npcs.set(c.id, c);
      for (const l of listeners) l();
    })
    .catch(() => {
      // Asked again on the next want, a little later.
      setTimeout(() => {
        for (const id of its) items.delete(id);
        for (const id of ns) npcs.delete(id);
        for (const l of listeners) l();
      }, 5_000);
    });
}

export function want(kind: 'items' | 'npcs', ids: readonly number[]): void {
  let added = false;
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0) continue;
    if ((kind === 'items' ? items : npcs).has(id)) continue;
    pending[kind].add(id);
    added = true;
  }
  if (added && !timer) timer = setTimeout(flush, 80);
}

/** Item facts for the stats engine's loot (its name and price, when fetched). */
export function cachedItem(id: number): ItemFacts | null {
  const c = items.get(id);
  if (!c) {
    want('items', [id]);
    return null;
  }
  return { name: c.name, value: c.price, rare: false };
}

/** Item cards for these ids (null until fetched). */
export function useItemCards(ids: readonly number[]): (ItemCard | null)[] {
  const [, bump] = useState(0);
  const key = ids.join(',');
  useEffect(() => {
    want('items', ids);
    const l = () => {
      want('items', ids);
      bump((n) => n + 1);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids, by value
  }, [key]);
  return ids.map((id) => items.get(id) ?? null);
}

export function useNpcCard(id: number | null): NpcCard | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (id == null) return;
    want('npcs', [id]);
    const l = () => {
      want('npcs', [id]);
      bump((n) => n + 1);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [id]);
  return id == null ? null : (npcs.get(id) ?? null);
}

/** Warm the kill NPCs' cards as kills come in. */
export function useLookupWarm(part: StatsPart | null): void {
  const key = part ? [...new Set(part.kills.map((k) => k.npcId))].join(',') : '';
  useEffect(() => {
    if (key) want('npcs', key.split(',').map(Number));
  }, [key]);
}
