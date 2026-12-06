'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Textarea from '@/components/Textarea';
import Select from '@/components/Select';
import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import CopyLinkButton from '@/components/CopyLinkButton';
import {
  agreeShare,
  PLATFORM_QUESTION_TYPES,
  QUESTION_TYPE_LABEL,
  SPLITS,
  type PlatformQuestion,
  type PlatformQuestionType,
  type QuestionResult,
  type SplitId,
} from '@/lib/platformSurvey';
import { STATUS_CLS } from '../SurveysClient';

interface Survey {
  id: number;
  slug: string;
  title: string;
  intro: string | null;
  status: string;
  closesAt: string | null;
}
interface Data {
  survey: Survey;
  questions: PlatformQuestion[];
  totals: { responses: number; completed: number; clans: number };
  results: QuestionResult[];
}
type Tab = 'results' | 'questions' | 'settings';

// Disagree / neutral / agree: told apart by lightness as well as hue, so they read without colour.
const C_DIS = '#c2622d';
const C_MID = '#5a5046';
const C_AGR = '#6fa8dc';

export default function SurveyAdminClient({ id, initialTab }: { id: number; initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [split, setSplit] = useState<SplitId>('everyone');
  const [data, setData] = useState<Data | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/staff/surveys/${id}?split=${split}`);
    if (!res.ok) return setMissing(true);
    setData(await res.json());
  }, [id, split]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch when the split changes
    void load();
  }, [load]);

  if (missing) return <p className="text-sm text-text-muted">That survey doesn’t exist.</p>;
  if (!data) return <p className="text-sm text-text-muted">Loading…</p>;
  const { survey, totals } = data;

  return (
    <div className="space-y-5">
      <ClanLink href="/staff/surveys" className="text-sm text-text-muted hover:text-gold">
        ← Surveys
      </ClanLink>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="mb-1 flex items-center gap-2.5 text-2xl font-bold text-gold">
            <span className="h-6 w-1 rounded-full bg-gold" />
            {survey.title}
            <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_CLS[survey.status] ?? STATUS_CLS.draft}`}>{survey.status}</span>
          </h1>
          <p className="text-sm text-text-muted">
            {totals.responses} {totals.responses === 1 ? 'answer' : 'answers'} from {totals.clans} {totals.clans === 1 ? 'clan' : 'clans'}
            {totals.responses > totals.completed ? `, ${totals.completed} finished` : ''}. Signed-in people only.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ClanLink href={`/survey/${survey.slug}`} target="_blank" rel="noreferrer" className="rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm hover:border-gold/40">
            {survey.status === 'draft' ? 'Preview' : 'Open survey'}
          </ClanLink>
          {survey.status !== 'draft' && <CopyLinkButton path={`/survey/${survey.slug}`} className="rounded-lg border border-gold/40 px-3 py-2 text-sm text-gold hover:bg-gold/10" />}
          {/* A staff API download: a real navigation rather than a route. */}
          <a href={`/api/staff/surveys/${id}/export`} /* clan-prefix: platform */ className="rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm hover:border-gold/40">
            Export CSV
          </a>
        </div>
      </div>

      <div className="flex gap-1 border-b border-card-border">
        {(['results', 'questions', 'settings'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium capitalize ${tab === t ? 'border-gold text-gold' : 'border-transparent text-text-muted hover:text-foreground'}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'results' && <Results data={data} split={split} setSplit={setSplit} />}
      {tab === 'questions' && <QuestionsEditor id={id} initial={data.questions} hasAnswers={totals.responses > 0} onSaved={load} />}
      {tab === 'settings' && <Settings survey={survey} onSaved={load} />}
    </div>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────────────────────────

function Results({ data, split, setSplit }: { data: Data; split: SplitId; setSplit: (s: SplitId) => void }) {
  if (data.totals.responses === 0) return <p className="text-sm text-text-muted">No answers yet. Open the survey in Settings, then send the link.</p>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-text-muted">Split by</span>
        {SPLITS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={split === s.id}
            onClick={() => setSplit(s.id)}
            className={`min-h-8 rounded-full border px-3 text-[13px] font-medium ${split === s.id ? 'border-gold bg-gold/15 text-gold-light' : 'border-card-border bg-card-bg text-text-muted hover:border-gold/40'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {data.results.map((r) => (
        <section key={r.question.id} className="space-y-3 rounded-xl border border-card-border bg-card-bg p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-semibold">{r.question.prompt}</h2>
            <span className="text-xs text-text-dim">{QUESTION_TYPE_LABEL[r.question.type]}</span>
          </div>
          {r.kind === 'scale' && <ScaleResult r={r} />}
          {r.kind === 'choice' && <ChoiceResult r={r} />}
          {r.kind === 'text' && <TextResult r={r} />}
        </section>
      ))}
    </div>
  );
}

function ScaleResult({ r }: { r: Extract<QuestionResult, { kind: 'scale' }> }) {
  if (!r.groups.length) return <p className="text-sm text-text-dim">No answers to this one yet.</p>;
  const agree = r.question.type === 'agree';
  return (
    <div className="space-y-2.5">
      <div className="flex gap-4 text-xs text-text-muted">
        {[
          [C_DIS, agree ? 'Disagree (1–2)' : 'Low (1–2)'],
          [C_MID, 'Neutral (3)'],
          [C_AGR, agree ? 'Agree (4–5)' : 'High (4–5)'],
        ].map(([c, l]) => (
          <span key={l} className="flex items-center gap-1.5">
            <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c }} />
            {l}
          </span>
        ))}
      </div>
      {r.groups.map((g) => {
        const dis = ((g.dist[0] + g.dist[1]) / g.n) * 100;
        const mid = (g.dist[2] / g.n) * 100;
        const agr = 100 - dis - mid;
        return (
          <div key={g.label} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] items-center gap-3 text-[13px]">
            <div className="truncate">
              {g.label} <span className="text-text-dim">({g.n})</span>
            </div>
            <div className="flex h-5 gap-0.5 overflow-hidden rounded" title={`Average ${g.mean.toFixed(1)} of 5`}>
              {dis > 0 && <div style={{ width: `${dis}%`, background: C_DIS }} />}
              {mid > 0 && <div style={{ width: `${mid}%`, background: C_MID }} />}
              {agr > 0 && <div style={{ width: `${agr}%`, background: C_AGR }} />}
            </div>
            <div className="whitespace-nowrap text-right text-text-muted">
              {agreeShare(g)}% {agree ? 'agree' : 'high'}, avg {g.mean.toFixed(1)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ChoiceResult({ r }: { r: Extract<QuestionResult, { kind: 'choice' }> }) {
  if (!r.groups.length) return <p className="text-sm text-text-dim">No answers to this one yet.</p>;
  const options = r.question.options;
  if (r.groups.length === 1) {
    const g = r.groups[0];
    const top = Math.max(1, ...options.map((o) => g.counts[o] ?? 0));
    return (
      <div className="space-y-2">
        {[...options].sort((a, b) => (g.counts[b] ?? 0) - (g.counts[a] ?? 0)).map((o) => (
          <div key={o} className="grid grid-cols-[minmax(0,240px)_minmax(0,1fr)_auto] items-center gap-3 text-[13px]">
            <div className="truncate">{o}</div>
            <div className="h-3.5 rounded-sm bg-card-border-soft">
              <div className="h-3.5 rounded-sm bg-gold" style={{ width: `${((g.counts[o] ?? 0) / top) * 100}%` }} />
            </div>
            <div className="w-16 text-right text-text-muted">
              {g.counts[o] ?? 0} ({Math.round(((g.counts[o] ?? 0) / g.n) * 100)}%)
            </div>
          </div>
        ))}
      </div>
    );
  }
  // Split: one row per group, the share of that group picking each option.
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-xs text-text-muted">
            <th className="py-1.5 pr-3 font-medium">Group</th>
            {options.map((o) => (
              <th key={o} className="px-2 py-1.5 font-medium">
                {o}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.groups.map((g) => (
            <tr key={g.label} className="border-t border-card-border-soft">
              <td className="py-2 pr-3">
                {g.label} <span className="text-text-dim">({g.n})</span>
              </td>
              {options.map((o) => {
                const pct = Math.round(((g.counts[o] ?? 0) / g.n) * 100);
                return (
                  <td key={o} className="px-2 py-2">
                    <span className="inline-block rounded px-1.5 py-0.5" style={{ background: `rgba(224,170,30,${(pct / 100) * 0.45})` }}>
                      {pct}%
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TextResult({ r }: { r: Extract<QuestionResult, { kind: 'text' }> }) {
  const [all, setAll] = useState(false);
  if (!r.answers.length) return <p className="text-sm text-text-dim">No written answers yet.</p>;
  const shown = all ? r.answers : r.answers.slice(0, 8);
  return (
    <div className="space-y-3">
      {shown.map((a, i) => (
        <div key={i} className="space-y-2 border-t border-card-border-soft pt-3">
          <p className="whitespace-pre-line text-sm leading-relaxed">{a.text}</p>
          <div className="flex flex-wrap gap-1.5">
            {a.respondent && <span className="rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-xs text-gold">{a.respondent}</span>}
            {a.tags.map((t) => (
              <span key={t} className="rounded-md border border-tile-border bg-tile-bg px-2 py-0.5 text-xs text-text-muted">
                {t}
              </span>
            ))}
          </div>
        </div>
      ))}
      {r.answers.length > 8 && !all && (
        <button type="button" onClick={() => setAll(true)} className="text-sm text-gold hover:underline">
          Show all {r.answers.length}
        </button>
      )}
    </div>
  );
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────

interface Draft {
  key: string;
  id?: number;
  type: PlatformQuestionType;
  prompt: string;
  optionsText: string;
  maxPicks: string;
  required: boolean;
}

const toDraft = (q: PlatformQuestion): Draft => ({
  key: `q${q.id}`,
  id: q.id,
  type: q.type,
  prompt: q.prompt,
  optionsText: q.options.join('\n'),
  maxPicks: q.maxPicks ? String(q.maxPicks) : '',
  required: q.required,
});

function QuestionsEditor({ id, initial, hasAnswers, onSaved }: { id: number; initial: PlatformQuestion[]; hasAnswers: boolean; onSaved: () => void }) {
  const [list, setList] = useState<Draft[]>(() => initial.map(toDraft));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const update = (key: string, patch: Partial<Draft>) => setList((l) => l.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const move = (i: number, by: number) =>
    setList((l) => {
      const j = i + by;
      if (j < 0 || j >= l.length) return l;
      const next = [...l];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  async function save() {
    setBusy(true);
    setMsg('');
    const res = await fetch(`/api/staff/surveys/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: list.map((d) => ({
          id: d.id,
          type: d.type,
          prompt: d.prompt,
          options: d.optionsText.split('\n'),
          maxPicks: d.maxPicks ? Number(d.maxPicks) : null,
          required: d.required,
        })),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg(data.error || 'Could not save.');
    setMsg('Saved.');
    onSaved();
  }

  return (
    <div className="space-y-3">
      {hasAnswers && (
        <p className="rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-gold">
          People have answered already. Rewording keeps their answers; removing a question drops its answers from the results.
        </p>
      )}
      {list.map((d, i) => (
        <div key={d.key} className="space-y-3 rounded-xl border border-card-border bg-card-bg p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-tile-border bg-tile-bg text-xs font-semibold text-gold">{i + 1}</span>
            <Select
              value={d.type}
              onChange={(v) => update(d.key, { type: v as PlatformQuestionType })}
              options={PLATFORM_QUESTION_TYPES.map((t) => ({ value: t, label: QUESTION_TYPE_LABEL[t] }))}
              ariaLabel="Question type"
              className="w-48"
            />
            <div className="ml-auto flex gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="h-8 w-8 rounded border border-card-border text-text-muted hover:text-foreground disabled:opacity-30">
                ↑
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down" className="h-8 w-8 rounded border border-card-border text-text-muted hover:text-foreground disabled:opacity-30">
                ↓
              </button>
              <button type="button" onClick={() => setList(list.filter((x) => x.key !== d.key))} aria-label="Remove question" className="h-8 rounded border border-card-border px-2 text-sm text-text-muted hover:border-accent-red/50 hover:text-accent-red">
                Remove
              </button>
            </div>
          </div>
          <Input value={d.prompt} onChange={(e) => update(d.key, { prompt: e.target.value })} maxLength={300} placeholder={d.type === 'agree' ? 'A statement, e.g. Setting up an event is quick.' : 'The question'} aria-label="Question" />
          {(d.type === 'single' || d.type === 'multi') && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
              <Textarea value={d.optionsText} onChange={(e) => update(d.key, { optionsText: e.target.value })} rows={4} placeholder="One choice per line" aria-label="Choices" />
              {d.type === 'multi' && (
                <label className="block text-xs text-text-muted">
                  Most picks allowed
                  <Input value={d.maxPicks} onChange={(e) => update(d.key, { maxPicks: e.target.value.replace(/\D/g, '').slice(0, 2) })} inputMode="numeric" placeholder="No limit" className="mt-1" />
                </label>
              )}
            </div>
          )}
          <Checkbox checked={d.required} onChange={(v) => update(d.key, { required: v })} label="Must be answered before Done" />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setList([...list, { key: `n${Date.now()}`, type: 'agree', prompt: '', optionsText: '', maxPicks: '', required: false }])}
          className="rounded-lg border border-card-border bg-card-bg px-4 py-2 text-sm hover:border-gold/40"
        >
          + Add question
        </button>
        <button type="button" onClick={() => void save()} disabled={busy} className="rounded-lg border border-gold/40 bg-gold/15 px-4 py-2 text-sm font-semibold text-gold hover:bg-gold/25 disabled:opacity-50">
          {busy ? 'Saving…' : 'Save questions'}
        </button>
        {msg && <span className="text-sm text-text-muted">{msg}</span>}
      </div>
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

function Settings({ survey, onSaved }: { survey: Survey; onSaved: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(survey.title);
  const [slug, setSlug] = useState(survey.slug);
  const [intro, setIntro] = useState(survey.intro ?? '');
  const [closesAt, setClosesAt] = useState(survey.closesAt ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setMsg('');
    const res = await fetch(`/api/staff/surveys/${survey.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg(data.error || 'Could not save.');
    setMsg('Saved.');
    if (data.slug) setSlug(data.slug);
    onSaved();
  }

  async function remove() {
    if (!window.confirm('Delete this survey and every answer to it?')) return;
    const res = await fetch(`/api/staff/surveys/${survey.id}`, { method: 'DELETE' });
    if (res.ok) router.push('/staff/surveys');
  }

  return (
    <div className="max-w-2xl space-y-5">
      <section className="space-y-2 rounded-xl border border-card-border bg-card-bg p-4">
        <p className="text-sm font-semibold">Who can answer</p>
        <div className="grid grid-cols-3 gap-2">
          {[
            ['draft', 'Draft', 'Staff preview only'],
            ['open', 'Open', 'Anyone signed in'],
            ['closed', 'Closed', 'Results only'],
          ].map(([v, l, h]) => (
            <button
              key={v}
              type="button"
              disabled={busy}
              aria-pressed={survey.status === v}
              onClick={() => void patch({ status: v })}
              className={`flex min-h-14 flex-col items-center justify-center rounded-lg border text-sm font-medium ${survey.status === v ? 'border-gold bg-gold/15 text-gold-light' : 'border-card-border bg-tile-bg text-text-muted hover:border-gold/40'}`}
            >
              {l}
              <span className="text-xs font-normal text-text-dim">{h}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-card-border bg-card-bg p-4">
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">Title</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">Link</span>
          <div className="flex items-center gap-2">
            <span className="text-text-dim">/survey/</span>
            <Input value={slug} onChange={(e) => setSlug(e.target.value)} maxLength={60} />
          </div>
          <span className="text-xs text-text-dim">Changing it breaks links you already sent.</span>
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">Intro</span>
          <Textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} maxLength={1000} placeholder="Shown under the title, e.g. Two minutes to make Anvil better." />
        </label>
        <div className="space-y-1 text-sm">
          <span className="font-semibold">Stop taking answers at</span>
          <div className="flex items-center gap-2">
            <div className="flex-1">
              <DateTimePicker value={closesAt} onChange={setClosesAt} placeholder="Never, until you close it" ariaLabel="Close time" />
            </div>
            {closesAt && (
              <button type="button" onClick={() => setClosesAt('')} className="text-sm text-text-muted hover:text-foreground">
                Clear
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button type="button" disabled={busy} onClick={() => void patch({ title, slug, intro, closesAt: closesAt || null })} className="rounded-lg border border-gold/40 bg-gold/15 px-4 py-2 text-sm font-semibold text-gold hover:bg-gold/25 disabled:opacity-50">
            Save
          </button>
          {msg && <span className="text-sm text-text-muted">{msg}</span>}
        </div>
      </section>

      <button type="button" onClick={() => void remove()} className="text-sm text-accent-red hover:underline">
        Delete survey
      </button>
    </div>
  );
}
