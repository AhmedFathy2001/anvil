/**
 * RuneLite's core plugin overlays, rebuilt from the settings a replay recorded (parse.ts) and drawn
 * over the scene (paint.ts). The playback owns one and draws it on its 2D layer.
 */
import type { ReplayCache } from '../cache';
import { instancesByTick } from '../instance';
import { hpHudTimeline, hudShowsNpc, interactingAt, monsterHpTimeline, opponentBoxes, opponentsByTick, type OpponentBox } from './health';
import { varsByTick } from '../vars';
import type { NpcInfo } from './npcs';
import { PARAM_DEATH_HIDER_EXCLUDE } from './npcs';
import { paintOpponentInfo, paintPluginOverlays, type OverlayActor, type OverlayFrame, type OverlayWorld } from './paint';
import { playersTimeline } from './players';
import { builtInPacks, hubTimeline, packTilesOn, type PackTile, type TilePacks } from './hub';
import { groundEntriesByTick, type GroundItemType } from './groundItems';
import { infoBoxImages, pluginTimeline, unpackTile, type CursorStyle, type PluginTick } from './parse';
import { maskTick, pluginsInRecording, type PluginEntry } from './catalog';
import { HUBX_PLUGINS } from './hubx/registry';
import { setWarmOrigin } from './warmOrigin';

export { convexHull, opponentPanelSize, paintOpponentInfo, paintPluginOverlays, type Opponent, type OverlayActor, type OverlayFrame, type OverlayWorld, type TextImage } from './paint';
export { HealthBars, opponentAt, opponentsByTick, prefetchHealthBars } from './health';
export { minimapNames, prefetchPlayerIndicators, RankIcons, type MinimapName } from './players';
export * from './parse';
export { despawnTimer, groundEntriesByTick, groundItemLabel, groundItemsSettings, ownershipShown, stackSize } from './groundItems';
export { maskSettings, maskTick, normalizePluginIds, pluginCatalog, pluginsInRecording, type PluginEntry } from './catalog';
export { HUBX_PLUGINS } from './hubx/registry';
export type { HubxPanel, HubxPlugin, HubxScene } from './hubx/types';
export { drawInfoBoxes, infoBoxPanelSize, placeOverlays, PRIORITY_DEFAULT, PRIORITY_HIGH, type PanelOverlay } from './panels';

export interface PluginOverlays {
  /** What the plugins showed on tick `i` (without those hidden, setHidden). */
  at(i: number): PluginTick;
  /** As recorded, nothing hidden. */
  recordedAt(i: number): PluginTick;
  /** The plugins the recording had on (the viewer's Plugins menu). */
  readonly present: readonly PluginEntry[];
  /** Plugins to draw as though off (catalog ids). */
  setHidden(ids: ReadonlySet<string>): void;
  readonly hidden: ReadonlySet<string>;
  /** What a redrawn hub plugin kept on tick `i` (its timeline, worked out the first time asked). */
  hubxState(id: string, i: number): unknown;
  /** The actors' true tiles on tick `i` (key -> south-west world tile). */
  trueTiles(i: number): ReadonlyMap<string, [number, number]>;
  paint: typeof paintPluginOverlays;
  paintOpponent: typeof paintOpponentInfo;
  /** The instance, Monster HP's health per NPC, the boss hud and Player Indicators' players on tick `i`. */
  frame(i: number): OverlayFrame;
  /** Opponent Information's opponent on tick `i` from the recorded interacting target; undefined when not recorded. */
  opponent(i: number): string | null | undefined;
  /** Opponent Information's box on tick `i` (health.ts opponentBoxes), following `keyAt` (kept per function given). */
  opponentBox(i: number, keyAt: (i: number) => string | null): OpponentBox | null;
  /** hasHpHud from the recorded vars on tick `i` for NPC id `npcId`; undefined when the tape doesn't carry them. */
  hudShows(i: number, npcId: number): boolean | undefined;
  /** An info box image (`ibi`) decoded, or null while it isn't (or isn't recorded, or there is no DOM). */
  image(key: string): HTMLImageElement | null;
  /** Whether the recording carries the info box image `key` at all (else its name's fallback is drawn). */
  recorded(key: string): boolean;
}

/**
 * Info box images by source, kept across timelines: a live stream builds its overlays again on every
 * batch, and an image asked for again then must not start loading over (it would show only once it
 * loaded between two batches).
 */
const images = new Map<string, HTMLImageElement>();
function loadedImage(src: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = images.get(src);
  if (!img) {
    if (images.size >= 400) images.delete(images.keys().next().value!);
    const made = new Image();
    // One not served (yet: the streamer's client uploads it only once the site asks) is asked again a little later.
    made.onerror = () => setTimeout(() => images.get(src) === made && images.delete(src), 5000);
    made.src = src;
    images.set(src, (img = made));
  }
  return img;
}

/**
 * Settles once every info box image asked for so far has loaded or failed (at most `ms`): a still drawn
 * once (an export frame, the parity harness) waits on it and draws again, else its boxes come out empty.
 */
export function overlayImagesSettled(ms = 5000): Promise<void> {
  const waiting = [...images.values()].filter((img) => !img.complete);
  if (!waiting.length) return Promise.resolve();
  const each = waiting.map((img) => new Promise<void>((r) => {
    img.addEventListener('load', () => r(), { once: true });
    img.addEventListener('error', () => r(), { once: true });
  }));
  return Promise.race([Promise.all(each).then(() => undefined), new Promise<void>((r) => setTimeout(r, ms))]);
}

/**
 * The ticks the plugin redraws' memory is worked out over (the warm-up): a window's `lead` (lib/replaySessionRules
 * assembleWindow: the ticks before its first, the last of them that first tick as it came), then the window's ticks after
 * its first; `off` is where the window's first tick sits. Without a lead that fits (older servers, stored clips), the
 * window alone, as before: every plugin's memory starts at its first tick.
 */
export function warmFrames(frames: readonly (readonly unknown[])[], lead: readonly (readonly unknown[])[] | null | undefined): { all: readonly (readonly unknown[])[]; off: number } {
  const first = frames[0]?.[0];
  const last = lead?.[lead.length - 1];
  if (!lead || lead.length < 2 || typeof first !== 'number' || !Array.isArray(last) || last[0] !== first) return { all: frames, off: 0 };
  // Each before the next (a lead out of order is no lead).
  for (let i = 1; i < lead.length; i++) if (!Array.isArray(lead[i - 1]) || !((lead[i - 1][0] as number) < (lead[i][0] as number))) return { all: frames, off: 0 };
  const all = [...lead, ...frames.slice(1)];
  setWarmOrigin(all, lead.length - 1);
  return { all, off: lead.length - 1 };
}

/**
 * For a replay's frames, or null when it recorded no plugin settings. `lead`: the ticks before them (warmFrames), so
 * every plugin redraw's memory (each hub plugin's timeline, Opponent Information's box, Monster HP, true tiles, ...)
 * stands at the window's first tick as the client's did. Tick `i` asked for is always the window's.
 */
export function pluginOverlays(windowFrames: readonly (readonly unknown[])[], lead?: readonly (readonly unknown[])[] | null): PluginOverlays | null {
  const { all: frames, off } = warmFrames(windowFrames, lead);
  const tl = pluginTimeline(frames);
  if (!tl) return null;
  const tiles = new Map<number, Map<string, [number, number]>>();
  let instances: ReturnType<typeof instancesByTick> | null = null;
  let hud: ReturnType<typeof hpHudTimeline> | null = null;
  let hp: ReturnType<typeof monsterHpTimeline> | null = null;
  let players: ReturnType<typeof playersTimeline> | null = null;
  let pngs: Map<string, string> | null = null;
  let hubTl: ReturnType<typeof hubTimeline> | null = null;
  let items: ReturnType<typeof groundEntriesByTick> | null = null;
  let opponents: (string | null)[] | null = null;
  let boxes: { keyAt: (i: number) => string | null; list: (OpponentBox | null)[] } | null = null;
  let vars: ReturnType<typeof varsByTick> | null = null;
  // Tile Packs' built-in packs, fetched the first time a tick shows any; the tiles on, per settings seen.
  let builtIn: Record<string, { name: string; tiles: PackTile[] }> | null = null;
  let packsAsked = false;
  const packsOn = new WeakMap<TilePacks, PackTile[]>();
  const packs = (p: TilePacks | null): PackTile[] | null => {
    if (!p) return null;
    if (!builtIn && !packsAsked) {
      packsAsked = true;
      void builtInPacks().then((d) => (builtIn = d), () => undefined);
    }
    let t = packsOn.get(p);
    if (!t) {
      t = packTilesOn(p, builtIn);
      if (builtIn || p.enabled.every((id) => p.own.has(id))) packsOn.set(p, t);
    }
    return t;
  };
  const decoded = new Map<string, HTMLImageElement | null>();
  // A window tick as an index into the ticks worked over; `whole` one of those itself (the timelines' own callbacks).
  const clamp = (i: number) => off + Math.max(0, Math.min(tl.length - 1 - off, Math.floor(i)));
  const whole = (j: number) => Math.max(0, Math.min(tl.length - 1, Math.floor(j)));
  let hidden: ReadonlySet<string> = new Set();
  // Masked ticks share their settings object while the recorded one is the same (settings change rarely).
  let masked = new WeakMap<PluginTick['settings'], PluginTick['settings']>();
  let present: PluginEntry[] | null = null;
  const hubxTl = new Map<string, readonly unknown[]>();
  return {
    at(i) {
      const t = tl[clamp(i)];
      if (!hidden.size) return t;
      let s = masked.get(t.settings);
      if (!s) {
        s = maskTick(t, hidden).settings;
        masked.set(t.settings, s);
      }
      return { ...t, settings: s, boxes: hidden.has('infoboxes') ? [] : t.boxes };
    },
    recordedAt: (i) => tl[clamp(i)],
    get present() {
      return (present ??= pluginsInRecording(off ? tl.slice(off) : tl));
    },
    setHidden(ids) {
      hidden = new Set(ids);
      masked = new WeakMap();
    },
    get hidden() {
      return hidden;
    },
    hubxState(id, i) {
      let t = hubxTl.get(id);
      if (!t) {
        const p = HUBX_PLUGINS.find((x) => x.id === id);
        t = p?.timeline ? p.timeline(frames, (j) => tl[whole(j)].settings.hubx[id] ?? null) : [];
        hubxTl.set(id, t);
      }
      return t[clamp(i)];
    },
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
    paintOpponent: paintOpponentInfo,
    frame(i) {
      const k = clamp(i);
      instances ??= instancesByTick(frames);
      hud ??= hpHudTimeline(frames);
      // Monster HP's per-NPC memory only when a tick asks for it with the plugin on.
      if (!hp && tl[k].settings.monsterHp) hp = monsterHpTimeline(frames);
      if (!players && tl[k].settings.players) players = playersTimeline(frames);
      const hs = tl[k].settings.hub;
      hubTl ??= hubTimeline(
        frames,
        (j) => tl[whole(j)].settings.hub.ttt?.timeoutMs ?? 15_000,
        (j) => tl[whole(j)].settings.hub.ttt?.multiple ?? false,
      );
      const hubFrame = { ...hubTl[k], packs: packs(hs.packs) };
      if (!items && tl[k].settings.items) items = groundEntriesByTick(frames);
      return { instance: instances[k] ?? null, monsterHp: hp?.[k] ?? null, hud: hud[k] ?? null, players: players?.[k] ?? null, hub: hubFrame, items: items?.[k] ?? null, interacting: tl[k].settings.interact ? interactingAt(frames[k]) : null };
    },
    opponent(i) {
      opponents ??= opponentsByTick(frames) ?? [];
      return opponents.length ? (opponents[clamp(i)] ?? null) : undefined;
    },
    opponentBox(i, keyAt) {
      if (boxes?.keyAt !== keyAt) {
        // `keyAt` is asked of the window's ticks; the lead's follow the recorded interacting target (none: no box yet).
        const lead = off ? (opponents ??= opponentsByTick(frames) ?? []) : [];
        boxes = { keyAt, list: opponentBoxes(frames, (j) => (j >= off ? keyAt(j - off) : (lead[j] ?? null))) };
      }
      return boxes.list[clamp(i)] ?? null;
    },
    hudShows(i, npcId) {
      vars ??= varsByTick(frames);
      return hudShowsNpc(vars[clamp(i)], npcId);
    },
    recorded(key) {
      pngs ??= infoBoxImages(frames);
      return pngs.has(key);
    },
    image(key) {
      if (!decoded.has(key)) {
        pngs ??= infoBoxImages(frames);
        const src = pngs.get(key);
        decoded.set(key, src ? loadedImage(src) : null);
      }
      const img = decoded.get(key) ?? null;
      return img && img.complete && img.naturalWidth > 0 ? img : null;
    },
  };
}

/** The cursor the player had on tick `i` of a replay's timeline (null: none recorded or the plugin off). */
export function cursorStyleAt(o: PluginOverlays | null, i: number): CursorStyle | null {
  return o ? o.at(i).settings.cursor : null;
}

/** RuneLite's ItemComposition.getHaPrice: the price times HIGH_ALCHEMY_MULTIPLIER (0.6), whole gp. */
const HIGH_ALCHEMY = 0.6;

/**
 * Cache lookups the painter needs, each kept once. `prices` are Grand Exchange prices by item id (the
 * recording's, else the site's), read when an item is first looked up.
 */
export function overlayTypes(cache: ReplayCache, prices: ReadonlyMap<number, number> = new Map()): Pick<OverlayWorld, 'npc' | 'loc' | 'obj'> {
  const npcs = new Map<number, NpcInfo | null>();
  const locs = new Map<number, { sizeX: number; sizeY: number } | null>();
  const objs = new Map<number, GroundItemType | null>();
  return {
    obj(id) {
      if (!objs.has(id)) {
        try {
          const o = cache.objTypes.load(id);
          // A note shows as the item it is a note of (ItemComposition after the client's genCert).
          const base = o.noteTemplate >= 0 && o.note >= 0 ? cache.objTypes.load(o.note) : o;
          const itemId = base === o ? id : o.note;
          objs.set(id, { itemId, name: base.name, ha: Math.trunc(base.price * HIGH_ALCHEMY), ge: 0, tradeable: base.stockmarket === true });
        } catch {
          // Its config not fetched yet: asked again next frame.
          return null;
        }
      }
      const t = objs.get(id);
      // The price as it is now (the site's may come after the item was first looked up).
      return t ? { ...t, ge: prices.get(t.itemId) ?? 0 } : null;
    },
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
          const param = (k: number) => t.params?.get(k);
          const hpName = param(510);
          const hp = t.stats?.[3] ?? 1;
          npcs.set(id, {
            name,
            size: t.size,
            follower: t.isFollower,
            interactable: t.isInteractable,
            attack: (t.actions ?? []).some((a) => a === 'Attack'),
            deathExclude: Number(param(PARAM_DEATH_HIDER_EXCLUDE) ?? 0) !== 0,
            // Unset stats read 1: no hitpoints known (RuneLite's NPC data has none for such NPCs either).
            hitpoints: hp > 1 || t.combatLevel > 0 ? hp : null,
            hpName: typeof hpName === 'string' && hpName ? hpName : null,
            combatLevel: t.combatLevel,
          });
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
