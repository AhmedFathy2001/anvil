/**
 * Who may watch and edit a recorded session (lib/recordingRules), what others see of it, its saved
 * versions (replay_sequences rows on top of it) and the owner's download of the original. The
 * session's own reads (lib/replaySession) stay keyed by its owner: routes resolve the viewer's rights
 * here first, then read as the owner.
 */
import { createGunzip, createGzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, clipReplays, clips, players, replaySequences, replaySessions, users } from '@/db/schema';
import { modRoleFor, newShareCode } from '@/lib/liveClips';
import { SHARE_CODE_LENGTH, isModRole, isShareCode } from '@/lib/liveViewerRules';
import { isCutOf, mayChangeVersion, readRecordingVisibility, recordingRights, type RecordingRights, type RecordingVisibility } from '@/lib/recordingRules';
import { sessionChunksInOrder } from '@/lib/replaySession';
import { fromStreamKey, recordingTitle } from '@/lib/replayTitleRules';
import { parseSequence, type SequenceDraft } from '@/lib/studio/sequence';

export interface RecordingAccess {
  id: number;
  ownerId: number;
  ownerName: string;
  rsn: string;
  visibility: RecordingVisibility;
  clanId: number | null;
  /** Shown to its owner only. */
  shareCode: string | null;
  rights: RecordingRights;
  /**
   * The stretch (epoch ms) this viewer may read, when it isn't all of it: a recording a live stream shared is
   * shared for the part that was live only; its owner reads all of it. Every read takes it (lib/replaySession).
   */
  range: ShareRange | null;
}

/** A stretch of a recording, epoch ms, inclusive. */
export type ShareRange = { fromMs: number; toMs: number };

/**
 * The viewer's rights to one session, or null when it isn't there. `code`: the ?k= it was opened with.
 * `insider`: whether the viewer is in a clan (asked only for a clan-shared one).
 */
export async function recordingFor(viewerId: number | null, id: number, code: string | null, insider: (clanId: number) => Promise<boolean>): Promise<RecordingAccess | null> {
  // clan-scope: global -- one recording by id; who may see it is recordingRights.
  const [r] = await db
    .select({
      ownerId: replaySessions.userId,
      visibility: replaySessions.visibility,
      shareCode: replaySessions.shareCode,
      clanId: replaySessions.clanId,
      shareFromMs: replaySessions.shareFromMs,
      shareToMs: replaySessions.shareToMs,
      rsn: accounts.rsn,
      ownerName: users.displayName,
      uBanned: users.banned,
      pBanned: players.banned,
      erasedAt: accounts.erasedAt,
    })
    .from(replaySessions)
    .innerJoin(accounts, eq(accounts.id, replaySessions.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replaySessions.userId))
    .where(eq(replaySessions.id, id))
    .limit(1);
  if (!r) return null;
  const visibility = readRecordingVisibility(r.visibility);
  const isOwner = viewerId != null && viewerId === r.ownerId;
  const modRole = viewerId != null && !isOwner ? await modRoleFor(r.ownerId, viewerId) : null;
  const inClan = !isOwner && visibility === 'clan' && r.clanId != null && viewerId != null ? await insider(r.clanId).catch(() => false) : false;
  const viaCode = visibility === 'link' && code != null && isShareCode(code) && r.shareCode === code;
  const rights = recordingRights({ ownerId: r.ownerId, visibility, ownerHidden: !!r.uBanned || !!r.pBanned || r.erasedAt != null }, { userId: viewerId, modRole, insider: inClan, viaCode });
  if (!rights.watch) return null;
  const range = !rights.owner && r.shareFromMs != null && r.shareToMs != null ? { fromMs: r.shareFromMs, toMs: r.shareToMs } : null;
  return { id, ownerId: r.ownerId, ownerName: r.ownerName ?? r.rsn, rsn: r.rsn, visibility, clanId: r.clanId, shareCode: rights.owner ? r.shareCode : null, rights, range };
}

export type VisibilityWrite = { ok: true; visibility: RecordingVisibility; code: string | null; clanId: number | null } | { ok: false; status: number; error: string };

/**
 * The owner sets who else may watch. A link gets a fresh 16-letter code each time it is turned on
 * (turning it off and on again closes the old link); a clan share needs a clan the owner is in. `range`: shared
 * for that stretch only (a live stream sharing its recording: the part that was live); without it, every write
 * shares all of it (the owner sharing by hand chooses the whole recording).
 */
export async function setRecordingVisibility(ownerId: number, id: number, visibility: RecordingVisibility, clanId: number | null, range: ShareRange | null = null): Promise<VisibilityWrite> {
  if (visibility === 'clan') {
    if (clanId == null) return { ok: false, status: 400, error: 'Pick the clan to share it with.' };
    if (!(await ownerInClan(ownerId, clanId))) return { ok: false, status: 400, error: 'You can only share it with a clan you are in.' };
  }
  const [cur] = await db.select({ code: replaySessions.shareCode, vis: replaySessions.visibility }).from(replaySessions).where(and(eq(replaySessions.id, id), eq(replaySessions.userId, ownerId))).limit(1);
  if (!cur) return { ok: false, status: 404, error: 'Not found' };
  const code = visibility === 'link' ? (cur.vis === 'link' && cur.code ? cur.code : await newShareCode(SHARE_CODE_LENGTH)) : null;
  await db
    .update(replaySessions)
    .set({
      visibility: visibility === 'private' ? null : visibility,
      shareCode: code,
      clanId: visibility === 'clan' ? clanId : null,
      shareFromMs: visibility === 'private' ? null : (range?.fromMs ?? null),
      shareToMs: visibility === 'private' ? null : (range?.toMs ?? null),
      updatedAt: new Date(),
    })
    .where(and(eq(replaySessions.id, id), eq(replaySessions.userId, ownerId)));
  return { ok: true, visibility, code, clanId: visibility === 'clan' ? clanId : null };
}

/** A clan the owner sits in (a member or guest seat on one of their characters) or staffs. */
async function ownerInClan(ownerId: number, clanId: number): Promise<boolean> {
  const [staff] = await db.select({ id: clanStaff.userId }).from(clanStaff).where(and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, ownerId))).limit(1);
  if (staff) return true;
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .innerJoin(users, eq(users.playerId, accounts.playerId))
    .where(and(eq(clanMemberships.clanId, clanId), eq(users.id, ownerId), isNull(clanMemberships.leftAt), ne(clanMemberships.kind, 'event')))
    .limit(1);
  return !!seat;
}

export interface RecordingVersion {
  id: number;
  title: string;
  madeBy: number | null;
  madeByName: string | null;
  updatedAt: string;
  /** The first clip it opens on in the studio. */
  firstReplayId: number | null;
  draft: SequenceDraft;
}

/** The most versions one recording keeps. */
export const VERSIONS_MAX = 20;

/** Its saved versions, newest first (only for those who may edit it). */
export async function versionsOf(sessionId: number): Promise<RecordingVersion[]> {
  const rows = await db
    .select({ v: replaySequences, name: users.displayName })
    .from(replaySequences)
    .leftJoin(users, eq(users.id, replaySequences.madeBy))
    .where(eq(replaySequences.sessionId, sessionId))
    .orderBy(desc(replaySequences.updatedAt))
    .limit(VERSIONS_MAX);
  return rows.flatMap(({ v, name }) => {
    const p = parseSequence({ title: v.title, aspect: v.aspect, segments: v.segments, audio: v.audio });
    if (!p.ok) return [];
    return [{ id: v.id, title: v.title || 'Untitled version', madeBy: v.madeBy, madeByName: name ?? null, updatedAt: v.updatedAt.toISOString(), firstReplayId: p.draft.segments[0]?.replayId ?? null, draft: p.draft }];
  });
}

export type VersionWrite = { ok: true; version: RecordingVersion } | { ok: false; status: number; error: string };

/**
 * Saves a version of this recording (new when `versionId` is null): edits on top, the original
 * untouched. Every clip in it must be one cut from this recording (they are the owner's). Kept as the
 * owner's sequence, `made_by` whoever saved it; a mod changes only their own (mayChangeVersion).
 */
export async function saveVersion(a: RecordingAccess, viewerId: number, versionId: number | null, input: unknown): Promise<VersionWrite> {
  if (!a.rights.edit) return { ok: false, status: 404, error: 'Not found' };
  const parsed = parseSequence(input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { draft } = parsed;
  const wanted = [...new Set(draft.segments.map((s) => s.replayId))];
  if (!wanted.length) return { ok: false, status: 400, error: 'A version needs at least one clip.' };
  const ok = await cutsOfRecording(a.ownerId, a.id, wanted);
  if (wanted.some((r) => !ok.has(r))) return { ok: false, status: 400, error: 'A version can only use clips cut from this recording.' };
  const values = { title: draft.title, aspect: draft.aspect, segments: draft.segments, audio: draft.audio ?? {}, updatedAt: new Date() };
  let id: number;
  if (versionId == null) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(replaySequences).where(eq(replaySequences.sessionId, a.id));
    if (n >= VERSIONS_MAX) return { ok: false, status: 409, error: `A recording keeps ${VERSIONS_MAX} versions. Delete one first.` };
    const [row] = await db.insert(replaySequences).values({ userId: a.ownerId, sessionId: a.id, madeBy: viewerId, ...values }).returning({ id: replaySequences.id });
    id = row.id;
  } else {
    const [cur] = await db.select({ madeBy: replaySequences.madeBy }).from(replaySequences).where(and(eq(replaySequences.id, versionId), eq(replaySequences.sessionId, a.id))).limit(1);
    if (!cur) return { ok: false, status: 404, error: 'Not found' };
    if (!mayChangeVersion(a.rights, viewerId, cur.madeBy)) return { ok: false, status: 403, error: 'Only the owner and whoever saved it can change this version. Save as a new version.' };
    await db.update(replaySequences).set(values).where(and(eq(replaySequences.id, versionId), eq(replaySequences.sessionId, a.id)));
    id = versionId;
  }
  const v = (await versionsOf(a.id)).find((x) => x.id === id);
  return v ? { ok: true, version: v } : { ok: false, status: 500, error: 'Not saved' };
}

export async function deleteVersion(a: RecordingAccess, viewerId: number, versionId: number): Promise<{ ok: boolean; status: number }> {
  const [cur] = await db.select({ madeBy: replaySequences.madeBy }).from(replaySequences).where(and(eq(replaySequences.id, versionId), eq(replaySequences.sessionId, a.id))).limit(1);
  if (!cur || !a.rights.edit) return { ok: false, status: 404 };
  if (!mayChangeVersion(a.rights, viewerId, cur.madeBy)) return { ok: false, status: 403 };
  await db.delete(replaySequences).where(and(eq(replaySequences.id, versionId), eq(replaySequences.sessionId, a.id)));
  return { ok: true, status: 200 };
}

/** Of these clip ids, the ones cut from this recording (its owner's, a "session:<id>:" moment). */
async function cutsOfRecording(ownerId: number, sessionId: number, ids: number[]): Promise<Set<number>> {
  const rows = await db
    .select({ id: clips.id, moments: clips.moments })
    .from(clips)
    .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    .where(and(eq(clips.userId, ownerId), inArray(clips.id, ids), eq(clips.status, 'session'), isNotNull(clipReplays.uploadedAt)));
  return new Set(rows.filter((r) => Array.isArray(r.moments) && r.moments.some((m) => isCutOf(sessionId, (m as { key?: unknown })?.key))).map((r) => r.id));
}

/** Is this clip one cut from a recording this viewer may edit (the owner's mod opening it in the studio)? */
export async function mayEditSessionClip(clipId: number, viewerId: number): Promise<boolean> {
  const [c] = await db
    .select({ ownerId: clips.userId, status: clips.status, removedAt: clips.removedAt, uBanned: users.banned, pBanned: players.banned, erasedAt: accounts.erasedAt })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.userId))
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .where(eq(clips.id, clipId))
    .limit(1);
  // A hidden owner's clips (banned, erased) stay closed to their mods too.
  if (!c || c.status !== 'session' || c.removedAt != null || c.ownerId === viewerId || c.uBanned || c.pBanned || c.erasedAt != null) return false;
  return isModRole(await modRoleFor(c.ownerId, viewerId));
}

/**
 * The original recording as one file, for its owner: gzipped JSON {anvilRecording: 1, name, startedAt,
 * chunks: [replay, …]}, each chunk the scene replay as stored. Streamed chunk by chunk.
 */
export function recordingDownload(ownerId: number, id: number, meta: { name: string; startedAt: string }): ReadableStream<Uint8Array> {
  async function* parts() {
    yield Buffer.from(`{"anvilRecording":1,"name":${JSON.stringify(meta.name)},"startedAt":${JSON.stringify(meta.startedAt)},"chunks":[`);
    let first = true;
    for await (const c of sessionChunksInOrder(ownerId, id)) {
      const raw = await gunzipMaybe(c.bytes);
      if (!raw) continue;
      yield Buffer.from(first ? '' : ',');
      yield raw;
      first = false;
    }
    yield Buffer.from(']}');
  }
  const gz = Readable.from(parts()).pipe(createGzip());
  return Readable.toWeb(gz) as unknown as ReadableStream<Uint8Array>;
}

async function gunzipMaybe(b: Buffer): Promise<Buffer | null> {
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const g = createGunzip();
    g.on('data', (d: Buffer) => out.push(d));
    g.on('end', () => resolve(Buffer.concat(out)));
    g.on('error', () => resolve(null));
    g.end(b);
  });
}

/** The session's name and start, for the download's file name. */
export async function recordingMeta(id: number): Promise<{ name: string; startedAt: string } | null> {
  const [r] = await db.select({ raid: replaySessions.raid, startedAt: replaySessions.startedAt, title: replaySessions.title, clientKey: replaySessions.clientKey }).from(replaySessions).where(eq(replaySessions.id, id)).limit(1);
  return r ? { name: recordingTitle({ title: r.title, raid: r.raid, startedAt: r.startedAt, fromStream: fromStreamKey(r.clientKey) }), startedAt: r.startedAt.toISOString() } : null;
}

