'use client';

import { useCallback, useEffect, useState } from 'react';

import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import { gpText, sourceLabel, type PointsConfig } from '@/lib/clanPoints';

interface LedgerRow {
  id: number;
  rsn: string;
  source: string;
  points: number;
  reason: string | null;
  giver: string | null;
  at: string;
}
interface StaffSplit {
  id: number;
  dropper: string;
  item: string;
  value: number;
  source: string;
  at: string;
  proofUrl: string | null;
  staffCheck: string | null;
  staffBy: string | null;
  staffAt: string | null;
  shares: { rsn: string; share: number; confirmed: boolean }[];
}
interface View {
  config: PointsConfig;
  top: { seatId: number; rsn: string; recent: number; lifetime: number }[];
  ledger: LedgerRow[];
  flags: [string, string][];
  splits: StaffSplit[];
  roster: { id: number; rsn: string }[];
  isAdmin: boolean;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-5">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <span className="h-5 w-1 rounded-sm bg-gold" />
        {title}
      </h3>
      {note && <p className="mt-1 text-xs text-text-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Staff: clan points settings (admins), giving points, the ledger, flags, and splits. */
export default function PointsAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await clanFetch('/api/admin/points').catch(() => null);
    if (r?.ok) setView((await r.json()) as View);
    else setErr('Couldn’t load clan points.');
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch('/api/admin/points')
      .then((r) => (r.ok ? (r.json() as Promise<View>) : null))
      .then((d) => {
        if (!live) return;
        if (d) setView(d);
        else setErr('Couldn’t load clan points.');
      })
      .catch(() => live && setErr('Couldn’t load clan points.'));
    return () => {
      live = false;
    };
  }, []);
  if (!view) return <p className="text-sm text-text-muted">{err ?? 'Loading…'}</p>;

  return (
    <div className="space-y-4">
      <Settings config={view.config} canEdit={view.isAdmin} onSaved={load} />
      {view.config.on && (
        <>
          <GivePoints roster={view.roster} max={view.config.staffMax} onDone={load} />
          {view.flags.length > 0 && (
            <Card title="Worth a look" note="These people mostly thank each other. Nothing is blocked; it’s for you to judge.">
              <ul className="space-y-1 text-sm">
                {view.flags.map(([a, b]) => (
                  <li key={`${a}|${b}`}>
                    {a} and {b}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title="Top point holders" note={`Points in the last ${view.config.windowDays} days, then in all.`}>
              {view.top.length === 0 ? (
                <p className="text-sm text-text-muted">No points yet. The first ones come at the next sweep (every 15 minutes).</p>
              ) : (
                <ol className="space-y-1 text-sm">
                  {view.top.map((t, i) => (
                    <li key={t.seatId} className="flex gap-2">
                      <span className="w-6 text-text-muted">{i + 1}.</span>
                      <span className="flex-1">{t.rsn}</span>
                      <span className="font-semibold text-gold">{t.recent}</span>
                      <span className="w-14 text-right text-text-muted">{t.lifetime}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
            <Card title="Latest points">
              {view.ledger.length === 0 ? (
                <p className="text-sm text-text-muted">Nothing yet.</p>
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto text-sm">
                  {view.ledger.map((r) => (
                    <li key={r.id} className="flex flex-wrap gap-x-2">
                      <span className={r.points < 0 ? 'text-red-400' : 'text-gold'}>
                        {r.points > 0 ? '+' : ''}
                        {r.points}
                      </span>
                      <span>{r.rsn}</span>
                      <span className="text-text-muted">{sourceLabel(r.source)}</span>
                      {r.giver && <span className="text-text-muted">by {r.giver}</span>}
                      {r.reason && <span className="text-text-muted">“{r.reason}”</span>}
                      <span className="ml-auto text-xs text-text-muted">{day(r.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          {view.config.splits.on && <Splits splits={view.splits} canRemove={view.isAdmin} onDone={load} />}
        </>
      )}
    </div>
  );
}

function Settings({ config, canEdit, onSaved }: { config: PointsConfig; canEdit: boolean; onSaved: () => void }) {
  const [c, setC] = useState(config);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const dirty = JSON.stringify(c) !== JSON.stringify(config);
  const auto = (k: keyof PointsConfig['auto'], v: number) => setC({ ...c, auto: { ...c.auto, [k]: Math.max(0, Math.round(v || 0)) } });
  const row = (label: string, rule: string, k: keyof PointsConfig['auto']) => (
    <div className="flex flex-wrap items-center gap-3 border-t border-card-border py-2 text-sm first:border-0">
      <span className="flex-1">{label}</span>
      <span className="text-xs text-text-muted">{rule}</span>
      <NumberInput className="w-20" min={0} max={500} value={c.auto[k]} onChange={(v) => auto(k, v)} disabled={!canEdit} aria-label={label} />
    </div>
  );
  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await clanFetch('/api/admin/points', json('PUT', { config: c })).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setMsg('Couldn’t save.');
      return;
    }
    setMsg('Saved.');
    onSaved();
  };
  return (
    <Card title="How points are earned" note={canEdit ? 'Every number is yours to change. 0 turns a source off.' : 'Admins change these.'}>
      <Switch checked={c.on} onChange={(on) => setC({ ...c, on })} disabled={!canEdit}>
        Use clan points
      </Switch>
      {c.on && (
        <div className="mt-4 space-y-5">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Earned by playing together (automatic)</p>
            {row('Played a clan event', 'once per event', 'event')}
            {row('Winning team, or top 3 when there were more than 3 teams', 'once per event', 'top3')}
            {row('Each bingo tile their team completed with them', 'per tile', 'tile')}
            {row('Most tile points from one event', 'cap', 'tileCap')}
            {row('Active week (the activity streak rule)', 'once a week', 'week')}
            {row('Top 10 in SOTW or BOTW', 'once per competition', 'weekly')}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Given by people</p>
            <Switch checked={c.thanks.on} onChange={(on) => setC({ ...c, thanks: { ...c.thanks, on } })} disabled={!canEdit}>
              Members can /thanks each other in Discord
            </Switch>
            {c.thanks.on && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <NumberInput className="w-20" min={1} max={100} value={c.thanks.points} onChange={(v) => setC({ ...c, thanks: { ...c.thanks, points: Math.round(v || 1) } })} disabled={!canEdit} aria-label="Points per thanks" />
                <span className="text-text-muted">points each,</span>
                <NumberInput className="w-20" min={1} max={20} value={c.thanks.perWeek} onChange={(v) => setC({ ...c, thanks: { ...c.thanks, perWeek: Math.round(v || 1) } })} disabled={!canEdit} aria-label="Thanks a week" />
                <span className="text-text-muted">a week per member, the same person once a week.</span>
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span>Staff can give or take back up to</span>
              <NumberInput className="w-20" min={1} max={1000} value={c.staffMax} onChange={(v) => setC({ ...c, staffMax: Math.round(v || 1) })} disabled={!canEdit} aria-label="Most staff can give" />
              <span className="text-text-muted">points at a time, with a reason.</span>
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Fair play</p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>Ranks count points from the last</span>
              <NumberInput className="w-20" min={7} max={730} value={c.windowDays} onChange={(v) => setC({ ...c, windowDays: Math.round(v || 90) })} disabled={!canEdit} aria-label="Days counted" />
              <span className="text-text-muted">days. The lifetime total still shows.</span>
            </div>
            <p className="mt-1 text-xs text-text-muted">Nobody can thank themselves or their own other characters. Guests can be thanked but can’t give.</p>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Splits</p>
            <Switch checked={c.splits.on} onChange={(on) => setC({ ...c, splits: { ...c.splits, on } })} disabled={!canEdit}>
              Track drop splits
            </Switch>
            {c.splits.on && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span>Drops the plugin posts worth at least</span>
                <NumberInput className="w-36" min={0} step={100_000} value={c.splits.minValue} onChange={(v) => setC({ ...c, splits: { ...c.splits, minValue: Math.max(0, Math.round(v || 0)) } })} disabled={!canEdit} aria-label="Smallest drop to ask about" />
                <span className="text-text-muted">gp ({gpText(c.splits.minValue)}) ask the dropper who shared it. /split covers the rest.</span>
              </div>
            )}
          </div>
        </div>
      )}
      {canEdit && (
        <div className="mt-4 flex items-center gap-3">
          <button type="button" disabled={!dirty || busy} onClick={save} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
            Save
          </button>
          {msg && <span className="text-xs text-text-muted">{msg}</span>}
        </div>
      )}
    </Card>
  );
}

function GivePoints({ roster, max, onDone }: { roster: { id: number; rsn: string }[]; max: number; onDone: () => void }) {
  const [seat, setSeat] = useState('');
  const [points, setPoints] = useState(10);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (sign: 1 | -1) => {
    setBusy(true);
    setMsg(null);
    const r = await clanFetch('/api/admin/points', json('POST', { seatId: Number(seat), points: sign * points, reason })).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setMsg(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t work.');
      return;
    }
    setMsg(sign > 0 ? 'Given.' : 'Taken back.');
    setReason('');
    onDone();
  };
  const ready = seat && points > 0 && reason.trim() && !busy;
  return (
    <Card title="Give points" note="For helpfulness Anvil can’t see: teaching a raid, running a mass, lending gear. The reason shows in the list and to the member.">
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-52" value={seat} searchable placeholder="Who…" ariaLabel="Member" options={roster.map((r) => ({ value: String(r.id), label: r.rsn }))} onChange={setSeat} />
        <NumberInput className="w-20" min={1} max={max} value={points} onChange={(v) => setPoints(Math.min(max, Math.max(1, Math.round(v || 1))))} aria-label="Points" />
        <Input className="min-w-56 flex-1" value={reason} maxLength={300} placeholder="Why, e.g. ran the ToB learner mass" onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
        <button type="button" disabled={!ready} onClick={() => send(1)} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50">
          Give
        </button>
        <button type="button" disabled={!ready} onClick={() => send(-1)} className="rounded-lg border border-card-border px-3 py-1.5 text-xs text-red-400 hover:border-red-400/50 disabled:opacity-50">
          Take back
        </button>
      </div>
      {msg && <p className="mt-2 text-xs text-text-muted">{msg}</p>}
    </Card>
  );
}

const SOURCE_TEXT: Record<string, string> = {
  plugin: 'seen by the plugin',
  plugin_unchecked: 'seen by the plugin, source not checked',
  manual: 'typed with /split',
};

function Splits({ splits, canRemove, onDone }: { splits: StaffSplit[]; canRemove: boolean; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const decide = async (splitId: number, decision: 'approved' | 'rejected') => {
    setErr(null);
    const r = await clanFetch('/api/admin/points', json('PATCH', { splitId, decision })).catch(() => null);
    if (!r?.ok) setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t work.');
    onDone();
  };
  return (
    <Card
      title="Splits"
      note="A split counts for the dropper and for each person once that person confirms it. One without a screenshot of the drop also needs a moderator to approve it."
    >
      {err && <p className="mb-2 text-sm text-red-400">{err}</p>}
      {splits.length === 0 ? (
        <p className="text-sm text-text-muted">No splits yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {splits.map((s) => (
            <li key={s.id} className="border-t border-card-border pt-2 first:border-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-x-2">
                <strong>{s.dropper}</strong>
                <span>
                  {s.item} ({gpText(s.value)})
                </span>
                <span className="text-xs text-text-muted">{SOURCE_TEXT[s.source] ?? s.source}</span>
                {s.proofUrl ? (
                  <a href={s.proofUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-gold hover:underline">
                    Screenshot
                  </a>
                ) : (
                  <span className="text-xs text-text-muted">No screenshot</span>
                )}
                <span className="ml-auto text-xs text-text-muted">{day(s.at)}</span>
                {canRemove && (
                  <button
                    type="button"
                    onClick={async () => {
                      await clanFetch('/api/admin/points', json('DELETE', { splitId: s.id })).catch(() => null);
                      onDone();
                    }}
                    className="text-xs text-text-muted hover:text-red-400"
                  >
                    Remove
                  </button>
                )}
              </div>
              {s.staffCheck === 'waiting' && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-gold">Waiting for staff (no screenshot)</span>
                  <button type="button" onClick={() => decide(s.id, 'approved')} className="rounded-lg bg-gold px-2.5 py-1 text-xs font-semibold text-brown-dark">
                    Approve
                  </button>
                  <button type="button" onClick={() => decide(s.id, 'rejected')} className="rounded-lg border border-card-border px-2.5 py-1 text-xs text-text-muted hover:text-red-400">
                    Reject
                  </button>
                </div>
              )}
              {(s.staffCheck === 'approved' || s.staffCheck === 'rejected') && (
                <p className="mt-1 text-xs text-text-muted">
                  {s.staffCheck === 'approved' ? 'Approved' : 'Rejected'} by {s.staffBy ?? 'a former staff member'}
                  {s.staffAt ? ` on ${day(s.staffAt)}` : ''}
                </p>
              )}
              <p className="text-xs text-text-muted">
                {s.shares.map((x, i) => (
                  <span key={i}>
                    {i > 0 ? ', ' : ''}
                    {x.rsn} {gpText(x.share)} {x.confirmed ? '✓' : '(not confirmed yet)'}
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
