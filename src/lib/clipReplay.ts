import { createHash, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays, clips } from '@/db/schema';
import { filterChatKinds } from '@/lib/chatShowRules';
import { recChatOf } from '@/lib/notifyPrefsStore';
import { scrubPrivate } from '@/lib/replay3d/privacy';

/**
 * Scene replays: every clip order also hands the plugin a replay token. The plugin answers with its
 * per-tick record of the moment (who stood where, doing what, hits and projectiles), gzipped JSON
 * of a few KB, which the site keeps and draws (app/replay/[id]). Works with no OBS at all.
 */

/** Past this a replay is refused: 60 s of a busy scene gzips to well under it. */
export const REPLAY_MAX_BYTES = 512 * 1024;
/** Unpacked, a replay may not grow past this (a gzip bomb is refused, not inflated). */
const REPLAY_MAX_RAW = 8 * 1024 * 1024;
/** A replay token is good this long after its clip was ordered. */
export const REPLAY_TOKEN_TTL_MS = 10 * 60_000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A fresh replay token for a clip, its hash stored in the same transaction as the clip. */
export async function issueReplayToken(tx: Tx, clipId: number): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await tx.insert(clipReplays).values({ clipId, tokenHash: hash(token) });
  return token;
}

/** The plugin's upload, as the plugin sent it. Checked to be a gzipped replay this user may store. */
export type ReplayStore = { ok: true; clipId: number; ticks: number } | { ok: false; status: number; error: string };

export async function storeReplay(token: string, userId: number, accountId: number | null, gz: Buffer, now = Date.now()): Promise<ReplayStore> {
  if (gz.length === 0 || gz.length > REPLAY_MAX_BYTES) return { ok: false, status: 413, error: 'Replay too large' };
  const [row] = await db
    .select({ clipId: clipReplays.clipId, uploadedAt: clipReplays.uploadedAt, createdAt: clipReplays.createdAt, userId: clips.userId, accountId: clips.accountId })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .where(eq(clipReplays.tokenHash, hash(token)))
    .limit(1);
  if (!row || row.userId !== userId || (accountId != null && row.accountId !== accountId)) return { ok: false, status: 410, error: 'Unknown replay' };
  if (row.uploadedAt) return { ok: false, status: 410, error: 'Replay already saved' };
  if (now - row.createdAt.getTime() > REPLAY_TOKEN_TTL_MS) return { ok: false, status: 410, error: 'Replay token expired' };
  const parsed = parseReplay(gz);
  if (!parsed) return { ok: false, status: 400, error: 'Not a replay' };
  // Kept scrubbed (lib/replay3d/privacy): the split private-message layer always goes, private lines unless the
  // owner's recording switch shows them now (lib/chatShowRules). Serving filters again by the switches then.
  const data = (await scrubClipReplay(parsed, userId)) ? gzipSync(Buffer.from(JSON.stringify(parsed))) : gz;
  const done = await db
    .update(clipReplays)
    .set({ data, bytes: data.length, ticks: parsed.frames.length, uploadedAt: new Date(now) })
    .where(and(eq(clipReplays.clipId, row.clipId), isNull(clipReplays.uploadedAt)))
    .returning({ clipId: clipReplays.clipId });
  return done.length ? { ok: true, clipId: row.clipId, ticks: parsed.frames.length } : { ok: false, status: 410, error: 'Replay already saved' };
}

/**
 * A clip replay made fit to keep, in place: no split private-message layer, private lines only behind the
 * owner's recording switch, no chat kind they switched off. World numbers go only where the replay's own
 * settings say World Hider was on (serving and renders scrub them as before). Whether anything changed.
 */
export async function scrubClipReplay(parsed: Replay, ownerId: number): Promise<boolean> {
  const show = await recChatOf(ownerId);
  const s = scrubPrivate(parsed.frames as unknown[], false, () => false, show.private);
  return filterChatKinds(parsed.frames as unknown[], show) || s.changed;
}

/**
 * The replay format (v1), as the plugin's SceneTape writes it:
 * { v: 1, frames: [[ms, plane, actors, hits, projectiles]], looks: { key: [female, equipment..., colours...] } }
 * actor: [key, npcId (-1 a player), x, y (1/128 tile, world), facing (0-2047), anim, pose, spotAnim, hpRatio, hpScale]
 * hit: [key, amount, hitsplatType]; projectile: [id, fromKey, toKey, fromX, fromY, toX, toY, cycles]
 */
export interface Replay {
  v: number;
  frames: [number, number, unknown[][], unknown[][], unknown[][]][];
  looks?: Record<string, number[]>;
}

export function parseReplay(gz: Buffer): Replay | null {
  try {
    const raw = gunzipSync(gz, { maxOutputLength: REPLAY_MAX_RAW });
    const r = JSON.parse(raw.toString('utf8')) as Replay;
    return r && r.v === 1 && Array.isArray(r.frames) && r.frames.length > 0 ? r : null;
  } catch {
    return null;
  }
}

/** A clip's stored replay and who owns it, or null when it has none (yet). */
export async function replayOf(clipId: number): Promise<{ userId: number; data: Buffer } | null> {
  const [row] = await db
    .select({ userId: clips.userId, data: clipReplays.data })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .where(eq(clipReplays.clipId, clipId))
    .limit(1);
  return row?.data ? { userId: row.userId, data: row.data } : null;
}
