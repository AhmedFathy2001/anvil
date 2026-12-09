/**
 * RuneLite's core plugin overlays, rebuilt from the settings a replay recorded (parse.ts) and drawn
 * over the scene (paint.ts). The playback owns one and draws it on its 2D layer.
 */
import type { ReplayCache } from '../cache';
import { paintPluginOverlays, type OverlayActor, type OverlayWorld } from './paint';
import { pluginTimeline, unpackTile, type CursorStyle, type PluginTick } from './parse';

export { convexHull, paintPluginOverlays, type OverlayActor, type OverlayWorld } from './paint';
export * from './parse';

export interface PluginOverlays {
  /** What the plugins showed on tick `i`. */
  at(i: number): PluginTick;
  /** The actors' true tiles on tick `i` (key -> south-west world tile). */
  trueTiles(i: number): ReadonlyMap<string, [number, number]>;
  paint: typeof paintPluginOverlays;
}

/** For a replay's frames, or null when it recorded no plugin settings. */
export function pluginOverlays(frames: readonly (readonly unknown[])[]): PluginOverlays | null {
  const tl = pluginTimeline(frames);
  if (!tl) return null;
  const tiles = new Map<number, Map<string, [number, number]>>();
  const clamp = (i: number) => Math.max(0, Math.min(tl.length - 1, Math.floor(i)));
  return {
    at: (i) => tl[clamp(i)],
    trueTiles(i) {
      const k = clamp(i);
      let m = tiles.get(k);
      if (!m) {
        m = new Map();
        const acts = frames[k]?.[2];
        if (Array.isArray(acts))
          for (const a of acts) {
            if (!Array.isArray(a) || typeof a[0] !== 'string') continue;
            const t = unpackTile(a[11]);
            if (t) m.set(a[0], t);
          }
        if (tiles.size > 64) tiles.clear();
        tiles.set(k, m);
      }
      return m;
    },
    paint: paintPluginOverlays,
  };
}

/** The cursor the player had on tick `i` of a replay's timeline (null: none recorded or the plugin off). */
export function cursorStyleAt(o: PluginOverlays | null, i: number): CursorStyle | null {
  return o ? o.at(i).settings.cursor : null;
}

/** Cache lookups the painter needs, each kept once. */
export function overlayTypes(cache: ReplayCache): Pick<OverlayWorld, 'npc' | 'loc'> {
  const npcs = new Map<number, { name: string; size: number; follower: boolean } | null>();
  const locs = new Map<number, { sizeX: number; sizeY: number } | null>();
  return {
    npc(id) {
      if (!npcs.has(id)) {
        try {
          const t = cache.npcTypes.load(id);
          let name = t.name;
          // A multi-NPC is named by what it turns into; the first that has a name stands in.
          if ((!name || name === 'null') && t.transforms) {
            for (const c of t.transforms) {
              if (c < 0 || c === 0xffff) continue;
              try {
                const n = cache.npcTypes.load(c).name;
                if (n && n !== 'null') {
                  name = n;
                  break;
                }
              } catch {
                /* skip */
              }
            }
          }
          npcs.set(id, { name, size: t.size, follower: t.isFollower });
        } catch {
          npcs.set(id, null);
        }
      }
      return npcs.get(id) ?? null;
    },
    loc(id) {
      if (!locs.has(id)) {
        try {
          const t = cache.locTypes.load(id);
          locs.set(id, { sizeX: t.sizeX, sizeY: t.sizeY });
        } catch {
          locs.set(id, null);
        }
      }
      return locs.get(id) ?? null;
    },
  };
}

export type { OverlayActor as PluginOverlayActor };
