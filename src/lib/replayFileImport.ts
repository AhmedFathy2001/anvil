import { gunzipSync } from 'node:zlib';
import { and, eq, gte, lte, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replaySessionChunks, replaySessions } from '@/db/schema';
import { isPlausibleRsn, normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { accountForCharacter, accountStanding } from '@/lib/pluginAccount';
import { decodeTape, TAPE_VERSION, tapeVersion } from '@/lib/reelTape';
import type { AssetNeed } from '@/lib/replayAssets';
import { checkChunkTicks, coveredShare, DUP_SHARE, FILE_CHUNK_MAX_BYTES, FILE_SOURCE, fileToken, parseChunkName, tapeOwnName, type Who } from '@/lib/replayFileRules';
import { storeSessionChunk } from '@/lib/replaySession';
import { parseSessionToken, SESSION_RETENTION_MS } from '@/lib/replaySessionRules';

/**
 * Recordings uploaded from a file, the database half (lib/replayFileRules has the rules, POST /api/replays/import
 * the route). One chunk file at a time goes through the SAME path as Anvil Reel's own upload of a recording it kept
 * on the PC (lib/replaySession storeSessionChunk with `backlog`): the privacy scrub, the person's chat switches,
 * World Hider, storage counting (never deleting anything to fit), the length caps and the daily limits all apply.
 * What is different: the file is checked strictly first, the character must be one the uploader has linked, and the
 * recording is marked `source` 'file' (never proof).
 */

/** The most a tape may unpack to (lib/tapeCodec's cap): a gzip bomb stops here. */
const RAW_MAX = 8 * 1024 * 1024;

export type ImportCharacter = { ok: true; accountId: number; rsn: string } | { ok: false; status: number; error: string };

/**
 * The character a file says it recorded, when it is one of the uploader's: found by its account hash (rename-proof),
 * else its name, and held by this person. A file naming a character they haven't linked (or somebody else's) is
 * refused, and so is one whose hash disagrees with the hash Anvil holds for that character.
 */
export async function importCharacter(userId: number, who: Who): Promise<ImportCharacter> {
  if (!isPlausibleRsn(sanitizeRsn(who.rsn))) return { ok: false, status: 400, error: 'The recording’s who.txt doesn’t name a character.' };
  const c = { rsn: who.rsn, rsnNormalized: normalizeRsn(who.rsn), accountHash: who.accountHash };
  if (!c.rsnNormalized) return { ok: false, status: 400, error: 'The recording’s who.txt doesn’t name a character.' };
  const [account, standing] = await Promise.all([accountForCharacter(c), accountStanding(userId, c)]);
  const notYours = { ok: false as const, status: 403, error: `This is a recording of ${who.rsn}, who isn’t linked to your Anvil account. You can only upload recordings of your own characters.` };
  if (!account || standing !== 'yours') return notYours;
  if (account.accountHash && who.accountHash && account.accountHash !== who.accountHash) return notYours;
  return { ok: true, accountId: account.id, rsn: account.rsn };
}

/** A tape file read strictly: a v2 tape this site reads, or why not. */
export function readFileTape(gz: Buffer): { ok: true; frames: unknown[][] } | { ok: false; error: string } {
  if (gz.length < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b) return { ok: false, error: 'That isn’t an Anvil Reel recording file.' };
  let x: unknown;
  try {
    x = JSON.parse(gunzipSync(gz, { maxOutputLength: RAW_MAX }).toString('utf8'));
  } catch {
    return { ok: false, error: 'A recording file is damaged or too big to read.' };
  }
  const v = tapeVersion(x);
  if (v == null) return { ok: false, error: 'That isn’t an Anvil Reel recording file.' };
  if (v > TAPE_VERSION) return { ok: false, error: 'This recording is from a newer Anvil Reel than this site reads yet.' };
  if (v !== TAPE_VERSION) return { ok: false, error: 'That isn’t an Anvil Reel recording file.' };
  let decoded: ReturnType<typeof decodeTape> = null;
  try {
    decoded = decodeTape(v, x);
  } catch {
    decoded = null;
  }
  if (!decoded || !Array.isArray(decoded.frames)) return { ok: false, error: 'A recording file is damaged.' };
  return { ok: true, frames: decoded.frames };
}

export type ImportChunk =
  | { ok: true; sessionId: number; dup: boolean; need: AssetNeed }
  | { ok: false; status: number; error: string; room?: number };

/**
 * One chunk file of a recording folder (`recAt` the folder's start, `name` the file's name, `end` the last chunk the
 * folder holds). Checked, then stored as Reel's own upload of it would be, marked as from a file. A stretch of the
 * same character this person already has on Anvil (in any recording, from Reel or a file) is answered `dup` with
 * that recording, and nothing is stored twice.
 */
export async function importChunk(input: { userId: number; recAt: number; name: string; end: boolean; who: Who; gz: Buffer; now?: number }): Promise<ImportChunk> {
  const now = input.now ?? Date.now();
  const name = parseChunkName(input.name);
  if (!name) return { ok: false, status: 400, error: 'That isn’t a recording chunk file.' };
  if (input.gz.length === 0 || input.gz.length > FILE_CHUNK_MAX_BYTES) return { ok: false, status: 413, error: 'A recording chunk is too large.' };
  if (input.recAt < now - SESSION_RETENTION_MS) return { ok: false, status: 400, error: 'This recording is older than Anvil keeps recordings (90 days).' };
  const t = parseSessionToken(fileToken(input.recAt, name, input.end), now);
  if (!t) return { ok: false, status: 400, error: 'That isn’t a recording chunk file.' };
  const tape = readFileTape(input.gz);
  if (!tape.ok) return { ok: false, status: 400, error: tape.error };
  const bad = checkChunkTicks(tape.frames, name, now);
  if (bad) return { ok: false, status: 400, error: bad };
  if (tape.frames[0][0] as number < input.recAt - 60_000) return { ok: false, status: 400, error: 'A chunk starts before its recording does.' };

  const who = await importCharacter(input.userId, input.who);
  if (!who.ok) return who;
  // The tape names its own player when Player Indicators was on: it must be the character who.txt says.
  const own = tapeOwnName(tape.frames);
  if (own && normalizeRsn(own) !== normalizeRsn(input.who.rsn)) return { ok: false, status: 403, error: 'The recording shows a different player than the one it says it is of.' };

  // Already on Anvil: most of this stretch, of this character, held in another of their recordings.
  const fromMs = tape.frames[0][0] as number;
  const toMs = tape.frames[tape.frames.length - 1][0] as number;
  const held = await db
    .select({ sessionId: replaySessionChunks.sessionId, fromMs: replaySessionChunks.fromMs, toMs: replaySessionChunks.toMs })
    .from(replaySessionChunks)
    .innerJoin(replaySessions, eq(replaySessions.id, replaySessionChunks.sessionId))
    .where(
      and(
        eq(replaySessions.userId, input.userId),
        eq(replaySessions.accountId, who.accountId),
        // This recording's own chunks are matched by number inside storeSessionChunk.
        ne(replaySessions.clientKey, input.recAt),
        or(sql`${replaySessions.reelKey} is null`, ne(replaySessions.reelKey, input.recAt)),
        gte(replaySessionChunks.toMs, fromMs),
        lte(replaySessionChunks.fromMs, toMs),
      ),
    )
    .limit(20);
  if (held.length && coveredShare(fromMs, toMs, held) >= DUP_SHARE) return { ok: true, sessionId: held[0].sessionId, dup: true, need: { img: [], rl: [] } };

  return storeSessionChunk(t, input.userId, who.accountId, input.gz, now, { backlog: true, source: FILE_SOURCE });
}

/** The recording a folder already made on Anvil (Reel's own upload of it, or an earlier file upload), or null. */
export async function importedAs(userId: number, recAt: number): Promise<{ sessionId: number; held: number[] } | null> {
  const rows = await db
    .select({ id: replaySessions.id, seq: replaySessionChunks.seq })
    .from(replaySessions)
    .leftJoin(replaySessionChunks, eq(replaySessionChunks.sessionId, replaySessions.id))
    .where(and(eq(replaySessions.userId, userId), or(eq(replaySessions.clientKey, recAt), eq(replaySessions.reelKey, recAt))))
    .limit(6000);
  if (!rows.length) return null;
  return { sessionId: Math.min(...rows.map((r) => r.id)), held: rows.map((r) => r.seq).filter((s): s is number => s != null) };
}
