import { and, desc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';

import { db } from '@/db';
import { livePolls, livePollVotes, users } from '@/db/schema';
import { log } from '@/lib/logger';
import { viewerHostRole } from '@/lib/liveHost';
import type { HostRole } from '@/lib/liveHostRules';
import { chatSettingsOf, logMod } from '@/lib/liveMod';
import { modeLock } from '@/lib/liveModRules';
import { POLL_SHOW_AFTER_MS, countsOf, pollOpen, pollResultLine, readPollDraft } from '@/lib/livePollRules';
import type { StreamRow } from '@/lib/liveStream';
import { streamLive } from '@/lib/liveStreamRules';
import { livePollPayload } from '@/lib/push/liveWire';
import { blockOf, type Insider } from '@/lib/streamChat';

/**
 * Polls in a live stream's chat, the database half (lib/livePollRules has the rules; drizzle/0379). The
 * streamer or one of their mods starts one (a question, 2 to 5 answers, how long); one open poll per
 * stream. Signed-in viewers who may chat vote once, from the rail's card or "!N" in the chat (the chat
 * route hands those here): bans, timeouts and who-may-chat hold them back as they hold back a line.
 * The streamer and mods end or delete it; each act goes in the stream's moderation log. Every change is
 * told to the stream's push room (lib/push/liveWire live-poll), which passes the tallies to its pages.
 * A finished poll stays with the stream as the result the catch-up shows (pollResults).
 */

export type PollAct = { ok: true; pollId?: number } | { ok: false; status: number; error: string };

export interface PollView {
  id: number;
  question: string;
  answers: string[];
  counts: number[];
  total: number;
  open: boolean;
  /** Epoch ms it stops taking votes; null: until it is ended. */
  endsAt: number | null;
  closedAt: number | null;
  /** Shown on the picture as well as the rail. */
  overlay: boolean;
  /** Who asked: the streamer's or the mod's name. */
  by: string | null;
  /** This viewer's answer (index), null when they haven't voted. */
  mine: number | null;
}

export interface PollState {
  /** The open poll, else the last one for a short while after it ended (POLL_SHOW_AFTER_MS); null: none. */
  poll: PollView | null;
  /** Why this viewer can't vote now (signed out, banned, chat off for them), null: they can. */
  lock: string | null;
  /** The streamer or a mod: they start, end and delete polls. */
  role: HostRole | null;
  now: number;
}

const liveOf = (s: StreamRow, now: number) => streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now);

/** Timed polls past their end, and any poll of a stream that is over, are closed (so the next may start). */
async function closeStale(s: StreamRow, now: number): Promise<void> {
  await db
    .update(livePolls)
    .set({ closedAt: sql`${livePolls.endsAt}` })
    .where(and(eq(livePolls.streamId, s.id), isNull(livePolls.closedAt), isNotNull(livePolls.endsAt), lte(livePolls.endsAt, new Date(now))));
  if (!liveOf(s, now)) {
    await db
      .update(livePolls)
      .set({ closedAt: s.endedAt ?? new Date(now) })
      .where(and(eq(livePolls.streamId, s.id), isNull(livePolls.closedAt)));
  }
}

async function countsFor(pollId: number, answers: number): Promise<number[]> {
  const rows = await db
    .select({ answer: livePollVotes.answer, n: sql<number>`count(*)::int` })
    .from(livePollVotes)
    .where(eq(livePollVotes.pollId, pollId))
    .groupBy(livePollVotes.answer);
  return countsOf(answers, rows);
}

/** Tells the stream's push room the poll changed. Never fails the act. */
async function notifyPoll(streamId: number, pollId: number, counts: number[], open: boolean): Promise<void> {
  await db
    .execute(sql`select pg_notify('anvil_push', ${livePollPayload({ streamId, pollId, counts, open })})`)
    .catch((err: unknown) => log.warn('live-poll.notify-failed', { streamId, pollId }, err));
}

/** Why `userId` may not vote on this stream now, or null. The streamer and mods always may. */
async function voteLock(s: StreamRow, userId: number | null, role: HostRole | null, now: number, insider?: Insider): Promise<string | null> {
  if (userId == null) return 'Sign in to vote.';
  if (role) return null;
  const block = await blockOf(s.userId, userId, now);
  if (block) return block;
  const set = await chatSettingsOf(s.userId);
  if (set.mode === 'signed_in' || set.mode === 'everyone') return null;
  const inClan = set.mode === 'clan' && s.clanId != null && insider ? await insider(s.clanId).catch(() => false) : false;
  return modeLock(set.mode, { signedIn: true, host: false, insider: inClan }, s.clanId != null);
}

/** The stream's poll for the rail and the overlay: the open one (or the one just finished), and what this viewer may do. */
export async function pollState(s: StreamRow, viewerId: number | null, now = Date.now(), insider?: Insider): Promise<PollState> {
  await closeStale(s, now);
  const role = await viewerHostRole(s, viewerId);
  const [row] = await db
    .select({
      id: livePolls.id,
      question: livePolls.question,
      answers: livePolls.answers,
      overlay: livePolls.overlay,
      endsAt: livePolls.endsAt,
      closedAt: livePolls.closedAt,
      by: users.displayName,
    })
    .from(livePolls)
    .leftJoin(users, eq(users.id, livePolls.createdBy))
    .where(eq(livePolls.streamId, s.id))
    .orderBy(desc(livePolls.id))
    .limit(1);
  const lock = await voteLock(s, viewerId, role, now, insider);
  if (!row || (row.closedAt && now - row.closedAt.getTime() > POLL_SHOW_AFTER_MS)) return { poll: null, lock, role, now };
  const answers = Array.isArray(row.answers) ? row.answers.map(String) : [];
  const counts = await countsFor(row.id, answers.length);
  let mine: number | null = null;
  if (viewerId != null) {
    const [v] = await db
      .select({ answer: livePollVotes.answer })
      .from(livePollVotes)
      .where(and(eq(livePollVotes.pollId, row.id), eq(livePollVotes.userId, viewerId)))
      .limit(1);
    mine = v ? v.answer : null;
  }
  const endsAt = row.endsAt?.getTime() ?? null;
  const closedAt = row.closedAt?.getTime() ?? null;
  return {
    poll: {
      id: row.id,
      question: row.question,
      answers,
      counts,
      total: counts.reduce((a, b) => a + b, 0),
      open: pollOpen({ closedAt, endsAt }, now, liveOf(s, now)),
      endsAt,
      closedAt,
      overlay: row.overlay,
      by: row.by ?? null,
      mine,
    },
    lock,
    role,
    now,
  };
}

/** The streamer or a mod asks chat a question. One open poll per stream; the stream must be live. */
export async function startPoll(s: StreamRow, actorId: number, body: unknown, now = Date.now()): Promise<PollAct> {
  const role = await viewerHostRole(s, actorId);
  if (!role) return { ok: false, status: 403, error: 'Only the streamer and their mods can start a poll.' };
  if (!liveOf(s, now)) return { ok: false, status: 409, error: 'The stream has ended.' };
  const d = readPollDraft(body);
  if (!d.ok) return { ok: false, status: 400, error: d.error };
  await closeStale(s, now);
  const draft = d.draft;
  const made = await db
    .insert(livePolls)
    .values({
      streamId: s.id,
      streamerId: s.userId,
      createdBy: actorId,
      question: draft.question,
      answers: draft.answers,
      overlay: draft.overlay,
      endsAt: draft.durationMs != null ? new Date(now + draft.durationMs) : null,
      createdAt: new Date(now),
    })
    .onConflictDoNothing()
    .returning({ id: livePolls.id });
  if (!made.length) return { ok: false, status: 409, error: 'End the open poll first.' };
  await logMod(s, actorId, 'poll_start', null, draft.question);
  await notifyPoll(s.id, made[0].id, draft.answers.map(() => 0), true);
  return { ok: true, pollId: made[0].id };
}

/** The stream's open poll (id, answers), or null. */
async function openPoll(s: StreamRow, now: number): Promise<{ id: number; answers: string[] } | null> {
  await closeStale(s, now);
  if (!liveOf(s, now)) return null;
  const [row] = await db
    .select({ id: livePolls.id, answers: livePolls.answers })
    .from(livePolls)
    .where(and(eq(livePolls.streamId, s.id), isNull(livePolls.closedAt)))
    .limit(1);
  return row ? { id: row.id, answers: Array.isArray(row.answers) ? row.answers.map(String) : [] } : null;
}

/**
 * A vote: `answer` is the answer's index. `pollId` when the card sent it (a vote for a poll that has
 * since ended is refused); left out from a "!N" chat line (the open poll). The first vote stands.
 */
export async function votePoll(s: StreamRow, userId: number | null, answer: unknown, pollId: number | null, now = Date.now(), insider?: Insider): Promise<PollAct> {
  if (userId == null) return { ok: false, status: 401, error: 'Sign in to vote.' };
  const poll = await openPoll(s, now);
  if (!poll || (pollId != null && poll.id !== pollId)) return { ok: false, status: 409, error: 'That poll has ended.' };
  if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer >= poll.answers.length) {
    return { ok: false, status: 400, error: `Pick an answer from 1 to ${poll.answers.length}.` };
  }
  const role = await viewerHostRole(s, userId);
  const lock = await voteLock(s, userId, role, now, insider);
  if (lock) return { ok: false, status: 403, error: lock };
  const added = await db.insert(livePollVotes).values({ pollId: poll.id, userId, answer, createdAt: new Date(now) }).onConflictDoNothing().returning({ pollId: livePollVotes.pollId });
  if (!added.length) return { ok: false, status: 409, error: 'You already voted in this poll.' };
  await notifyPoll(s.id, poll.id, await countsFor(poll.id, poll.answers.length), true);
  return { ok: true, pollId: poll.id };
}

/** A "!N" chat line while a poll is open: the vote. Null when no poll is open (the line is sent as chat). */
export async function voteFromChat(s: StreamRow, userId: number, answer: number, now = Date.now(), insider?: Insider): Promise<PollAct | null> {
  if (!(await openPoll(s, now))) return null;
  return votePoll(s, userId, answer, null, now, insider);
}

/** The streamer or a mod ends the poll now (its result stays) or deletes it (gone, votes and all). Logged. */
export async function closePoll(s: StreamRow, actorId: number, pollId: unknown, how: 'end' | 'delete', now = Date.now()): Promise<PollAct> {
  const role = await viewerHostRole(s, actorId);
  if (!role) return { ok: false, status: 403, error: 'Only the streamer and their mods can do that.' };
  if (typeof pollId !== 'number' || !Number.isInteger(pollId) || pollId <= 0) return { ok: false, status: 400, error: 'Which poll?' };
  const [row] = await db
    .select({ id: livePolls.id, question: livePolls.question, answers: livePolls.answers, closedAt: livePolls.closedAt })
    .from(livePolls)
    .where(and(eq(livePolls.id, pollId), eq(livePolls.streamId, s.id)))
    .limit(1);
  if (!row) return { ok: false, status: 404, error: 'That poll is gone.' };
  const answers = Array.isArray(row.answers) ? row.answers.map(String) : [];
  const counts = await countsFor(row.id, answers.length);
  if (how === 'delete') {
    await db.delete(livePolls).where(eq(livePolls.id, row.id));
    await logMod(s, actorId, 'poll_delete', null, row.question);
    await notifyPoll(s.id, row.id, counts, false);
    return { ok: true, pollId: row.id };
  }
  await closeStale(s, now);
  const ended = await db
    .update(livePolls)
    .set({ closedAt: new Date(now), closedBy: actorId })
    .where(and(eq(livePolls.id, row.id), isNull(livePolls.closedAt)))
    .returning({ id: livePolls.id });
  if (!ended.length) return { ok: false, status: 409, error: 'That poll has already ended.' };
  await logMod(s, actorId, 'poll_end', null, `${row.question} (${pollResultLine(answers, counts).replace(/^Anvil poll: /, '')})`);
  await notifyPoll(s.id, row.id, counts, false);
  return { ok: true, pollId: row.id };
}

/** A finished poll as the catch-up shows it: when it ended (epoch ms) and its result line. */
export interface PollResult {
  id: number;
  at: number;
  question: string;
  line: string;
}

/** The stream's finished polls, oldest first: what the catch-up lists among what a late joiner missed. */
export async function pollResults(streamId: number, now = Date.now()): Promise<PollResult[]> {
  const rows = await db
    .select({ id: livePolls.id, question: livePolls.question, answers: livePolls.answers, closedAt: livePolls.closedAt, endsAt: livePolls.endsAt })
    .from(livePolls)
    .where(eq(livePolls.streamId, streamId))
    .orderBy(livePolls.id)
    .limit(100);
  const out: PollResult[] = [];
  for (const r of rows) {
    const at = r.closedAt?.getTime() ?? (r.endsAt && r.endsAt.getTime() <= now ? r.endsAt.getTime() : null);
    if (at == null) continue;
    const answers = Array.isArray(r.answers) ? r.answers.map(String) : [];
    out.push({ id: r.id, at, question: r.question, line: pollResultLine(answers, await countsFor(r.id, answers.length)) });
  }
  return out;
}
