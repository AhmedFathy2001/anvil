'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { GearLine, GearSpec, Ladder, Rank, Req, ReqGroup, ReqType, ReviewEntry } from '@/lib/rankLadders';

interface View {
  ladders: Ladder[];
  reviews: { id: number; ladderId: string; reviewAt: string; entries: ReviewEntry[] }[];
  roles: { id: string; name: string }[];
  botReady: boolean;
  channels: { id: string; name: string; parentName: string | null }[];
  staffChannel: string | null;
  rosterRanks: { name: string; count: number }[];
  members: { id: number; rsn: string; rank: string | null }[];
  metrics: { skills: { key: string; label: string }[]; bosses: { key: string; label: string }[] };
  gearPresets: { key: string; label: string; gear: GearSpec }[];
  gearNames: Record<number, string>;
}

const API = '/api/admin/ranks';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const tmpId = () => Math.random().toString(36).slice(2, 10);
const STANDARD = ['recruit', 'corporal', 'sergeant', 'lieutenant', 'captain', 'general', 'overseer', 'coordinator', 'deputy owner', 'owner'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const TYPE_LABEL: Record<ReqType, string> = {
  level: 'A skill level',
  total: 'Total level',
  xp: 'Skill xp',
  kc: 'Boss kills',
  ehp: 'EHP',
  ehb: 'EHB',
  xpGained: 'Xp gained lately',
  ehpGained: 'EHP gained lately',
  ehbGained: 'EHB gained lately',
  clogSlots: 'Collection log slots',
  clogItem: 'An item in the collection log',
  days: 'Days in the clan',
  streak: 'Activity streak (weeks)',
  events: 'Clan events played',
  wins: 'Event wins',
  pb: 'A personal best',
  staff: 'A staff check',
  counter: 'A clan counter (staff keep count)',
  gear: 'Gear (checked from their bank)',
  points: 'Clan points (inside the points window)',
  splits: 'Splits (confirmed by the others)',
};
const TYPE_OPTIONS: SelectOption[] = (Object.keys(TYPE_LABEL) as ReqType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }));
const SPLIT_KEY_OPTIONS: SelectOption[] = [
  { value: 'given', label: 'drops split' },
  { value: 'gp', label: 'gp given (drops the plugin saw)' },
  { value: 'got', label: 'splits received' },
];
const WINDOW_OPTIONS: SelectOption[] = [7, 14, 30, 60, 90, 180, 365].map((d) => ({ value: String(d), label: `last ${d} days` }));

const STATUS_LABEL: Record<ReviewEntry['status'], string> = {
  ready: 'Ready',
  staff: 'Staff check',
  drop: 'Listed to drop',
  slipped: 'Slipped',
  almost: 'Almost',
};

function newReq(type: ReqType): Req {
  const r: Req = { id: tmpId(), type, n: 1 };
  if (type === 'level') Object.assign(r, { key: 'attack', n: 70 });
  if (type === 'xp') Object.assign(r, { key: 'attack', n: 1_000_000 });
  if (type === 'kc') Object.assign(r, { key: '', n: 50 });
  if (type === 'total') r.n = 1500;
  if (type === 'ehp' || type === 'ehb') r.n = 100;
  if (type === 'xpGained') Object.assign(r, { n: 1_000_000, days: 30 });
  if (type === 'ehpGained' || type === 'ehbGained') Object.assign(r, { n: 10, days: 30 });
  if (type === 'clogSlots') r.n = 300;
  if (type === 'days') r.n = 30;
  if (type === 'streak') r.n = 4;
  if (type === 'events') Object.assign(r, { n: 2, days: 30 });
  if (type === 'pb') Object.assign(r, { key: '', n: 120, teamSize: 0 });
  if (type === 'staff') r.label = '';
  if (type === 'counter') Object.assign(r, { key: '', label: '', n: 5 });
  if (type === 'gear') Object.assign(r, { label: 'Gear check', gear: { lines: [], allowMissing: 0, beyond: 'staff' } });
  if (type === 'points') r.n = 100;
  if (type === 'splits') Object.assign(r, { key: 'given', n: 5, days: 0 });
  return r;
}

function newRank(name: string): Rank {
  return { id: tmpId(), name, roleId: null, staffOnly: false, needs: { all: [], any: [] }, keep: [] };
}

function Btn({ children, onClick, disabled, tone = 'plain' }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; tone?: 'plain' | 'gold' | 'red' }) {
  const cls =
    tone === 'gold'
      ? 'bg-gold font-semibold text-brown-dark'
      : tone === 'red'
        ? 'border border-card-border text-red-400 hover:border-red-400/50'
        : 'border border-card-border hover:border-gold/50';
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`rounded-lg px-3 py-1.5 text-xs disabled:opacity-50 ${cls}`}>
      {children}
    </button>
  );
}

export default function RanksAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<'review' | 'ladders' | 'member'>('review');

  const load = useCallback(async () => {
    const res = await clanFetch(API).catch(() => null);
    if (res?.ok) setView((await res.json()) as View);
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch(API)
      .then((r) => (r.ok ? (r.json() as Promise<View>) : null))
      .then((d) => {
        if (live && d) {
          setView(d);
          if (d.ladders.length === 0) setTab('ladders');
        }
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);

  if (!view) return <p className="text-sm text-text-muted">Loading…</p>;
  return (
    <div>
      <div className="mb-5 flex gap-2">
        {(['review', 'ladders', 'member'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-full border px-4 py-1.5 text-sm ${tab === t ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}
          >
            {t === 'review' ? 'Review' : t === 'ladders' ? 'Ladders' : 'One member'}
          </button>
        ))}
      </div>
      {tab === 'review' && <ReviewTab view={view} onChange={load} />}
      {tab === 'ladders' && <LaddersTab view={view} onSaved={load} />}
      {tab === 'member' && <MemberTab view={view} />}
    </div>
  );
}

// ── Review ──────────────────────────────────────────────────────────────────────────────────────

function ReviewTab({ view, onChange }: { view: View; onChange: () => void }) {
  const [live, setLive] = useState<Record<string, ReviewEntry[]>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function preview(l: Ladder) {
    setBusy(l.id);
    const res = await clanFetch(`${API}/preview`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ladder: l }) }).catch(() => null);
    setBusy(null);
    if (res?.ok) setLive({ ...live, [l.id]: ((await res.json()) as { list: ReviewEntry[] }).list });
  }
  async function decide(reviewId: number, seatId: number, decision: 'approved' | 'declined') {
    setBusy(`${reviewId}:${seatId}`);
    await clanFetch(`${API}/review`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ reviewId, seatId, decision }) }).catch(() => null);
    setBusy(null);
    onChange();
  }

  if (!view.ladders.length) return <p className="text-sm text-text-muted">Set up a ladder first, under Ladders.</p>;
  return (
    <div className="space-y-6">
      {view.ladders.map((l) => {
        const review = view.reviews.find((r) => r.ladderId === l.id);
        const now = live[l.id];
        return (
          <div key={l.id} className="rounded-xl border border-card-border bg-card-bg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold">{l.name}</h3>
                <p className="text-xs text-text-muted">
                  {l.kind === 'ingame' ? 'In-game ranks: you promote in game, the roster then shows it.' : `Discord roles${l.auto ? ', given as soon as someone is ready' : ', given when you approve'}.`} Review every{' '}
                  {DAYS[l.reviewDay]} at {String(l.reviewHour).padStart(2, '0')}:00 UTC.
                </p>
              </div>
              <Btn onClick={() => preview(l)} disabled={busy === l.id}>
                {busy === l.id ? 'Checking…' : 'Who’s ready right now'}
              </Btn>
            </div>
            {review ? (
              <EntryList
                title={`Review of ${new Date(review.reviewAt).toLocaleDateString()}`}
                entries={review.entries}
                ladder={l}
                busy={busy}
                onDecide={(seatId, d) => decide(review.id, seatId, d)}
              />
            ) : (
              <p className="mt-4 text-sm text-text-muted">No review yet. The first runs on {DAYS[l.reviewDay]}.</p>
            )}
            {now && <EntryList title="Right now (not saved, nobody told)" entries={now} ladder={l} busy={busy} />}
          </div>
        );
      })}
    </div>
  );
}

function EntryList({ title, entries, ladder, busy, onDecide }: { title: string; entries: ReviewEntry[]; ladder: Ladder; busy: string | null; onDecide?: (seatId: number, d: 'approved' | 'declined') => void }) {
  const groups = (['ready', 'staff', 'drop', 'slipped', 'almost'] as const).map((s) => ({ s, list: entries.filter((e) => e.status === s) })).filter((g) => g.list.length);
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{title}</p>
      {groups.length === 0 && <p className="text-sm text-text-muted">Nobody on the list.</p>}
      {groups.map((g) => (
        <div key={g.s} className="mb-3">
          <p className="mb-1 text-sm font-semibold">
            {STATUS_LABEL[g.s]} <span className="text-text-muted">({g.list.length})</span>
          </p>
          <ul className="space-y-1.5">
            {g.list.map((e) => {
              const decidable = onDecide && !e.decision && (e.status === 'ready' || e.status === 'staff' || e.status === 'drop');
              return (
                <li key={`${e.seatId}-${e.status}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-card-border px-3 py-2 text-sm">
                  <span>
                    <b>{e.rsn}</b>{' '}
                    <span className="text-text-muted">
                      {e.from ?? 'no rank'} to {e.to ?? 'no rank'}
                    </span>
                    {e.missing.length > 0 && <span className="block text-xs text-text-muted">{g.s === 'slipped' || g.s === 'drop' ? 'Missing to keep it: ' : 'Still to do: '}{e.missing.join(', ')}</span>}
                  </span>
                  {decidable ? (
                    <span className="flex gap-2">
                      <Btn tone="gold" disabled={busy === `${e.seatId}`} onClick={() => onDecide!(e.seatId, 'approved')}>
                        {g.s === 'drop' ? 'Drop them' : 'Approve'}
                      </Btn>
                      <Btn onClick={() => onDecide!(e.seatId, 'declined')}>{g.s === 'drop' ? 'Keep them' : 'Not yet'}</Btn>
                    </span>
                  ) : e.decision ? (
                    <span className="text-xs text-text-muted">
                      {e.decision === 'done' ? 'Done' : e.decision === 'declined' ? 'Declined' : ladder.kind === 'ingame' ? `Approved: change it in game to ${e.to}` : 'Approved'}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

// ── Ladders ─────────────────────────────────────────────────────────────────────────────────────

function LaddersTab({ view, onSaved }: { view: View; onSaved: () => void }) {
  const [ladders, setLadders] = useState<Ladder[]>(view.ladders);
  const [pick, setPick] = useState<string | null>(view.ladders[0]?.id ?? null);
  const [staffChannel, setStaffChannel] = useState(view.staffChannel ?? '');
  const [counts, setCounts] = useState<Record<string, { meet: number; staff: number; almost: number }>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ladder = ladders.find((l) => l.id === pick) ?? null;

  const patchLadder = (p: Partial<Ladder>) => setLadders(ladders.map((l) => (l.id === pick ? { ...l, ...p } : l)));

  function add(kind: 'ingame' | 'discord', fromRoster: boolean) {
    const ranks = fromRoster
      ? [...view.rosterRanks]
          .sort((a, b) => {
            const ia = STANDARD.indexOf(a.name.trim().toLowerCase());
            const ib = STANDARD.indexOf(b.name.trim().toLowerCase());
            return (ia === -1 ? 50 : ia) - (ib === -1 ? 50 : ib) || b.count - a.count;
          })
          .map((r) => newRank(r.name))
      : [newRank(kind === 'discord' ? 'Bronze' : 'Recruit')];
    const l: Ladder = { id: tmpId(), name: kind === 'discord' ? 'Discord ranks' : 'Clan ranks', kind, ranks, reviewDay: 0, reviewHour: 18, auto: false, dropAfter: 2 };
    setLadders([...ladders, l]);
    setPick(l.id);
  }

  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(API, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ ladders, staffChannel: staffChannel || null }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; ladders?: Ladder[] } | null;
    setBusy(false);
    if (res?.ok && out?.ladders) {
      setLadders(out.ladders);
      setMsg('Saved.');
      onSaved();
    } else setMsg(out?.error ?? 'That didn’t save. Try again.');
  }

  async function check() {
    if (!ladder) return;
    setBusy(true);
    const res = await clanFetch(`${API}/preview`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ladder }) }).catch(() => null);
    setBusy(false);
    if (res?.ok) setCounts(((await res.json()) as { counts: typeof counts }).counts);
  }

  const roleOptions: SelectOption[] = [{ value: '', label: 'No role' }, ...view.roles.map((r) => ({ value: r.id, label: r.name }))];
  const channelOptions: SelectOption[] = [{ value: '', label: 'Nowhere, check here' }, ...view.channels.map((c) => ({ value: c.id, label: `#${c.name}${c.parentName ? ` (${c.parentName})` : ''}` }))];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {ladders.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setPick(l.id)}
            className={`rounded-full border px-3 py-1 text-sm ${pick === l.id ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border'}`}
          >
            {l.name}
          </button>
        ))}
        {ladders.length < 5 && (
          <>
            {view.rosterRanks.length > 0 && <Btn onClick={() => add('ingame', true)}>+ From the roster’s ranks</Btn>}
            <Btn onClick={() => add('ingame', false)}>+ In-game ladder</Btn>
            <Btn onClick={() => add('discord', false)}>+ Discord ladder</Btn>
          </>
        )}
      </div>

      {ladder && (
        <div className="space-y-4 rounded-xl border border-card-border bg-card-bg p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Name</span>
              <Input value={ladder.name} maxLength={60} onChange={(e) => patchLadder({ name: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Kind</span>
              <Select
                value={ladder.kind}
                onChange={(v) => patchLadder({ kind: v === 'discord' ? 'discord' : 'ingame', auto: false })}
                options={[
                  { value: 'ingame', label: 'In-game ranks (staff promote in game)' },
                  { value: 'discord', label: 'Discord roles (Anvil gives the role)' },
                ]}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Review day</span>
              <Select value={String(ladder.reviewDay)} onChange={(v) => patchLadder({ reviewDay: Number(v) })} options={DAYS.map((d, i) => ({ value: String(i), label: d }))} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">At (UTC)</span>
              <Select value={String(ladder.reviewHour)} onChange={(v) => patchLadder({ reviewHour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Missing the keep rules</span>
              <Select
                value={String(ladder.dropAfter)}
                onChange={(v) => patchLadder({ dropAfter: Number(v) })}
                options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 1 ? 'Listed to drop at the first review missed' : `Flagged, then listed to drop after ${n} reviews missed` }))}
              />
            </label>
            {ladder.kind === 'discord' && (
              <div className="flex items-end">
                <Checkbox checked={ladder.auto} onChange={(auto) => patchLadder({ auto })} label="Give the role on review day without waiting for staff" />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <h4 className="font-semibold">Ranks, lowest first</h4>
            <Btn onClick={check} disabled={busy}>
              Check against the roster today
            </Btn>
          </div>
          <div className="space-y-3">
            {ladder.ranks.map((r, i) => (
              <RankEditor
                key={r.id}
                rank={r}
                kind={ladder.kind}
                roleOptions={roleOptions}
                view={view}
                count={counts[r.id]}
                onChange={(next) => patchLadder({ ranks: ladder.ranks.map((x) => (x.id === r.id ? next : x)) })}
                onMove={(d) => {
                  const j = i + d;
                  if (j < 0 || j >= ladder.ranks.length) return;
                  const ranks = [...ladder.ranks];
                  [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
                  patchLadder({ ranks });
                }}
                onRemove={() => patchLadder({ ranks: ladder.ranks.filter((x) => x.id !== r.id) })}
              />
            ))}
          </div>
          <div className="flex gap-2">
            <Btn onClick={() => patchLadder({ ranks: [...ladder.ranks, newRank(`Rank ${ladder.ranks.length + 1}`)] })}>+ Add a rank</Btn>
            <Btn
              tone="red"
              onClick={() => {
                setLadders(ladders.filter((l) => l.id !== ladder.id));
                setPick(ladders.find((l) => l.id !== ladder.id)?.id ?? null);
              }}
            >
              Remove this ladder
            </Btn>
          </div>
        </div>
      )}

      <label className="block max-w-sm">
        <span className="mb-1 block text-xs text-text-muted">Tell staff about each review in</span>
        <Select value={staffChannel} onChange={setStaffChannel} options={channelOptions} disabled={!view.botReady} />
      </label>
      <div className="flex items-center gap-3">
        <Btn tone="gold" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save ladders'}
        </Btn>
        <span className="text-xs text-text-muted">{msg ?? 'Nobody is told anything until you approve them on review day.'}</span>
      </div>
    </div>
  );
}

function RankEditor({
  rank,
  kind,
  roleOptions,
  view,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  rank: Rank;
  kind: Ladder['kind'];
  roleOptions: SelectOption[];
  view: View;
  count?: { meet: number; staff: number; almost: number };
  onChange: (r: Rank) => void;
  onMove: (d: number) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const p = (x: Partial<Rank>) => onChange({ ...rank, ...x });
  const needCount = rank.needs.all.length + rank.needs.any.reduce((n, g) => n + g.of.length, 0);
  return (
    <div className="rounded-lg border border-card-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-44" value={rank.name} maxLength={40} onChange={(e) => p({ name: e.target.value })} aria-label="Rank name" />
        {kind === 'discord' && <Select className="w-48" value={rank.roleId ?? ''} onChange={(v) => p({ roleId: v || null })} options={roleOptions} ariaLabel="Role" />}
        <Checkbox checked={rank.staffOnly} onChange={(staffOnly) => p({ staffOnly })} label="Staff give this one" />
        <span className="text-xs text-text-muted">
          {rank.staffOnly ? '' : `${needCount} need${needCount === 1 ? '' : 's'}`}
          {count && !rank.staffOnly ? `. ${count.meet} meet it today${count.staff ? `, ${count.staff} need a staff check` : ''}${count.almost ? `, ${count.almost} almost` : ''}` : ''}
        </span>
        <span className="ml-auto flex gap-1">
          <Btn onClick={() => onMove(-1)}>↑</Btn>
          <Btn onClick={() => onMove(1)}>↓</Btn>
          {!rank.staffOnly && <Btn onClick={() => setOpen(!open)}>{open ? 'Close' : 'Needs'}</Btn>}
          <Btn tone="red" onClick={onRemove}>
            Remove
          </Btn>
        </span>
      </div>
      {open && !rank.staffOnly && (
        <div className="mt-3 space-y-4 border-t border-card-border pt-3">
          <div>
            <p className="mb-1 text-xs font-semibold text-text-muted">All of these</p>
            <ReqList reqs={rank.needs.all} view={view} onChange={(all) => p({ needs: { ...rank.needs, all } })} />
          </div>
          {rank.needs.any.map((g, gi) => (
            <GroupEditor
              key={gi}
              group={g}
              view={view}
              onChange={(next) => p({ needs: { ...rank.needs, any: rank.needs.any.map((x, i) => (i === gi ? next : x)) } })}
              onRemove={() => p({ needs: { ...rank.needs, any: rank.needs.any.filter((_, i) => i !== gi) } })}
            />
          ))}
          {rank.needs.any.length < 5 && <Btn onClick={() => p({ needs: { ...rank.needs, any: [...rank.needs.any, { need: 1, of: [] }] } })}>+ Add an “any of these” group</Btn>}
          <div>
            <p className="mb-1 text-xs font-semibold text-text-muted">To keep this rank (checked on review day; empty: kept for good)</p>
            <ReqList reqs={rank.keep} view={view} onChange={(keep) => p({ keep })} />
          </div>
        </div>
      )}
    </div>
  );
}

function GroupEditor({ group, view, onChange, onRemove }: { group: ReqGroup; view: View; onChange: (g: ReqGroup) => void; onRemove: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-card-border p-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-text-muted">
        Any
        <Select
          className="w-20"
          value={String(Math.min(group.need, Math.max(1, group.of.length)))}
          onChange={(v) => onChange({ ...group, need: Number(v) })}
          options={Array.from({ length: Math.max(1, group.of.length) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
        />
        of these
        <span className="ml-auto">
          <Btn tone="red" onClick={onRemove}>
            Remove group
          </Btn>
        </span>
      </div>
      <ReqList reqs={group.of} view={view} onChange={(of) => onChange({ need: Math.min(group.need, Math.max(1, of.length)), of })} />
    </div>
  );
}

function ReqList({ reqs, view, onChange }: { reqs: Req[]; view: View; onChange: (r: Req[]) => void }) {
  return (
    <div className="space-y-2">
      {reqs.map((r) => (
        <ReqEditor key={r.id} req={r} view={view} onChange={(next) => onChange(reqs.map((x) => (x.id === r.id ? next : x)))} onRemove={() => onChange(reqs.filter((x) => x.id !== r.id))} />
      ))}
      <Select className="w-64" value="" placeholder="+ Add a need…" options={TYPE_OPTIONS} onChange={(v) => onChange([...reqs, newReq(v as ReqType)])} ariaLabel="Add a need" />
    </div>
  );
}

function ReqEditor({ req, view, onChange, onRemove }: { req: Req; view: View; onChange: (r: Req) => void; onRemove: () => void }) {
  const p = (x: Partial<Req>) => onChange({ ...req, ...x });
  const skills = useMemo(() => view.metrics.skills.map((s) => ({ value: s.key, label: s.label })), [view.metrics.skills]);
  const bosses = useMemo(() => view.metrics.bosses.map((s) => ({ value: s.key, label: s.label })), [view.metrics.bosses]);
  const num = (label: string, w = 'w-28') => (
    <NumberInput className={w} min={0} value={req.n} onChange={(v) => p({ n: Math.max(0, Math.round(v || 0)) })} aria-label={label} />
  );
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="w-48 shrink-0 text-text-muted">{TYPE_LABEL[req.type]}</span>
      {(req.type === 'level' || req.type === 'xp') && <Select className="w-40" value={req.key ?? ''} onChange={(key) => p({ key })} options={skills} ariaLabel="Skill" />}
      {req.type === 'kc' && <Select className="w-52" value={req.key ?? ''} onChange={(key) => p({ key })} options={bosses} searchable ariaLabel="Boss" placeholder="Pick a boss…" />}
      {req.type === 'pb' && (
        <>
          <Input className="w-44" value={req.key ?? ''} placeholder="Activity, e.g. Vorkath" onChange={(e) => p({ key: e.target.value })} aria-label="Activity" />
          <span className="text-text-muted">under</span>
          <NumberInput className="w-20" min={0} value={Math.floor(req.n / 60)} onChange={(v) => p({ n: Math.max(0, Math.round(v || 0)) * 60 + (req.n % 60) })} aria-label="Minutes" />
          <span className="text-text-muted">min</span>
          <NumberInput className="w-20" min={0} max={59} value={req.n % 60} onChange={(v) => p({ n: Math.floor(req.n / 60) * 60 + Math.min(59, Math.max(0, Math.round(v || 0))) })} aria-label="Seconds" />
          <span className="text-text-muted">s</span>
          <Select className="w-32" value={String(req.teamSize ?? 0)} onChange={(v) => p({ teamSize: Number(v) })} options={[{ value: '0', label: 'Any team' }, { value: '1', label: 'Solo' }, ...[2, 3, 4, 5].map((n) => ({ value: String(n), label: `Team of ${n}` }))]} ariaLabel="Team size" />
        </>
      )}
      {req.type === 'clogItem' && <ClogItemPicker req={req} onChange={onChange} />}
      {req.type === 'gear' && <GearEditor req={req} view={view} onChange={onChange} />}
      {(req.type === 'staff' || req.type === 'counter') && (
        <Input
          className="w-56"
          value={req.label ?? ''}
          maxLength={80}
          placeholder={req.type === 'staff' ? 'e.g. Helped run a mass' : 'e.g. masses hosted'}
          onChange={(e) => p({ label: e.target.value, ...(req.type === 'counter' ? { key: e.target.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) } : {}) })}
          aria-label="What it is"
        />
      )}
      {!['staff', 'clogItem', 'pb', 'gear'].includes(req.type) && num('At least')}
      {(req.type === 'xpGained' || req.type === 'ehpGained' || req.type === 'ehbGained') && <Select className="w-36" value={String(req.days ?? 30)} onChange={(v) => p({ days: Number(v) })} options={WINDOW_OPTIONS} />}
      {req.type === 'events' && <Select className="w-36" value={String(req.days ?? 0)} onChange={(v) => p({ days: Number(v) })} options={[{ value: '0', label: 'ever' }, ...WINDOW_OPTIONS]} />}
      {req.type === 'splits' && (
        <>
          <Select className="w-52" value={req.key ?? 'given'} onChange={(key) => p({ key })} options={SPLIT_KEY_OPTIONS} ariaLabel="What counts" />
          <Select className="w-36" value={String(req.days ?? 0)} onChange={(v) => p({ days: Number(v) })} options={[{ value: '0', label: 'ever' }, ...WINDOW_OPTIONS]} ariaLabel="Over" />
        </>
      )}
      <button type="button" onClick={onRemove} className="text-xs text-text-muted hover:text-red-400" aria-label="Remove need">
        ✕
      </button>
    </div>
  );
}

const RULE_OPTIONS: SelectOption[] = [
  { value: 'must', label: 'Must have' },
  { value: 'can_miss', label: 'Can be missing' },
  { value: 'staff', label: 'Staff decide' },
];

function GearEditor({ req, view, onChange }: { req: Req; view: View; onChange: (r: Req) => void }) {
  const gear: GearSpec = req.gear ?? { lines: [], allowMissing: 0, beyond: 'staff' };
  const [names, setNames] = useState<Record<number, string>>(view.gearNames);
  const g = (x: Partial<GearSpec>) => onChange({ ...req, gear: { ...gear, ...x } });
  const line = (i: number, x: Partial<GearLine>) => g({ lines: gear.lines.map((l, j) => (j === i ? { ...l, ...x } : l)) });
  const canMiss = gear.lines.filter((l) => l.rule === 'can_miss').length;
  return (
    <div className="w-full space-y-2 rounded-lg border border-card-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-56" value={req.label ?? ''} maxLength={80} placeholder="e.g. Raid-ready melee" onChange={(e) => onChange({ ...req, label: e.target.value })} aria-label="Name of the gear check" />
        <Select
          className="w-56"
          value=""
          placeholder="Start from a preset…"
          options={view.gearPresets.map((p) => ({ value: p.key, label: p.label }))}
          onChange={(v) => {
            const p = view.gearPresets.find((x) => x.key === v);
            if (p) onChange({ ...req, label: p.label, gear: p.gear });
          }}
        />
      </div>
      {gear.lines.map((l, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 border-t border-card-border pt-2">
          <Input className="w-32" value={l.slot} maxLength={40} onChange={(e) => line(i, { slot: e.target.value })} aria-label="Line" />
          <span className="flex flex-1 flex-wrap items-center gap-1">
            {l.options.map((id, k) => (
              <span key={id} className="inline-flex items-center gap-1">
                {k > 0 && <span className="text-xs text-text-muted">or</span>}
                <button
                  type="button"
                  className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs text-gold hover:bg-gold/20"
                  onClick={() => line(i, { options: l.options.filter((x) => x !== id) })}
                  aria-label={`Remove ${names[id] ?? id}`}
                >
                  {names[id] ?? `Item ${id}`} ✕
                </button>
              </span>
            ))}
            {l.options.length < 12 && (
              <GearItemSearch
                onPick={(it) => {
                  setNames({ ...names, [it.id]: it.name });
                  if (!l.options.includes(it.id)) line(i, { options: [...l.options, it.id] });
                }}
              />
            )}
          </span>
          <Select className="w-40" value={l.rule} onChange={(v) => line(i, { rule: v as GearLine['rule'] })} options={RULE_OPTIONS} ariaLabel="If it’s missing" />
          <button type="button" onClick={() => g({ lines: gear.lines.filter((_, j) => j !== i) })} className="text-xs text-text-muted hover:text-red-400" aria-label="Remove line">
            ✕
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 border-t border-card-border pt-2 text-xs text-text-muted">
        <Btn onClick={() => g({ lines: [...gear.lines, { slot: `Line ${gear.lines.length + 1}`, options: [], rule: 'must' }] })}>+ Add a line</Btn>
        {canMiss > 0 && (
          <>
            Passes with up to
            <Select
              className="w-20"
              value={String(Math.min(gear.allowMissing, canMiss))}
              onChange={(v) => g({ allowMissing: Number(v) })}
              options={Array.from({ length: canMiss + 1 }, (_, n) => ({ value: String(n), label: String(n) }))}
            />
            “can be missing” lines missing. Beyond that:
            <Select
              className="w-36"
              value={gear.beyond}
              onChange={(v) => g({ beyond: v === 'no' ? 'no' : 'staff' })}
              options={[
                { value: 'staff', label: 'Staff decide' },
                { value: 'no', label: 'Not yet' },
              ]}
            />
          </>
        )}
      </div>
      <p className="text-xs text-text-muted">
        {gear.lines.length === 0 || gear.lines.some((l) => !l.options.length)
          ? 'Every line needs at least one item, or it isn’t saved. '
          : ''}
        Ornament kits, recolours, charged and degraded forms count as the item. Broken gear never does. Members see this whole list before they allow a bank check; staff
        only see whether it passed.
      </p>
    </div>
  );
}

function GearItemSearch({ onPick }: { onPick: (it: { id: number; name: string }) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: number; name: string; slot: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      clanFetch(`${API}/gear-items?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items: { id: number; name: string; slot: string }[] }>) : null))
        .then((d) => {
          if (live && d) setItems(d.items);
        })
        .catch(() => null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return (
    <span className="relative">
      <Input className="w-44" value={q} placeholder="+ item…" onChange={(e) => setQ(e.target.value)} aria-label="Add an item" />
      {items.length > 0 && q.trim().length >= 2 && (
        <ul className="absolute z-20 mt-1 max-h-56 w-72 overflow-auto rounded-lg border border-card-border bg-card-bg shadow-lg">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="flex w-full justify-between px-3 py-1.5 text-left text-sm hover:bg-gold/10"
                onClick={() => {
                  onPick(it);
                  setQ('');
                  setItems([]);
                }}
              >
                <span>{it.name}</span>
                <span className="text-xs text-text-muted">{it.slot}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

function ClogItemPicker({ req, onChange }: { req: Req; onChange: (r: Req) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      clanFetch(`${API}/clog-items?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items: { id: number; name: string }[] }>) : null))
        .then((d) => {
          if (live && d) setItems(d.items);
        })
        .catch(() => null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (req.itemId) {
    return (
      <span className="flex items-center gap-2">
        <b>{req.label}</b>
        <button type="button" className="text-xs text-text-muted hover:text-gold" onClick={() => onChange({ ...req, itemId: undefined, label: undefined })}>
          change
        </button>
      </span>
    );
  }
  return (
    <span className="relative">
      <Input className="w-56" value={q} placeholder="Search the collection log…" onChange={(e) => setQ(e.target.value)} aria-label="Item" />
      {items.length > 0 && q.trim().length >= 2 && (
        <ul className="absolute z-20 mt-1 max-h-56 w-64 overflow-auto rounded-lg border border-card-border bg-card-bg shadow-lg">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-gold/10"
                onClick={() => {
                  onChange({ ...req, itemId: it.id, label: it.name, n: 1 });
                  setQ('');
                  setItems([]);
                }}
              >
                {it.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

// ── One member ──────────────────────────────────────────────────────────────────────────────────

interface MemberView {
  rsn: string;
  away: string | null;
  ladders: { id: string; name: string; kind: string; ranks: string[]; rank: string | null; next: string | null; standing: string; needs: { id: string; text: string; met: boolean | null }[]; slipped: string[]; misses: number }[];
  ticks: { id: string; label: string; on: boolean }[];
  counters: { key: string; label: string; value: number }[];
  gear: { id: string; label: string; result: 'yes' | 'no' | 'staff' | null; via: 'bank' | 'staff' | null; at: string | null; waiting: boolean }[];
}

function MemberTab({ view }: { view: View }) {
  const [seatId, setSeatId] = useState('');
  const [m, setM] = useState<MemberView | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    if (!id) return;
    const res = await clanFetch(`${API}/member?seatId=${id}`).catch(() => null);
    if (res?.ok) setM((await res.json()) as MemberView);
  }, []);

  async function set(body: object) {
    setMsg(null);
    const res = await clanFetch(`${API}/member`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ seatId: Number(seatId), ...body }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (res?.ok) await load(seatId);
    else setMsg(out?.error ?? 'That didn’t save.');
  }

  return (
    <div className="space-y-4">
      <Select
        className="max-w-sm"
        value={seatId}
        placeholder="Pick a member…"
        searchable
        options={view.members.map((x) => ({ value: String(x.id), label: x.rank ? `${x.rsn} (${x.rank})` : x.rsn }))}
        onChange={(v) => {
          setSeatId(v);
          setM(null);
          void load(v);
        }}
      />
      {m && (
        <div className="space-y-4 rounded-xl border border-card-border bg-card-bg p-5">
          {m.ladders.map((l) => (
            <div key={l.id}>
              <p className="font-semibold">
                {l.name}: {l.rank ?? 'no rank'}
                {l.next ? <span className="text-text-muted"> next {l.next}</span> : null}
                {l.misses > 0 && <span className="ml-2 text-xs text-amber-300">missed {l.misses} review{l.misses === 1 ? '' : 's'}</span>}
              </p>
              {l.kind === 'discord' && (
                <Select
                  className="mt-1 w-56"
                  value={l.rank ?? ''}
                  onChange={(v) => set({ set: 'rank', ladderId: l.id, rank: v || null })}
                  options={[{ value: '', label: 'No rank' }, ...l.ranks.map((r) => ({ value: r, label: r }))]}
                  ariaLabel="Set rank"
                />
              )}
              {l.needs.length > 0 && (
                <ul className="mt-1 text-sm">
                  {l.needs.map((n) => (
                    <li key={n.id} className={n.met === true ? 'text-text-muted line-through' : ''}>
                      {n.met === null ? '? ' : n.met ? '✓ ' : '○ '}
                      {n.text}
                    </li>
                  ))}
                </ul>
              )}
              {l.slipped.length > 0 && <p className="mt-1 text-xs text-amber-300">Not keeping it: {l.slipped.join(', ')}</p>}
            </div>
          ))}
          {m.ticks.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Staff checks</p>
              {m.ticks.map((t) => (
                <Checkbox key={t.id} checked={t.on} onChange={(on) => set({ set: 'tick', reqId: t.id, on })} label={t.label} />
              ))}
            </div>
          )}
          {m.gear.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Gear checks (only whether it passed: what’s in their bank stays theirs)</p>
              {m.gear.map((g) => (
                <div key={g.id} className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-48">{g.label}</span>
                  <span className="text-text-muted">
                    {g.result
                      ? `${g.result === 'yes' ? 'Passed' : g.result === 'no' ? 'Not yet' : 'Needs a staff decision'}, ${g.via === 'bank' ? 'bank check' : 'set by staff'} ${new Date(g.at!).toLocaleDateString()}`
                      : g.waiting
                        ? 'Allowed, waiting for them to open their bank'
                        : 'Not checked'}
                  </span>
                  <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: 'yes' })}>Passed (screenshot)</Btn>
                  <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: 'no' })}>Not yet</Btn>
                  {g.result && <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: null })}>Clear</Btn>}
                </div>
              ))}
            </div>
          )}
          {m.counters.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Counters</p>
              {m.counters.map((c) => (
                <CounterField key={c.key} label={c.label} value={c.value} onSave={(value) => set({ set: 'counter', key: c.key, value })} />
              ))}
            </div>
          )}
          <div className="max-w-xs">
            <p className="mb-1 text-xs font-semibold text-text-muted">Away until (keep rules aren’t checked while away)</p>
            <DateTimePicker value={m.away ?? ''} onChange={(iso) => set({ set: 'away', until: iso || null })} ariaLabel="Away until" />
            {m.away && (
              <button type="button" className="mt-1 text-xs text-text-muted hover:text-gold" onClick={() => set({ set: 'away', until: null })}>
                Back now
              </button>
            )}
          </div>
          {msg && <p className="text-xs text-red-400">{msg}</p>}
        </div>
      )}
    </div>
  );
}

function CounterField({ label, value, onSave }: { label: string; value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(value);
  // The latest typed value: onBlur fires right after the clamped onChange, before a re-render.
  const latest = useRef(value);
  return (
    <label className="mr-4 inline-flex items-center gap-2 text-sm">
      {label}
      <NumberInput className="w-24" min={0} max={1_000_000} value={v} onChange={(n) => {
          latest.current = n;
          setV(n);
        }}
        onBlur={() => latest.current !== value && onSave(latest.current)} aria-label={label} />
    </label>
  );
}
