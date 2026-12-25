'use client';

import { useCallback, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Select from '@/components/Select';
import { usePollWhileVisible } from '@/hooks/usePollWhileVisible';
import { clanFetch } from '@/lib/clanFetch';
import { pressVote } from '@/lib/clanPolls';

interface PollOptionView {
  id: string;
  label: string;
  icon: string | null;
  votes: number;
}
interface PollView {
  id: number;
  status: string;
  question: string;
  options: PollOptionView[];
  multi: boolean;
  closesAt: string | null;
  voters: number;
  mine: string[];
  onDiscord: boolean;
  oneVote: boolean;
  result: { chosen?: string[]; made?: number[]; tied?: string[] };
}
interface PickRound {
  pollId: number;
  competition: string | null;
  pickBy: string | null;
  maxPicks: number;
  pool: { type: string; metric: string; label: string }[];
  mine: { type: string; metric: string }[];
}
interface Data {
  polls: PollView[];
  picks: PickRound[];
  canVote: boolean;
  pickingCount: number;
}

function timeLeft(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return 'closing now';
  const h = Math.round(ms / 3_600_000);
  if (h < 1) return 'closes within the hour';
  if (h < 48) return `closes in ${h} hour${h === 1 ? '' : 's'}`;
  return `closes in ${Math.round(h / 24)} days`;
}

/**
 * The clan's polls, at the top of its home and Events pages: a vote in one press while a poll is open,
 * then one line saying what won. A winner picking the next options sees their pick card first. Draws
 * nothing when there is nothing to vote on or tell.
 */
export default function ClanPolls({ initial, openOnly = false, className = 'mb-4' }: { initial: Data; /** Where the result is already on the page as a competition. */ openOnly?: boolean; className?: string }) {
  const [data, setData] = useState<Data>(initial);

  const load = useCallback(async () => {
    const res = await clanFetch('/api/polls').catch(() => null);
    if (res?.ok) setData((await res.json()) as Data);
  }, []);
  // Votes pressed in Discord show here while the page is open.
  usePollWhileVisible(load, data.polls.some((p) => p.status === 'open' && p.oneVote), 20_000);

  const open = data.polls.filter((p) => p.status === 'open');
  // The latest result only: older ones are competitions on the page by now.
  const decided = openOnly ? [] : data.polls.filter((p) => p.status !== 'open').slice(0, 1);
  if (open.length + decided.length + data.picks.length + data.pickingCount === 0) return null;
  return (
    <section id="polls" aria-label="Clan polls" className={`scroll-mt-20 space-y-3 ${className}`}>
      {data.picks.map((p) => (
        <PickCard key={p.pollId} round={p} onDone={load} />
      ))}
      {open.map((p) => (
        <PollCard key={p.id} poll={p} canVote={data.canVote} onVoted={(next) => setData((d) => ({ ...d, polls: d.polls.map((x) => (x.id === next.id ? next : x)) }))} />
      ))}
      {data.picks.length === 0 && data.pickingCount > 0 && open.length === 0 && (
        <p className="rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm text-text-muted">The last winner is picking what’s next. The vote opens here when they’re done.</p>
      )}
      {open.length === 0 && decided.map((p) => <DecidedLine key={p.id} poll={p} />)}
    </section>
  );
}

/** A poll that has closed: what won, and the way to it. */
function DecidedLine({ poll }: { poll: PollView }) {
  const won = poll.options.filter((o) => poll.result.chosen?.includes(o.id)).map((o) => o.label).join(', ');
  const made = poll.result.made ?? [];
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm">
      <span className="min-w-0">
        <span className="text-text-muted">{poll.question}</span>{' '}
        <b className="font-semibold">{won ? `${won} won` : poll.status === 'tied' && poll.voters > 0 ? 'It’s a tie' : 'Nobody voted'}</b>
        {poll.status === 'closed' && <span className="text-text-muted">, staff are setting it up</span>}
        {poll.status === 'tied' && <span className="text-text-muted">, staff are picking</span>}
      </span>
      {made.length > 0 && (
        <ClanLink href={`/weekly/${made[0]}`} className="ml-auto text-gold hover:text-gold-light">
          See the competition
        </ClanLink>
      )}
    </p>
  );
}

function PollCard({ poll, canVote, onVoted }: { poll: PollView; canVote: boolean; onVoted: (p: PollView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const top = Math.max(1, ...poll.options.map((o) => o.votes));

  async function vote(id: string) {
    if (!canVote || busy) return;
    setBusy(true);
    setError(null);
    const res = await clanFetch(`/api/polls/${poll.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ options: pressVote(poll.mine, id, poll.multi) }) }).catch(() => null);
    setBusy(false);
    const body = (await res?.json().catch(() => null)) as { poll?: PollView; error?: string } | null;
    if (res?.ok && body?.poll) onVoted(body.poll);
    else setError(body?.error ?? 'Your vote didn’t save. Try again.');
  }

  const how = !canVote
    ? `Sign in as a clan member to vote here${poll.onDiscord ? ', or vote in Discord' : ''}.`
    : poll.onDiscord
      ? poll.oneVote
        ? 'Also in Discord. Your latest vote counts, wherever you made it.'
        : 'Also in Discord. If you vote in both, your vote here is the one that counts.'
      : null;
  return (
    <div className="rounded-xl border border-gold/40 bg-card-bg p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-bold">{poll.question}</h2>
        <p className="text-sm text-text-muted">
          {poll.voters > 0 ? `${poll.voters} voted, ` : 'No votes yet, '}
          <span suppressHydrationWarning>{timeLeft(poll.closesAt)}</span>
        </p>
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
        {poll.options.map((o) => {
          const mine = poll.mine.includes(o.id);
          return (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => vote(o.id)}
                disabled={!canVote || busy}
                aria-pressed={mine}
                className={`relative block h-full min-h-12 w-full overflow-hidden rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${mine ? 'border-gold' : 'border-card-border'} ${canVote ? 'hover:border-gold/60' : 'cursor-default'}`}
              >
                <span aria-hidden className={`absolute inset-y-0 left-0 ${mine ? 'bg-gold/20' : 'bg-white/[0.07]'}`} style={{ width: `${Math.round((o.votes / top) * 100)}%` }} />
                <span className="relative flex items-center gap-2.5">
                  {o.icon && (
                    // eslint-disable-next-line @next/next/no-img-element -- cached game art
                    <img src={o.icon} alt="" className="h-6 w-6 shrink-0 object-contain" />
                  )}
                  <span className="min-w-0 flex-1 font-semibold">
                    {o.label}
                    {mine && <span className="block text-[13px] font-normal text-gold">Your vote</span>}
                  </span>
                  <span className="tabular-nums text-text-muted">{o.votes}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {(how || poll.multi) && <p className="mt-2.5 text-[13px] text-text-muted">{[poll.multi ? 'Pick as many as you like.' : null, how].filter(Boolean).join(' ')}</p>}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}

function PickCard({ round, onDone }: { round: PickRound; onDone: () => void }) {
  const [picks, setPicks] = useState(round.mine);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const key = (p: { type: string; metric: string }) => `${p.type}:${p.metric}`;
  const label = (p: { type: string; metric: string }) => round.pool.find((o) => key(o) === key(p))?.label ?? p.metric;
  const left = round.pool.filter((o) => !picks.some((p) => key(p) === key(o)));

  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`/api/polls/${round.pollId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks }) }).catch(() => null);
    setBusy(false);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (res?.ok) {
      setMsg('Saved.');
      onDone();
    } else setMsg(body?.error ?? 'That didn’t save. Try again.');
  }

  return (
    <div className="rounded-xl border border-gold/40 bg-card-bg p-5">
      <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-gold">
        <span className="h-1.5 w-1.5 rounded-full bg-gold" />
        Winner’s pick
      </span>
      <h3 className="mt-1.5 text-lg font-extrabold">You won{round.competition ? ` ${round.competition}` : ''}. Pick what’s next.</h3>
      <p className="mt-0.5 text-[12.5px] text-text-muted">
        Choose up to {round.maxPicks}. One pick becomes the next competition; more go to a clan vote.
        {round.pickBy && ` ${timeLeft(round.pickBy).replace('closes', 'Picking ends')}.`}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {picks.map((p) => (
          <button
            key={key(p)}
            type="button"
            onClick={() => setPicks(picks.filter((x) => key(x) !== key(p)))}
            className="rounded-full border border-gold/50 bg-gold/10 px-3 py-1 text-sm text-gold hover:bg-gold/20"
            aria-label={`Remove ${label(p)}`}
          >
            {label(p)} ✕
          </button>
        ))}
        {picks.length === 0 && <span className="text-sm text-text-muted">Nothing picked yet.</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {picks.length < round.maxPicks && (
          <Select
            className="w-64"
            value=""
            placeholder="Add one…"
            ariaLabel="Add a pick"
            options={left.map((o) => ({ value: key(o), label: o.label }))}
            onChange={(v) => {
              const o = round.pool.find((x) => key(x) === v);
              if (o) setPicks([...picks, { type: o.type, metric: o.metric }]);
            }}
          />
        )}
        <button
          type="button"
          onClick={save}
          disabled={busy || picks.length === 0}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save my picks'}
        </button>
        {msg && <span className="text-xs text-text-muted">{msg}</span>}
      </div>
    </div>
  );
}
