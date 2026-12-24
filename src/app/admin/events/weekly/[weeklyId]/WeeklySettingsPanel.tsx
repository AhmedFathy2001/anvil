'use client';

import { useUnsavedChanges, UnsavedIndicator } from '@/components/UnsavedChanges';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import Select from '@/components/Select';
import DateRangeField from '@/components/DateRangeField';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import { useDialog } from '@/components/Confirm';
import { weeklyStatus } from '@/lib/weeklyStage';
import { useEndCompetition } from './useEndCompetition';
import { CountsOnChoice, PrizeCurrencyChoice } from '@/components/weekly/CompetitionGameFields';
import { countsHardcore, countsOnLabel, parsePrizeCurrency, prizeCurrencyFor, type PrizeCurrency } from '@/lib/competitionGame';

/**
 * Renaming, re-dating and deleting a competition — from the competition.
 *
 * These three were the last things keeping the old /admin/weekly page alive. They lived in a modal
 * on a list, which is where you edit something you have not opened; every other fact about a
 * competition — its roster, its baselines, its prizes, its standings — is on the workspace, so
 * changing its dates meant leaving the thing you were looking at, finding it again in a second
 * list, and editing it there.
 *
 * A board keeps this on a Settings tab. So does this now.
 */
export default function WeeklySettingsPanel({
  comp,
  canDelete,
}: {
  comp: { id: number; title: string; startDate: string; endDate: string; status: string };
  /** Deleting takes the standings with it, so it is an admin's call rather than a moderator's. */
  canDelete: boolean;
}) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const stop = useEndCompetition(comp);
  const at = weeklyStatus(comp);
  const [title, setTitle] = useState(comp.title);
  const [startDate, setStartDate] = useState(comp.startDate);
  const [endDate, setEndDate] = useState(comp.endDate);
  const [status, setStatus] = useState(comp.status);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const dirty =
    title !== comp.title ||
    startDate !== comp.startDate ||
    endDate !== comp.endDate ||
    status !== comp.status;

  useUnsavedChanges(dirty);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await clanFetch(`/api/admin/weekly/${comp.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, startDate, endDate, status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setMessage({ type: 'error', text: data.error || 'Could not save that.' });
        return;
      }
      setMessage({ type: 'success', text: 'Saved.' });
      router.refresh();
    } catch {
      setMessage({ type: 'error', text: 'Could not save that.' });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete “${comp.title}”?`,
      body: 'Its participants, baselines and standings go with it. There is no undo.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    setDeleting(true);
    try {
      const res = await clanFetch(`/api/admin/weekly/${comp.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || `Delete failed (HTTP ${res.status}).`, 'error');
        setDeleting(false);
        return;
      }
      router.push(clanUrl('/admin/events'));
      router.refresh();
    } catch {
      notify('Could not delete that.', 'error');
      setDeleting(false);
    }
  }

  return (
    <section id="weekly-details" className="scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Name, dates and status
      </h2>

      <div className="space-y-4">
        <div>
          <label htmlFor="weekly-title" className="mb-1.5 block text-sm font-medium text-foreground/70">
            Title
          </label>
          <Input
            id="weekly-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2"
          />
        </div>

        <DateRangeField
          startIso={startDate}
          endIso={endDate}
          onChange={({ startIso, endIso }) => {
            setStartDate(startIso);
            setEndDate(endIso);
          }}
          required
        />

        <div>
          <label className="mb-1.5 block text-sm font-medium text-foreground/70">Status</label>
          <Select
            value={status}
            onChange={setStatus}
            ariaLabel="Competition status"
            options={[
              { value: 'upcoming', label: 'Upcoming' },
              { value: 'active', label: 'Active' },
              // One that never started has no results to file: it is called off, below.
              ...(at === 'upcoming' ? [] : [{ value: 'completed', label: 'Completed' }]),
            ]}
            className="w-56"
          />
          {/* The lifecycle cron writes this on its own; setting it by hand is the repair for a
              competition that got stuck, not the normal way one moves along. */}
          <p className="mt-1.5 text-xs text-text-muted">
            This moves along by itself. Set it by hand only if it is stuck.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={saving || !dirty}
            className="rounded-lg bg-gold px-4 py-1.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <UnsavedIndicator dirty={dirty && !saving} />
          {message && !dirty && (
            <span className={`text-xs ${message.type === 'success' ? 'text-accent-green-light' : 'text-red-400'}`}>
              {message.text}
            </span>
          )}
        </div>
      </div>

      {at !== 'completed' && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-card-border pt-4">
          <button
            type="button"
            onClick={at === 'upcoming' ? stop.callOff : stop.endNow}
            disabled={stop.busy}
            className="min-h-11 rounded-lg border border-accent-red/40 px-3 text-sm text-red-400 transition-colors hover:bg-accent-red/10 disabled:opacity-50"
          >
            {at === 'upcoming' ? 'Call it off' : 'End it now'}
          </button>
          <p className="min-w-0 flex-1 basis-60 text-xs text-text-muted">
            {at === 'upcoming'
              ? 'It hasn’t started: this removes it and gives any held prize gp back to the coffer.'
              : 'Gains stop counting, the results are posted and any prizes are settled.'}
          </p>
        </div>
      )}

      {canDelete && at !== 'upcoming' && (
        <div className="mt-5 border-t border-card-border pt-4">
          <button
            type="button"
            onClick={remove}
            disabled={deleting}
            className="rounded-lg border border-accent-red/40 px-3 py-1.5 text-sm text-red-400 transition-colors hover:bg-accent-red/10 disabled:opacity-50"
          >
            {deleting ? 'Deleting…' : 'Delete competition'}
          </button>
          <p className="mt-2 text-xs text-text-muted">
            Wipes its participants, baselines and standings. A finished competition you want the
            numbers from is better left alone.
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * Which game a competition counts, and what its prizes are paid in (lib/competitionGame).
 *
 * Its own card with its own save: the game is only changeable before the start (scores are read
 * from the tables it names, so a change mid-race would compare one save's start with another's
 * finish), and the currency is a treasurer's call. Mixing either into the name-and-dates save would
 * make a moderator's rename fail over money it never touched.
 */
export function WeeklyGamePanel({
  competitionId,
  type,
  countsOn: storedCounts,
  prizeCurrency: storedCurrencyRaw,
  beforeStart,
  pots,
  canSetCurrency,
  settled,
}: {
  competitionId: number;
  type: string;
  countsOn: string;
  prizeCurrency: string;
  /** The start is still ahead (or unset): the only time the game may change. */
  beforeStart: boolean;
  /** The clan keeps a Hardcore Worlds coffer, with what each pot has free. Null = it doesn't. */
  pots: { mainAvailable: number; hcwAvailable: number } | null;
  /** Treasurer or admin: the API refuses anyone else a currency change. */
  canSetCurrency: boolean;
  /** Prizes already settled: the currency is history from then on. */
  settled: boolean;
}) {
  const router = useRouter();
  const storedCurrency = parsePrizeCurrency(storedCurrencyRaw);
  const [saved, setSaved] = useState({ countsOn: storedCounts, currency: storedCurrency });
  const [countsOn, setCountsOn] = useState(storedCounts);
  const [currencyPick, setCurrencyPick] = useState<PrizeCurrency | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // What the server would store: a game that no longer counts Hardcore Worlds pays main gp, the same
  // rule the API applies, so the screen says it before the save does.
  const currency = prizeCurrencyFor(currencyPick ?? saved.currency, countsOn, pots !== null);
  const dirty = countsOn !== saved.countsOn || currency !== saved.currency;
  useUnsavedChanges(dirty);
  const showCurrency = pots !== null && countsHardcore(countsOn);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await clanFetch(`/api/admin/weekly/${competitionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // Only what changed: an unchanged game is never re-checked against the start.
        body: JSON.stringify({
          ...(countsOn !== saved.countsOn ? { countsOn } : {}),
          ...(currency !== saved.currency ? { prizeCurrency: currency } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'error', text: data.error || 'Could not save that.' });
        return;
      }
      const next = { countsOn: typeof data.countsOn === 'string' ? data.countsOn : countsOn, currency: parsePrizeCurrency(data.prizeCurrency ?? currency) };
      setSaved(next);
      setCountsOn(next.countsOn);
      setCurrencyPick(null);
      setMessage({ type: 'success', text: 'Saved.' });
      router.refresh();
    } catch {
      setMessage({ type: 'error', text: 'Could not save that.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="weekly-game" className="scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-5">
      <h2 className="mb-4 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Which game counts
      </h2>

      <div className="space-y-4">
        <div>
          <CountsOnChoice value={countsOn} onChange={setCountsOn} type={type} disabled={!beforeStart || saving} />
          {!beforeStart && (
            <p className="mt-1.5 text-xs text-text-muted">
              It has started, so this stays {countsOnLabel(saved.countsOn)}: the scores already count from those hiscores.
            </p>
          )}
        </div>

        {showCurrency && pots && (
          <div>
            <PrizeCurrencyChoice
              value={currency}
              onChange={setCurrencyPick}
              mainAvailable={pots.mainAvailable}
              hcwAvailable={pots.hcwAvailable}
              disabled={!canSetCurrency || settled || saving}
            />
            <p className="mt-1.5 text-xs text-text-muted">
              {settled
                ? 'The prizes are settled, so what they were paid in stays as it is.'
                : canSetCurrency
                  ? 'Any gp this ladder holds moves into the other pot when you save.'
                  : 'A treasurer or admin decides what the prizes are paid in.'}
            </p>
          </div>
        )}
        {/* Switching away from Hardcore Worlds takes HCW gp with it: say so before it happens. */}
        {!showCurrency && saved.currency === 'hcw' && (
          <p className="text-xs text-text-muted">The prizes move back to main game gp when you save.</p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={saving || !dirty}
            className="rounded-lg bg-gold px-4 py-1.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <UnsavedIndicator dirty={dirty && !saving} />
          {message && (message.type === 'error' || !dirty) && (
            <span className={`text-xs ${message.type === 'success' ? 'text-accent-green-light' : 'text-red-400'}`}>{message.text}</span>
          )}
        </div>
      </div>
    </section>
  );
}
