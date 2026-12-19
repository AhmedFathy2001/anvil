import { createHash } from 'node:crypto';

import sharp from 'sharp';

import { imageRef, settingsRef } from '@/lib/replay3d/imageRefs';
import { worldHiderOn } from '@/lib/replay3d/privacy';

/**
 * What a v2 tape names instead of carrying (lib/reelTape): info box images, shared by everybody, and
 * RuneLite plugin settings, once a user. The checks on an upload and the limits; lib/replayAssets keeps
 * them. No database.
 *
 * An image is never kept as sent: it is decoded (at most IMAGE_MAX_WIDTH x IMAGE_MAX_HEIGHT, IMAGE_MAX_BYTES of
 * PNG) and its pixels written again as a fresh PNG, so the shared store holds only images the site itself
 * encoded, and its hash (over the pixels, lib/reelTape) is the same whatever encoder the recorder used.
 * Info box icons are small; plugins' own interface sprites (`wsi`: Nexus Map's world map, Teleport Maps' spirit
 * tree map, about 512 x 334) are the big ones.
 */

export const IMAGE_MAX_BYTES = 512 * 1024;
export const IMAGE_MAX_WIDTH = 800;
export const IMAGE_MAX_HEIGHT = 600;
export const SETTINGS_MAX_BYTES = 512 * 1024;
/** New shared images one person may add a day (a first recording needs ~200; after that nearly all exist). */
export const NEW_IMAGES_PER_DAY = 500;
/**
 * New settings values one person may add a day. Each change to any recorded setting is a new value (a marker
 * set of new map regions, an Item Charges count going down): a long day's play passes 50 (s13: ~58 in 3 h),
 * and past the cap the overlays keep the last settings the site holds.
 */
export const NEW_SETTINGS_PER_DAY = 250;
/** How long an ask stands: an upload after it is refused. */
export const ASSET_WANT_MS = 86_400_000;
/** Unnamed by any tape this long (a session's 90 days and a week) and the sweep takes it. */
export const ASSET_UNSEEN_MS = 97 * 86_400_000;
/** last_seen_at is moved on at most this often. */
export const ASSET_TOUCH_MS = 86_400_000;

export const imageKey = (hash: string) => `replays/img/${hash}.png`;

/** sha256 over width, height (4 bytes each, big-endian) then each pixel's ARGB int big-endian, from RGBA bytes. */
export function pixelHash(width: number, height: number, rgba: Buffer): string {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  const argb = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    argb[i] = rgba[i + 3];
    argb[i + 1] = rgba[i];
    argb[i + 2] = rgba[i + 1];
    argb[i + 3] = rgba[i + 2];
  }
  return createHash('sha256').update(head).update(argb).digest('hex');
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG's width and height from its header, or null when `b` is not a PNG. */
export function pngSize(b: Buffer): [number, number] | null {
  if (b.length < 33 || !b.subarray(0, 8).equals(PNG_SIG) || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/**
 * An uploaded info box image made safe to share: a PNG within the limits, decoded and encoded again by the
 * site. Its pixel hash and the new PNG, or null when it is anything else.
 */
export async function canonicalImage(png: Buffer): Promise<{ hash: string; png: Buffer } | null> {
  if (png.length === 0 || png.length > IMAGE_MAX_BYTES) return null;
  const size = pngSize(png);
  if (!size || size[0] < 1 || size[1] < 1 || size[0] > IMAGE_MAX_WIDTH || size[1] > IMAGE_MAX_HEIGHT) return null;
  try {
    const { data, info } = await sharp(png, { failOn: 'error', limitInputPixels: IMAGE_MAX_WIDTH * IMAGE_MAX_HEIGHT, animated: false })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw({ depth: 'uchar' })
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 4 || info.width !== size[0] || info.height !== size[1]) return null;
    const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    return { hash: pixelHash(info.width, info.height, data), png: out };
  } catch {
    return null;
  }
}

/** Whether stored bytes may go out as a shared image: a PNG within the limits (what canonicalImage wrote). */
export function servableImage(bytes: Buffer | null): bytes is Buffer {
  if (!bytes || bytes.length > IMAGE_MAX_BYTES * 4) return false;
  const size = pngSize(bytes);
  return !!size && size[0] >= 1 && size[1] >= 1 && size[0] <= IMAGE_MAX_WIDTH && size[1] <= IMAGE_MAX_HEIGHT;
}

/** An uploaded settings value: exactly the bytes the hash names, a JSON object. Its World Hider too. */
export function settingsValue(body: Buffer, hash: string): { worldHider: boolean | null } | null {
  if (body.length === 0 || body.length > SETTINGS_MAX_BYTES) return null;
  if (createHash('sha256').update(body).digest('hex') !== hash) return null;
  try {
    const v = JSON.parse(body.toString('utf8')) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    return { worldHider: worldHiderOn(v) };
  } catch {
    return null;
  }
}

/** The most frames of one chunk or batch that may name settings (a recording names them about once a chunk). */
export const SETTINGS_REFS_MAX = 16;

export interface TapeRefs {
  img: Set<string>;
  rl: Set<string>;
  /** Frames that name settings by reference (refused past SETTINGS_REFS_MAX). */
  rlFrames: number;
}

/** The images and settings a tape's frames name (anything else in `ibi`, `wsi`, `ci`, `poh` or `rl` is not a reference and is ignored). */
export function tapeRefs(frames: readonly unknown[]): TapeRefs {
  const out: TapeRefs = { img: new Set(), rl: new Set(), rlFrames: 0 };
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const ui = f[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    const u = ui as Record<string, unknown>;
    const r = settingsRef(u.rl);
    if (r) {
      out.rl.add(r);
      out.rlFrames++;
    }
    for (const m of [u.ibi, u.wsi, u.ci])
      if (m && typeof m === 'object' && !Array.isArray(m))
        for (const v of Object.values(m)) {
          const h = imageRef(v);
          if (h) out.img.add(h);
        }
    // The POH plugin's minimap icons: [x, y, {"$img": hash}, ...].
    if (Array.isArray(u.poh))
      for (const v of u.poh) {
        const h = imageRef(v);
        if (h) out.img.add(h);
      }
  }
  return out;
}

/** A stored settings value and its size as JSON (what putting it in costs). */
export interface SettingsValue {
  value: unknown;
  size: number;
}

/**
 * Puts settings values in place of their references, in place (a live batch before viewers see it, a
 * window or cut before it is sent or kept), only where the settings CHANGE: a reference naming the same as
 * the one before it is taken out (absent means unchanged), so a tape naming one big value on every frame
 * costs it once. A reference with no value is taken out too: the settings stay as they were. Returns the
 * bytes put in, for the caller's cap.
 */
export function putSettings(frames: readonly unknown[], values: ReadonlyMap<string, SettingsValue>): number {
  let added = 0;
  let last: string | null = null;
  for (const f of frames) {
    if (!Array.isArray(f)) continue;
    const ui = f[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    const u = ui as Record<string, unknown>;
    if (!('rl' in u)) continue;
    const r = settingsRef(u.rl);
    if (!r) {
      last = null;
      continue;
    }
    const v = values.get(r);
    if (r === last || !v) delete u.rl;
    else {
      u.rl = v.value;
      added += v.size;
    }
    if (v) last = r;
  }
  return added;
}

/**
 * Which new things to ask one person for, within the day's cap: `missing` the hashes nobody holds yet,
 * `asked` those already asked of them (asked again), `today` how many they added or were asked for in the
 * last day. The hashes to ask for, and those of them to write down as new asks.
 */
export function plannedAsks(missing: readonly string[], asked: ReadonlySet<string>, today: number, cap: number): { need: string[]; fresh: string[] } {
  const fresh = missing.filter((h) => !asked.has(h)).slice(0, Math.max(0, cap - today));
  return { need: [...missing.filter((h) => asked.has(h)), ...fresh], fresh };
}
