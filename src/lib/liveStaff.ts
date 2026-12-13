import { and, count, desc, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { accounts, replayLiveSuspensions, replayStreamChat, replayStreamReports, replayStreams, users } from '@/db/schema';
import { endStream, runningWhere, viewersOf, type Act } from '@/lib/liveMod';
import { readReport, readStaffReason, readSuspendPeriod, staffLiveMay, suspendUntil, SUSPEND_LABELS, STREAM_REPORT_LABELS, type StaffLiveAction, type StreamReportReason } from '@/lib/liveModRules';
import type { StreamRow } from '@/lib/liveStream';
import { readLiveVisibility, type LiveVisibility } from '@/lib/liveStreamRules';
import { logStaffAccess } from '@/lib/staffAccess';
import type { StaffAccessKind } from '@/lib/staffAccessRules';

/**
 * Live streams for platform staff (/staff/live) and viewers' reports of them: every stream running,
 * the reports queue, who may not go live. Every staff act is written to the operator log
 * (lib/staffAccess, write kinds) with the streamer as its person and the reason in words.
 */

// ── Viewer reports ──────────────────────────────────────────────────────────────────────────────

/** A report open from the same person on the same stream or line within this long is the same report. */
const REPORT_DEDUPE_MS = 10 * 60_000;

/** A viewer reports the stream or one of its lines (POST /api/live/:key/report). */
export async function reportStream(s: StreamRow, reporterId: number, body: unknown, now = Date.now()): Promise<Act> {
  const r = readReport(body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  if (reporterId === s.userId && r.lineId == null) return { ok: false, status: 400, error: 'That’s your own stream.' };
  let line: { id: number; userId: number; name: string; body: string } | null = null;
  if (r.lineId != null) {
    const [l] = await db
      .select({ id: replayStreamChat.id, userId: replayStreamChat.userId, name: replayStreamChat.name, body: replayStreamChat.body })
      .from(replayStreamChat)
      .where(and(eq(replayStreamChat.id, r.lineId), eq(replayStreamChat.streamId, s.id)))
      .limit(1);
    if (!l) return { ok: false, status: 404, error: 'That line is gone.' };
    if (l.userId === reporterId) return { ok: false, status: 400, error: 'That’s your own line.' };
    line = l;
  }
  const [dup] = await db
    .select({ id: replayStreamReports.id })
    .from(replayStreamReports)
    .where(
      and(
        eq(replayStreamReports.streamId, s.id),
        eq(replayStreamReports.reporterId, reporterId),
        line ? eq(replayStreamReports.lineId, line.id) : isNull(replayStreamReports.lineId),
        isNull(replayStreamReports.handledAt),
        gt(replayStreamReports.createdAt, new Date(now - REPORT_DEDUPE_MS)),
      ),
    )
    .limit(1);
  if (dup) return { ok: true };
  await db.insert(replayStreamReports).values({
    streamId: s.id,
    streamerId: s.userId,
    lineId: line?.id ?? null,
    lineUserId: line?.userId ?? null,
    lineName: line?.name ?? null,
    lineBody: line?.body ?? null,
    reporterId,
    reason: r.reason,
    note: r.note,
    createdAt: new Date(now),
  });
  return { ok: true };
}

export interface StaffStreamRow {
  id: number;
  key: string;
  streamerId: number;
  streamer: string | null;
  rsn: string;
  visibility: LiveVisibility;
  startedAt: Date;
  viewers: number;
  peak: number;
  openReports: number;
  hidden: boolean;
  suspended: boolean;
}

/** Every stream running now, the most watched first. */
export async function liveStreamsForStaff(now = Date.now()): Promise<StaffStreamRow[]> {
  // clan-scope: global -- platform staff see every stream.
  const rows = await db
    .select({
      id: replayStreams.id,
      key: replayStreams.key,
      streamerId: replayStreams.userId,
      streamer: users.displayName,
      rsn: accounts.rsn,
      visibility: replayStreams.visibility,
      startedAt: replayStreams.startedAt,
      peak: replayStreams.peakViewers,
      hiddenAt: replayStreams.hiddenAt,
    })
    .from(replayStreams)
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .where(runningWhere(now))
    .limit(500);
  const ids = rows.map((r) => r.id);
  const viewers = await viewersOf(ids, now);
  const reports = ids.length
    ? await db
        .select({ id: replayStreamReports.streamId, n: count() })
        .from(replayStreamReports)
        .where(and(inArray(replayStreamReports.streamId, ids), isNull(replayStreamReports.handledAt)))
        .groupBy(replayStreamReports.streamId)
    : [];
  const open = new Map(reports.map((r) => [r.id, r.n]));
  const people = [...new Set(rows.map((r) => r.streamerId))];
  const susp = people.length
    ? await db
        .select({ userId: replayLiveSuspensions.userId })
        .from(replayLiveSuspensions)
        .where(and(inArray(replayLiveSuspensions.userId, people), or(isNull(replayLiveSuspensions.until), gt(replayLiveSuspensions.until, new Date(now)))))
    : [];
  const held = new Set(susp.map((s) => s.userId));
  return rows
    .map((r) => ({
      id: r.id,
      key: r.key,
      streamerId: r.streamerId,
      streamer: r.streamer,
      rsn: r.rsn,
      visibility: readLiveVisibility(r.visibility),
      startedAt: r.startedAt,
      viewers: viewers.get(r.id) ?? 0,
      peak: r.peak,
      openReports: open.get(r.id) ?? 0,
      hidden: r.hiddenAt != null,
      suspended: held.has(r.streamerId),
    }))
    .sort((a, b) => b.openReports - a.openReports || b.viewers - a.viewers || b.startedAt.getTime() - a.startedAt.getTime());
}

export interface StaffReportRow {
  id: number;
  streamId: number | null;
  streamKey: string | null;
  streamLive: boolean;
  streamerId: number;
  streamer: string | null;
  rsn: string | null;
  reason: string;
  reasonLabel: string;
  note: string | null;
  line: { name: string; body: string } | null;
  lineUserId: number | null;
  reporter: string | null;
  createdAt: Date;
  outcome: string | null;
  handledBy: string | null;
  handledAt: Date | null;
}

/** The reports queue: open ones oldest first, or the handled ones newest first. */
export async function streamReports(open: boolean, now = Date.now(), limit = 100): Promise<StaffReportRow[]> {
  const streamer = alias(users, 'streamer_user');
  const reporter = alias(users, 'reporter_user');
  const handler = alias(users, 'handler_user');
  const rows = await db
    .select({
      r: replayStreamReports,
      key: replayStreams.key,
      endedAt: replayStreams.endedAt,
      lastSeenAt: replayStreams.lastSeenAt,
      rsn: accounts.rsn,
      streamer: streamer.displayName,
      reporter: reporter.displayName,
      handler: handler.displayName,
    })
    .from(replayStreamReports)
    .leftJoin(replayStreams, eq(replayStreams.id, replayStreamReports.streamId))
    .leftJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .leftJoin(streamer, eq(streamer.id, replayStreamReports.streamerId))
    .leftJoin(reporter, eq(reporter.id, replayStreamReports.reporterId))
    .leftJoin(handler, eq(handler.id, replayStreamReports.handledBy))
    .where(open ? isNull(replayStreamReports.handledAt) : isNotNull(replayStreamReports.handledAt))
    .orderBy(open ? replayStreamReports.createdAt : desc(replayStreamReports.handledAt))
    .limit(limit);
  return rows.map(({ r, ...x }) => ({
    id: r.id,
    streamId: r.streamId,
    streamKey: x.key,
    streamLive: x.key != null && x.endedAt == null && x.lastSeenAt != null && now - x.lastSeenAt.getTime() < 3 * 60_000,
    streamerId: r.streamerId,
    streamer: x.streamer,
    rsn: x.rsn,
    reason: r.reason,
    reasonLabel: STREAM_REPORT_LABELS[r.reason as StreamReportReason] ?? r.reason,
    note: r.note,
    line: r.lineBody != null ? { name: r.lineName ?? 'Someone', body: r.lineBody } : null,
    lineUserId: r.lineUserId,
    reporter: x.reporter,
    createdAt: r.createdAt,
    outcome: r.outcome,
    handledBy: x.handler,
    handledAt: r.handledAt,
  }));
}

export async function openStreamReportCount(): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(replayStreamReports).where(isNull(replayStreamReports.handledAt));
  return n;
}

export interface SuspensionRow {
  userId: number;
  name: string | null;
  until: Date | null;
  reason: string;
  by: string | null;
  createdAt: Date;
}

/** Who may not go live now. */
export async function liveSuspensions(now = Date.now()): Promise<SuspensionRow[]> {
  const by = alias(users, 'by_user');
  const rows = await db
    .select({ userId: replayLiveSuspensions.userId, name: users.displayName, until: replayLiveSuspensions.until, reason: replayLiveSuspensions.reason, by: by.displayName, createdAt: replayLiveSuspensions.createdAt })
    .from(replayLiveSuspensions)
    .innerJoin(users, eq(users.id, replayLiveSuspensions.userId))
    .leftJoin(by, eq(by.id, replayLiveSuspensions.byUserId))
    .where(or(isNull(replayLiveSuspensions.until), gt(replayLiveSuspensions.until, new Date(now))))
    .orderBy(desc(replayLiveSuspensions.createdAt));
  return rows;
}

// ── Staff acts ──────────────────────────────────────────────────────────────────────────────────

const idOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2_147_483_647 ? v : null);

const AUDIT_KIND: Record<StaffLiveAction, StaffAccessKind> = {
  end: 'live_end',
  hide: 'live_hide',
  unhide: 'live_hide',
  suspend: 'live_suspend',
  unsuspend: 'live_suspend',
  resolve: 'live_report',
  dismiss: 'live_report',
};

async function playerOf(userId: number): Promise<number | null> {
  const [u] = await db.select({ playerId: users.playerId }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.playerId ?? null;
}

async function streamFor(id: number) {
  const [s] = await db
    .select({ id: replayStreams.id, userId: replayStreams.userId, accountId: replayStreams.accountId, key: replayStreams.key, endedAt: replayStreams.endedAt, hiddenAt: replayStreams.hiddenAt, rsn: accounts.rsn })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .where(eq(replayStreams.id, id))
    .limit(1);
  return s ?? null;
}

/**
 * A staff act from /staff/live (POST /api/staff/live): end a stream, hide it from the directory (or
 * bring it back), suspend someone's live for a period (or lift it), resolve or dismiss a report. The
 * role is read live by the route; this checks what that role may do (lib/liveModRules staffLiveMay)
 * and writes the operator log. A reason is required for ending, hiding and suspending.
 */
export async function staffLiveAct(actor: { userId: number; role: string }, body: unknown, now = Date.now()): Promise<Act & { done?: string }> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const action = (['end', 'hide', 'unhide', 'suspend', 'unsuspend', 'resolve', 'dismiss'] as const).find((a) => a === b.action);
  if (!action) return { ok: false, status: 400, error: 'Unknown action' };
  if (!staffLiveMay(actor.role, action)) return { ok: false, status: 403, error: 'Your staff role can’t do that.' };
  const reason = readStaffReason(b.reason);
  const needsReason = action === 'end' || action === 'hide' || action === 'suspend';
  if (needsReason && !reason) return { ok: false, status: 400, error: 'Give a reason (3 to 300 characters).' };
  const audit = async (userId: number, term: string) => logStaffAccess(actor.userId, { kind: AUDIT_KIND[action], playerId: await playerOf(userId), term }, now);

  if (action === 'end' || action === 'hide' || action === 'unhide') {
    const id = idOf(b.streamId);
    const s = id ? await streamFor(id) : null;
    if (!s) return { ok: false, status: 404, error: 'That stream is gone.' };
    if (action === 'end') {
      if (!(await endStream(s, actor.userId, 'staff', now))) return { ok: false, status: 409, error: 'That stream has already ended.' };
      await audit(s.userId, `Ended ${s.rsn}'s live stream (${s.id}): ${reason}`);
    } else {
      const hide = action === 'hide';
      await db
        .update(replayStreams)
        .set(hide ? { hiddenAt: new Date(now), hiddenBy: actor.userId } : { hiddenAt: null, hiddenBy: null })
        .where(eq(replayStreams.id, s.id));
      await audit(s.userId, hide ? `Hid ${s.rsn}'s live stream (${s.id}) from the directory: ${reason}` : `Listed ${s.rsn}'s live stream (${s.id}) again${reason ? `: ${reason}` : ''}`);
    }
    await resolveFor(b.reportId, actor.userId, action === 'end' ? 'ended' : action === 'hide' ? 'hidden' : null, now);
    return { ok: true };
  }

  if (action === 'suspend' || action === 'unsuspend') {
    const userId = idOf(b.userId);
    const [u] = userId ? await db.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, userId)).limit(1) : [];
    if (!u) return { ok: false, status: 404, error: 'That person is gone.' };
    if (action === 'suspend') {
      const period = readSuspendPeriod(b.period);
      if (!period) return { ok: false, status: 400, error: 'Pick how long.' };
      const until = suspendUntil(period, now);
      await db
        .insert(replayLiveSuspensions)
        .values({ userId: u.id, until, reason: reason!, byUserId: actor.userId, createdAt: new Date(now) })
        .onConflictDoUpdate({ target: replayLiveSuspensions.userId, set: { until, reason: reason!, byUserId: actor.userId, createdAt: new Date(now) } });
      // Whatever they have running ends now.
      const running = await db.select({ id: replayStreams.id, userId: replayStreams.userId, accountId: replayStreams.accountId }).from(replayStreams).where(and(eq(replayStreams.userId, u.id), isNull(replayStreams.endedAt)));
      for (const s of running) await endStream(s, actor.userId, 'staff', now);
      await audit(u.id, `Suspended live for ${u.name ?? `user ${u.id}`} (${SUSPEND_LABELS[period].toLowerCase()}): ${reason}`);
      await resolveFor(b.reportId, actor.userId, 'suspended', now);
    } else {
      const gone = await db.delete(replayLiveSuspensions).where(eq(replayLiveSuspensions.userId, u.id)).returning({ userId: replayLiveSuspensions.userId });
      if (!gone.length) return { ok: false, status: 409, error: 'They aren’t suspended.' };
      await audit(u.id, `Lifted the live suspension of ${u.name ?? `user ${u.id}`}${reason ? `: ${reason}` : ''}`);
    }
    return { ok: true };
  }

  // resolve | dismiss
  const id = idOf(b.reportId);
  const [rep] = id ? await db.select().from(replayStreamReports).where(eq(replayStreamReports.id, id)).limit(1) : [];
  if (!rep) return { ok: false, status: 404, error: 'That report is gone.' };
  if (rep.handledAt) return { ok: false, status: 409, error: 'Someone already handled it.' };
  const outcome = action === 'dismiss' ? 'dismissed' : 'resolved';
  await db.update(replayStreamReports).set({ outcome, handledBy: actor.userId, handledAt: new Date(now), staffNote: reason }).where(eq(replayStreamReports.id, rep.id));
  await audit(rep.streamerId, `${action === 'dismiss' ? 'Dismissed' : 'Resolved'} a live ${rep.lineId ? 'chat line' : 'stream'} report (${rep.id}, ${rep.reason})${reason ? `: ${reason}` : ''}`);
  return { ok: true };
}

/** An act taken from a report's card closes the report with what was done. */
async function resolveFor(reportId: unknown, staffId: number, outcome: string | null, now: number): Promise<void> {
  const id = idOf(reportId);
  if (!id || !outcome) return;
  await db
    .update(replayStreamReports)
    .set({ outcome, handledBy: staffId, handledAt: new Date(now) })
    .where(and(eq(replayStreamReports.id, id), isNull(replayStreamReports.handledAt)));
}

