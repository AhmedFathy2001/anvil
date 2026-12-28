'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
import LocalTime from '@/components/LocalTime';
import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import PollSetupFields, { LengthField } from '@/components/PollSetupFields';
import OptionPicker, { picksToSend, type Metric, type Pick, type Run } from '@/components/PollOptionPicker';
import NumberInput from '@/components/NumberInput';
import { DEFAULT_SETUP, lengthWords, MAX_LENGTH_DAYS, MAX_POLL_HOURS, type PollSetup, type WinnersPickConfig } from '@/lib/clanPolls';

interface AdminPoll {
  id: number;
  kind: string;
  status: string;
  question: string;
  options: { id: string; label: string; icon: string | null; votes: number }[];
  closesAt: string | null;
  pickBy: string | null;
  voters: number;
  result: { chosen?: string[]; tied?: string[]; made?: number[]; by?: string };
  make: string;
  resultMode: string;
  topN: number;
  pickers: number;
  onDiscord: boolean;
  createdAt: string;
  made: { id: number; title: string; startDate: string; endDate: string }[];
}
interface Voters {
  voters: { key: string; name: string; via: 'site' | 'discord'; at: string; counts: boolean; options: string[] }[];
  members: number;
}
interface View {
  polls: AdminPoll[];
  winnersPick: WinnersPickConfig;
  staffChannel: string | null;
  botReady: boolean;
  channels: { id: string; name: string; parentName: string | null }[];
  competitions: { id: number; title: string; type: string; setup: PollSetup }[];
  /** What an option may be, 'rush' and 'hunt' included. */
  types: string[];
  /** This person may promise prizes and fees. */
  money: boolean;
  pots: { hcwCoffer: boolean; mainAvailable: number; hcwAvailable: number };
  metrics: Metric[];
  runs: Run[];
  maxOptions: number;
  /** Fewer for a clan whose own bot posts Discord's built-in poll. */
  maxInDiscord: number;
}

const API = '/api/admin/polls';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

const HOURS: SelectOption[] = [12, 24, 48, 72, 120, 168].map((h) => ({ value: String(h), label: h < 48 ? `${h} hours` : `${h / 24} days` }));

/** Which channel a poll is posted in; without one to offer, why, and where to fix it. */
function ChannelField({ label, view, value, onChange, none = 'Site only' }: { label: string; view: View; value: string; onChange: (v: string) => void; none?: string }) {
  if (view.botReady && view.channels.length > 0) {
    return (
      <label className="block">
        <span className="mb-1 block text-xs text-text-muted">{label}</span>
        <Select value={value} onChange={onChange} options={[{ value: '', label: none }, ...view.channels.map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))]} />
      </label>
    );
  }
  return (
    <div>
      <span className="mb-1 block text-xs text-text-muted">{label}</span>
      <p className="text-sm">
        {none}. <span className="text-text-muted">{view.botReady ? 'Anvil’s bot can’t post in any of your channels yet.' : 'Your Discord server isn’t connected to Anvil’s bot yet.'}</span>{' '}
        <ClanLink href="/admin/discord" className="text-gold hover:text-gold-light">
          {view.botReady ? 'Check the bot' : 'Connect it'}
        </ClanLink>
      </p>
    </div>
  );
}

type Screen = 'list' | 'new' | 'pick';

/** Staff's side of clan polls: the list, with what needs them first; starting one and the winner's pick are screens of their own. */
export default function PollsAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('list');
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await clanFetch(API).catch(() => null);
    if (res?.ok) setView((await res.json()) as View);
    else setError('Polls didn’t load.');
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch(API)
      .then((res) => (res.ok ? (res.json() as Promise<View>) : null))
      .then((d) => {
        if (live && d) setView(d);
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);

  if (!view) return error ? <p className="text-sm text-red-400">{error}</p> : null;
  const go = (next: Screen, said: string | null = null) => {
    setScreen(next);
    setNote(said);
  };

  if (screen !== 'list') {
    return (
      <section id="polls" className="max-w-3xl scroll-mt-20">
        <button type="button" onClick={() => go('list')} className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-text-muted hover:text-gold">
          <span aria-hidden>←</span> All polls
        </button>
        {screen === 'new' ? (
          <NewPoll
            view={view}
            onMade={(said) => {
              go('list', said);
              load();
            }}
          />
        ) : (
          <WinnersPick view={view} onSaved={load} />
        )}
      </section>
    );
  }

  const of = (...statuses: string[]) => view.polls.filter((p) => statuses.includes(p.status));
  const wp = view.winnersPick;
  const groups: { title: string; polls: AdminPoll[] }[] = [
    { title: 'Needs you', polls: of('tied', 'closed') },
    { title: 'Voting now', polls: of('open') },
    { title: 'Winner is picking', polls: of('picking') },
    { title: 'Finished', polls: of('done', 'cancelled') },
  ].filter((g) => g.polls.length > 0);
  return (
    <section id="polls" className="scroll-mt-20">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => go('new')} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark hover:bg-gold-light">
          New poll
        </button>
        <button type="button" onClick={() => go('pick')} className="min-h-11 rounded-lg border border-card-border bg-card-bg px-4 text-sm font-semibold hover:border-gold/50">
          Winner’s pick <span className="ml-1 font-normal text-text-muted">{!wp.on ? 'off' : wp.paused ? 'paused' : 'on'}</span>
        </button>
      </div>
      {!view.botReady && <p className="mt-3 text-sm text-text-muted">Connect Anvil’s bot to post polls in Discord. Until then they run on the site.</p>}
      {note && <p role="status" className="mt-3 text-sm text-gold-light">{note}</p>}
      {groups.length === 0 && (
        <div className="mt-6 rounded-xl border border-dashed border-card-border px-6 py-10 text-center">
          <p className="font-semibold">No polls yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-muted">Pick a few skills, bosses or competitions you’ve run before, and the clan votes on the site and in Discord. The winner is set up as the next competition.</p>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.title} className="mt-7">
          <h2 className="mb-2.5 text-[15px] font-bold">
            {g.title} <span className="font-normal text-text-muted">{g.polls.length}</span>
          </h2>
          <div className="space-y-2.5">
            {g.polls.map((p) => (
              <PollRow key={`${p.id}:${p.status}`} poll={p} view={view} maxOptions={p.onDiscord ? view.maxInDiscord : view.maxOptions} onChange={load} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

/** What came of a finished poll, in words: who won, or why nobody did. */
function outcome(poll: AdminPoll): string {
  if (poll.status === 'cancelled') return 'Cancelled';
  const won = poll.options.filter((o) => poll.result.chosen?.includes(o.id)).map((o) => o.label);
  if (won.length === 0) return 'Finished';
  const names = won.length === 1 ? won[0] : `${won.slice(0, -1).join(', ')} and ${won[won.length - 1]}`;
  if (poll.result.by === 'staff') return `${names}, picked by staff`;
  if (poll.result.by === 'pick') return `${names}, picked by the winner`;
  if (poll.result.by === 'pool') return `${names}, drawn from the list`;
  return `${names} won`;
}

function PollRow({ poll, view, maxOptions, onChange }: { poll: AdminPoll; maxOptions: number; view: View; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(poll.status === 'closed' ? (poll.result.chosen ?? []) : []);
  const [staffPicks, setStaffPicks] = useState<Pick[]>([]);
  const finished = poll.status === 'done' || poll.status === 'cancelled';
  const [more, setMore] = useState(!finished);
  const [overrule, setOverrule] = useState(false);
  const [showVoters, setShowVoters] = useState(false);
  // While the vote runs, picking for the clan is a step of its own; after it, it is the job.
  const deciding = poll.options.length > 0 && (['closed', 'tied'].includes(poll.status) || (poll.status === 'open' && overrule));
  const top = Math.max(1, ...poll.options.map((o) => o.votes));

  async function act(body: object) {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`${API}/${poll.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (res?.ok) onChange();
    else setMsg(out?.error ?? 'That didn’t work. Try again.');
  }

  const quiet = 'min-h-10 rounded-lg border border-card-border px-3 text-[13px] hover:border-gold/50 disabled:opacity-50';
  return (
    <article className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          {finished ? (
            <>
              <h3 className="font-semibold">{outcome(poll)}</h3>
              <p className="text-[13px] text-text-muted">
                {poll.question} {poll.voters} voted.
              </p>
            </>
          ) : (
            <>
              <h3 className="font-semibold">{poll.question}</h3>
              <p className="text-[13px] text-text-muted">
                {poll.status === 'open' && poll.closesAt && <>Closes <LocalTime date={poll.closesAt} format="short" />. </>}
                {poll.status === 'tied' && (poll.voters > 0 ? 'It’s a tie. Pick which one runs. ' : 'Nobody voted. Pick one, or cancel it. ')}
                {poll.status === 'closed' && 'The vote is in. Set up the winner when you’re ready. '}
                {poll.status === 'picking' && poll.pickBy && <>They have until <LocalTime date={poll.pickBy} format="short" />. </>}
                {poll.status !== 'picking' && `${poll.voters} voted. `}
                {poll.kind === 'winners_pick' && 'Winner’s pick. '}
                {poll.onDiscord && 'In Discord too.'}
              </p>
            </>
          )}
          {poll.made.map((c) => (
            <p key={c.id} className="mt-1 text-sm">
              <ClanLink href={`/weekly/${c.id}`} className="font-medium text-gold hover:text-gold-light">
                {c.title}
              </ClanLink>{' '}
              <span className="text-text-muted">
                {/* eslint-disable-next-line react-hooks/purity -- the wording only turns over as it starts or ends */}
                {Date.parse(c.endDate) < Date.now() ? 'ended' : Date.parse(c.startDate) < Date.now() ? 'started' : 'starts'} <LocalTime date={Date.parse(c.endDate) < Date.now() ? c.endDate : c.startDate} format="short" />
              </span>
            </p>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {poll.status === 'open' && (
            <button type="button" disabled={busy} onClick={() => act({ action: 'close' })} className={quiet}>
              Close and count
            </button>
          )}
          {!finished && (
            <button type="button" disabled={busy} onClick={() => act({ action: 'cancel' })} className={`${quiet} text-red-400 hover:border-red-400/50`}>
              Cancel poll
            </button>
          )}
          {finished && poll.options.length > 0 && (
            <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={quiet}>
              {more ? 'Hide votes' : 'Show votes'}
            </button>
          )}
        </div>
      </div>

      {more && poll.options.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {poll.options.map((o) => {
            const on = deciding ? chosen.includes(o.id) : !!poll.result.chosen?.includes(o.id);
            const row = (
              <>
                <span aria-hidden className={`absolute inset-y-0 left-0 ${on ? 'bg-gold/20' : 'bg-white/[0.07]'}`} style={{ width: `${Math.round((o.votes / top) * 100)}%` }} />
                <span className="relative flex items-center gap-2.5">
                  {o.icon && (
                    // eslint-disable-next-line @next/next/no-img-element -- cached game art
                    <img src={o.icon} alt="" className="h-5 w-5 shrink-0 object-contain" />
                  )}
                  <span className={`flex-1 ${on ? 'font-semibold' : ''}`}>{o.label}</span>
                  <span className="tabular-nums text-text-muted">{o.votes}</span>
                </span>
              </>
            );
            const box = `relative block w-full overflow-hidden rounded-lg border px-3 py-2.5 text-left text-sm ${on ? 'border-gold/60' : 'border-card-border'}`;
            return (
              <li key={o.id}>
                {deciding ? (
                  <button type="button" aria-pressed={on} disabled={busy} onClick={() => setChosen(on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id])} className={`${box} hover:border-gold`}>
                    {row}
                  </button>
                ) : (
                  <div className={box}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {deciding && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => act({ action: 'make', chosen })} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark disabled:opacity-50">
            {chosen.length > 1 ? `Set up these ${chosen.length}, one after another` : 'Set it up'}
          </button>
          <span className="text-[13px] text-text-muted">{chosen.length === 0 ? 'Press the one you want above. Pick more to run them one after another.' : poll.status === 'open' ? 'Ends the vote and overrules it.' : ''}</span>
        </div>
      )}
      {more && poll.status !== 'picking' && (
        <div className="mt-2 flex flex-wrap gap-x-5">
          {poll.voters > 0 || showVoters || poll.onDiscord ? (
            <button type="button" aria-expanded={showVoters} onClick={() => setShowVoters(!showVoters)} className="min-h-11 text-sm text-gold hover:text-gold-light">
              {showVoters ? 'Hide who voted' : 'Who voted for what'}
            </button>
          ) : null}
          {poll.status === 'open' && (
            <button type="button" aria-expanded={overrule} onClick={() => setOverrule(!overrule)} className="min-h-11 text-sm text-text-muted hover:text-gold">
              {overrule ? 'Let the vote run' : 'Decide it yourself'}
            </button>
          )}
        </div>
      )}
      {more && showVoters && <WhoVoted key={poll.voters} poll={poll} />}
      {poll.status === 'picking' && (
        <div className="mt-3">
          <p className="mb-1 text-[13px] text-text-muted">Choose the options for them. One is set up straight away; more open the vote.</p>
          <OptionPicker metrics={view.metrics} runs={view.runs} types={view.types} money={view.money} value={staffPicks} onChange={setStaffPicks} max={maxOptions} />
          <button type="button" disabled={busy || staffPicks.length === 0} onClick={() => act({ action: 'options', picks: picksToSend(staffPicks) })} className="mt-2 min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark disabled:opacity-50">
            Use these
          </button>
        </div>
      )}
      {msg && <p className="mt-2 text-sm text-red-400">{msg}</p>}
    </article>
  );
}

const NAMES_SHOWN = 30;

/** Turnout, then each option with the people behind it. */
function WhoVoted({ poll }: { poll: AdminPoll }) {
  const [data, setData] = useState<Voters | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    clanFetch(`${API}/${poll.id}`)
      .then((res) => (res.ok ? (res.json() as Promise<Voters>) : Promise.reject(new Error(String(res.status)))))
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [poll.id]);
  if (failed) return <p className="text-sm text-red-400">The votes didn’t load. Close this and open it again.</p>;
  if (!data) return <p className="text-sm text-text-muted">Loading the votes…</p>;
  const counted = data.voters.filter((v) => v.counts);
  const left = data.voters.filter((v) => !v.counts);
  const onSite = counted.filter((v) => v.via === 'site').length;
  const long = poll.options.some((o) => counted.filter((v) => v.options.includes(o.id)).length > NAMES_SHOWN);
  const who = (list: Voters['voters']) => (all ? list : list.slice(0, NAMES_SHOWN)).map((v) => v.name).join(', ') + (!all && list.length > NAMES_SHOWN ? ` and ${list.length - NAMES_SHOWN} more` : '');
  return (
    <div className="rounded-lg bg-brown-dark p-3.5 text-sm">
      <p>
        <b className="font-semibold">
          {counted.length} of {data.members.toLocaleString()}
        </b>{' '}
        linked members voted{counted.length > 0 && `: ${onSite} on the site, ${counted.length - onSite} in Discord`}.
      </p>
      <dl className="mt-3 space-y-2.5">
        {poll.options.map((o) => {
          const list = counted.filter((v) => v.options.includes(o.id));
          return (
            <div key={o.id}>
              <dt className="font-medium">
                {o.label} <span className="font-normal text-text-muted">{list.length}</span>
              </dt>
              <dd className="break-words text-text-muted">{list.length ? who(list) : 'Nobody'}</dd>
            </div>
          );
        })}
        {left.length > 0 && (
          <div>
            <dt className="font-medium">
              Not counted <span className="font-normal text-text-muted">{left.length}</span>
            </dt>
            <dd className="break-words text-text-muted">
              {left.slice(0, all ? undefined : NAMES_SHOWN).map((v) => `${v.name} (${poll.options.filter((o) => v.options.includes(o.id)).map((o) => o.label).join(', ')})`).join(', ')}. Anvil can’t match them to a clan member. Their vote counts once they sign in with that Discord and link a character.
            </dd>
          </div>
        )}
      </dl>
      {(long || left.length > NAMES_SHOWN) && !all && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 min-h-11 text-gold hover:text-gold-light">
          Show every name
        </button>
      )}
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-5">
      <h3 className="mb-4 text-[15px] font-bold">{title}</h3>
      {children}
    </section>
  );
}

function NewPoll({ view, onMade }: { view: View; onMade: (said: string) => void }) {
  const [question, setQuestion] = useState('What should the next competition be?');
  const [options, setOptions] = useState<Pick[]>([]);
  const [multi, setMulti] = useState(false);
  const [hours, setHours] = useState('48');
  const [channelId, setChannelId] = useState('');
  const [resultMode, setResultMode] = useState<'winner' | 'series'>('winner');
  const [topN, setTopN] = useState('2');
  const [make, setMake] = useState<'auto' | 'ask'>('auto');
  // The clan's last competition says who takes part and which role is pinged; its prizes are not assumed.
  const [setup, setSetup] = useState<PollSetup>(() => ({ ...(view.competitions[0]?.setup ?? DEFAULT_SETUP), hours: DEFAULT_SETUP.hours, prizes: [], entryFee: null }));
  const [startAt, setStartAt] = useState('');
  const [from, setFrom] = useState('');
  const [rosterOnly, setRosterOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const most = channelId ? view.maxInDiscord : view.maxOptions;
  const over = options.length - most;
  const unpaid = [setup.prizes, ...options.map((o) => o.setup?.prizes ?? [])].some((list) => list.some((gp) => !(gp > 0)));
  const summary = `${resultMode === 'series' ? `The top ${topN} run one after another, ${lengthWords(setup.hours)} each` : `The winner runs for ${lengthWords(setup.hours)}`}, ${make === 'ask' ? 'once staff set it up' : startAt ? 'from the date you picked' : 'from the hour after the vote ends'}.${options.some((o) => o.setup?.hours) ? ' Options with their own length keep it.' : ''}`;
  const templates = useMemo<SelectOption[]>(() => [{ value: '', label: 'Pick one' }, ...view.competitions.map((c) => ({ value: String(c.id), label: c.title }))], [view.competitions]);

  async function submit() {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(API, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ question, options: picksToSend(options), multi, hours: Number(hours), channelId: channelId || null, resultMode, topN: Number(topN), make, setup, startAt: startAt || null, rosterOnly }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; posted?: boolean } | null;
    setBusy(false);
    if (res?.ok) {
      onMade(channelId && !out?.posted ? 'Poll started on the site. Posting it in Discord didn’t work; the next check tries again.' : 'Poll started. It’s at the top of the clan home and Events.');
    } else setMsg(out?.error ?? 'That didn’t work. Try again.');
  }

  const label = 'mb-1 block text-xs text-text-muted';
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold">New poll</h2>
      <Part title="What people vote on">
        <label className="block">
          <span className={label}>Question</span>
          <Input value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} disabled={busy} />
        </label>
        <div className="mt-4">
          <span className={label}>Options</span>
          <OptionPicker metrics={view.metrics} runs={view.runs} types={view.types} money={view.money} value={options} onChange={setOptions} max={most} />
        </div>
      </Part>

      <Part title="The vote">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={label}>Open for</span>
            <Select value={hours} onChange={setHours} options={HOURS} />
          </label>
          <ChannelField label="Post in Discord" view={view} value={channelId} onChange={setChannelId} />
          <div className="space-y-2 sm:col-span-2">
            <Checkbox checked={multi} onChange={setMulti} label="Let people vote for more than one" />
            <Checkbox checked={rosterOnly} onChange={setRosterOnly} label="Count clan members only" description="Discord votes from people Anvil can’t match to someone on the roster don’t count." />
          </div>
        </div>
      </Part>

      <Part title="The event it becomes">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className={label}>It runs for</span>
            <LengthField hours={setup.hours} onChange={(h) => setSetup({ ...setup, hours: h })} label="How long the event runs" />
          </div>
          <div>
            <span className={label}>Starts (empty: the hour after the vote ends)</span>
            <DateTimePicker value={startAt} onChange={setStartAt} ariaLabel="Start time" />
          </div>
          <label className="block">
            <span className={label}>The result</span>
            <Select
              value={resultMode}
              onChange={(v) => setResultMode(v === 'series' ? 'series' : 'winner')}
              options={[
                { value: 'winner', label: 'The winner is the next competition' },
                { value: 'series', label: 'The top few run one after another' },
              ]}
            />
          </label>
          {resultMode === 'series' && (
            <label className="block">
              <span className={label}>How many</span>
              <Select value={topN} onChange={setTopN} options={[2, 3, 4, 5].map((n) => ({ value: String(n), label: `Top ${n}` }))} />
            </label>
          )}
          <label className="block">
            <span className={label}>When the vote closes</span>
            <Select
              value={make}
              onChange={(v) => setMake(v === 'ask' ? 'ask' : 'auto')}
              options={[
                { value: 'auto', label: 'Set it up automatically' },
                { value: 'ask', label: 'Wait for staff to set it up' },
              ]}
            />
          </label>
          {view.competitions.length > 0 && (
            <label className="block">
              <span className={label}>Fill in the settings from an earlier event</span>
              <Select
                value={from}
                onChange={(v) => {
                  setFrom(v);
                  const c = view.competitions.find((x) => String(x.id) === v);
                  if (c) setSetup(view.money ? c.setup : { ...c.setup, prizes: [], entryFee: null });
                }}
                options={templates}
              />
            </label>
          )}
        </div>
        <div className="mt-4">
          <PollSetupFields key={from} value={setup} onChange={setSetup} money={view.money} pots={view.pots} />
        </div>
      </Part>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" onClick={submit} disabled={busy || options.length < 2 || over > 0 || unpaid || !question.trim()} className="min-h-11 rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Starting…' : 'Start the poll'}
        </button>
        <p className="min-w-0 flex-1 basis-64 text-[13px] text-text-muted">{options.length < 2 ? 'Add at least two options.' : unpaid ? 'Give every paid place an amount, or lower the number of places.' : summary}</p>
        {over > 0 && <p className="w-full text-[13px] text-red-400">Your clan’s own bot posts Discord’s built-in poll, which takes {most} options. Remove {over}, or run it on the site only.</p>}
        {msg && <p role="alert" className="w-full text-[13px] text-red-400">{msg}</p>}
      </div>
    </div>
  );
}

function WinnersPick({ view, onSaved }: { view: View; onSaved: () => void }) {
  const [cfg, setCfg] = useState<WinnersPickConfig>(view.winnersPick);
  const [staffChannel, setStaffChannel] = useState(view.staffChannel ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const patch = (p: Partial<WinnersPickConfig>) => setCfg({ ...cfg, ...p });

  async function save(next: WinnersPickConfig = cfg) {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`${API}/winners-pick`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ winnersPick: { ...next, pool: picksToSend(next.pool) }, staffChannel: staffChannel || null }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; winnersPick?: WinnersPickConfig } | null;
    setBusy(false);
    if (res?.ok && out?.winnersPick) {
      setCfg(out.winnersPick);
      setMsg('Saved.');
      onSaved();
    } else setMsg(out?.error ?? 'That didn’t save. Try again.');
  }

  const inline = 'inline-block align-middle';
  const count = (from: number[], now: number) => (from.includes(now) ? from : [...from, now].sort((a, b) => a - b));
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="text-lg font-bold">Winner’s pick</h2>
      <p className="mt-1 text-sm text-text-muted">Whoever wins a competition chooses the next one, round after round, until you pause it.</p>
      <div className="mt-4 space-y-2">
        <Checkbox checked={cfg.on} onChange={(on) => patch({ on })} label="Let winners pick the next competition" />
        {cfg.on && <Checkbox checked={cfg.paused} onChange={(paused) => patch({ paused })} label="Paused" description="No new rounds start. A round already running finishes." />}
      </div>
      {cfg.on && (
        <>
          <div className="mt-5 space-y-3 text-[15px] leading-10">
            <p>
              When a competition ends,{' '}
              <span className={`${inline} w-36`}>
                <Select ariaLabel="Who picks" value={String(cfg.pickers)} onChange={(v) => patch({ pickers: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? 'the winner' : `the top ${n}` }))} />
              </span>{' '}
              can pick{' '}
              <span className={`${inline} w-28`}>
                <Select ariaLabel="Picks each" value={String(cfg.maxPicks)} onChange={(v) => patch({ maxPicks: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? 'one' : `up to ${n}` }))} />
              </span>{' '}
              {cfg.pickers > 1 ? 'each, within ' : 'within '}
              <span className={inline}>
                <LengthField label="Time to pick" hours={cfg.pickHours} onChange={(pickHours) => patch({ pickHours })} most={168} />
              </span>
              . After that, Anvil picks from the list.
            </p>
            {(cfg.maxPicks > 1 || cfg.pickers > 1) && (
              <p>
                One pick is what comes next. With more, the clan votes for{' '}
                <span className={inline}>
                  <LengthField label="The vote stays open" hours={cfg.pollHours} onChange={(pollHours) => patch({ pollHours })} most={MAX_POLL_HOURS} />
                </span>
                .
              </p>
            )}
            <p>
              The next one starts{' '}
              <span className={`${inline} w-44`}>
                <Select
                  ariaLabel="It starts"
                  value={String(cfg.startDelayHours)}
                  onChange={(v) => patch({ startDelayHours: Number(v) })}
                  options={count([0, 12, 24, 48, 72, 168], cfg.startDelayHours).map((h) => ({ value: String(h), label: h === 0 ? 'the next hour' : `${lengthWords(h)} later` }))}
                />
              </span>{' '}
              and runs for{' '}
              <span className={`${inline} w-20`}>
                <NumberInput aria-label="Days it runs" value={cfg.lengthDays} onChange={(lengthDays) => patch({ lengthDays })} min={1} max={MAX_LENGTH_DAYS} fallback={7} />
              </span>{' '}
              {cfg.lengthDays === 1 ? 'day' : 'days'}, set up like the last one.
            </p>
          </div>
          <div className="mt-5">
            <h3 className="font-semibold">What they can pick</h3>
            <p className="mb-2 text-[13px] text-text-muted">{cfg.pool.length ? 'Only what’s on this list.' : 'Any skill after a skill competition, any boss after one on bosses or drops. Add some to offer only those.'}</p>
            <OptionPicker metrics={view.metrics} runs={view.runs} types={view.types} money={view.money} value={cfg.pool} onChange={(pool) => patch({ pool: pool as WinnersPickConfig['pool'] })} max={60} />
          </div>
          <div className="mt-5 max-w-sm">
            <ChannelField label="Discord channel" view={view} value={cfg.channelId ?? ''} onChange={(v) => patch({ channelId: v || null })} />
            {cfg.channelId && <p className="mt-1 text-[13px] text-text-muted">The winner is mentioned there and can pick from Discord. The vote is posted there too.</p>}
          </div>
          <details className="mt-5 rounded-lg border border-card-border">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold">More options</summary>
            <div className="space-y-3 border-t border-card-border p-3">
              <Checkbox checked={cfg.make === 'auto'} onChange={(auto) => patch({ make: auto ? 'auto' : 'ask' })} label="Set the next one up automatically" description="Off: staff are told what was decided and set it up themselves." />
              <Checkbox checked={cfg.multi} onChange={(multi) => patch({ multi })} label="Let people vote for more than one" />
              <Checkbox checked={cfg.rosterOnly} onChange={(rosterOnly) => patch({ rosterOnly })} label="Count clan members only" />
              <p className="text-[13px] text-text-muted">Staff can step in on any round from the list of polls. Prizes and entry fees carry over only when a treasurer or admin was the last to save these settings.</p>
            </div>
          </details>
        </>
      )}
      <div className="mt-4 max-w-sm">
        <ChannelField label="Tell staff about ties in (any poll)" view={view} value={staffChannel} onChange={setStaffChannel} none="Nowhere, check here" />
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={() => save()} disabled={busy} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
        {msg && <span className="text-xs text-text-muted">{msg}</span>}
      </div>
    </div>
  );
}
