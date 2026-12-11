'use client';

import { useCallback, useEffect, useState } from 'react';

import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';

interface PollOptionView {
  id: string;
  label: string;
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
 * The clan's polls on its home page, shaped like the "Next up" card: the question, the options with
 * their votes so far, and the caller's own vote. Votes on the site and in the Discord poll count
 * once per person. A winner picking the next options sees their pick card first.
 */
export default function ClanPolls() {
  const [data, setData] = useState<Data | null>(null);

  const load = useCallback(async () => {
    const res = await clanFetch('/api/polls').catch(() => null);
    if (res?.ok) setData((await res.json()) as Data);
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch('/api/polls')
      .then((res) => (res.ok ? (res.json() as Promise<Data>) : null))
      .then((d) => {
        if (live && d) setData(d);
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);

  if (!data || (data.polls.length === 0 && data.picks.length === 0 && data.pickingCount === 0)) return null;
  return (
    <section id="polls" className="mb-9 scroll-mt-20">
      <div className="mb-3.5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
          <span className="molten h-5 w-1 shrink-0 rounded-sm" />
          What’s next
        </h2>
        <span className="text-xs text-text-muted">vote here or in Discord, it counts once</span>
      </div>
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {data.picks.map((p) => (
          <PickCard key={p.pollId} round={p} onDone={load} />
        ))}
        {data.picks.length === 0 && data.pickingCount > 0 && data.polls.every((p) => p.status !== 'open') && (
          <div className="rounded-xl border border-dashed border-card-border px-5 py-6 text-sm text-text-muted">
            The last winner is picking what’s next. The vote opens here when they’re done.
          </div>
        )}
        {data.polls.map((p) => (
          <PollCard key={p.id} poll={p} canVote={data.canVote} onVoted={(next) => setData({ ...data, polls: data.polls.map((x) => (x.id === next.id ? next : x)) })} />
        ))}
      </div>
    </section>
  );
}

function PollCard({ poll, canVote, onVoted }: { poll: PollView; canVote: boolean; onVoted: (p: PollView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = poll.status === 'open';
  const total = poll.options.reduce((n, o) => n + o.votes, 0);
  const top = Math.max(1, ...poll.options.map((o) => o.votes));
  const chosen = new Set(poll.result.chosen ?? []);

  async function vote(id: string) {
    if (!open || !canVote || busy) return;
    const mine = new Set(poll.mine);
    if (poll.multi) {
      if (mine.has(id)) mine.delete(id);
      else mine.add(id);
    } else if (mine.has(id)) mine.clear();
    else {
      mine.clear();
      mine.add(id);
    }
    setBusy(true);
    setError(null);
    const res = await clanFetch(`/api/polls/${poll.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ options: [...mine] }) }).catch(() => null);
    setBusy(false);
    const body = (await res?.json().catch(() => null)) as { poll?: PollView; error?: string } | null;
    if (res?.ok && body?.poll) onVoted(body.poll);
    else setError(body?.error ?? 'Your vote didn’t save. Try again.');
  }

  return (
    <div className={`rounded-xl border bg-card-bg p-5 ${open ? 'border-gold/30' : 'border-card-border'}`}>
      <span className={`flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] ${open ? 'text-gold' : 'text-text-muted'}`}>
        {open && <span className="h-1.5 w-1.5 rounded-full bg-gold" />}
        {open ? 'Vote' : poll.status === 'done' ? 'Decided' : 'Vote closed'}
      </span>
      <h3 className="mt-1.5 text-lg font-extrabold">{poll.question}</h3>
      <p className="mt-0.5 text-[12.5px] text-text-muted">
        {open ? timeLeft(poll.closesAt) : poll.status === 'tied' ? 'Tied, staff are picking' : poll.status === 'closed' ? 'Staff are setting it up' : 'Set up as the next competition'}
        {poll.voters > 0 && `, ${poll.voters} voted`}
        {open && poll.multi && '. Pick as many as you like'}
      </p>
      <ul className="mt-4 space-y-2">
        {poll.options.map((o) => {
          const mine = poll.mine.includes(o.id);
          const won = chosen.has(o.id);
          return (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => vote(o.id)}
                disabled={!open || !canVote || busy}
                aria-pressed={mine}
                className={`relative block w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                  mine ? 'border-gold/60' : won ? 'border-green-500/50' : 'border-card-border'
                } ${open && canVote ? 'hover:border-gold/50' : 'cursor-default'}`}
              >
                <span className={`absolute inset-y-0 left-0 ${mine || won ? 'bg-gold/15' : 'bg-brown-dark'}`} style={{ width: `${total ? Math.round((o.votes / top) * 100) : 0}%` }} />
                <span className="relative flex items-center justify-between gap-3">
                  <span className="font-medium">
                    {o.label}
                    {mine && <span className="ml-2 text-[11px] text-gold">your vote</span>}
                    {won && <span className="ml-2 text-[11px] text-green-400">won</span>}
                  </span>
                  <span className="tabular-nums text-text-muted">{o.votes}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && !canVote && <p className="mt-3 text-xs text-text-muted">Sign in as a clan member to vote here{poll.onDiscord ? ', or vote in the Discord poll' : ''}.</p>}
      {open && canVote && poll.onDiscord && <p className="mt-3 text-xs text-text-muted">Also in Discord. If you vote in both, your vote here is the one that counts.</p>}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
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
    <div className="rounded-xl border border-gold/40 bg-card-bg p-5 lg:col-span-2">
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
