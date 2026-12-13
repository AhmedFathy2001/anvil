/**
 * Polls in a live stream's chat, the rules (lib/livePolls has the database half): what a poll may ask,
 * how long it runs, a "!2" chat line read as a vote, the tally in percents and the result line the
 * catch-up shows. Plain votes only: no points, no prizes, never betting. Pure: no database, no `@/`.
 *
 * Delay: a poll runs on chat time, not on the picture's. The question is asked in real time while
 * viewers see the game late, which is fine: a poll carries no game facts.
 */

export const POLL_ANSWERS_MIN = 2;
export const POLL_ANSWERS_MAX = 5;
export const POLL_QUESTION_MAX = 80;
export const POLL_ANSWER_MAX = 40;

/** How long a poll runs: two minutes, five, or until the streamer or a mod ends it (or the stream ends). */
export const POLL_DURATIONS = [
  { value: '2m', label: '2 min', ms: 2 * 60_000 },
  { value: '5m', label: '5 min', ms: 5 * 60_000 },
  { value: 'open', label: 'Until I end it', ms: null },
] as const;
export type PollDuration = (typeof POLL_DURATIONS)[number]['value'];

/** A finished poll's results stay on the rail card this long before the card goes. */
export const POLL_SHOW_AFTER_MS = 2 * 60_000;

/** The one line under the create sheet, and the rule it states. */
export const POLL_PLAIN_NOTE = 'Plain votes only: no points or bets. Everyone who can chat can vote once.';

export interface PollDraft {
  question: string;
  answers: string[];
  /** Null: until it is ended. */
  durationMs: number | null;
  overlay: boolean;
}

/** One line of text as a poll takes it: no control characters, spaces folded, trimmed. */
export function cleanPollText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A create request read and checked: the question, 2 to 5 different answers, a duration, the overlay switch. */
export function readPollDraft(body: unknown): { ok: true; draft: PollDraft } | { ok: false; error: string } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const question = cleanPollText(b.question, POLL_QUESTION_MAX);
  if (!question) return { ok: false, error: 'Ask a question.' };
  const raw = Array.isArray(b.answers) ? b.answers : [];
  const answers = raw.map((a) => cleanPollText(a, POLL_ANSWER_MAX)).filter(Boolean);
  if (answers.length < POLL_ANSWERS_MIN) return { ok: false, error: `Give at least ${POLL_ANSWERS_MIN} answers.` };
  if (answers.length > POLL_ANSWERS_MAX) return { ok: false, error: `At most ${POLL_ANSWERS_MAX} answers.` };
  if (new Set(answers.map((a) => a.toLowerCase())).size !== answers.length) return { ok: false, error: 'Each answer once.' };
  const d = POLL_DURATIONS.find((x) => x.value === b.duration);
  if (!d) return { ok: false, error: 'Pick how long it runs.' };
  return { ok: true, draft: { question, answers, durationMs: d.ms, overlay: b.overlay === true } };
}

/** A chat line that is a vote ("!2", the answer's number): its answer index, else null. */
export function voteOfLine(msg: unknown): number | null {
  if (typeof msg !== 'string') return null;
  const m = /^\s*!([1-9])\s*$/.exec(msg);
  return m ? Number(m[1]) - 1 : null;
}

/** Each answer's share, whole percents (0 with no votes). */
export function pollPercents(counts: readonly number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  return counts.map((c) => (total ? Math.round((c / total) * 100) : 0));
}

/** Is a poll still taking votes at `now`? Ended, timed out, or the stream over: no. */
export function pollOpen(p: { closedAt: number | null; endsAt: number | null }, now: number, streamLive: boolean): boolean {
  return streamLive && p.closedAt == null && (p.endsAt == null || p.endsAt > now);
}

/** "1:42 left" on the card, null for a poll with no end time. */
export function pollLeftLabel(endsAt: number | null, now: number): string | null {
  if (endsAt == null) return null;
  const s = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
}

/** "38 votes" */
export const votesLabel = (n: number): string => (n === 1 ? '1 vote' : `${n} votes`);

/**
 * The result as one line, for the catch-up and the moderation log: "Anvil poll: Vorkath won, 64% of 38
 * votes". A tie names the answers that tied; no votes says so.
 */
export function pollResultLine(answers: readonly string[], counts: readonly number[]): string {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return 'Anvil poll: no votes';
  const top = Math.max(...counts);
  const winners = answers.filter((_, i) => counts[i] === top);
  const pct = Math.round((top / total) * 100);
  if (winners.length > 1) return `Anvil poll: ${winners.slice(0, -1).join(', ')} and ${winners[winners.length - 1]} tied, ${pct}% each of ${votesLabel(total)}`;
  return `Anvil poll: ${winners[0]} won, ${pct}% of ${votesLabel(total)}`;
}

/** The vote hint under a poll: "Type !1 to !3 or press an answer above." */
export function voteHint(answers: number): string {
  return `Type !1 to !${answers} or press an answer above.`;
}

/** Counts per answer from grouped rows, in answer order (an out-of-range row is ignored). */
export function countsOf(n: number, rows: readonly { answer: number; n: number }[]): number[] {
  const out = Array.from({ length: n }, () => 0);
  for (const r of rows) if (r.answer >= 0 && r.answer < n) out[r.answer] += Number(r.n);
  return out;
}

// ── On the push socket ──────────────────────────────────────────────────────────────────────────

/** A poll's tallies as they change (lib/push/liveWire live-poll): enough to redraw bars without asking. */
export interface PollTally {
  id: number;
  counts: number[];
  open: boolean;
}
