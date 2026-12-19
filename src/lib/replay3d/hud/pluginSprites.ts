/**
 * Plugins' own interface sprites (`wsi`, lib/reelTape): sprite parts with ids below -1 are RuneLite's
 * SpriteManager overrides, not in the game cache. Nexus Map draws the Portal Nexus world map (its regions,
 * crests and the zoomed region maps) that way, Teleport Maps the spirit tree, fairy ring and other maps. Reel
 * names each shown one by the hash of its pixels; the site serves the PNG at /api/replays/img/<hash>.
 * prefetchHud fetches and decodes them before drawing; HudAssets.frames reads them from here. Without them
 * (an older recording, an image never uploaded) those parts draw nothing, as before.
 * Chat icons (`ci`) the same way: the pictures plugins registered as chat icons (the Anvil plugin's star, tenure badges and
 * chat icon) under the numbers the streamer's client gave them; drawn in place of what the site would draw for that number.
 */
import type { ReplayCache } from '../cache';
import { imageRef, imageUrl } from '../imageRefs';
import type { SpriteFrame } from './sprites';

/** The most plugin sprites one replay may name (Nexus Map shows ~30 on its index page). */
export const MAX_PLUGIN_SPRITES = 256;
/** Sides past which a decoded image is not used (the site's own upload limit, lib/replayAssetRules). */
const MAX_W = 800;
const MAX_H = 600;

/** Whether a sprite id is a plugin's (RuneLite's own sprites go below -1; -1 is none). */
export const isPluginSprite = (id: number): boolean => Number.isInteger(id) && id < -1;

/**
 * Each plugin sprite id the frames name and the image hash it names, the latest naming winning (a plugin
 * that swaps an image under the same id, as Teleport Maps' variants may, shows the newest).
 */
export function pluginSpriteRefs(frames: readonly (readonly unknown[])[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const f of frames) {
    const ui = f?.[5];
    const wsi = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>).wsi : undefined;
    if (!wsi || typeof wsi !== 'object' || Array.isArray(wsi)) continue;
    for (const [k, v] of Object.entries(wsi as Record<string, unknown>)) {
      const id = Number(k);
      const h = imageRef(v);
      if (!h || !isPluginSprite(id) || (!out.has(id) && out.size >= MAX_PLUGIN_SPRITES)) continue;
      out.set(id, h);
    }
  }
  return out;
}

/** The most chat icons one replay may name. */
export const MAX_CHAT_ICONS = 64;

/**
 * Each chat icon number (`<img=n>`) the frames picture (`ci`, lib/reelTape) and its image hash, the latest naming winning:
 * the client numbers plugins' chat icons as they register, so the recorder's picture is the one that number showed.
 */
export function chatIconRefs(frames: readonly (readonly unknown[])[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const f of frames) {
    const ui = f?.[5];
    const ci = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>).ci : undefined;
    if (!ci || typeof ci !== 'object' || Array.isArray(ci)) continue;
    for (const [k, v] of Object.entries(ci as Record<string, unknown>)) {
      const n = Number(k);
      const h = imageRef(v);
      if (!h || !Number.isInteger(n) || n < 0 || n > 9999 || (!out.has(n) && out.size >= MAX_CHAT_ICONS)) continue;
      out.set(n, h);
    }
  }
  return out;
}

/** The most POH icon pictures one replay may name (the plugin has 53). */
export const MAX_POH_ICONS = 64;

/** The pictures the POH plugin's minimap icons name (`poh`: [x, y, {"$img": hash}, ...]), each once. */
export function pohIconHashes(frames: readonly (readonly unknown[])[]): Set<string> {
  const out = new Set<string>();
  for (const f of frames) {
    const ui = f?.[5];
    const poh = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>).poh : undefined;
    if (!Array.isArray(poh)) continue;
    for (let i = 2; i < poh.length; i += 3) {
      const h = imageRef(poh[i]);
      if (h && (out.has(h) || out.size < MAX_POH_ICONS)) out.add(h);
    }
  }
  return out;
}

interface Held {
  /** Sprite id -> the hash it shows now. */
  ids: Map<number, string>;
  /** Chat icon number -> the hash it shows now. */
  icons: Map<number, string>;
  /** Hash -> decoded image (null: failed, not tried again). */
  images: Map<string, SpriteFrame | null>;
  /** Moves on each time what an id draws changes (a drawn interface keyed on it is drawn again). */
  gen: number;
}

const held = new WeakMap<ReplayCache, Held>();

function heldFor(cache: ReplayCache): Held {
  let h = held.get(cache);
  if (!h) held.set(cache, (h = { ids: new Map(), icons: new Map(), images: new Map(), gen: 0 }));
  return h;
}

/** What the plugin sprites draw, as a number that moves on whenever it changes (part of a drawn interface's key). */
export function pluginSpriteGen(cache: ReplayCache): number {
  return held.get(cache)?.gen ?? 0;
}

/** A plugin sprite as decoded for drawing, or undefined when it isn't (yet) held. */
export function pluginSprite(cache: ReplayCache, id: number): SpriteFrame | undefined {
  const h = held.get(cache);
  const hash = h?.ids.get(id);
  return (hash && h!.images.get(hash)) || undefined;
}

/** Chat icon `n` as the recording pictured it (`ci`), or undefined when it didn't (or the image isn't held yet). */
export function pluginChatIcon(cache: ReplayCache, n: number): SpriteFrame | undefined {
  const h = held.get(cache);
  const hash = h?.icons.get(n);
  return (hash && h!.images.get(hash)) || undefined;
}

/** A plugin picture by its hash, as decoded for drawing, or undefined when it isn't (yet) held. */
export function pluginImage(cache: ReplayCache, hash: string): SpriteFrame | undefined {
  return held.get(cache)?.images.get(hash) ?? undefined;
}

/** Decodes a PNG's bytes to RGBA (browser: createImageBitmap and a canvas), or null where it can't. */
export type ImageDecoder = (bytes: ArrayBuffer) => Promise<{ width: number; height: number; rgba: Uint8ClampedArray } | null>;

const browserDecode: ImageDecoder = async (bytes) => {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return null;
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    if (!g) return null;
    g.drawImage(bmp, 0, 0);
    return { width: bmp.width, height: bmp.height, rgba: g.getImageData(0, 0, bmp.width, bmp.height).data };
  } finally {
    bmp.close();
  }
};

/**
 * Fetches and decodes the plugin sprites the frames name that this cache doesn't hold yet (each image once),
 * and points their ids at them. Returns how many ids now draw. Never throws for a missing or bad image
 * (it is drawn as nothing); an abort does throw.
 */
export async function prefetchPluginSprites(
  cache: ReplayCache,
  frames: readonly (readonly unknown[])[],
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; decode?: ImageDecoder } = {},
): Promise<number> {
  const refs = pluginSpriteRefs(frames);
  const icons = chatIconRefs(frames);
  const poh = pohIconHashes(frames);
  if (!refs.size && !icons.size && !poh.size) return 0;
  const h = heldFor(cache);
  const doFetch = opts.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  const decode = opts.decode ?? browserDecode;
  // A long live stream naming many images over hours: the ones no id shows any more go first.
  if (h.images.size > MAX_PLUGIN_SPRITES * 2) {
    const shown = new Set([...h.ids.values(), ...h.icons.values(), ...poh]);
    for (const k of h.images.keys()) if (!shown.has(k)) h.images.delete(k);
  }
  const want = [...new Set([...refs.values(), ...icons.values(), ...poh])].filter((x) => !h.images.has(x));
  if (doFetch)
    await Promise.all(
      want.map(async (hash) => {
        // Not served yet (a live stream's image is uploaded after the batch naming it) or offline: tried again on
        // the next prefetch that names it. An image that doesn't decode is never tried again.
        let r: Response;
        try {
          r = await doFetch(imageUrl(hash), { signal: opts.signal });
          if (!r.ok) return;
        } catch (e) {
          if (opts.signal?.aborted) throw e;
          return;
        }
        let img: SpriteFrame | null = null;
        try {
          const d = await decode(await r.arrayBuffer());
          if (d && d.width >= 1 && d.height >= 1 && d.width <= MAX_W && d.height <= MAX_H && d.rgba.length === d.width * d.height * 4)
            img = { canvasWidth: d.width, canvasHeight: d.height, offsetX: 0, offsetY: 0, width: d.width, height: d.height, rgba: d.rgba };
        } catch (e) {
          if (opts.signal?.aborted) throw e;
        }
        h.images.set(hash, img);
      }),
    );
  const before = new Map([...refs.keys()].map((id) => [id, pluginSprite(cache, id)]));
  const iconsBefore = new Map([...icons.keys()].map((n) => [n, pluginChatIcon(cache, n)]));
  for (const [id, hash] of refs) h.ids.set(id, hash);
  for (const [n, hash] of icons) h.icons.set(n, hash);
  if ([...refs.keys()].some((id) => pluginSprite(cache, id) !== before.get(id)) || [...icons.keys()].some((n) => pluginChatIcon(cache, n) !== iconsBefore.get(n))) h.gen++;
  let n = 0;
  for (const id of refs.keys()) if (pluginSprite(cache, id)) n++;
  return n;
}
