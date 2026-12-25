'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
import LocalTime from '@/components/LocalTime';
import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { WinnersPickConfig } from '@/lib/clanPolls';

interface Metric {
  type: string;
  metric: string;
  label: string;
}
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
  competitions: { id: number; title: string; type: string }[];
  metrics: Metric[];
}

const API = '/api/admin/polls';
const key = (m: { type: string; metric: string }) => `${m.type}:${m.metric}`;
const JSON_HEADERS = { 'Content-Type': 'application/json' };

const HOURS: SelectOption[] = [12, 24, 48, 72, 120, 168].map((h) => ({ value: String(h), label: h < 48 ? `${h} hours` : `${h / 24} days` }));
const DAYS: SelectOption[] = [3, 5, 7, 10, 14].map((d) => ({ value: String(d), label: `${d} days` }));

function MetricPicker({ metrics, value, onChange, max, placeholder }: { metrics: Metric[]; value: { type: string; metric: string }[]; onChange: (v: { type: string; metric: string }[]) => void; max: number; placeholder: string }) {
  const label = (m: { type: string; metric: string }) => metrics.find((x) => key(x) === key(m))?.label ?? m.metric;
  const left = metrics.filter((m) => !value.some((v) => key(v) === key(m)));
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {value.map((v) => (
          <button
            key={key(v)}
            type="button"
            onClick={() => onChange(value.filter((x) => key(x) !== key(v)))}
            className="rounded-full border border-gold/50 bg-gold/10 px-3 py-1 text-sm text-gold hover:bg-gold/20"
            aria-label={`Remove ${label(v)}`}
          >
            {label(v)} ✕
          </button>
        ))}
      </div>
      {value.length < max && (
        <Select
          className="mt-2 w-72"
          value=""
          placeholder={placeholder}
          searchable
          options={left.map((m) => ({ value: key(m), label: `${m.label} (${m.type === 'boss' ? 'boss' : 'skill'})` }))}
          onChange={(v) => {
            const m = metrics.find((x) => key(x) === v);
            if (m) onChange([...value, { type: m.type, metric: m.metric }]);
          }}
        />
      )}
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
  const channelOptions: SelectOption[] = [{ value: '', label: 'Site only' }, ...view.channels.map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))];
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
            channelOptions={channelOptions}
            onMade={(said) => {
              go('list', said);
              load();
            }}
          />
        ) : (
          <WinnersPick view={view} channelOptions={channelOptions} onSaved={load} />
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
          <p className="mx-auto mt-1 max-w-md text-sm text-text-muted">Pick a few skills or bosses, and the clan votes on the site and in Discord. The winner is set up as the next competition.</p>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.title} className="mt-7">
          <h2 className="mb-2.5 text-[15px] font-bold">
            {g.title} <span className="font-normal text-text-muted">{g.polls.length}</span>
          </h2>
          <div className="space-y-2.5">
            {g.polls.map((p) => (
              <PollRow key={`${p.id}:${p.status}`} poll={p} metrics={view.metrics} onChange={load} />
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

function PollRow({ poll, metrics, onChange }: { poll: AdminPoll; metrics: Metric[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(poll.status === 'closed' ? (poll.result.chosen ?? []) : []);
  const [staffPicks, setStaffPicks] = useState<{ type: string; metric: string }[]>([]);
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
          <MetricPicker metrics={metrics} value={staffPicks} onChange={setStaffPicks} max={10} placeholder="Add an option…" />
          <button type="button" disabled={busy || staffPicks.length === 0} onClick={() => act({ action: 'options', picks: staffPicks })} className="mt-2 min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark disabled:opacity-50">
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

function NewPoll({ view, channelOptions, onMade }: { view: View; channelOptions: SelectOption[]; onMade: (said: string) => void }) {
  const [question, setQuestion] = useState('What should the next competition be?');
  const [options, setOptions] = useState<{ type: string; metric: string }[]>([]);
  const [multi, setMulti] = useState(false);
  const [hours, setHours] = useState('48');
  const [channelId, setChannelId] = useState('');
  const [resultMode, setResultMode] = useState<'winner' | 'series'>('winner');
  const [topN, setTopN] = useState('2');
  const [make, setMake] = useState<'auto' | 'ask'>('auto');
  const [lengthDays, setLengthDays] = useState('7');
  const [startAt, setStartAt] = useState('');
  const [template, setTemplate] = useState('');
  const [rosterOnly, setRosterOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [more, setMore] = useState(false);
  const summary = [
    resultMode === 'series' ? `The top ${topN} run one after another, ${lengthDays} days each` : `The winner runs for ${lengthDays} days`,
    make === 'ask' ? 'once staff set it up' : startAt ? 'from the date you picked' : 'from the hour after the vote ends',
  ].join(', ');

  const templates = useMemo<SelectOption[]>(
    () => [{ value: '', label: 'The latest of that kind' }, ...view.competitions.map((c) => ({ value: String(c.id), label: c.title }))],
    [view.competitions],
  );

  async function submit() {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(API, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        question,
        options,
        multi,
        hours: Number(hours),
        channelId: channelId || null,
        resultMode,
        topN: Number(topN),
        make,
        lengthDays: Number(lengthDays),
        startAt: startAt || null,
        templateCompetitionId: template ? Number(template) : null,
        rosterOnly,
      }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; posted?: boolean } | null;
    setBusy(false);
    if (res?.ok) {
      onMade(channelId && !out?.posted ? 'Poll started on the site. Posting it in Discord didn’t work; the next check tries again.' : 'Poll started. It’s at the top of the clan home and Events.');
    } else setMsg(out?.error ?? 'That didn’t work. Try again.');
  }

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="text-lg font-bold">New poll</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs text-text-muted">Question</span>
          <Input value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} disabled={busy} />
        </label>
        <div className="sm:col-span-2">
          <span className="mb-1 block text-xs text-text-muted">Options (2 to 10)</span>
          <MetricPicker metrics={view.metrics} value={options} onChange={setOptions} max={10} placeholder="Add a skill or boss…" />
        </div>
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">Open for</span>
          <Select value={hours} onChange={setHours} options={HOURS} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">Post in Discord</span>
          <Select value={channelId} onChange={setChannelId} options={channelOptions} disabled={!view.botReady} />
        </label>
        <div className="sm:col-span-2 space-y-2">
          <Checkbox checked={multi} onChange={setMulti} label="Let people vote for more than one" />
          <Checkbox checked={rosterOnly} onChange={setRosterOnly} label="Count clan members only" description="Discord votes from people Anvil can’t match to someone on the roster don’t count." />
        </div>
      </div>
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mt-4 flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-card-border px-3.5 py-2 text-left text-sm hover:border-gold/50">
        <span>
          <b className="font-semibold">After the vote</b>
          <span className="block text-[13px] text-text-muted">{summary}</span>
        </span>
        <span className="shrink-0 text-gold">{more ? 'Done' : 'Change'}</span>
      </button>
      <div hidden={!more} className={more ? 'mt-4 grid gap-4 sm:grid-cols-2' : ''}>
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">The result</span>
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
            <span className="mb-1 block text-xs text-text-muted">How many</span>
            <Select value={topN} onChange={setTopN} options={[2, 3, 4, 5].map((n) => ({ value: String(n), label: `Top ${n}` }))} />
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">When it closes</span>
          <Select
            value={make}
            onChange={(v) => setMake(v === 'ask' ? 'ask' : 'auto')}
            options={[
              { value: 'auto', label: 'Set it up automatically' },
              { value: 'ask', label: 'Wait for staff to set it up' },
            ]}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">Each competition runs</span>
          <Select value={lengthDays} onChange={setLengthDays} options={DAYS} />
        </label>
        <div className="block">
          <span className="mb-1 block text-xs text-text-muted">Starts (empty: the hour after the vote ends)</span>
          <DateTimePicker value={startAt} onChange={setStartAt} ariaLabel="Start time" />
        </div>
        <label className="block">
          <span className="mb-1 block text-xs text-text-muted">Copy settings from (prizes and fees only from one you pick)</span>
          <Select value={template} onChange={setTemplate} options={templates} />
        </label>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={submit} disabled={busy || options.length < 2 || !question.trim()} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Starting…' : 'Start the poll'}
        </button>
        {options.length < 2 && !msg && <span className="text-[13px] text-text-muted">Add at least two options.</span>}
        {msg && <span className="text-[13px] text-red-400">{msg}</span>}
      </div>
    </div>
  );
}

function WinnersPick({ view, channelOptions, onSaved }: { view: View; channelOptions: SelectOption[]; onSaved: () => void }) {
  const [cfg, setCfg] = useState<WinnersPickConfig>(view.winnersPick);
  const [staffChannel, setStaffChannel] = useState(view.staffChannel ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const patch = (p: Partial<WinnersPickConfig>) => setCfg({ ...cfg, ...p });

  async function save(next: WinnersPickConfig = cfg) {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`${API}/winners-pick`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ winnersPick: next, staffChannel: staffChannel || null }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; winnersPick?: WinnersPickConfig } | null;
    setBusy(false);
    if (res?.ok && out?.winnersPick) {
      setCfg(out.winnersPick);
      setMsg('Saved.');
      onSaved();
    } else setMsg(out?.error ?? 'That didn’t save. Try again.');
  }

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="text-lg font-bold">Winner’s pick</h2>
      <p className="mt-1 text-sm text-text-muted">
        When a SOTW or BOTW ends, its winner picks what could come next on the site. One pick is set up straight away; more go to a clan vote. Then the next one is
        set up from the last one’s settings, and it goes round again until you pause it. Staff can step in on any round from the list. Prizes and entry fees
        carry over only when a treasurer or admin saved these settings or started the poll.
      </p>
      <div className="mt-4 space-y-2">
        <Checkbox checked={cfg.on} onChange={(on) => patch({ on })} label="Let winners pick the next competition" />
        {cfg.on && <Checkbox checked={cfg.paused} onChange={(paused) => patch({ paused })} label="Paused" description="No new rounds start. A round already running finishes." />}
      </div>
      {cfg.on && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">Who picks</span>
            <Select value={String(cfg.pickers)} onChange={(v) => patch({ pickers: Number(v) })} options={[1, 2, 3, 5].map((n) => ({ value: String(n), label: n === 1 ? 'The winner' : `The top ${n}` }))} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">Picks each</span>
            <Select value={String(cfg.maxPicks)} onChange={(v) => patch({ maxPicks: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `Up to ${n}` }))} />
          </label>
          <div className="sm:col-span-2">
            <span className="mb-1 block text-xs text-text-muted">They pick from (empty: any skill after a SOTW, any boss after a BOTW)</span>
            <MetricPicker metrics={view.metrics} value={cfg.pool} onChange={(pool) => patch({ pool: pool as WinnersPickConfig['pool'] })} max={60} placeholder="Add to the list…" />
          </div>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">Time to pick (then the list picks at random)</span>
            <Select value={String(cfg.pickHours)} onChange={(v) => patch({ pickHours: Number(v) })} options={[6, 12, 24, 48].map((h) => ({ value: String(h), label: `${h} hours` }))} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">The vote stays open</span>
            <Select value={String(cfg.pollHours)} onChange={(v) => patch({ pollHours: Number(v) })} options={HOURS} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">Post the vote in</span>
            <Select value={cfg.channelId ?? ''} onChange={(v) => patch({ channelId: v || null })} options={channelOptions} disabled={!view.botReady} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">When it’s decided</span>
            <Select
              value={cfg.make}
              onChange={(v) => patch({ make: v === 'ask' ? 'ask' : 'auto' })}
              options={[
                { value: 'auto', label: 'Set it up automatically' },
                { value: 'ask', label: 'Wait for staff to set it up' },
              ]}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">It runs</span>
            <Select value={String(cfg.lengthDays)} onChange={(v) => patch({ lengthDays: Number(v) })} options={DAYS} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-text-muted">It starts</span>
            <Select
              value={String(cfg.startDelayHours)}
              onChange={(v) => patch({ startDelayHours: Number(v) })}
              options={[0, 12, 24, 48].map((h) => ({ value: String(h), label: h === 0 ? 'The hour after it’s decided' : `${h} hours after it’s decided` }))}
            />
          </label>
          <div className="sm:col-span-2 space-y-2">
            <Checkbox checked={cfg.multi} onChange={(multi) => patch({ multi })} label="Let people vote for more than one" />
            <Checkbox checked={cfg.rosterOnly} onChange={(rosterOnly) => patch({ rosterOnly })} label="Count clan members only" />
          </div>
        </div>
      )}
      <label className="mt-4 block max-w-sm">
        <span className="mb-1 block text-xs text-text-muted">Tell staff about ties in (any poll)</span>
        <Select value={staffChannel} onChange={setStaffChannel} options={[{ value: '', label: 'Nowhere, check here' }, ...channelOptions.slice(1)]} disabled={!view.botReady} />
      </label>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={() => save()} disabled={busy} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
        {msg && <span className="text-xs text-text-muted">{msg}</span>}
      </div>
    </div>
  );
}
