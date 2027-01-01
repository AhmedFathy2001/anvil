'use client';

import { useCallback, useEffect, useState } from 'react';

import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import { Btn, Card, Choice, Fold, LinkBtn } from '@/components/ranks/shared';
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

const API = '/api/admin/points';
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** One line of a list with a gold number at the end. */
function Line({ label, note, children }: { label: React.ReactNode; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4 border-t border-card-border-soft py-2 text-sm">
      <span className="min-w-0">
        {label}
        {note && <span className="block text-[12.5px] text-text-muted">{note}</span>}
      </span>
      <span className="shrink-0 whitespace-nowrap text-[15px] font-semibold text-gold">{children}</span>
    </li>
  );
}

/**
 * Clan points for staff: whether they are on, how members earn them (read as a list; admins change the
 * numbers), giving some by hand, who has the most, and drop splits, which are tracked beside points
 * and earn none. `onRanks` opens the Ranks tab, for admins.
 */
export default function PointsAdmin({ onRanks }: { onRanks?: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await clanFetch(API).catch(() => null);
    if (r?.ok) setView((await r.json()) as View);
    else setErr('Couldn’t load clan points.');
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch(API)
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

  const c = view.config;
  const save = async (config: PointsConfig): Promise<boolean> => {
    setErr(null);
    const r = await clanFetch(API, json('PUT', { config })).catch(() => null);
    if (!r?.ok) {
      setErr('That didn’t save. Try again.');
      return false;
    }
    setView({ ...view, config: ((await r.json()) as { config: PointsConfig }).config });
    void load();
    return true;
  };

  return (
    <div id="points" data-reveal="top" className="scroll-mt-40 space-y-4">
      <Card title={c.on ? 'Clan points are on' : 'Clan points are off'} side={<Switch checked={c.on} onChange={(on) => void save({ ...c, on })} disabled={!view.isAdmin}><span className="sr-only">Use clan points</span></Switch>}>
        <p className="text-sm text-text-muted">
          Members earn points for taking part. You can ask for points as part of {onRanks ? <LinkInline onClick={onRanks}>what a rank needs</LinkInline> : 'what a rank needs'}, for example “150 points to become an Officer”. Stats and money never earn any.
          {!c.on && (view.isAdmin ? ' Turn them on to see and change what earns them.' : ' An admin can turn them on.')}
        </p>
        {err && <p role="alert" className="mt-2 text-[13px] text-accent-red">{err}</p>}
      </Card>
      {c.on && (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-[1.35fr_1fr]">
            <HowEarned config={c} canEdit={view.isAdmin} onSave={save} />
            <div className="space-y-4">
              <GivePoints roster={view.roster} max={c.staffMax} onDone={load} />
              <Card title="Most points" side={`Last ${c.windowDays} days`}>
                {view.top.length === 0 ? (
                  <p className="text-sm text-text-muted">No points yet. The first ones arrive within 15 minutes.</p>
                ) : (
                  <ol className="max-h-80 overflow-y-auto">
                    {view.top.map((t, i) => (
                      <Line key={t.seatId} label={`${i + 1}. ${t.rsn}`} note={t.lifetime !== t.recent ? `${t.lifetime} in all` : undefined}>
                        {t.recent}
                      </Line>
                    ))}
                  </ol>
                )}
              </Card>
            </div>
          </div>
          {view.flags.length > 0 && (
            <Card title="Worth a look">
              <p className="mb-1 text-[13px] text-text-muted">These people mostly thank each other. Nothing is blocked; it’s for you to judge.</p>
              <ul className="space-y-1 text-sm">
                {view.flags.map(([a, b]) => (
                  <li key={`${a}|${b}`}>
                    {a} and {b}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Latest points">
            {view.ledger.length === 0 ? (
              <p className="text-sm text-text-muted">Nothing yet.</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto">
                {view.ledger.map((r) => (
                  <Line key={r.id} label={r.rsn} note={`${sourceLabel(r.source)}${r.giver ? ` by ${r.giver}` : ''}${r.reason ? `: “${r.reason}”` : ''}, ${day(r.at)}`}>
                    <span className={r.points < 0 ? 'text-accent-red' : ''}>
                      {r.points > 0 ? '+' : ''}
                      {r.points}
                    </span>
                  </Line>
                ))}
              </ul>
            )}
          </Card>
          <SplitsCard key={c.splits.minValue} config={c} canEdit={view.isAdmin} onSave={save} splits={view.splits} onDone={load} />
        </>
      )}
    </div>
  );
}

function LinkInline({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-gold hover:text-gold-light">
      {children}
    </button>
  );
}

/** What earns points, as a list to read. Change turns the same lines into boxes. */
function HowEarned({ config, canEdit, onSave }: { config: PointsConfig; canEdit: boolean; onSave: (c: PointsConfig) => Promise<boolean> }) {
  const [draft, setDraft] = useState<PointsConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const c = draft ?? config;
  const editing = draft !== null;
  const box = (label: string, value: number, set: (n: number) => PointsConfig, min: number, max: number, w = 'w-20') => (
    <NumberInput className={w} min={min} max={max} value={value} onChange={(v) => setDraft(set(Math.max(0, Math.round(v || 0))))} aria-label={label} />
  );
  const auto = (label: string, k: keyof PointsConfig['auto'], max: number) => {
    if (editing) return box(label, c.auto[k], (n) => ({ ...c, auto: { ...c.auto, [k]: n } }), 0, max);
    return c.auto[k] > 0 ? `+${c.auto[k]}` : <span className="text-sm font-normal text-text-muted">Off</span>;
  };
  const thanks = (p: Partial<PointsConfig['thanks']>) => ({ ...c, thanks: { ...c.thanks, ...p } });
  const save = async () => {
    setBusy(true);
    const ok = await onSave(c);
    setBusy(false);
    if (ok) setDraft(null);
  };
  return (
    <Card title="How members earn points" side={canEdit && !editing ? <LinkBtn onClick={() => setDraft(config)}>Change</LinkBtn> : undefined}>
      {editing && <p className="mb-1 text-[13px] text-text-muted">0 turns one off.</p>}
      <h3 className="mb-1 mt-2 text-[12.5px] text-text-muted">By playing, counted for you</h3>
      <ul>
        <Line label="Play in a clan event">{auto('Play in a clan event', 'event', 500)}</Line>
        <Line label="Finish on a winning team" note="The top 3 count when there are more than 3 teams">{auto('Finish on a winning team', 'top3', 500)}</Line>
        <Line
          label="Help complete a bingo tile"
          note={editing ? <span className="mt-1 flex items-center gap-2">Up to {box('Most tile points from one event', c.auto.tileCap, (n) => ({ ...c, auto: { ...c.auto, tileCap: n } }), 0, 1000)} from one event</span> : `Up to ${c.auto.tileCap} from one event`}
        >
          {auto('Help complete a bingo tile', 'tile', 100)}
        </Line>
        <Line label="Be active for a week">{auto('Be active for a week', 'week', 100)}</Line>
        <Line label="Reach the top 10 in Skill or Boss of the Week">{auto('Reach the top 10 in Skill or Boss of the Week', 'weekly', 500)}</Line>
        <Line
          label="Smallest gain that counts"
          note={
            <>
              For Skill and Boss of the Week, and for XP and boss kill tiles in events
              {editing && (
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  {box('Smallest XP gain that counts', c.min.xp, (n) => ({ ...c, min: { ...c.min, xp: n } }), 1, 200_000_000, 'w-32')} XP, or
                  {box('Fewest kills that count', c.min.kills, (n) => ({ ...c, min: { ...c.min, kills: n } }), 1, 100_000)} kills
                </span>
              )}
            </>
          }
        >
          {editing ? null : <span className="text-sm font-normal">{c.min.xp.toLocaleString('en-US')} XP or {c.min.kills.toLocaleString('en-US')} {c.min.kills === 1 ? 'kill' : 'kills'}</span>}
        </Line>
      </ul>
      <h3 className="mb-1 mt-4 text-[12.5px] text-text-muted">From other people</h3>
      <ul>
        <Line
          label="Get thanked with /thanks in Discord"
          note={
            editing ? (
              <span className="mt-1 block space-y-2">
                <Choice label="Members can use /thanks" value={c.thanks.on ? 'on' : 'off'} options={[{ value: 'on', label: 'Yes' }, { value: 'off', label: 'No' }]} onChange={(v) => setDraft(thanks({ on: v === 'on' }))} />
                {c.thanks.on && <span className="flex flex-wrap items-center gap-2">Each member can thank {box('Thanks a week', c.thanks.perWeek, (n) => thanks({ perWeek: n }), 1, 20)} people a week</span>}
              </span>
            ) : c.thanks.on ? (
              `Each member can thank ${c.thanks.perWeek} ${c.thanks.perWeek === 1 ? 'person' : 'people'} a week, the same one only once`
            ) : undefined
          }
        >
          {!c.thanks.on ? <span className="text-sm font-normal text-text-muted">Off</span> : editing ? box('Points per thanks', c.thanks.points, (n) => thanks({ points: n }), 1, 100) : `+${c.thanks.points}`}
        </Line>
        <Line label="Given by staff, with a reason" note={editing ? 'The most staff can give at once' : undefined}>
          {editing ? box('Most staff can give', c.staffMax, (n) => ({ ...c, staffMax: n }), 1, 1000) : c.staffMax === 1 ? '+1' : `+1 to ${c.staffMax}`}
        </Line>
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-text-muted">
        {editing ? <>Ranks count points from the last {box('Days counted', c.windowDays, (n) => ({ ...c, windowDays: n }), 7, 730)} days.</> : `Ranks count points from the last ${c.windowDays} days.`}
      </div>
      {editing && (
        <div className="mt-4 flex gap-2">
          <Btn tone="gold" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Btn>
          <Btn onClick={() => setDraft(null)} disabled={busy}>Cancel</Btn>
        </div>
      )}
    </Card>
  );
}

function GivePoints({ roster, max, onDone }: { roster: { id: number; rsn: string }[]; max: number; onDone: () => void }) {
  const [seat, setSeat] = useState('');
  const [points, setPoints] = useState(Math.min(10, max));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (sign: 1 | -1) => {
    setBusy(true);
    setMsg(null);
    const r = await clanFetch(API, json('POST', { seatId: Number(seat), points: sign * points, reason })).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setMsg(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t work.');
      return;
    }
    setMsg(sign > 0 ? 'Given.' : 'Taken back.');
    setReason('');
    onDone();
  };
  const ready = !!seat && points > 0 && !!reason.trim() && !busy;
  return (
    <Card title="Give points">
      <p className="mb-2.5 text-[13px] text-text-muted">For help Anvil can’t see, like teaching a raid. The member sees the reason.</p>
      <div className="space-y-2">
        <div className="flex gap-2">
          <Select className="min-w-0 flex-1" value={seat} searchable placeholder="Who" ariaLabel="Member" options={roster.map((r) => ({ value: String(r.id), label: r.rsn }))} onChange={setSeat} />
          <NumberInput className="w-20" min={1} max={max} value={points} onChange={(v) => setPoints(Math.min(max, Math.max(1, Math.round(v || 1))))} aria-label="Points" />
        </div>
        <Input className="w-full" value={reason} maxLength={300} placeholder="Why, e.g. ran the learner raid" onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
        <div className="flex flex-wrap items-center gap-2">
          <Btn tone="gold" disabled={!ready} onClick={() => void send(1)}>Give points</Btn>
          <Btn disabled={!ready} onClick={() => void send(-1)}>Take back</Btn>
          {msg && <span role="status" className="text-[13px] text-text-muted">{msg}</span>}
        </div>
      </div>
    </Card>
  );
}

function SplitsCard({ config, canEdit, onSave, splits, onDone }: { config: PointsConfig; canEdit: boolean; onSave: (c: PointsConfig) => Promise<boolean>; splits: StaffSplit[]; onDone: () => void }) {
  const [min, setMin] = useState(config.splits.minValue);
  const on = config.splits.on;
  const set = (p: Partial<PointsConfig['splits']>) => onSave({ ...config, splits: { ...config.splits, ...p } });
  const waiting = splits.filter((s) => s.staffCheck === 'waiting').length;
  return (
    <Card title={on ? 'Drop splits are tracked' : 'Drop splits aren’t tracked'} side={<Switch checked={on} onChange={(v) => void set({ on: v })} disabled={!canEdit}><span className="sr-only">Track drop splits</span></Switch>}>
      <p className="text-sm text-text-muted">
        Separate from points. When a member gets a drop worth {gpText(config.splits.minValue)} or more, Anvil asks who they shared it with. It counts once those people confirm, and a rank can ask for it.
      </p>
      {on && (
        <>
          {waiting > 0 && <p className="mt-2 text-[13px] text-gold">{waiting} {waiting === 1 ? 'split has' : 'splits have'} no screenshot and {waiting === 1 ? 'needs' : 'need'} you to check.</p>}
          <div className="mt-3"><Splits splits={splits} canRemove={canEdit} onDone={onDone} /></div>
          {canEdit && (
            <div className="mt-2">
              <Fold title="Change the smallest drop">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  Ask about drops worth
                  <NumberInput className="w-36" min={0} step={100_000} value={min} onChange={(v) => setMin(Math.max(0, Math.round(v || 0)))} aria-label="Smallest drop to ask about" />
                  gp ({gpText(min)}) or more
                  <Btn tone="gold" disabled={min === config.splits.minValue} onClick={() => void set({ minValue: min })}>Save</Btn>
                </div>
                <p className="mt-1.5 text-[12.5px] text-text-muted">Members add any other drop themselves with /split in Discord.</p>
              </Fold>
            </div>
          )}
        </>
      )}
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
    <div>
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
    </div>
  );
}
