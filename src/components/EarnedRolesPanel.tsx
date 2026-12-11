'use client';

import { useEffect, useMemo, useState } from 'react';

import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABEL, MAX_EVENT_ROLES, type EarnedRolesConfig, type EventWinnerRole } from '@/lib/earnedRoles';

interface View {
  config: EarnedRolesConfig;
  syncOn: boolean;
  roles: { id: string; name: string; color: number }[];
  events: { id: number; name: string; endDate: string | null }[];
}

const API = '/api/admin/discord/earned-roles';
const hex = (n: number) => (n ? `#${n.toString(16).padStart(6, '0')}` : undefined);
const WEEKS: SelectOption[] = [2, 4, 8, 12, 26, 52].map((n) => ({ value: String(n), label: `${n} weeks` }));
const DAYS: SelectOption[] = [1, 3, 7, 14, 30, 60, 90].map((n) => ({ value: String(n), label: `${n} days` }));

/**
 * Earned roles: Discord roles Anvil gives by itself, for things members can't pick (account type, a
 * confirmed character, supporting Anvil, a weekly streak, a recent event win). They're handed out and
 * taken back by role sync, on its usual runs.
 */
export default function EarnedRolesPanel() {
  const [view, setView] = useState<View | null>(null);
  const [cfg, setCfg] = useState<EarnedRolesConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await clanFetch(API);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error ?? 'Could not load earned roles.');
      setView(data);
      setCfg(data.config);
    })();
  }, []);

  const roleOptions: SelectOption[] = useMemo(
    () => [{ value: '', label: 'No role' }, ...(view?.roles ?? []).map((r) => ({ value: r.id, label: `@${r.name}`, dot: hex(r.color) }))],
    [view?.roles],
  );

  async function save() {
    if (!cfg) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await clanFetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: cfg }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'That did not save.');
      setView(data);
      setCfg(data.config);
      setNote('Saved. Members get these on the next role sync.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !view) return <p className="text-sm text-accent-red">{error}</p>;
  if (!view || !cfg) return <p className="text-sm text-text-muted">Loading…</p>;

  const dirty = JSON.stringify(cfg) !== JSON.stringify(view.config);
  const eventName = (id: number) => view.events.find((e) => e.id === id)?.name ?? `Event #${id}`;
  const eventOptions: SelectOption[] = [
    { value: '', label: '+ Add an event…' },
    ...view.events.filter((e) => !cfg.eventRoles.some((r) => r.eventId === e.id)).map((e) => ({ value: String(e.id), label: e.name })),
  ];
  const setEventRole = (eventId: number, p: Partial<EventWinnerRole>) =>
    setCfg({ ...cfg, eventRoles: cfg.eventRoles.map((r) => (r.eventId === eventId ? { ...r, ...p } : r)) });
  const removeEventRole = (eventId: number) => setCfg({ ...cfg, eventRoles: cfg.eventRoles.filter((r) => r.eventId !== eventId) });
  const pick = (value: string | null | undefined, onChange: (v: string | null) => void, label: string) => (
    <Select className="w-56" value={value ?? ''} options={roleOptions} onChange={(v) => onChange(v || null)} ariaLabel={label} searchable disabled={busy} />
  );
  const row = (label: string, hint: string, control: React.ReactNode) => (
    <li key={label} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-card-border-soft py-2.5 last:border-0">
      <div className="min-w-[220px] flex-1">
        <p className="text-sm">{label}</p>
        {hint && <p className="text-[12px] text-text-muted">{hint}</p>}
      </div>
      {control}
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      {!view.syncOn && (
        <p className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm">
          Turn on role sync above first. Earned roles are given and taken back on its runs.
        </p>
      )}
      <div>
        <p className="mb-1 text-sm font-semibold">Account type</p>
        <p className="mb-2 text-[12px] text-text-muted">From the plugin. Someone with characters of two types gets both roles. A hardcore that dies moves to the ironman role by itself.</p>
        <ul>
          {ACCOUNT_TYPES.map((t) =>
            row(ACCOUNT_TYPE_LABEL[t], '', pick(cfg.accountType[t], (v) => setCfg({ ...cfg, accountType: { ...cfg.accountType, [t]: v ?? undefined } }), ACCOUNT_TYPE_LABEL[t])),
          )}
        </ul>
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold">Anvil</p>
        <ul>
          {row('Verified', 'At least one character confirmed on your roster', pick(cfg.verified, (v) => setCfg({ ...cfg, verified: v }), 'Verified'))}
          {row('Anvil supporter', 'Supporter, Champion or Patron right now', pick(cfg.supporter, (v) => setCfg({ ...cfg, supporter: v }), 'Supporter'))}
          {row(
            'Weekly streak',
            'Played every week, without a gap',
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-text-muted">at least</span>
              <Select className="w-32" value={String(cfg.streak.weeks)} options={WEEKS} onChange={(v) => setCfg({ ...cfg, streak: { ...cfg.streak, weeks: Number(v) } })} ariaLabel="Streak length" disabled={busy} />
              {pick(cfg.streak.roleId, (v) => setCfg({ ...cfg, streak: { ...cfg.streak, roleId: v } }), 'Streak role')}
            </div>,
          )}
          {row(
            'Event winner',
            'On the winning team of one of your events',
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-text-muted">for</span>
              <Select className="w-32" value={String(cfg.eventWinner.days)} options={DAYS} onChange={(v) => setCfg({ ...cfg, eventWinner: { ...cfg.eventWinner, days: Number(v) } })} ariaLabel="How long the winner keeps it" disabled={busy} />
              {pick(cfg.eventWinner.roleId, (v) => setCfg({ ...cfg, eventWinner: { ...cfg.eventWinner, roleId: v } }), 'Winner role')}
            </div>,
          )}
        </ul>
      </div>
      <div>
        <p className="mb-1 text-sm font-semibold">One event’s winners</p>
        <p className="mb-2 text-[12px] text-text-muted">Give a single event its own winner role. Its winning team gets it as soon as the event ends, and it comes off by itself when the time runs out.</p>
        {cfg.eventRoles.length > 0 && (
          <ul className="mb-2 flex flex-col gap-2">
            {cfg.eventRoles.map((e) => (
              <li key={e.eventId} className="flex flex-wrap items-center gap-2 rounded-lg border border-card-border bg-brown-dark p-2.5">
                <span className="min-w-[160px] flex-1 text-sm">{eventName(e.eventId)}</span>
                {pick(e.roleId, (v) => (v ? setEventRole(e.eventId, { roleId: v }) : removeEventRole(e.eventId)), 'Winner role')}
                <span className="text-[12px] text-text-muted">for</span>
                <Select className="w-32" value={String(e.days)} options={DAYS} onChange={(v) => setEventRole(e.eventId, { days: Number(v) })} ariaLabel="How long the winners keep it" disabled={busy} />
                <button type="button" aria-label="Remove" disabled={busy} onClick={() => removeEventRole(e.eventId)} className="h-9 w-9 rounded-md border border-card-border text-text-muted hover:text-accent-red">
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {cfg.eventRoles.length < MAX_EVENT_ROLES && eventOptions.length > 1 && (
          <Select
            className="w-72"
            value=""
            options={eventOptions}
            onChange={(v) => v && setCfg({ ...cfg, eventRoles: [...cfg.eventRoles, { eventId: Number(v), roleId: '', days: 7 }] })}
            ariaLabel="Add an event"
            searchable
            disabled={busy}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
          Save
        </button>
        <span className="text-[12px] text-text-muted">Roles already given another way (ranks, teams, a role panel) aren’t listed.</span>
      </div>
      {note && <p className="text-sm text-gold-light">{note}</p>}
      {error && <p className="text-sm text-accent-red">{error}</p>}
    </div>
  );
}
