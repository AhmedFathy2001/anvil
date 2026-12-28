'use client';

import { useEffect, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import type { Grade, RaidEntry, TrialItem, TrialSheet } from '@/lib/clanTrials';
import type { TrialView } from '@/lib/clanTrialsDb';

interface Data {
  on: boolean;
  clanName: string;
  sheet: TrialSheet;
  signedIn: boolean;
  mine: { accountId: number; rsn: string; unproven: boolean; trial: TrialView | null; retry: { ok: true } | { ok: false; until: number | null } }[];
}

const WAYS = [
  { value: 'staff', label: 'Raid with staff' },
  { value: 'recording', label: 'Send a recording' },
];

/**
 * The applicant's side of a trial: read the whole checklist, pick raids and how each is shown (raid
 * with staff, or a recording of their own), send it in, see how it went.
 */
export default function TrialClient({ slug, onChange }: { slug: string; /** Sent, taken back: the page around it may be on another step now. */ onChange?: () => void }) {
  const api = `/api/clans/${slug}/trial`;
  const [data, setData] = useState<Data | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [entries, setEntries] = useState<Record<string, RaidEntry>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    clanFetch(api)
      .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
      .then((d) => {
        if (!d) return;
        setData(d);
        const pick = d.mine.find((m) => m.trial && ['draft', 'submitted'].includes(m.trial.status)) ?? (d.mine.length === 1 ? d.mine[0] : null);
        if (pick) {
          setAccountId(pick.accountId);
          if (pick.trial?.status === 'draft') {
            setEntries(pick.trial.entries);
            setNote(pick.trial.note ?? '');
          }
        }
      })
      .catch(() => null);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!data) return <p className="text-sm text-text-muted">Loading…</p>;
  if (!data.on) return <p className="text-text-muted">This clan isn’t taking trials on Anvil right now.</p>;
  const { sheet } = data;
  const mine = data.mine.find((m) => m.accountId === accountId) ?? null;
  const trial = mine?.trial ?? null;

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const r = await clanFetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { error?: string; trialId?: number } | null;
    setBusy(false);
    if (!r?.ok) {
      setError(d?.error ?? 'That didn’t work.');
      return null;
    }
    return d;
  }
  async function send(submit: boolean) {
    let trialId = trial && trial.status === 'draft' ? trial.id : null;
    if (!trialId) trialId = (await post({ action: 'start', accountId }))?.trialId ?? null;
    if (!trialId) return;
    if (await post({ action: submit ? 'submit' : 'save', trialId, entries, note })) {
      load();
      if (submit) onChange?.();
    }
  }

  // A new attempt after a fail (or a withdrawal) starts a fresh trial; a pass is the end of it.
  const blocked = mine && !mine.retry.ok ? mine.retry : null;
  const editable = !blocked && !mine?.unproven && (!trial || trial.status === 'draft' || trial.status === 'failed' || trial.status === 'withdrawn');
  const decided = trial && (trial.status === 'passed' || trial.status === 'failed');
  const chosen = (id: string, required: boolean) => required || !!entries[id];

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-xl font-bold">{sheet.title}</h2>
        {sheet.intro && <p className="mt-2 whitespace-pre-line text-sm text-text-muted">{sheet.intro}</p>}
        <p className="mt-2 text-xs text-text-muted">
          Items marked with a role only count if you’re on that role. Bonus items are nice to have, never needed. Staff mark each one after raiding with you or watching your recording.
        </p>
      </header>

      {!data.signedIn ? (
        <ClanLink href={`/login?return=${encodeURIComponent(`/clans/join/${slug}`)}`} className="inline-block rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark">
          Sign in to take the trial
        </ClanLink>
      ) : data.mine.length === 0 ? (
        <p className="text-sm text-text-muted">Link and confirm your character on Anvil first (with the plugin or the XP check, on your profile), then come back.</p>
      ) : (
        data.mine.length > 1 && (
          <Select
            className="w-64"
            value={accountId != null ? String(accountId) : ''}
            placeholder="Which character?"
            options={data.mine.map((m) => ({ value: String(m.accountId), label: m.rsn }))}
            onChange={(v) => {
              setAccountId(Number(v));
              setEntries({});
            }}
          />
        )
      )}

      {trial?.status === 'submitted' && (
        <Banner>
          Sent in {new Date(trial.submittedAt!).toLocaleDateString()}. Staff will be in touch to raid with you, or are watching your recording.{' '}
          <button type="button" className="underline" disabled={busy} onClick={() => post({ action: 'withdraw', trialId: trial.id }).then((d) => {
                if (!d) return;
                load();
                onChange?.();
              })}>
            Take it back
          </button>
        </Banner>
      )}
      {decided && (
        <Banner tone={trial.status === 'passed' ? 'good' : 'bad'}>
          {trial.status === 'passed' ? 'You passed. Staff will get you into the clan in game.' : 'Not this time. See how each room went below.'}
          {trial.decidedNote && <span className="mt-1 block">“{trial.decidedNote}”</span>}
        </Banner>
      )}

      {mine?.unproven && (
        <Banner>
          Link {mine.rsn} first, with the RuneLite plugin or the short XP check.{' '}
          {/* clan-prefix: platform -- a person's own characters are the apex's. */}
          <ClanLink href="/settings/characters" className="font-semibold text-gold underline underline-offset-2">
            Link it
          </ClanLink>
        </Banner>
      )}
      {blocked && <Banner>{blocked.until ? `You can try again from ${new Date(blocked.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.` : 'Staff open it for you when you can try again. You get a message.'}</Banner>}

      {sheet.general.length > 0 && (
        <Card title="General standards (every raid)">
          <Items items={sheet.general} grades={decided ? trial.grades : null} />
          {decided && trial.notes.general && <p className="mt-1 text-xs text-text-muted">Staff: {trial.notes.general}</p>}
        </Card>
      )}

      {(trial && (decided || trial.status === 'submitted') ? trial.sheet : sheet).raids.map((r) => {
        const locked = !editable || trial?.status === 'submitted';
        const on = locked ? !!trial?.entries[r.id] : chosen(r.id, r.required);
        const e = (locked ? trial?.entries[r.id] : entries[r.id]) ?? { way: 'staff', links: [] };
        const setE = (x: Partial<RaidEntry>) => setEntries({ ...entries, [r.id]: { ...e, ...x } });
        return (
          <Card
            key={r.id}
            title={r.name}
            right={
              r.required ? (
                <span className="text-xs text-gold">Required</span>
              ) : locked ? (
                <span className="text-xs text-text-muted">{on ? 'Chosen' : 'Not chosen'}</span>
              ) : (
                <Checkbox
                  checked={on}
                  onChange={(c) => {
                    const o = { ...entries };
                    if (c) o[r.id] = e;
                    else delete o[r.id];
                    setEntries(o);
                  }}
                  label="I’ll do this one"
                />
              )
            }
          >
            {on && data.signedIn && data.mine.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {locked ? (
                  <span className="text-xs text-text-muted">{e.way === 'recording' ? 'You sent a recording.' : 'You’re raiding with staff.'}</span>
                ) : (
                  <>
                    <Select className="w-48" value={e.way} options={WAYS} onChange={(v) => setE({ way: v === 'recording' ? 'recording' : 'staff' })} ariaLabel={`How you’ll show ${r.name}`} />
                    {e.way === 'recording' && (
                      <div className="flex flex-1 flex-col gap-1">
                        {[...e.links, ''].slice(0, 6).map((l, i) => (
                          <Input
                            key={i}
                            value={l}
                            placeholder="Link to your recording (YouTube, Medal, Streamable…)"
                            onChange={(ev) => {
                              const links = [...e.links];
                              links[i] = ev.target.value;
                              setE({ links: links.filter((x, j) => x || j < links.length - 1).filter(Boolean) });
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            <Looked open={!!decided} label={`What they look for in ${r.name}`}>
            {r.sections.map((s) => (
              <div key={s.id} className="mt-2">
                <p className="text-xs font-semibold text-text-muted">{s.name}</p>
                <Items items={s.items} grades={decided ? trial.grades : null} />
                {decided && trial.notes[s.id] && <p className="mt-1 text-xs text-text-muted">Staff: {trial.notes[s.id]}</p>}
              </div>
            ))}
            </Looked>
          </Card>
        );
      })}

      {data.signedIn && data.mine.length > 0 && editable && trial?.status !== 'submitted' && (
        <div className="space-y-2 rounded-xl border border-gold/30 bg-gold/5 p-4">
          <Textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="For staff: when you can raid (days, times, timezone), anything else." />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || accountId == null} onClick={() => send(true)} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
              {decided ? 'Try again' : 'Send in my trial'}
            </button>
            <button type="button" disabled={busy || accountId == null} onClick={() => send(false)} className="rounded-lg border border-card-border px-3 py-2 text-sm text-text-muted hover:text-gold">
              Save for later
            </button>
            {error && <span className="text-sm text-red-300">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Banner({ children, tone }: { children: React.ReactNode; tone?: 'good' | 'bad' }) {
  const c = tone === 'good' ? 'border-emerald-500/40 bg-emerald-500/10' : tone === 'bad' ? 'border-red-500/40 bg-red-500/10' : 'border-gold/40 bg-gold/10';
  return <div className={`rounded-xl border p-3 text-sm ${c}`}>{children}</div>;
}

function Card({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-5 w-1 rounded-sm bg-gold" />
        <h2 className="font-semibold">{title}</h2>
        <span className="ml-auto">{right}</span>
      </div>
      {children}
    </section>
  );
}

/** A raid's rooms: folded while choosing, since a sheet can run to a hundred lines; open once graded. */
function Looked({ open, label, children }: { open: boolean; label: string; children: React.ReactNode }) {
  const [shown, setShown] = useState<boolean | null>(null);
  const on = shown ?? open;
  return (
    <>
      <button type="button" aria-expanded={on} onClick={() => setShown(!on)} className="min-h-9 text-[13.5px] font-semibold text-gold hover:text-gold-light">
        {on ? 'Hide what they look for' : label}
      </button>
      {on && children}
    </>
  );
}

const MARK: Record<Grade, string> = { done: '✓', missed: '✗', na: '–' };

function Items({ items, grades }: { items: TrialItem[]; grades: Record<string, Grade> | null }) {
  return (
    <ul className="space-y-0.5 text-sm">
      {items.map((it) => {
        const g = grades?.[it.id];
        return (
          <li key={it.id} className="flex gap-2">
            {grades && <span className={`w-4 shrink-0 ${g === 'done' ? 'text-emerald-300' : g === 'missed' ? 'text-red-300' : 'text-text-muted'}`}>{g ? MARK[g] : ''}</span>}
            <span>
              {it.text}
              {it.tag && (
                <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${it.tag === 'bonus' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300'}`}>
                  {it.tag === 'bonus' ? 'Bonus' : it.tag}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
