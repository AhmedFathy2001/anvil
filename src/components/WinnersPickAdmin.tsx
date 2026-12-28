'use client';

import { useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import LocalTime from '@/components/LocalTime';
import OptionPicker, { picksToSend, type Pick } from '@/components/PollOptionPicker';
import { API, ChannelField, JSON_HEADERS, type View } from '@/components/pollsAdminShared';
import PollSetupFields, { LengthField } from '@/components/PollSetupFields';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import {
  DEFAULT_SETUP,
  KIND_LABEL,
  kindOf,
  lengthWords,
  MAX_CYCLE,
  MAX_GAP_HOURS,
  MAX_POLL_HOURS,
  optionLabel,
  planRounds,
  WEEKLY_KINDS,
  type PollOption,
  type PollSetup,
  type WeeklyKind,
  type WinnersPickConfig,
} from '@/lib/clanPolls';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT: Record<WeeklyKind, string> = { skill: 'skill', boss: 'boss', rush: 'Boss Rush', hunt: 'item hunt', efficiency: 'efficiency race' };
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''));

type Order = 'same' | 'cycle' | 'any';

/** The winner's pick: what comes next and who picks it, when it starts, and what staff decide for each kind. */
export default function WinnersPickAdmin({ view, onSaved }: { view: View; onSaved: () => void }) {
  const [cfg, setCfg] = useState<WinnersPickConfig>(view.winnersPick);
  const [staffChannel, setStaffChannel] = useState(view.staffChannel ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const patch = (p: Partial<WinnersPickConfig>) => {
    setMsg(null);
    setCfg({ ...cfg, ...p });
  };

  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`${API}/winners-pick`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ winnersPick: { ...cfg, pool: picksToSend(cfg.pool) }, staffChannel: staffChannel || null }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; winnersPick?: WinnersPickConfig } | null;
    setBusy(false);
    if (res?.ok && out?.winnersPick) {
      setCfg(out.winnersPick);
      setMsg('Saved.');
      onSaved();
    } else setMsg(out?.error ?? 'That didn’t save. Try again.');
  }

  const may = WEEKLY_KINDS.filter((k) => view.types.includes(k));
  const listed = [...new Set(cfg.pool.map((o) => kindOf(o)).filter((k): k is WeeklyKind => !!k))];
  const kinds = cfg.order === 'cycle' ? [...new Set(cfg.cycle)] : cfg.order === 'any' && listed.length ? listed : [...new Set<WeeklyKind>([...may.filter((k) => k !== 'efficiency'), ...listed])];
  const inline = 'inline-block align-middle';
  const unpaid = Object.values(cfg.setups).some((s) => s.prizes.some((gp) => !(gp > 0)));
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-card-border bg-card-bg p-5">
        <h2 className="text-lg font-bold">Winner’s pick</h2>
        <p className="mt-1 text-sm text-text-muted">Whoever wins a competition chooses the next one. You decide the prizes, length and rules; they only choose what it’s on.</p>
        <div className="mt-4 space-y-2">
          <Checkbox checked={cfg.on} onChange={(on) => patch({ on })} label="Let winners pick the next competition" />
          {cfg.on && <Checkbox checked={cfg.paused} onChange={(paused) => patch({ paused })} label="Paused" description="No new rounds start. A round already running finishes." />}
        </div>
      </div>

      {cfg.on && (
        <>
          <section className="rounded-xl border border-card-border bg-card-bg p-5">
            <h3 className="mb-3 text-[15px] font-bold">What comes next</h3>
            <div role="radiogroup" aria-label="What comes next" className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  ['cycle', 'Take turns', 'Skill, boss, skill, boss, or any order you like'],
                  ['same', 'More of the same', 'After a skill another skill, after a boss another boss'],
                  ['any', 'Anything', 'The winner chooses from one list'],
                ] as [Order, string, string][]
              ).map(([v, name, about]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={cfg.order === v}
                  onClick={() => patch({ order: v, ...(v === 'cycle' && !cfg.cycle.length ? { cycle: may.filter((k) => k === 'skill' || k === 'boss') } : {}) })}
                  className={`rounded-lg border p-3 text-left ${cfg.order === v ? 'border-gold bg-gold/10' : 'border-card-border bg-brown-dark hover:border-gold/60'}`}
                >
                  <span className={`block text-[15px] font-semibold ${cfg.order === v ? 'text-gold-light' : ''}`}>{name}</span>
                  <span className="mt-0.5 block text-[13px] text-text-muted">{about}</span>
                </button>
              ))}
            </div>
            {cfg.order === 'cycle' && (
              <div className="mt-4 space-y-4">
                <CycleField value={cfg.cycle} may={may} onChange={(cycle) => patch({ cycle, at: null })} />
                {new Set(cfg.cycle).size > 1 && (
                  <div>
                    <span className="mb-1 block text-xs text-text-muted">Who picks</span>
                    <Select
                      ariaLabel="Who picks"
                      value={cfg.turn}
                      onChange={(v) => patch({ turn: v === 'last' ? 'last' : 'own' })}
                      options={[
                        { value: 'own', label: 'Each kind has its own winner: the skill winner picks the next skill' },
                        { value: 'last', label: 'Whoever won last picks what’s next, whichever kind that is' },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="mt-4 space-y-3 text-[15px] leading-10">
              <div>
                <span className={`${inline} w-36`}>
                  <Select ariaLabel="How many pick" value={String(cfg.pickers)} onChange={(v) => patch({ pickers: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? 'The winner' : `The top ${n}` }))} />
                </span>{' '}
                can pick{' '}
                <span className={`${inline} w-28`}>
                  <Select ariaLabel="Picks each" value={String(cfg.maxPicks)} onChange={(v) => patch({ maxPicks: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? 'one' : `up to ${n}` }))} />
                </span>{' '}
                {cfg.pickers > 1 ? 'each, within ' : 'within '}
                <span className={inline}>
                  <LengthField label="Time to pick" hours={cfg.pickHours} onChange={(pickHours) => patch({ pickHours })} most={168} />
                </span>
                . After that, Anvil picks for them.
              </div>
              {(cfg.maxPicks > 1 || cfg.pickers > 1) && (
                <div>
                  With more than one pick, the clan votes for{' '}
                  <span className={inline}>
                    <LengthField label="The vote stays open" hours={cfg.pollHours} onChange={(pollHours) => patch({ pollHours })} most={MAX_POLL_HOURS} />
                  </span>
                  .
                </div>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-card-border bg-card-bg p-5">
            <h3 className="mb-3 text-[15px] font-bold">When it starts</h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-64">
                <Select
                  ariaLabel="When the next one starts"
                  value={cfg.start}
                  onChange={(v) => patch(v === 'gap' ? { start: 'gap', startDelayHours: cfg.startDelayHours || 168 } : { start: v === 'day' ? 'day' : 'soon' })}
                  options={[
                    { value: 'soon', label: 'Right after the last one' },
                    { value: 'gap', label: 'After a break' },
                    { value: 'day', label: 'On a set day of the week' },
                  ]}
                />
              </div>
              {cfg.start === 'gap' && <LengthField label="The break" hours={cfg.startDelayHours} onChange={(startDelayHours) => patch({ startDelayHours })} most={MAX_GAP_HOURS} />}
              {cfg.start === 'day' && (
                <>
                  <div className="w-36">
                    <Select ariaLabel="Day it starts" value={String(cfg.startDay)} onChange={(v) => patch({ startDay: Number(v) })} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAYS[d] }))} />
                  </div>
                  <div className="w-28">
                    <Select ariaLabel="Hour it starts, game time" value={String(cfg.startHour)} onChange={(v) => patch({ startHour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} />
                  </div>
                  <span className="text-[13px] text-text-muted">game time (UTC)</span>
                </>
              )}
            </div>
            <Plan cfg={cfg} view={view} />
          </section>

          <section className="rounded-xl border border-card-border bg-card-bg p-5">
            <h3 className="text-[15px] font-bold">What they choose from, and your rules</h3>
            <p className="mb-3 mt-1 text-[13px] text-text-muted">Set each kind up once. It’s the same whoever picks it.</p>
            {cfg.order === 'any' && (
              <div className="mb-4">
                <p className="mb-2 text-[13px] text-text-muted">{cfg.pool.length ? 'Only what’s on this list.' : 'Any skill or boss. Add some to offer only those.'}</p>
                <OptionPicker metrics={view.metrics} runs={view.runs} types={view.types} money={view.money} value={cfg.pool} onChange={(pool) => patch({ pool: pool as WinnersPickConfig['pool'] })} max={60} />
              </div>
            )}
            <div className="space-y-2">
              {kinds.map((k) => (
                <KindRules key={k} kind={k} cfg={cfg} view={view} patch={patch} />
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-card-border bg-card-bg p-5">
            <div className="max-w-sm">
              <ChannelField label="Discord channel" view={view} value={cfg.channelId ?? ''} onChange={(v) => patch({ channelId: v || null })} />
              {cfg.channelId && <p className="mt-1 text-[13px] text-text-muted">The winner is mentioned there and can pick from Discord. The vote is posted there too.</p>}
            </div>
            <details className="mt-5 rounded-lg border border-card-border">
              <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold">More options</summary>
              <div className="space-y-3 border-t border-card-border p-3">
                <Checkbox checked={cfg.make === 'auto'} onChange={(auto) => patch({ make: auto ? 'auto' : 'ask' })} label="Set the next one up automatically" description="Off: staff are told what was decided and set it up themselves." />
                <Checkbox checked={cfg.multi} onChange={(multi) => patch({ multi })} label="Let people vote for more than one" />
                <Checkbox checked={cfg.rosterOnly} onChange={(rosterOnly) => patch({ rosterOnly })} label="Count clan members only" />
                <p className="text-[13px] text-text-muted">Staff can step in on any round from the list of polls.</p>
              </div>
            </details>
          </section>
        </>
      )}
      <div className="rounded-xl border border-card-border bg-card-bg p-5">
        <div className="max-w-sm">
          <ChannelField label="Tell staff about ties in (any poll)" view={view} value={staffChannel} onChange={setStaffChannel} none="Nowhere, check here" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={busy || unpaid || (cfg.on && cfg.order === 'cycle' && !cfg.cycle.length)} className="min-h-11 rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark disabled:opacity-50">
          {busy ? 'Saving…' : 'Save'}
        </button>
        {unpaid && <span className="text-[13px] text-text-muted">Give every paid place an amount, or lower the number of places.</span>}
        {msg && (
          <span role="status" className="text-[13px] text-text-muted">
            {msg}
          </span>
        )}
      </div>
    </div>
  );
}

/** The kinds in turn, first to last and round again. */
function CycleField({ value, may, onChange }: { value: WeeklyKind[]; may: WeeklyKind[]; onChange: (v: WeeklyKind[]) => void }) {
  const swap = (i: number) => {
    const next = [...value];
    [next[i - 1], next[i]] = [next[i], next[i - 1]];
    onChange(next);
  };
  const small = 'flex h-11 w-9 items-center justify-center text-text-muted hover:text-gold disabled:opacity-30';
  return (
    <div>
      <span className="mb-1 block text-xs text-text-muted">The order, then round again</span>
      <ol className="flex flex-wrap items-center gap-2">
        {value.map((k, i) => (
          <li key={i} className="flex items-center rounded-lg border border-card-border bg-brown-dark pl-3 text-sm font-semibold">
            {KIND_LABEL[k]}
            <button type="button" className={small} disabled={i === 0} onClick={() => swap(i)} aria-label={`Move ${KIND_LABEL[k]} earlier`}>
              ←
            </button>
            <button type="button" className={small} onClick={() => onChange(value.filter((_, x) => x !== i))} aria-label={`Take out ${KIND_LABEL[k]}`}>
              ×
            </button>
          </li>
        ))}
        {value.length < MAX_CYCLE && (
          <li className="w-44">
            <Select ariaLabel="Add a kind to the order" value="" onChange={(v) => v && onChange([...value, v as WeeklyKind])} options={[{ value: '', label: 'Add another' }, ...may.map((k) => ({ value: k, label: KIND_LABEL[k] }))]} />
          </li>
        )}
      </ol>
      {value.length === 0 && <p className="mt-1 text-[13px] text-amber-300">Add at least one.</p>}
    </div>
  );
}

/** The next rounds with real dates, so a week with nothing on is seen here and not by the clan. */
function Plan({ cfg, view }: { cfg: WinnersPickConfig; view: View }) {
  const [now] = useState(() => Date.now());
  const last = useMemo(() => {
    const mine = view.competitions.filter((c) => c.kind && (cfg.order !== 'cycle' || cfg.cycle.includes(c.kind)));
    return mine.sort((a, b) => Date.parse(b.endDate) - Date.parse(a.endDate))[0] ?? null;
  }, [view.competitions, cfg.order, cfg.cycle]);
  if (cfg.order === 'cycle' && !cfg.cycle.length) return null;
  // One that ended long ago isn't what the next follows: show how it goes from the next one to end.
  const live = !!last && Date.parse(last.endDate) > now - 14 * 86_400_000;
  const from = live && last ? { kind: last.kind, start: Date.parse(last.startDate), end: Date.parse(last.endDate) } : null;
  if (!from) return <p className="mt-4 text-sm text-text-muted">It begins when your next competition ends. The dates show here once one is running.</p>;
  const rounds = planRounds(cfg, from, now);
  const worst = Math.max(...rounds.map((r) => r.gap));
  const wanted = cfg.start === 'gap' ? cfg.startDelayHours : 0;
  return (
    <div className="mt-4 rounded-lg bg-brown-dark p-4">
      <p className="text-[13px] text-text-muted">How it goes if everyone takes all the time they have</p>
      <ol className="mt-2 divide-y divide-card-border text-sm">
        <li className="py-2">
          <b className="font-semibold">{last!.title}</b> <span className="text-text-muted">{from.end > now ? 'ends' : 'ended'} <LocalTime date={last!.endDate} format="short" /></span>
        </li>
        {rounds.map((r, i) => (
          <li key={i} className="py-2">
            {r.gap > 0 && <span className={`mb-1 block text-[13px] ${r.gap > wanted ? 'text-amber-300' : 'text-text-muted'}`}>{r.gap > wanted ? `${lengthWords(r.gap)} with nothing running` : `A break of ${lengthWords(r.gap)}`}</span>}
            <b className="font-semibold">{r.kind ? KIND_LABEL[r.kind] : 'Whatever they pick'}</b>{' '}
            <span className="text-text-muted">
              starts <LocalTime date={new Date(r.start).toISOString()} format="short" />, runs {lengthWords(Math.round((r.end - r.start) / 3_600_000))}. Picking opens <LocalTime date={new Date(r.picking).toISOString()} format="short" />.
            </span>
          </li>
        ))}
      </ol>
      {worst > wanted && cfg.start !== 'day' && (
        <p className="mt-2 text-[13px] text-text-muted">
          {cfg.order === 'cycle' && cfg.turn === 'last' && new Set(cfg.cycle).size > 1
            ? 'The gaps are the time to pick and vote. If each kind has its own winner, they pick while the other one runs.'
            : 'The gaps are the time to pick and vote, which starts when a competition ends. Shorten those to close them.'}
        </p>
      )}
    </div>
  );
}

/** One kind of weekly: what is on offer, and how staff want it run. Closed, it says both in a line. */
function KindRules({ kind, cfg, view, patch }: { kind: WeeklyKind; cfg: WinnersPickConfig; view: View; patch: (p: Partial<WinnersPickConfig>) => void }) {
  const [open, setOpen] = useState(false);
  const own = cfg.pool.filter((o) => kindOf(o) === kind);
  const rest = cfg.pool.filter((o) => kindOf(o) !== kind);
  const setup = cfg.setups[kind];
  const needs = (kind === 'rush' || kind === 'hunt') && own.length === 0 && cfg.order === 'cycle';
  const set = (s: PollSetup | undefined) => {
    const { [kind]: _was, ...others } = cfg.setups;
    patch({ setups: s ? { ...others, [kind]: s } : others });
  };
  const start = () => {
    const last = view.competitions.find((c) => c.kind === kind);
    const from = last ? last.setup : { ...DEFAULT_SETUP, hours: cfg.lengthDays * 24 };
    set(view.money ? from : { ...from, prizes: [], entryFee: null });
  };
  const offered = own.length ? (own.length > 3 ? `${own.length} to choose from` : list(own.map((o) => optionLabel(o as PollOption)))) : kind === 'rush' || kind === 'hunt' ? 'None ready yet' : `Any ${SHORT[kind]}`;
  const paid = setup?.prizes.length ?? 0;
  const rules = setup ? `${lengthWords(setup.hours)}, ${paid ? `${paid} paid ${paid === 1 ? 'place' : 'places'}` : 'no prizes'}${setup.teams.length ? `, ${setup.teams.length} teams` : ''}` : `${cfg.lengthDays} ${cfg.lengthDays === 1 ? 'day' : 'days'}, set up like the last one`;
  return (
    <div className="rounded-lg border border-card-border bg-brown-dark">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5 text-left">
        <span className="min-w-0 flex-1 basis-48">
          <span className="block text-[15px] font-semibold">{KIND_LABEL[kind]}</span>
          <span className={`block text-[13px] ${needs ? 'text-amber-300' : 'text-text-muted'}`}>
            {needs ? 'Add at least one for the winner to choose from' : `${offered}. ${rules}.`}
          </span>
        </span>
        <span className="text-sm text-gold">{open ? 'Close' : 'Change'}</span>
      </button>
      {open && (
        <div className="space-y-5 border-t border-card-border p-4">
          {cfg.order !== 'any' && (
            <div>
              <h4 className="text-sm font-semibold">What they can pick</h4>
              <p className="mb-2 text-[13px] text-text-muted">{own.length ? 'Only what’s on this list.' : kind === 'rush' || kind === 'hunt' ? 'Make a few ready, and the winner chooses one.' : `Any ${SHORT[kind]}. Add some to offer only those.`}</p>
              <OptionPicker metrics={view.metrics} runs={view.runs} types={view.types} money={view.money} only={kind} value={own} onChange={(next: Pick[]) => patch({ pool: [...rest, ...(next as WinnersPickConfig['pool'])] })} max={Math.max(own.length, 60 - rest.length)} />
            </div>
          )}
          <div>
            <h4 className="mb-3 text-sm font-semibold">How it runs</h4>
            {setup ? (
              <>
                <div className="mb-4">
                  <span className="mb-1 block text-xs text-text-muted">It runs for</span>
                  <LengthField hours={setup.hours} onChange={(hours) => set({ ...setup, hours })} label={`How long a ${SHORT[kind]} runs`} />
                </div>
                <PollSetupFields value={setup} onChange={set} money={view.money} pots={view.pots} teams={kind !== 'rush' && kind !== 'hunt'} />
                <button type="button" onClick={() => set(undefined)} className="mt-2 min-h-11 text-sm text-text-muted hover:text-gold">
                  Copy the last one instead
                </button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-text-muted">Prizes, sign-ups and pings are copied from the competition before it.</p>
                <button type="button" onClick={start} className="min-h-11 rounded-lg border border-gold/60 px-4 text-sm font-semibold text-gold-light hover:bg-gold/10">
                  Set your own
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
