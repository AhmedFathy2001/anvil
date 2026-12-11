'use client';

import { useEffect, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import type { Grade, TrialItem, TrialSheet } from '@/lib/clanTrials';
import type { TrialView } from '@/lib/clanTrialsDb';

const API = '/api/admin/trials';

interface Data {
  sheet: TrialSheet;
  trials: TrialView[];
  isAdmin: boolean;
  slug: string;
}

/**
 * Trials to join the clan: the checklist (admins) and the trials waiting to be graded (moderators).
 * Nothing on the sheet is checked automatically: staff raid with the applicant or watch their
 * recording, then mark each item.
 */
export default function TrialsAdmin() {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<'queue' | 'sheet'>('queue');
  const load = () =>
    clanFetch(API)
      .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
      .then((d) => {
        if (d) setData(d);
      })
      .catch(() => null);
  useEffect(() => {
    load();
  }, []);
  if (!data) return <p className="text-sm text-text-muted">Loading…</p>;
  const waiting = data.trials.filter((t) => t.status === 'submitted').length;
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <TabBtn on={tab === 'queue'} onClick={() => setTab('queue')}>
          Trials{waiting ? ` (${waiting} waiting)` : ''}
        </TabBtn>
        {data.isAdmin && (
          <TabBtn on={tab === 'sheet'} onClick={() => setTab('sheet')}>
            The checklist
          </TabBtn>
        )}
      </div>
      {tab === 'queue' ? <Queue data={data} reload={load} /> : <SheetEditor initial={data.sheet} slug={data.slug} onSaved={load} />}
    </div>
  );
}

function TabBtn({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-gold text-brown-dark font-semibold' : 'border border-card-border text-text-muted hover:text-gold'}`}
    >
      {children}
    </button>
  );
}

function Btn({ onClick, children, primary, disabled }: { onClick: () => void; children: React.ReactNode; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${primary ? 'bg-gold text-brown-dark hover:bg-gold-light' : 'border border-card-border text-text-muted hover:border-gold hover:text-gold'}`}
    >
      {children}
    </button>
  );
}

function TagChip({ tag }: { tag: string | null }) {
  if (!tag) return null;
  return (
    <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tag === 'bonus' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300'}`}>
      {tag === 'bonus' ? 'Bonus' : tag}
    </span>
  );
}

// ── The queue ───────────────────────────────────────────────────────────────────────────────────

function Queue({ data, reload }: { data: Data; reload: () => void }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!data.sheet.on && !data.trials.length)
    return (
      <p className="text-sm text-text-muted">
        No trials yet. {data.isAdmin ? 'Set up the checklist, then turn it on: applicants find it on your clan page.' : 'An admin sets up the checklist first.'}
      </p>
    );
  if (!data.trials.length) return <p className="text-sm text-text-muted">No trials sent in yet.</p>;
  return (
    <div className="space-y-2">
      {data.trials.map((t) => (
        <div key={t.id} className="rounded-xl border border-card-border bg-card-bg">
          <button type="button" onClick={() => setOpen(open === t.id ? null : t.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left">
            <span className="font-semibold">{t.rsn}</span>
            <span className="text-xs text-text-muted">
              {t.sheet.raids
                .filter((r) => t.entries[r.id])
                .map((r) => `${r.name} (${t.entries[r.id].way === 'recording' ? 'recording' : 'raid with staff'})`)
                .join(', ')}
            </span>
            <span className="ml-auto text-xs">
              {t.status === 'submitted' ? (
                <span className="text-gold">
                  Waiting, {t.tally.done}/{t.tally.of} done{t.tally.missed ? `, ${t.tally.missed} missed` : ''}
                </span>
              ) : (
                <span className={t.status === 'passed' ? 'text-emerald-300' : 'text-red-300'}>{t.status === 'passed' ? 'Passed' : 'Not passed'}</span>
              )}
            </span>
          </button>
          {open === t.id && <Grading trial={t} reload={reload} />}
        </div>
      ))}
    </div>
  );
}

const GRADE_LABEL: Record<Grade, string> = { done: 'Done', missed: 'Missed', na: 'Not their role' };

function Grading({ trial, reload }: { trial: TrialView; reload: () => void }) {
  const [grades, setGrades] = useState(trial.grades);
  const [notes, setNotes] = useState(trial.notes);
  const [verdict, setVerdict] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = trial.status === 'submitted';

  async function patch(body: unknown) {
    setError(null);
    const r = await clanFetch(`${API}/${trial.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r?.ok) setError(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t save.');
    return !!r?.ok;
  }
  function grade(itemId: string, g: Grade) {
    const next = grades[itemId] === g ? null : g;
    setGrades((v) => {
      const o = { ...v };
      if (next) o[itemId] = next;
      else delete o[itemId];
      return o;
    });
    patch({ grades: { [itemId]: next } });
  }
  async function decide(result: 'passed' | 'failed') {
    setBusy(true);
    if (await patch({ decide: result, note: verdict })) reload();
    setBusy(false);
  }

  const row = (it: TrialItem) => (
    <li key={it.id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
      <span className="flex-1">
        {it.text}
        <TagChip tag={it.tag} />
      </span>
      {(['done', 'missed', 'na'] as Grade[])
        .filter((g) => g !== 'na' || it.tag)
        .map((g) => (
          <button
            key={g}
            type="button"
            disabled={!live}
            onClick={() => grade(it.id, g)}
            className={`rounded-md px-2 py-0.5 text-xs ${
              grades[it.id] === g
                ? g === 'done'
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : g === 'missed'
                    ? 'bg-red-500/25 text-red-200'
                    : 'bg-white/10 text-foreground'
                : 'border border-card-border text-text-muted hover:text-foreground'
            }`}
          >
            {GRADE_LABEL[g]}
          </button>
        ))}
    </li>
  );
  const note = (key: string) =>
    live ? (
      <Input
        className="mt-1 text-xs"
        placeholder="Note for this room (they see it)"
        value={notes[key] ?? ''}
        maxLength={500}
        onChange={(e) => setNotes({ ...notes, [key]: e.target.value })}
        onBlur={() => patch({ notes: { [key]: notes[key] ?? '' } })}
      />
    ) : notes[key] ? (
      <p className="mt-1 text-xs text-text-muted">Note: {notes[key]}</p>
    ) : null;

  const raids = trial.sheet.raids.filter((r) => trial.entries[r.id]);
  return (
    <div className="space-y-4 border-t border-card-border px-4 py-3">
      {trial.note && <p className="text-sm text-text-muted">From them: {trial.note}</p>}
      {trial.sheet.general.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gold">General standards</p>
          <ul>{trial.sheet.general.map(row)}</ul>
          {note('general')}
        </div>
      )}
      {raids.map((r) => {
        const e = trial.entries[r.id];
        return (
          <div key={r.id}>
            <p className="text-sm font-semibold text-gold">
              {r.name}
              <span className="ml-2 text-xs font-normal text-text-muted">{e.way === 'recording' ? 'Sent a recording' : 'Raids with staff'}</span>
            </p>
            {e.links.length > 0 && (
              <p className="mb-1 flex flex-wrap gap-2 text-xs">
                {e.links.map((l, i) => (
                  <a key={l} href={l} target="_blank" rel="noopener noreferrer nofollow" className="text-gold underline">
                    Recording {e.links.length > 1 ? i + 1 : ''}
                  </a>
                ))}
              </p>
            )}
            {r.sections.map((s) => (
              <div key={s.id} className="mt-2 rounded-lg border border-card-border/60 px-3 py-2">
                <p className="text-xs font-semibold text-text-muted">{s.name}</p>
                <ul>{s.items.map(row)}</ul>
                {note(s.id)}
              </div>
            ))}
          </div>
        );
      })}
      <div className="rounded-lg border border-gold/30 bg-gold/5 p-3 text-sm">
        <p>
          {trial.tally.done} of {trial.tally.of} needed items done
          {trial.tally.missed ? `, ${trial.tally.missed} missed` : ''}
          {trial.tally.open ? `, ${trial.tally.open} not graded yet` : ''}
          {trial.tally.bonus ? `, plus ${trial.tally.bonus} bonus` : ''}. {trial.tally.passes ? 'Everything needed is done.' : ''}
        </p>
        {live ? (
          <>
            <Textarea className="mt-2" rows={2} placeholder="A word for them with the result (optional)" value={verdict} maxLength={1000} onChange={(e) => setVerdict(e.target.value)} />
            <div className="mt-2 flex gap-2">
              <Btn primary disabled={busy} onClick={() => decide('passed')}>
                Pass
              </Btn>
              <Btn disabled={busy} onClick={() => decide('failed')}>
                Not this time
              </Btn>
            </div>
          </>
        ) : (
          trial.decidedNote && <p className="mt-1 text-text-muted">Told them: {trial.decidedNote}</p>
        )}
        {error && <p className="mt-1 text-xs text-red-300">{error}</p>}
      </div>
    </div>
  );
}

// ── The sheet ───────────────────────────────────────────────────────────────────────────────────

const TAG_OPTIONS = [
  { value: '', label: 'Always' },
  { value: 'bonus', label: 'Bonus' },
  { value: 'role', label: 'Only on a role…' },
];

function SheetEditor({ initial, slug, onSaved }: { initial: TrialSheet; slug: string; onSaved: () => void }) {
  const [sheet, setSheet] = useState(initial);
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(!initial.raids.length);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<TrialSheet>) => setSheet({ ...sheet, ...x });

  async function read() {
    setBusy(true);
    const r = await clanFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: paste }) }).catch(() => null);
    const d = r?.ok ? ((await r.json()) as { sheet: TrialSheet }) : null;
    if (d) {
      setSheet({ ...d.sheet, on: sheet.on, title: sheet.title, intro: sheet.intro });
      setShowPaste(false);
      setMsg('Read it. Check the raids, rooms and tags below, then save.');
    }
    setBusy(false);
  }
  async function save() {
    setBusy(true);
    const r = await clanFetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheet }) }).catch(() => null);
    setBusy(false);
    if (r?.ok) {
      setSheet(((await r.json()) as { sheet: TrialSheet }).sheet);
      setMsg('Saved.');
      onSaved();
    } else setMsg('That didn’t save.');
  }

  const items = (list: TrialItem[], change: (next: TrialItem[]) => void, prefix: string) => (
    <ul className="space-y-1">
      {list.map((it, i) => {
        const role = it.tag && it.tag !== 'bonus';
        const upd = (x: Partial<TrialItem>) => change(list.map((y, j) => (j === i ? { ...y, ...x } : y)));
        return (
          <li key={it.id} className="flex flex-wrap items-center gap-2">
            <Input className="min-w-[16rem] flex-1 text-sm" value={it.text} maxLength={300} onChange={(e) => upd({ text: e.target.value })} aria-label="Item" />
            <Select className="w-40" value={role ? 'role' : (it.tag ?? '')} options={TAG_OPTIONS} onChange={(v) => upd({ tag: v === 'role' ? (role ? it.tag : 'Role') : v || null })} ariaLabel="When it counts" />
            {role && <Input className="w-24 text-sm" value={it.tag ?? ''} maxLength={30} onChange={(e) => upd({ tag: e.target.value || 'Role' })} aria-label="Role" />}
            <button type="button" className="text-xs text-text-muted hover:text-red-300" onClick={() => change(list.filter((_, j) => j !== i))} aria-label="Remove item">
              ✕
            </button>
          </li>
        );
      })}
      <li>
        <button type="button" className="text-xs text-text-muted hover:text-gold" onClick={() => change([...list, { id: `${prefix}n${Date.now().toString(36)}`, text: 'New item', tag: null }])}>
          + Add an item
        </button>
      </li>
    </ul>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-card-border bg-card-bg p-4">
        <Switch checked={sheet.on} onChange={(on) => set({ on })}>
          Take trials on the clan page
        </Switch>
        <Input className="w-56" value={sheet.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} aria-label="Title" placeholder="Trial" />
        <span className="text-xs text-text-muted">
          Applicants find it at /clans/trial/{slug}, and from the recruiting box on your clan page while it says you’re recruiting.
        </span>
        <Textarea
          rows={3}
          value={sheet.intro}
          maxLength={1500}
          onChange={(e) => set({ intro: e.target.value })}
          placeholder="What applicants read first: how to book a trial raid, what a recording must show (the whole raid, your screen, resizable mode…)."
        />
      </div>

      <div className="rounded-xl border border-card-border bg-card-bg p-4">
        <button type="button" className="text-sm text-gold underline" onClick={() => setShowPaste(!showPaste)}>
          {showPaste ? 'Hide' : 'Paste a checklist'}
        </button>
        {showPaste && (
          <div className="mt-2 space-y-2">
            <p className="text-xs text-text-muted">
              Paste it as it is in your doc. Raids, rooms, and tags at the end of a line (“Prep”, “TG”, “Bonus”) are picked up; you check the result before saving. This replaces the
              list below.
            </p>
            <Textarea rows={10} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste here" />
            <Btn primary disabled={busy || !paste.trim()} onClick={read}>
              Read it
            </Btn>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-card-border bg-card-bg p-4">
        <p className="mb-2 text-sm font-semibold text-gold">General standards (every raid)</p>
        {items(sheet.general, (general) => set({ general }), 'g')}
      </div>

      {sheet.raids.map((r, ri) => {
        const updRaid = (x: Partial<typeof r>) => set({ raids: sheet.raids.map((y, j) => (j === ri ? { ...y, ...x } : y)) });
        return (
          <div key={r.id} className="space-y-3 rounded-xl border border-card-border bg-card-bg p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Input className="w-64 font-semibold" value={r.name} maxLength={80} onChange={(e) => updRaid({ name: e.target.value })} aria-label="Raid" />
              <Checkbox checked={r.required} onChange={(required) => updRaid({ required })} label="Required (off: applicants may pick it)" />
              <button type="button" className="ml-auto text-xs text-text-muted hover:text-red-300" onClick={() => set({ raids: sheet.raids.filter((_, j) => j !== ri) })}>
                Remove raid
              </button>
            </div>
            {r.sections.map((s, si) => {
              const updSec = (x: Partial<typeof s>) => updRaid({ sections: r.sections.map((y, j) => (j === si ? { ...y, ...x } : y)) });
              return (
                <div key={s.id} className="rounded-lg border border-card-border/60 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <Input className="w-56 text-sm font-semibold" value={s.name} maxLength={80} onChange={(e) => updSec({ name: e.target.value })} aria-label="Room" />
                    <button type="button" className="ml-auto text-xs text-text-muted hover:text-red-300" onClick={() => updRaid({ sections: r.sections.filter((_, j) => j !== si) })}>
                      Remove room
                    </button>
                  </div>
                  {items(s.items, (next) => updSec({ items: next }), `${s.id}i`)}
                </div>
              );
            })}
            <button
              type="button"
              className="text-xs text-text-muted hover:text-gold"
              onClick={() => updRaid({ sections: [...r.sections, { id: `${r.id}s${Date.now().toString(36)}`, name: 'New room', items: [{ id: `${r.id}n${Date.now().toString(36)}`, text: 'New item', tag: null }] }] })}
            >
              + Add a room
            </button>
          </div>
        );
      })}
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="text-xs text-text-muted hover:text-gold"
          onClick={() => {
            const k = Date.now().toString(36);
            set({ raids: [...sheet.raids, { id: `r${k}`, name: 'New raid', required: true, sections: [{ id: `r${k}s0`, name: 'New room', items: [{ id: `r${k}i0`, text: 'New item', tag: null }] }] }] });
          }}
        >
          + Add a raid
        </button>
        <span className="ml-auto text-xs text-text-muted">{msg}</span>
        <Btn primary disabled={busy} onClick={save}>
          Save the checklist
        </Btn>
      </div>
    </div>
  );
}
