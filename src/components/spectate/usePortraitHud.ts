'use client';

import { useEffect, useState } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { clanFetch } from '@/lib/clanFetch';
import { portraitHudAt, type PortraitHud } from '@/lib/spectate/portraitRules';

/** How often the orbs and the sheet read the tick on screen. */
const READ_EVERY_MS = 300;

const sameItems = (a: PortraitHud['inv'], b: PortraitHud['inv']) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.qty === b[i].qty);
const sameHud = (a: PortraitHud, b: PortraitHud) =>
  sameItems(a.inv, b.inv) && sameItems(a.eq, b.eq) && JSON.stringify(a.orbs) === JSON.stringify(b.orbs);

/**
 * What the portrait interface shows: the tape's orbs, pack and gear at the tick ON SCREEN (the
 * playback's own, behind the stream delay like the picture), never the newest tick held.
 */
export function usePortraitHud(scene: ViewerScene | null): { hud: PortraitHud | null; tick: number } {
  const [state, setState] = useState<{ hud: PortraitHud | null; tick: number }>({ hud: null, tick: -1 });
  useEffect(() => {
    if (!scene) return;
    const read = () => {
      const pb = scene.playback;
      const tick = pb.tickAt(pb.time());
      const hud = portraitHudAt(scene.replay.frames, tick);
      setState((cur) => (cur.hud && cur.tick === tick && sameHud(cur.hud, hud) ? cur : cur.hud && sameHud(cur.hud, hud) ? { hud: cur.hud, tick } : { hud, tick }));
    };
    read();
    const t = setInterval(read, READ_EVERY_MS);
    return () => clearInterval(t);
  }, [scene]);
  return scene ? state : { hud: null, tick: -1 };
}

const names = new Map<number, string>();
const asked = new Set<number>();

/** Item names for the sheet (public game data, /api/items/names), kept for the page's life. */
export function useItemNames(ids: readonly number[]): ReadonlyMap<number, string> {
  const [, bump] = useState(0);
  const key = [...new Set(ids.filter((i) => i > 0))].sort((a, b) => a - b).join(',');
  useEffect(() => {
    const want = key ? key.split(',').map(Number).filter((i) => !names.has(i) && !asked.has(i)) : [];
    if (!want.length) return;
    for (const i of want) asked.add(i);
    let gone = false;
    void clanFetch(`/api/items/names?ids=${want.slice(0, 100).join(',')}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ id: number; name: string }[]>) : []))
      .then((list) => {
        for (const it of list) names.set(it.id, it.name);
        if (!gone) bump((n) => n + 1);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [key]);
  return names;
}
