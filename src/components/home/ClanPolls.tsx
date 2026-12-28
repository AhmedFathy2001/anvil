'use client';

import { useCallback, useEffect, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import { usePollWhileVisible } from '@/hooks/usePollWhileVisible';
import { clanFetch } from '@/lib/clanFetch';
import { POLL_MOVED_EVENT, pressVote, randomFrom } from '@/lib/clanPolls';

interface PollOptionView {
  id: string;
  label: string;
  detail: string | null;
  icon: string | null;
  art: string[];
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
  runs: string;
  result: { chosen?: string[]; made?: number[]; tied?: string[] };
}
interface PickRound {
  pollId: number;
  competition: string | null;
  pickBy: string | null;
  choosing: string;
  maxPicks: number;
  pool: { type: string; metric: string; label: string; icon: string | null }[];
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
  // A vote made anywhere, or a poll opening or closing, shows at once over the bell's socket.
  useEffect(() => {
    const moved = () => void load();
    window.addEventListener(POLL_MOVED_EVENT, moved);
    return () => window.removeEventListener(POLL_MOVED_EVENT, moved);
  }, [load]);
  // Signed out, or with the socket down, votes still catch up while the page is open.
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

/** The bosses an option counts, side by side; its icon large when that is all there is. */
function OptionArt({ option, lead, tagged }: { option: PollOptionView; lead: boolean; /** Something is written over the top corner. */ tagged: boolean }) {
  const box = `${lead ? 'h-36 sm:h-44' : 'h-28 sm:h-32'} ${tagged ? 'pt-10' : 'pt-3'}`;
  const pics = option.art.length ? option.art : option.icon ? [option.icon] : [];
  return (
    <span aria-hidden className={`flex items-end justify-center gap-1 px-3 ${box}`}>
      {pics.map((src) => (
        // eslint-disable-next-line @next/next/no-img-element -- cached game art
        <img key={src} src={src} alt="" loading="lazy" className={option.art.length ? 'h-full min-w-0 flex-1 object-contain' : 'mb-1 h-16 w-16 rounded-xl bg-white/[0.14] object-contain p-2'} style={option.art.length ? undefined : { imageRendering: 'pixelated' }} />
      ))}
    </span>
  );
}

function PollCard({ poll, canVote, onVoted }: { poll: PollView; canVote: boolean; onVoted: (p: PollView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const top = Math.max(0, ...poll.options.map((o) => o.votes));
  // One option alone in front gets the wide card. The order stays put, so nothing moves under a press.
  const ahead = poll.options.filter((o) => o.votes === top);
  const lead = top > 0 && ahead.length === 1 ? ahead[0].id : null;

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
    : [
        poll.multi ? 'Pick as many as you like' : 'Press a card to vote',
        poll.onDiscord ? (poll.oneVote ? ', here or in Discord. Your latest vote counts.' : '. If you vote in Discord too, your vote here is the one that counts.') : '. Press yours again to take it back.',
      ].join('');
  // More than this and the rest sit behind a press, so a long poll doesn't push the page away.
  const FIRST = 12;
  const [all, setAll] = useState(false);
  const shown = all ? poll.options : poll.options.filter((o, i) => i < FIRST || o.id === lead || poll.mine.includes(o.id));
  return (
    <div className="rounded-xl border border-gold/40 bg-card-bg p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="display text-2xl font-semibold leading-tight sm:text-[30px]">{poll.question}</h2>
          <p className="mt-1 text-sm text-text-muted">
            The winner runs for {poll.runs}. {how}
          </p>
        </div>
        <p className="text-sm sm:text-right">
          <b className="block font-semibold text-gold-light first-letter:uppercase" suppressHydrationWarning>
            {timeLeft(poll.closesAt)}
          </b>
          <span className="text-text-muted">{poll.voters > 0 ? `${poll.voters} voted` : 'No votes yet'}</span>
        </p>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4">
        {shown.map((o) => {
          const mine = poll.mine.includes(o.id);
          const isLead = o.id === lead;
          return (
            <li key={o.id} className={isLead ? 'col-span-2' : ''}>
              <button
                type="button"
                onClick={() => vote(o.id)}
                disabled={!canVote || busy}
                aria-pressed={mine}
                className={`relative flex h-full w-full flex-col overflow-hidden rounded-xl border bg-brown-dark text-left transition-colors ${mine ? 'border-gold' : isLead ? 'border-gold/50' : 'border-card-border'} ${canVote ? 'hover:border-gold/70' : 'cursor-default'}`}
              >
                <OptionArt option={o} lead={isLead} tagged={isLead || mine} />
                {(isLead || mine) && (
                  <span className="absolute left-2 top-2 flex flex-wrap gap-1.5 text-[13px] font-semibold">
                    {mine && <span className="rounded-md bg-gold px-2 py-0.5 text-brown-dark">Your vote ✓</span>}
                    {isLead && <span className="rounded-md border border-gold/50 bg-brown-dark px-2 py-0.5 text-gold-light">In the lead</span>}
                  </span>
                )}
                <span className="flex flex-1 flex-col justify-end p-3 pt-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`min-w-0 break-words font-semibold leading-snug ${isLead ? 'text-lg' : 'text-[15px]'}`}>{o.label}</span>
                    <span className={`shrink-0 font-semibold tabular-nums ${isLead ? 'text-lg text-gold-light' : 'text-[15px] text-text-muted'}`}>
                      {o.votes}
                      <span className="sr-only"> {o.votes === 1 ? 'vote' : 'votes'}</span>
                    </span>
                  </span>
                  {o.detail && <span className={`mt-0.5 text-[13px] leading-snug text-text-muted ${isLead ? '' : 'line-clamp-2'}`}>{o.detail}</span>}
                  <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                    <span className={`block h-full rounded-full ${isLead || mine ? 'bg-gold' : 'bg-gold/45'}`} style={{ width: `${top > 0 ? Math.round((o.votes / top) * 100) : 0}%` }} />
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length < poll.options.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 min-h-11 text-sm text-gold hover:text-gold-light">
          Show all {poll.options.length} options
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}

function PickCard({ round, onDone }: { round: PickRound; onDone: () => void }) {
  const [picks, setPicks] = useState(round.mine);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const key = (p: { type: string; metric: string }) => `${p.type}:${p.metric}`;
  const has = (p: { type: string; metric: string }) => picks.some((x) => key(x) === key(p));
  const full = picks.length >= round.maxPicks;
  const q = find.trim().toLowerCase();
  const shown = q ? round.pool.filter((o) => o.label.toLowerCase().includes(q)) : round.pool;
  const label = (p: { type: string; metric: string }) => round.pool.find((o) => key(o) === key(p))?.label ?? p.metric;

  function toggle(o: { type: string; metric: string }) {
    setMsg(null);
    if (has(o)) setPicks(picks.filter((x) => key(x) !== key(o)));
    // With one pick to make, choosing another swaps it.
    else if (round.maxPicks === 1) setPicks([{ type: o.type, metric: o.metric }]);
    else if (!full) setPicks([...picks, { type: o.type, metric: o.metric }]);
  }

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
      <p className="text-sm font-semibold text-gold">Winner’s pick</p>
      <h3 className="mt-0.5 text-lg font-extrabold">You won{round.competition ? ` ${round.competition}` : ''}. Pick what’s next.</h3>
      <p className="mt-0.5 text-[13px] text-text-muted">
        Choose {round.choosing}: {round.maxPicks === 1 ? 'one' : `up to ${round.maxPicks}. One pick becomes the next competition; more go to a clan vote`}.
        {round.pickBy && ` ${timeLeft(round.pickBy).replace('closes', 'Picking ends')}.`}
      </p>
      {round.pool.length > 12 && <Input className="mt-3" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find one" aria-label="Find something to pick" />}
      <ul className="mt-3 grid max-h-80 grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 overflow-y-auto p-0.5">
        {shown.map((o) => (
          <li key={key(o)}>
            <button
              type="button"
              onClick={() => toggle(o)}
              aria-pressed={has(o)}
              disabled={full && round.maxPicks > 1 && !has(o)}
              className={`flex min-h-12 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm transition-colors disabled:opacity-60 ${has(o) ? 'border-gold bg-gold/15 font-semibold text-gold' : 'border-card-border hover:border-gold/50'}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- our own cached sprite */}
              {o.icon ? <img src={o.icon} alt="" loading="lazy" className="h-7 w-7 shrink-0 object-contain" style={{ imageRendering: 'pixelated' }} /> : <span aria-hidden className="h-7 w-7 shrink-0" />}
              <span className="min-w-0 break-words">{o.label}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="col-span-full text-sm text-text-muted">Nothing by that name on the list.</li>}
      </ul>
      <div className="mt-3 flex min-h-11 flex-wrap items-center gap-2 text-sm" aria-live="polite">
        {picks.length === 0 && <span className="text-text-muted">Nothing picked yet.</span>}
        {picks.map((p) => (
          <button key={key(p)} type="button" onClick={() => toggle(p)} aria-label={`Remove ${label(p)}`} className="min-h-11 rounded-lg border border-gold bg-gold/15 px-3 font-semibold text-gold hover:bg-gold/25">
            {label(p)} <span aria-hidden>✕</span>
          </button>
        ))}
        {full && round.maxPicks > 1 && <span className="text-text-muted">That’s all {round.maxPicks}. Remove one to change it.</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={busy || picks.length === 0} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Saving…' : picks.length > 1 ? 'Those are my picks' : 'That’s my pick'}
        </button>
        <button
          type="button"
          onClick={() => {
            setMsg(null);
            setFind('');
            setPicks(randomFrom(round.pool, round.maxPicks).map((o) => ({ type: o.type, metric: o.metric })));
          }}
          className="min-h-11 rounded-lg border border-card-border px-4 text-sm font-semibold hover:border-gold/50"
        >
          Surprise us
        </button>
        {msg && <span role="status" className="text-xs text-text-muted">{msg}</span>}
      </div>
    </div>
  );
}
