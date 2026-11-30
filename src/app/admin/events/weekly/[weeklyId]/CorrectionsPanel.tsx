'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import LocalTime from '@/components/LocalTime';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { CorrectionsPanelData } from '@/lib/weeklyCorrections';

/**
 * Staff: one place to correct an entrant, whatever the competition. A Boss Rush: take a death or a
 * raid kill out, move the kill count or the deaths with no screenshot. A skill or boss week: move the
 * gain. An item hunt: its drops, rejected the way the hunt's own list does. Every change needs a
 * reason, goes in the audit log, and can be undone; the board says the entrant was adjusted by staff.
 */
export default function CorrectionsPanel({
  competitionId,
  data,
  huntDrops = [],
}: {
  competitionId: number;
  data: CorrectionsPanelData;
  /** Item hunt: each entrant's counted drops (rejecting reuses the hunt's own action). */
  huntDrops?: { id: number; rsn: string; itemName: string; occurredAt: string }[];
}) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [who, setWho] = useState<string>(data.entrants[0] ? String(data.entrants[0].id) : '');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState(0);
  const [what, setWhat] = useState<'gain' | 'kc' | 'deaths'>(data.kind === 'rush' ? 'kc' : 'gain');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const entrant = useMemo(() => data.entrants.find((e) => String(e.id) === who) ?? null, [data.entrants, who]);
  const drops = huntDrops.filter((d) => entrant && d.rsn === entrant.rsn);

  async function post(url: string, body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setMessage('');
    try {
      const res = await clanFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(out.error || 'That did not work.');
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setMessage('That did not work. Check your connection and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  const correct = (body: Record<string, unknown>) => post(`/api/admin/weekly/${competitionId}/corrections`, { action: 'add', participantId: entrant?.id, reason, ...body });

  function needReason(): boolean {
    if (reason.trim()) return true;
    setMessage('Say why first: the reason goes in the audit log.');
    return false;
  }

  async function removeDeath(id: number, label: string) {
    if (!needReason()) return;
    const ok = await confirm({ title: `Take out ${entrant?.rsn}'s death (${label})?`, body: 'It stops costing points. You can undo it below.', confirmLabel: 'Take it out', tone: 'danger' });
    if (ok && (await correct({ kind: 'death_shot', ref: id }))) setReason('');
  }
  async function removeRaid(key: string, target: string) {
    if (!needReason()) return;
    const ok = await confirm({ title: `Take out ${entrant?.rsn}'s ${target} kill?`, body: 'The kill, its time and any Clan Synergy it earned stop counting. You can undo it below.', confirmLabel: 'Take it out', tone: 'danger' });
    if (ok && (await correct({ kind: 'raid_kill', ref: key }))) setReason('');
  }
  async function move() {
    if (!needReason()) return;
    if (!amount) {
      setMessage('Enter the amount to add, or below 0 to take off.');
      return;
    }
    if (await correct({ kind: what, delta: amount })) {
      setReason('');
      setAmount(0);
    }
  }
  async function undo(id: number, line: string) {
    const ok = await confirm({ title: `Undo "${line}"?`, body: 'The correction stops counting. It stays in the list, marked undone.', confirmLabel: 'Undo' });
    if (ok) await post(`/api/admin/weekly/${competitionId}/corrections`, { action: 'undo', correctionId: id });
  }
  async function rejectDrop(id: number, item: string) {
    const ok = await confirm({ title: `Reject ${entrant?.rsn}'s ${item}?`, body: 'It comes out of the standings and the hunt carries on. This is written to the audit log.', confirmLabel: 'Reject', tone: 'danger' });
    if (ok) await post(`/api/admin/weekly/${competitionId}/hunt`, { action: 'reject', dropId: id });
  }

  if (data.entrants.length === 0 || data.kind === 'none') return null;
  const moveOptions =
    data.kind === 'rush'
      ? [
          { value: 'kc', label: 'Kill count' },
          { value: 'deaths', label: 'Deaths with no screenshot' },
        ]
      : [{ value: 'gain', label: data.unit === 'XP' ? 'XP gained' : data.unit === 'kills' ? 'Kills gained' : 'Gained' }];

  return (
    <section id="corrections" className="mb-6 scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Corrections
      </h2>
      <p className="mb-3 text-xs text-text-muted">
        Fix one entrant&rsquo;s numbers. Every change needs a reason, goes in the audit log and can be undone. The board shows
        that staff adjusted them.
      </p>
      {data.paidOutWarning && <p className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">{data.paidOutWarning}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-text-muted">
          Entrant
          <Select
            value={who}
            onChange={setWho}
            searchable
            ariaLabel="Entrant"
            options={data.entrants.map((e) => ({ value: String(e.id), label: e.rsn }))}
          />
        </label>
        <label className="block text-xs text-text-muted">
          Reason
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Why, for the audit log" />
        </label>
      </div>

      {entrant && (
        <div className="mt-4 space-y-4">
          {data.kind !== 'hunt' && (
            <div>
              <p className="mb-1 text-sm font-semibold">Move a number</p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-48">
                  <Select value={what} onChange={(v) => setWhat(v as typeof what)} ariaLabel="What to move" options={moveOptions} />
                </div>
                <div className="w-36">
                  <NumberInput value={amount} onChange={setAmount} min={-1_000_000_000} max={1_000_000_000} step={1} />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={move}
                  className="h-10 rounded-lg bg-gold px-4 text-[13.5px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
                >
                  Apply
                </button>
              </div>
              <p className="mt-1 text-xs text-text-muted">Below 0 takes off.</p>
            </div>
          )}

          {data.kind === 'rush' && (
            <div>
              <p className="mb-1 text-sm font-semibold">Deaths</p>
              {entrant.deaths.length === 0 ? (
                <p className="text-xs text-text-muted">No deaths with a screenshot.</p>
              ) : (
                <ul className="space-y-1 text-xs text-text-muted">
                  {entrant.deaths.map((d) => (
                    <li key={d.id} className={d.removed ? 'line-through opacity-60' : ''}>
                      <LocalTime date={d.at} format="short" />
                      {d.cause && <>, {d.cause}</>}
                      {d.url && (
                        <>
                          , <a href={d.url} target="_blank" rel="noreferrer" className="underline hover:text-gold">screenshot</a>
                        </>
                      )}
                      {d.removed ? (
                        <>, taken out</>
                      ) : (
                        <button type="button" disabled={busy} onClick={() => removeDeath(d.id, d.cause ?? 'death')} className="ml-2 text-red-300 underline hover:text-red-200 disabled:opacity-50">
                          Take out
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {data.kind === 'rush' && entrant.raids.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">Raid kills</p>
              <ul className="space-y-1 text-xs text-text-muted">
                {entrant.raids.map((r) => (
                  <li key={r.key} className={r.removed ? 'line-through opacity-60' : ''}>
                    {r.target}, <LocalTime date={new Date(r.at).toISOString()} format="short" />
                    {r.removed ? (
                      <>, taken out</>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => removeRaid(r.key, r.target)} className="ml-2 text-red-300 underline hover:text-red-200 disabled:opacity-50">
                        Take out
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-text-muted">Other kills are counts, not single kills: move the kill count above.</p>
            </div>
          )}

          {data.kind === 'hunt' && (
            <div>
              <p className="mb-1 text-sm font-semibold">Drops</p>
              {drops.length === 0 ? (
                <p className="text-xs text-text-muted">No counted drops. Use &ldquo;Add a drop&rdquo; above to credit one by hand.</p>
              ) : (
                <ul className="space-y-1 text-xs text-text-muted">
                  {drops.map((d) => (
                    <li key={d.id}>
                      {d.itemName}, <LocalTime date={d.occurredAt} format="short" />
                      <button type="button" disabled={busy} onClick={() => rejectDrop(d.id, d.itemName)} className="ml-2 text-red-300 underline hover:text-red-200 disabled:opacity-50">
                        Reject
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {data.kind !== 'hunt' && entrant.corrections.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">Corrections made</p>
              <ul className="space-y-1 text-xs text-text-muted">
                {entrant.corrections.map((c) => (
                  <li key={c.id} className={c.undoneAt ? 'opacity-60' : ''}>
                    <span className={c.undoneAt ? 'line-through' : 'text-foreground'}>{c.line}</span>: {c.reason}
                    {c.by && <>, by {c.by}</>}, <LocalTime date={c.at} format="short" />
                    {c.undoneAt ? (
                      <>, undone</>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => undo(c.id, c.line)} className="ml-2 underline hover:text-gold disabled:opacity-50">
                        Undo
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {message && <p className="mt-3 text-sm text-red-300">{message}</p>}
    </section>
  );
}
