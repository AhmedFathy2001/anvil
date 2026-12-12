import { gunzipSync, gzipSync } from 'node:zlib';
import { and, count, eq, gte, inArray, lt } from 'drizzle-orm';

import { db } from '@/db';
import { replayAssetWants, replayImages, replaySettings } from '@/db/schema';
import { log } from '@/lib/logger';
import {
  ASSET_TOUCH_MS,
  ASSET_UNSEEN_MS,
  ASSET_WANT_MS,
  NEW_IMAGES_PER_DAY,
  NEW_SETTINGS_PER_DAY,
  canonicalImage,
  imageKey,
  plannedAsks,
  settingsValue,
  type SettingsValue,
  type TapeRefs,
} from '@/lib/replayAssetRules';
import { imageStore } from '@/lib/replayImageStore';

/**
 * Images and settings v2 tapes name (lib/reelTape), the database half (lib/replayAssetRules has the
 * checks). A stored chunk's reply asks for what the site lacks; only what it asked for is taken, and
 * only from the person it asked.
 */

export type AssetKind = 'img' | 'rl';
export interface AssetNeed {
  img: string[];
  rl: string[];
}

/**
 * After a chunk or batch is accepted: marks what it names as seen (so the sweep leaves it) and answers
 * what to upload, asking only within the person's daily caps. No image is asked for without a store.
 */
export async function noteTapeAssets(userId: number, refs: TapeRefs, now = Date.now()): Promise<AssetNeed> {
  const img = [...refs.img];
  const rl = [...refs.rl];
  const stale = new Date(now - ASSET_TOUCH_MS);
  const dayAgo = new Date(now - ASSET_WANT_MS);
  const need: AssetNeed = { img: [], rl: [] };
  if (img.length) {
    const held = await db.select({ h: replayImages.hash }).from(replayImages).where(inArray(replayImages.hash, img));
    if (held.length)
      await db
        .update(replayImages)
        .set({ lastSeenAt: new Date(now) })
        .where(and(inArray(replayImages.hash, held.map((r) => r.h)), lt(replayImages.lastSeenAt, stale)));
    const have = new Set(held.map((r) => r.h));
    const missing = img.filter((h) => !have.has(h));
    if (missing.length && imageStore()) {
      const [[added], [asked]] = await Promise.all([
        db.select({ n: count() }).from(replayImages).where(and(eq(replayImages.userId, userId), gte(replayImages.createdAt, dayAgo))),
        db.select({ n: count() }).from(replayAssetWants).where(and(eq(replayAssetWants.userId, userId), eq(replayAssetWants.kind, 'img'), gte(replayAssetWants.createdAt, dayAgo))),
      ]);
      need.img = await ask(userId, 'img', missing, added.n + asked.n, NEW_IMAGES_PER_DAY, now);
    }
  }
  if (rl.length) {
    const held = await db.select({ h: replaySettings.hash }).from(replaySettings).where(and(eq(replaySettings.userId, userId), inArray(replaySettings.hash, rl)));
    if (held.length)
      await db
        .update(replaySettings)
        .set({ lastSeenAt: new Date(now) })
        .where(and(eq(replaySettings.userId, userId), inArray(replaySettings.hash, held.map((r) => r.h)), lt(replaySettings.lastSeenAt, stale)));
    const have = new Set(held.map((r) => r.h));
    const missing = rl.filter((h) => !have.has(h));
    if (missing.length) {
      const [[added], [asked]] = await Promise.all([
        db.select({ n: count() }).from(replaySettings).where(and(eq(replaySettings.userId, userId), gte(replaySettings.createdAt, dayAgo))),
        db.select({ n: count() }).from(replayAssetWants).where(and(eq(replayAssetWants.userId, userId), eq(replayAssetWants.kind, 'rl'), gte(replayAssetWants.createdAt, dayAgo))),
      ]);
      need.rl = await ask(userId, 'rl', missing, added.n + asked.n, NEW_SETTINGS_PER_DAY, now);
    }
  }
  return need;
}

async function ask(userId: number, kind: AssetKind, missing: string[], today: number, cap: number, now: number): Promise<string[]> {
  const asked = await db
    .select({ h: replayAssetWants.hash })
    .from(replayAssetWants)
    .where(and(eq(replayAssetWants.userId, userId), eq(replayAssetWants.kind, kind), inArray(replayAssetWants.hash, missing), gte(replayAssetWants.createdAt, new Date(now - ASSET_WANT_MS))));
  const plan = plannedAsks(missing, new Set(asked.map((r) => r.h)), today, cap);
  if (plan.fresh.length)
    await db
      .insert(replayAssetWants)
      .values(plan.fresh.map((hash) => ({ userId, kind, hash, createdAt: new Date(now) })))
      .onConflictDoUpdate({ target: [replayAssetWants.userId, replayAssetWants.kind, replayAssetWants.hash], set: { createdAt: new Date(now) } });
  return plan.need;
}

export type AssetTake = { ok: true } | { ok: false; status: number; error: string };

async function asked(userId: number, kind: AssetKind, hash: string, now: number): Promise<boolean> {
  const [w] = await db
    .select({ h: replayAssetWants.hash })
    .from(replayAssetWants)
    .where(and(eq(replayAssetWants.userId, userId), eq(replayAssetWants.kind, kind), eq(replayAssetWants.hash, hash), gte(replayAssetWants.createdAt, new Date(now - ASSET_WANT_MS))))
    .limit(1);
  return !!w;
}

const done = (userId: number, kind: AssetKind, hash: string) =>
  db.delete(replayAssetWants).where(and(eq(replayAssetWants.userId, userId), eq(replayAssetWants.kind, kind), eq(replayAssetWants.hash, hash)));

/**
 * An uploaded info box image: only one the site asked this person for, a PNG within the limits whose
 * pixels hash to `hash`. What is stored is the site's own re-encoding.
 */
export async function takeImage(userId: number, hash: string, body: Buffer, now = Date.now()): Promise<AssetTake> {
  if (!(await asked(userId, 'img', hash, now))) return { ok: false, status: 409, error: 'Not asked for' };
  const store = imageStore();
  if (!store) return { ok: false, status: 503, error: 'No store' };
  const img = await canonicalImage(body);
  if (!img) return { ok: false, status: 400, error: 'Not an icon PNG' };
  if (img.hash !== hash) return { ok: false, status: 400, error: 'Hash mismatch' };
  try {
    await store.put(imageKey(hash), img.png);
  } catch (err) {
    log.warn('replay-image.put-fail', { hash }, err);
    return { ok: false, status: 503, error: 'Store unavailable' };
  }
  await db.insert(replayImages).values({ hash, userId, bytes: img.png.length, createdAt: new Date(now), lastSeenAt: new Date(now) }).onConflictDoNothing();
  await done(userId, 'img', hash);
  return { ok: true };
}

/** An uploaded settings value: only one the site asked this person for, exactly the bytes `hash` names. */
export async function takeSettings(userId: number, hash: string, body: Buffer, now = Date.now()): Promise<AssetTake> {
  if (!(await asked(userId, 'rl', hash, now))) return { ok: false, status: 409, error: 'Not asked for' };
  const v = settingsValue(body, hash);
  if (!v) return { ok: false, status: 400, error: 'Not those settings' };
  const value = gzipSync(body);
  await db
    .insert(replaySettings)
    .values({ userId, hash, value, worldHider: v.worldHider, bytes: value.length, createdAt: new Date(now), lastSeenAt: new Date(now) })
    .onConflictDoNothing();
  await done(userId, 'rl', hash);
  return { ok: true };
}

/** World Hider in each of a person's stored settings values (one not held is absent). */
export async function settingsHiders(userId: number, hashes: Iterable<string>): Promise<Map<string, boolean | null>> {
  const list = [...new Set(hashes)];
  if (!list.length) return new Map();
  const rows = await db
    .select({ h: replaySettings.hash, w: replaySettings.worldHider })
    .from(replaySettings)
    .where(and(eq(replaySettings.userId, userId), inArray(replaySettings.hash, list)));
  return new Map(rows.map((r) => [r.h, r.w]));
}

/** A person's stored settings values by hash (one not held is absent). */
export async function settingsValues(userId: number, hashes: Iterable<string>): Promise<Map<string, SettingsValue>> {
  const list = [...new Set(hashes)].slice(0, 200);
  if (!list.length) return new Map();
  const rows = await db
    .select({ h: replaySettings.hash, v: replaySettings.value })
    .from(replaySettings)
    .where(and(eq(replaySettings.userId, userId), inArray(replaySettings.hash, list)));
  const out = new Map<string, SettingsValue>();
  for (const r of rows) {
    try {
      const text = gunzipSync(r.v).toString('utf8');
      out.set(r.h, { value: JSON.parse(text), size: text.length });
    } catch {
      // A value that can't be read is as good as none.
    }
  }
  return out;
}

/** Images a kept clip names: never swept (a clip outlives every session). */
export async function keepImages(hashes: Iterable<string>): Promise<void> {
  const list = [...new Set(hashes)];
  if (list.length) await db.update(replayImages).set({ kept: true }).where(inArray(replayImages.hash, list));
}

/**
 * The daily sweep (cron/media-retention): images and settings no tape has named for ASSET_UNSEEN_MS (an
 * image a kept clip names stays), and asks older than a day. In batches.
 */
export async function sweepAssets(now: Date, opts: { dryRun?: boolean; batch?: number } = {}): Promise<{ images: number; settings: number; wants: number }> {
  const cutoff = new Date(now.getTime() - ASSET_UNSEEN_MS);
  const limit = opts.batch ?? 500;
  const imgs = await db
    .select({ h: replayImages.hash })
    .from(replayImages)
    .where(and(eq(replayImages.kept, false), lt(replayImages.lastSeenAt, cutoff)))
    .limit(limit);
  const sets = await db.select({ n: count() }).from(replaySettings).where(lt(replaySettings.lastSeenAt, cutoff));
  const wants = await db.select({ n: count() }).from(replayAssetWants).where(lt(replayAssetWants.createdAt, new Date(now.getTime() - ASSET_WANT_MS)));
  if (opts.dryRun) return { images: imgs.length, settings: sets[0].n, wants: wants[0].n };
  if (imgs.length) {
    // Rows first, then the objects of only those rows (one a chunk named meanwhile stays; a chunk naming a
    // gone one asks for it again).
    const gone = await db
      .delete(replayImages)
      .where(and(inArray(replayImages.hash, imgs.map((r) => r.h)), eq(replayImages.kept, false), lt(replayImages.lastSeenAt, cutoff)))
      .returning({ h: replayImages.hash });
    const hashes = gone.map((r) => r.h);
    const store = imageStore();
    if (store && hashes.length) await store.del(hashes.map(imageKey)).catch((err: unknown) => log.warn('replay-image.delete-fail', { objects: hashes.length }, err));
  }
  await db.delete(replaySettings).where(lt(replaySettings.lastSeenAt, cutoff));
  await db.delete(replayAssetWants).where(lt(replayAssetWants.createdAt, new Date(now.getTime() - ASSET_WANT_MS)));
  return { images: imgs.length, settings: sets[0].n, wants: wants[0].n };
}
