'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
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
  options: { id: string; label: string; votes: number }[];
  closesAt: string | null;
  pickBy: string | null;
  voters: number;
  result: { chosen?: string[]; tied?: string[]; made?: number[]; by?: string };
  make: string;
  resultMode: string;
  topN: number;
  pickers: number;
  onDiscord: boolean;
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

const STATUS: Record<string, string> = {
  picking: 'Winner is picking',
  open: 'Voting',
  closed: 'Waiting for staff',
  tied: 'Tied, pick one',
  done: 'Set up',
  cancelled: 'Cancelled',
};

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

/** Staff's side of clan polls: start one, step in on one, and the winner's-pick settings. */
export default function PollsAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <section id="polls" className="mt-10 scroll-mt-20 space-y-6">
      <header>
        <h2 className="flex items-center gap-2.5 text-xl font-bold text-gold">
          <span className="h-5 w-1 rounded-sm bg-gold" />
          Polls
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          Let the clan vote on the next competition. It shows on the clan home and as a Discord poll; a person counts once either way.
          {!view.botReady && ' Connect Anvil’s bot to post polls in Discord. Until then they run on the site.'}
        </p>
      </header>
      {view.polls.length > 0 && <PollList polls={view.polls} metrics={view.metrics} onChange={load} />}
      <NewPoll view={view} channelOptions={channelOptions} onMade={load} />
      <WinnersPick view={view} channelOptions={channelOptions} onSaved={load} />
    </section>
  );
}

function PollList({ polls, metrics, onChange }: { polls: AdminPoll[]; metrics: Metric[]; onChange: () => void }) {
  return (
    <div className="space-y-3">
      {polls.map((p) => (
        <PollRow key={p.id} poll={p} metrics={metrics} onChange={onChange} />
      ))}
    </div>
  );
}

function PollRow({ poll, metrics, onChange }: { poll: AdminPoll; metrics: Metric[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(poll.result.tied ?? poll.result.chosen ?? []);
  const [staffPicks, setStaffPicks] = useState<{ type: string; metric: string }[]>([]);
  const live = ['picking', 'open', 'closed', 'tied'].includes(poll.status);
  const decidable = ['open', 'closed', 'tied'].includes(poll.status) && poll.options.length > 0;

  async function act(body: object) {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`${API}/${poll.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (res?.ok) onChange();
    else setMsg(out?.error ?? 'That didn’t work. Try again.');
  }

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{poll.question}</p>
          <p className="text-xs text-text-muted">
            {STATUS[poll.status] ?? poll.status}
            {poll.kind === 'winners_pick' && '. Winner’s pick'}
            {poll.status === 'picking' && poll.pickBy && `, until ${new Date(poll.pickBy).toLocaleString()}`}
            {poll.status === 'open' && poll.closesAt && `, closes ${new Date(poll.closesAt).toLocaleString()}`}
            {poll.voters > 0 && `. ${poll.voters} voted`}
            {poll.onDiscord && '. In Discord too'}
            {poll.result.made?.length ? `. Made ${poll.result.made.length} competition${poll.result.made.length === 1 ? '' : 's'}` : ''}
          </p>
        </div>
        {live && (
          <div className="flex gap-2">
            {poll.status === 'open' && (
              <button type="button" disabled={busy} onClick={() => act({ action: 'close' })} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/50">
                Close now
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => act({ action: 'cancel' })} className="rounded-lg border border-card-border px-3 py-1.5 text-xs text-red-400 hover:border-red-400/50">
              Cancel
            </button>
          </div>
        )}
      </div>

      {poll.options.length > 0 && (
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {poll.options.map((o) => {
            const on = chosen.includes(o.id);
            return (
              <li key={o.id}>
                <button
                  type="button"
                  disabled={!decidable || busy}
                  onClick={() => setChosen(on ? chosen.filter((x) => x !== o.id) : [...chosen, o.id])}
                  className={`flex w-full justify-between rounded-lg border px-3 py-1.5 text-left text-sm ${on && decidable ? 'border-gold/60 bg-gold/10' : 'border-card-border'} ${decidable ? 'hover:border-gold/50' : 'cursor-default'}`}
                >
                  <span>{o.label}</span>
                  <span className="tabular-nums text-text-muted">{o.votes}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {decidable && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || chosen.length === 0}
            onClick={() => act({ action: 'make', chosen })}
            className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50"
          >
            Set up {chosen.length > 1 ? `these ${chosen.length}, one after another` : 'this one'} now
          </button>
          <span className="text-xs text-text-muted">{poll.status === 'open' ? 'Ends the vote and overrules it.' : 'Pick from the options above.'}</span>
        </div>
      )}
      {poll.status === 'picking' && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-text-muted">Choose the options for them. One is set up straight away; more open the vote.</p>
          <MetricPicker metrics={metrics} value={staffPicks} onChange={setStaffPicks} max={10} placeholder="Add an option…" />
          <button
            type="button"
            disabled={busy || staffPicks.length === 0}
            onClick={() => act({ action: 'options', picks: staffPicks })}
            className="mt-2 rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50"
          >
            Use these
          </button>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-red-400">{msg}</p>}
    </div>
  );
}

function NewPoll({ view, channelOptions, onMade }: { view: View; channelOptions: SelectOption[]; onMade: () => void }) {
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
      setOptions([]);
      setMsg(channelId && !out?.posted ? 'Poll started on the site. Posting it in Discord didn’t work; the next check tries again.' : 'Poll started.');
      onMade();
    } else setMsg(out?.error ?? 'That didn’t work. Try again.');
  }

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-5">
      <h3 className="font-semibold">Start a poll</h3>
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
        <div className="sm:col-span-2 space-y-2">
          <Checkbox checked={multi} onChange={setMulti} label="Let people vote for more than one" />
          <Checkbox checked={rosterOnly} onChange={setRosterOnly} label="Count clan members only" description="Discord votes from people Anvil can’t match to someone on the roster don’t count." />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={submit} disabled={busy || options.length < 2 || !question.trim()} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Starting…' : 'Start the poll'}
        </button>
        {msg && <span className="text-xs text-text-muted">{msg}</span>}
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
      <h3 className="font-semibold">Winner’s pick</h3>
      <p className="mt-1 text-sm text-text-muted">
        When a SOTW or BOTW ends, its winner picks what could come next on the site. One pick is set up straight away; more go to a clan vote. Then the next one is
        set up from the last one’s settings, and it goes round again until you pause it. Staff can step in on any round above. Prizes and entry fees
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
