'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import BetaTag from '@/components/BetaTag';
import Input from '@/components/Input';
import Switch from '@/components/Switch';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import type { PollState, PollView } from '@/lib/livePolls';
import {
  POLL_ANSWERS_MAX,
  POLL_ANSWERS_MIN,
  POLL_ANSWER_MAX,
  POLL_DURATIONS,
  POLL_PLAIN_NOTE,
  POLL_QUESTION_MAX,
  pollLeftLabel,
  pollPercents,
  voteHint,
  votesLabel,
  type PollDuration,
} from '@/lib/livePollRules';
import { LIVE_POLL_EVENT } from '@/lib/liveSocket';

/**
 * A live stream's chat poll in the browser (lib/livePolls): one copy per stream shared by the rail's
 * card and the stage overlay. It reads /api/live/<key>/poll, then hears each change over the watch page's
 * push socket (lib/liveSocket LIVE_POLL_EVENT: the tallies, drawn at once; a new or ended poll is read
 * again). Without the socket (the pop-out chat, a socket down) it reads again every few seconds.
 */

interface Entry {
  state: PollState | null;
  subs: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  /** When the socket last told us anything: polled slowly while it speaks. */
  pushAt: number;
  loading: boolean;
  /** The server clock minus ours, so "1:42 left" counts down from the server's time. */
  skew: number;
}

const entries = new Map<string, Entry>();

function entryOf(key: string): Entry {
  let e = entries.get(key);
  if (!e) entries.set(key, (e = { state: null, subs: new Set(), timer: null, pushAt: 0, loading: false, skew: 0 }));
  return e;
}

const emit = (e: Entry) => e.subs.forEach((f) => f());

async function load(key: string): Promise<void> {
  const e = entryOf(key);
  if (e.loading) return;
  e.loading = true;
  try {
    const r = await clanFetch(`/api/live/${key}/poll`, { cache: 'no-store' }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as PollState | null) : null;
    if (j) {
      e.state = j;
      e.skew = j.now - Date.now();
      emit(e);
    }
  } finally {
    e.loading = false;
  }
}

/** Read the poll again now (after a "!N" sent from the chat box). */
export function refreshPoll(key: string): void {
  void load(key);
}

function schedule(key: string): void {
  const e = entryOf(key);
  if (e.timer) clearTimeout(e.timer);
  if (!e.subs.size) return;
  const p = e.state?.poll;
  const pushing = Date.now() - e.pushAt < 30_000;
  let wait = p?.open ? (pushing ? 15_000 : 4_000) : pushing ? 30_000 : 10_000;
  // A timed poll is read again just after it ends (its card turns to results).
  if (p?.open && p.endsAt != null) wait = Math.max(500, Math.min(wait, p.endsAt - (Date.now() + e.skew) + 500));
  e.timer = setTimeout(async () => {
    if (!document.hidden) await load(key);
    schedule(key);
  }, wait);
}

let listening = false;
function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener(LIVE_POLL_EVENT, (ev) => {
    const d = (ev as CustomEvent<{ streamKey: string; pollId: number; counts: number[]; open: boolean }>).detail;
    const e = entries.get(d?.streamKey);
    if (!e) return;
    e.pushAt = Date.now();
    const p = e.state?.poll;
    if (e.state && p && p.id === d.pollId && p.open === d.open && d.counts.length === p.answers.length) {
      e.state = { ...e.state, poll: { ...p, counts: d.counts, total: d.counts.reduce((a, b) => a + b, 0) } };
      emit(e);
    } else void load(d.streamKey);
  });
}

function subscribe(key: string, f: () => void): () => void {
  const e = entryOf(key);
  e.subs.add(f);
  if (e.subs.size === 1) {
    listen();
    void load(key).then(() => schedule(key));
  }
  return () => {
    e.subs.delete(f);
    if (!e.subs.size && e.timer) {
      clearTimeout(e.timer);
      e.timer = null;
    }
  };
}

async function post(key: string, body: Record<string, unknown>): Promise<string | null> {
  const r = await clanFetch(`/api/live/${key}/poll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) return 'Could not reach Anvil.';
  if (!r.ok) return ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not work.';
  return null;
}

/** The stream's poll, shared by every part of the page that shows it. */
export function useLivePoll(key: string) {
  const sub = useCallback((f: () => void) => subscribe(key, f), [key]);
  const state = useSyncExternalStore(
    sub,
    () => entries.get(key)?.state ?? null,
    () => null,
  );
  // Ticks each second while a timed poll runs ("1:42 left").
  const [now, setNow] = useState(() => Date.now());
  const timed = !!state?.poll?.open && state.poll.endsAt != null;
  useEffect(() => {
    if (!timed) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [timed]);
  const serverNow = now + (entries.get(key)?.skew ?? 0);
  const vote = useCallback(
    async (answer: number): Promise<string | null> => {
      const e = entryOf(key);
      const p = e.state?.poll;
      if (!e.state || !p) return null;
      // Drawn at once; read again if it was refused.
      const counts = p.counts.map((c, i) => (i === answer ? c + 1 : c));
      e.state = { ...e.state, poll: { ...p, mine: answer, counts, total: p.total + 1 } };
      emit(e);
      const err = await post(key, { action: 'vote', pollId: p.id, answer });
      if (err) await load(key);
      return err;
    },
    [key],
  );
  const act = useCallback(
    async (body: Record<string, unknown>): Promise<string | null> => {
      const err = await post(key, body);
      await load(key);
      schedule(key);
      return err;
    },
    [key],
  );
  return { state, now: serverNow, vote, act };
}

function PollIcon({ size = 13 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M3 3v18h18" />
      <path d="M8 17v-5M13 17V8M18 17v-8" />
    </svg>
  );
}

const leftOf = (p: PollView, now: number) => (p.open ? (pollLeftLabel(p.endsAt, now) ?? 'Open') : 'Ended');

/** The poll at the top of the rail's chat: vote by pressing an answer; the streamer and mods end or delete it. */
export function LivePollCard({ streamKey }: { streamKey: string }) {
  const { state, now, vote, act } = useLivePoll(streamKey);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const p = state?.poll;
  if (!p) return null;
  const pct = pollPercents(p.counts);
  const canVote = p.open && p.mine == null && !state.lock;
  const top = Math.max(...p.counts);
  return (
    <div className="shrink-0 p-3" data-testid="live-poll-card">
      <div className="rounded-xl border border-gold/40 bg-card-bg p-3">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-gold">
          <PollIcon />
          Poll
          <span className="ml-auto text-[11px] font-normal normal-case tracking-normal tabular-nums text-text-muted" data-testid="live-poll-left">
            {leftOf(p, now)}
          </span>
        </p>
        <p className="mt-1.5 break-words text-sm font-semibold text-foreground">{p.question}</p>
        <div className="mt-2 flex flex-col gap-1.5" role="group" aria-label="Answers">
          {p.answers.map((a, i) => {
            const mine = p.mine === i;
            const lead = !p.open && p.total > 0 && p.counts[i] === top;
            return (
              <button
                key={i}
                type="button"
                disabled={!canVote}
                onClick={async () => setErr(await vote(i))}
                aria-pressed={mine}
                className={`relative w-full overflow-hidden rounded-lg border bg-brown-dark px-3 py-2 text-left transition-colors ${mine ? 'border-gold/60' : 'border-card-border'} ${canVote ? 'hover:border-gold/50' : 'cursor-default'}`}
                data-testid="live-poll-answer"
              >
                <span aria-hidden className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${mine || lead ? 'bg-gold/20' : 'bg-white/[0.06]'}`} style={{ width: `${pct[i]}%` }} />
                <span className="relative flex items-center gap-2 text-[13px]">
                  <span className="font-mono text-[11px] text-text-muted">{i + 1}</span>
                  <span className="min-w-0 truncate font-semibold text-foreground">{a}</span>
                  {mine && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-gold">
                      <Icon name="check" size={11} />
                      your vote
                    </span>
                  )}
                  <span className="ml-auto tabular-nums text-text-muted">{pct[i]}%</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-text-muted">
          <span className="tabular-nums" data-testid="live-poll-total">
            {votesLabel(p.total)}
          </span>
          {p.by && <span>asked by {p.by}</span>}
          {state.role && (
            <span className="ml-auto flex items-center gap-1">
              {p.open && (
                <button type="button" onClick={async () => setErr(await act({ action: 'end', pollId: p.id }))} className="rounded px-1.5 py-0.5 font-semibold text-gold hover:bg-gold/10" data-testid="live-poll-end">
                  End poll
                </button>
              )}
              {confirmDelete ? (
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmDelete(false);
                    setErr(await act({ action: 'delete', pollId: p.id }));
                  }}
                  className="rounded px-1.5 py-0.5 font-semibold text-accent-red hover:bg-accent-red/10"
                  data-testid="live-poll-delete-confirm"
                >
                  Delete it?
                </button>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(true)} className="rounded px-1.5 py-0.5 hover:text-accent-red" data-testid="live-poll-delete">
                  Delete
                </button>
              )}
            </span>
          )}
        </p>
        {p.open && p.mine == null && !state.lock && <p className="mt-1.5 text-[11px] text-text-muted">{voteHint(p.answers.length)}</p>}
        {p.open && p.mine == null && state.lock && <p className="mt-1.5 text-[11px] text-text-muted">{state.lock}</p>}
        {err && <p className="mt-1.5 text-[11px] text-accent-red">{err}</p>}
      </div>
    </div>
  );
}

/** The small poll on the picture (when the asker chose "Show it on the picture"): results only, nothing to press. */
export function LivePollOverlay({ streamKey }: { streamKey: string }) {
  const { state, now } = useLivePoll(streamKey);
  const p = state?.poll;
  if (!p || !p.overlay) return null;
  const pct = pollPercents(p.counts);
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-[12] w-[230px] rounded-xl border border-white/10 bg-black/70 p-2.5 backdrop-blur-sm max-sm:hidden" data-testid="live-poll-overlay">
      <p className="flex items-center gap-1 text-[11px] font-semibold text-gold">
        <PollIcon size={11} />
        <span className="truncate">{p.question}</span>
      </p>
      <div className="mt-1.5 flex flex-col gap-1 text-[11.5px] text-white/90">
        {p.answers.map((a, i) => (
          <div key={i} className="relative h-5 overflow-hidden rounded bg-white/10">
            <span aria-hidden className="absolute inset-y-0 left-0 bg-white/20 transition-[width] duration-500" style={{ width: `${pct[i]}%` }} />
            <span className="relative flex px-1.5 leading-5">
              <span className="truncate">
                {i + 1} {a}
              </span>
              <span className="ml-auto pl-2 tabular-nums">{pct[i]}%</span>
            </span>
          </div>
        ))}
      </div>
      <p className="mt-1 text-[10px] text-white/50">
        {votesLabel(p.total)}, {leftOf(p, now).toLowerCase()}
      </p>
    </div>
  );
}

/** "Poll" beside the chat box, for the streamer and their mods: opens the create sheet. */
export function PollStartButton({ streamKey }: { streamKey: string }) {
  const { state } = useLivePoll(streamKey);
  const [open, setOpen] = useState(false);
  if (!state?.role) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-gold/50 px-2.5 text-xs font-semibold text-gold hover:bg-gold/10"
        title="Ask chat a question"
        data-testid="live-poll-start"
      >
        <PollIcon />
        Poll
      </button>
      {/* On the page, not in the chat form it opens from (a form can't hold another). */}
      {open && createPortal(<PollCreateSheet streamKey={streamKey} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

/** Ask chat: a question, 2 to 5 answers, how long, and whether it shows on the picture. */
function PollCreateSheet({ streamKey, onClose }: { streamKey: string; onClose: () => void }) {
  const { state, act } = useLivePoll(streamKey);
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<string[]>(['', '']);
  const [duration, setDuration] = useState<PollDuration>('2m');
  const [overlay, setOverlay] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const openPoll = state?.poll?.open ? state.poll : null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const error = await act({ action: 'start', question, answers, duration, overlay });
    setBusy(false);
    if (error) setErr(error);
    else onClose();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form role="dialog" aria-label="Ask chat" onSubmit={submit} className="w-full max-w-[440px] rounded-2xl border border-card-border bg-card-bg p-5 shadow-2xl shadow-black/60" data-testid="live-poll-sheet">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-[19px] font-semibold">Ask chat</h2>
          <BetaTag small />
        </div>
        {openPoll && <p className="mt-2 rounded-md border border-gold/30 bg-gold/5 px-2.5 py-1.5 text-xs text-gold">A poll is open. End it before you start another.</p>}
        <label className="mt-3 block text-xs text-text-muted" htmlFor="poll-question">
          Question
        </label>
        <Input id="poll-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={POLL_QUESTION_MAX} placeholder="Pet this trip?" className="mt-1" autoFocus data-testid="live-poll-question" />
        <p className="mt-3 text-xs text-text-muted">
          Answers ({POLL_ANSWERS_MIN} to {POLL_ANSWERS_MAX})
        </p>
        <div className="mt-1 flex flex-col gap-1.5">
          {answers.map((a, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <Input
                value={a}
                onChange={(e) => setAnswers((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                maxLength={POLL_ANSWER_MAX}
                placeholder={i === 0 ? 'Yes' : i === 1 ? 'No' : `Answer ${i + 1}`}
                aria-label={`Answer ${i + 1}`}
                data-testid="live-poll-answer-input"
              />
              {answers.length > POLL_ANSWERS_MIN && (
                <button type="button" onClick={() => setAnswers((cur) => cur.filter((_, j) => j !== i))} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-muted hover:text-accent-red" aria-label={`Remove answer ${i + 1}`}>
                  <Icon name="cross" size={13} />
                </button>
              )}
            </div>
          ))}
          {answers.length < POLL_ANSWERS_MAX && (
            <button type="button" onClick={() => setAnswers((cur) => [...cur, ''])} className="flex h-9 items-center gap-1.5 rounded border border-dashed border-card-border px-3 text-[13px] text-text-muted hover:border-gold/50 hover:text-gold">
              <Icon name="plus" size={13} />
              Add an answer
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted" role="radiogroup" aria-label="Runs for">
          Runs for
          {POLL_DURATIONS.map((d) => (
            <button
              key={d.value}
              type="button"
              role="radio"
              aria-checked={duration === d.value}
              onClick={() => setDuration(d.value)}
              className={`rounded-md px-2 py-1 text-xs ${duration === d.value ? 'bg-gold/15 font-semibold text-gold' : 'text-text-muted hover:text-foreground'}`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <Switch checked={overlay} onChange={setOverlay} className="mt-3">
          Show it on the picture
        </Switch>
        <p className="mt-3 text-[11.5px] text-text-muted">{POLL_PLAIN_NOTE}</p>
        {err && <p className="mt-2 text-xs text-accent-red">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-card-border px-3 py-1.5 text-[13px] hover:border-gold/50">
            Cancel
          </button>
          <button type="submit" disabled={busy || !!openPoll} className="rounded-md bg-gold px-3 py-1.5 text-[13px] font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50" data-testid="live-poll-submit">
            Start poll
          </button>
        </div>
      </form>
    </div>
  );
}
