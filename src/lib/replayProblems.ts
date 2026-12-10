// Replay rendering problems: storing what viewers' players noticed and what viewers reported, the
// staff list, and pruning (rules in lib/replayProblemRules, the client side in lib/replay3d/problems).
import crypto from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replayProblemReports, replayProblems, users } from '@/db/schema';
import { RETENTION_DAYS, foldBatch, type ProblemBatch, type ProblemSample, type ViewerReport } from '@/lib/replayProblemRules';
import { APP_VERSION } from '@/lib/serverInfo';
import { clipsBucket, delKeys, put } from '@/lib/storage';
import { stripImageMetadata } from '@/lib/stripImageMetadata';
import { log } from '@/lib/logger';

/** Folds a checked batch into its rows: one upsert, counts added, the newest sample kept. */
export async function recordProblemBatch(batch: ProblemBatch, userId: number | null): Promise<number> {
  const rows = foldBatch(batch, { userId, site: APP_VERSION });
  if (!rows.length) return 0;
  // clan-scope: global -- replay problems are the platform's renderer's, not any clan's.
  await db
    .insert(replayProblems)
    .values(rows.map((r) => ({ kind: r.kind, key: r.key, area: r.area, count: r.count, sample: r.sample })))
    .onConflictDoUpdate({
      target: [replayProblems.kind, replayProblems.key, replayProblems.area],
      set: {
        count: sql`least(${replayProblems.count} + excluded.count, 2000000000)`,
        sample: sql`excluded.sample`,
        lastSeenAt: sql`now()`,
      },
    });
  return rows.length;
}

/**
 * Stores a viewer's report. The screenshot is re-encoded (metadata out, capped size) and kept in the
 * PRIVATE bucket (lib/storage clipsBucket): staff see it through a short-lived signed link only.
 * Where there is no private bucket (production without S3_CLIPS_BUCKET) the report is kept without it.
 */
export async function recordViewerReport(userId: number, r: ViewerReport): Promise<{ id: number; shot: boolean }> {
  let shotKey: string | null = null;
  const bucket = clipsBucket();
  if (r.shot && bucket) {
    try {
      const clean = await stripImageMetadata(Buffer.from(r.shot), { maxDimension: 960, quality: 70 });
      if (clean) {
        const key = `replay-problems/${crypto.randomUUID()}.${clean.ext}`;
        await put(key, clean.bytes, clean.contentType, { bucket });
        shotKey = key;
      }
    } catch (e) {
      log.warn('replay-problems.shot-failed', {}, e);
    }
  }
  const context: ProblemSample = { ...r.ctx, site: APP_VERSION };
  // clan-scope: global -- see recordProblemBatch.
  const [row] = await db
    .insert(replayProblemReports)
    .values({
      userId,
      reason: r.reason,
      note: r.note,
      replayId: r.replayId ?? null,
      sessionId: r.sessionId ?? null,
      positionMs: r.at ?? null,
      area: r.area,
      camera: r.camera ?? null,
      context,
      shotKey,
    })
    .returning({ id: replayProblemReports.id });
  return { id: row.id, shot: !!shotKey };
}

/** Deletes problem rows not seen, and reports made, more than RETENTION_DAYS ago (with their screenshots). */
export async function pruneReplayProblems(now: Date, opts: { dryRun?: boolean } = {}): Promise<{ problems: number; reports: number; shots: number }> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
  // clan-scope: global -- see recordProblemBatch.
  const old = await db
    .select({ id: replayProblemReports.id, shotKey: replayProblemReports.shotKey })
    .from(replayProblemReports)
    .where(lt(replayProblemReports.createdAt, cutoff))
    .limit(5000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(replayProblems).where(lt(replayProblems.lastSeenAt, cutoff));
  const shots = old.map((o) => o.shotKey).filter((k): k is string => !!k);
  if (opts.dryRun) return { problems: n, reports: old.length, shots: shots.length };
  const bucket = clipsBucket();
  if (shots.length && bucket) await delKeys(shots, bucket);
  if (old.length) await db.delete(replayProblemReports).where(inArray(replayProblemReports.id, old.map((o) => o.id)));
  await db.delete(replayProblems).where(lt(replayProblems.lastSeenAt, cutoff));
  return { problems: n, reports: old.length, shots: shots.length };
}

export interface ProblemRow {
  id: number;
  kind: string;
  key: string;
  area: number;
  count: number;
  sample: ProblemSample;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

/** The staff list: rows by class (optionally one class or one map square), most seen first. */
export async function listProblems(filter: { kind?: string; area?: number } = {}, limit = 400): Promise<ProblemRow[]> {
  const where = and(filter.kind ? eq(replayProblems.kind, filter.kind) : undefined, filter.area != null ? eq(replayProblems.area, filter.area) : undefined);
  // clan-scope: global -- staff surface.
  const rows = await db.select().from(replayProblems).where(where).orderBy(desc(replayProblems.count), desc(replayProblems.lastSeenAt)).limit(limit);
  return rows.map((r) => ({ ...r, sample: (r.sample ?? {}) as ProblemSample }));
}

/** Totals by class: rows, occurrences, last seen. */
export async function problemTotals(): Promise<{ kind: string; rows: number; count: number; lastSeenAt: Date }[]> {
  // clan-scope: global -- staff surface.
  const rows = await db
    .select({
      kind: replayProblems.kind,
      rows: sql<number>`count(*)::int`,
      count: sql<number>`coalesce(sum(${replayProblems.count}), 0)::bigint`,
      lastSeenAt: sql<Date>`max(${replayProblems.lastSeenAt})`,
    })
    .from(replayProblems)
    .groupBy(replayProblems.kind);
  return rows.map((r) => ({ ...r, count: Number(r.count), lastSeenAt: new Date(r.lastSeenAt) })).sort((a, b) => b.count - a.count);
}

/** Map squares with the most problems (automatic and reported). */
export async function problemAreas(limit = 30): Promise<{ area: number; count: number; kinds: number }[]> {
  // clan-scope: global -- staff surface.
  const rows = await db
    .select({ area: replayProblems.area, count: sql<number>`coalesce(sum(${replayProblems.count}), 0)::bigint`, kinds: sql<number>`count(distinct ${replayProblems.kind})::int` })
    .from(replayProblems)
    .where(sql`${replayProblems.area} >= 0`)
    .groupBy(replayProblems.area)
    .orderBy(desc(sql`sum(${replayProblems.count})`))
    .limit(limit);
  return rows.map((r) => ({ ...r, count: Number(r.count) }));
}

export interface ReportRow {
  id: number;
  reason: string;
  note: string;
  replayId: number | null;
  sessionId: number | null;
  positionMs: number | null;
  area: number;
  camera: unknown;
  context: ProblemSample;
  hasShot: boolean;
  createdAt: Date;
  reporter: string | null;
}

/** Viewers' reports, newest first (optionally one reason or one map square). */
export async function listReports(filter: { reason?: string; area?: number } = {}, limit = 200): Promise<ReportRow[]> {
  const where = and(filter.reason ? eq(replayProblemReports.reason, filter.reason) : undefined, filter.area != null ? eq(replayProblemReports.area, filter.area) : undefined);
  // clan-scope: global -- staff surface.
  const rows = await db
    .select({
      id: replayProblemReports.id,
      reason: replayProblemReports.reason,
      note: replayProblemReports.note,
      replayId: replayProblemReports.replayId,
      sessionId: replayProblemReports.sessionId,
      positionMs: replayProblemReports.positionMs,
      area: replayProblemReports.area,
      camera: replayProblemReports.camera,
      context: replayProblemReports.context,
      shotKey: replayProblemReports.shotKey,
      createdAt: replayProblemReports.createdAt,
      reporter: users.displayName,
    })
    .from(replayProblemReports)
    .leftJoin(users, eq(users.id, replayProblemReports.userId))
    .where(where)
    .orderBy(desc(replayProblemReports.createdAt))
    .limit(limit);
  return rows.map(({ shotKey, ...r }) => ({ ...r, context: (r.context ?? {}) as ProblemSample, hasShot: !!shotKey }));
}

/** Reports by reason and map square: how many, and the latest. */
export async function reportTotals(): Promise<{ reason: string; area: number; count: number; lastAt: Date }[]> {
  // clan-scope: global -- staff surface.
  const rows = await db
    .select({ reason: replayProblemReports.reason, area: replayProblemReports.area, count: sql<number>`count(*)::int`, lastAt: sql<Date>`max(${replayProblemReports.createdAt})` })
    .from(replayProblemReports)
    .groupBy(replayProblemReports.reason, replayProblemReports.area)
    .orderBy(desc(sql`count(*)`))
    .limit(60);
  return rows.map((r) => ({ ...r, lastAt: new Date(r.lastAt) }));
}

/** A report's screenshot key (staff route only). */
export async function reportShotKey(id: number): Promise<string | null> {
  // clan-scope: global -- staff surface.
  const [row] = await db
    .select({ k: replayProblemReports.shotKey })
    .from(replayProblemReports)
    .where(and(eq(replayProblemReports.id, id), isNotNull(replayProblemReports.shotKey)))
    .limit(1);
  return row?.k ?? null;
}
