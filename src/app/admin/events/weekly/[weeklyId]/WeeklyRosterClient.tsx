'use client';

import type { GuestMode } from '@/lib/weeklyGuests';
import { useEffect, useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';
import { useRouter } from 'next/navigation';
import type { WeeklyStanding } from '@/lib/weeklyWorkspace';
import { weeklyGain, weeklyStatValue } from '@/lib/weeklyLabels';
import Input from '@/components/Input';
import { useHidden } from '@/lib/useHidden';
import { useDialog } from '@/components/Confirm';
import { doubleEntries, surplusSeats, type EntrantSeat } from '@/lib/weeklyEntrants';
import StartingStatsLine, { StartingStatsSummary, postStartingStatsRetry, unreadIds, useStartingStatsPoll } from '@/components/StartingStatsLine';
import type { StartingStatsStatus } from '@/lib/startingStatsRules';
import ShowMoreButton from '@/components/ShowMoreButton';

/**
 * The two roster surfaces of a weekly, which are the same table read two ways.
 *
 * 'participants' answers who's in — add someone by name, re-include a leaver, see who's scoring.
 * 'baselines' answers whether their numbers can be trusted — the starting line, the current value,
 * and the implausible-gain flags that mean the hiscores flushed a pre-competition grind.
 */
/** Entrants drawn before "Show more"; the name search still looks through all of them. */
const ROSTER_CHUNK = 50;

export default function WeeklyRosterClient({
  competitionId,
  type,
  standings,
  mode,
  includeGuests,
  selectedOnly = false,
  startingStats = {},
  partKeys = [],
}: {
  competitionId: number;
  type: string;
  standings: WeeklyStanding[];
  mode: 'participants' | 'baselines';
  /** The competition's guest setting (lib/weeklyGuests) — shown and changeable on the participants view. */
  includeGuests?: GuestMode;
  /** "Selected people" (Format page): only the names added here race; nothing is entered automatically. */
  selectedOnly?: boolean;
  /** Mid-competition additions: are their starting stats in yet (lib/startingStats)? By participant id. */
  startingStats?: Record<number, StartingStatsStatus>;
  /** A competition over several bosses or skills: its keys and their names, so a start is corrected one at a time. */
  partKeys?: { key: string; label: string }[];
}) {
  const router = useRouter();
  const startingStatsPoll = useStartingStatsPoll(
    Object.values(startingStats).some((s) => s.state === 'pending'),
    () => router.refresh(),
  );
  const retryOne = (participantId: number) =>
    postStartingStatsRetry(`/api/admin/weekly/${competitionId}/participants/${participantId}/starting-stats`);
  async function retryStartingStats(participantId: number) {
    await retryOne(participantId);
    router.refresh();
    startingStatsPoll.restart();
  }
  // Letting alts race is a fair choice: whoever made it can put the note away.
  const [doublesHidden, setDoublesHidden] = useHidden(`anvil:double-entries-hidden:${competitionId}`);
  const [busy, setBusy] = useState(false);
  const { confirm } = useDialog();
  const [message, setMessage] = useState('');
  // A pull reads everybody in the background (lib/startingStats pullWeeklyStatsSoon): keep the page
  // fresh until it should be done, so the numbers fill in without a reload.
  const [pullingUntil, setPullingUntil] = useState<number | null>(null);
  useEffect(() => {
    if (pullingUntil == null) return;
    const timer = setInterval(() => {
      if (Date.now() >= pullingUntil) {
        setPullingUntil(null);
        setMessage('');
        return;
      }
      if (document.visibilityState === 'visible') router.refresh();
    }, 5_000);
    return () => clearInterval(timer);
  }, [pullingUntil, router]);
  const [names, setNames] = useState('');
  const [editing, setEditing] = useState<{ id: number; rsn: string; value: string; parts?: Record<string, string> } | null>(null);
  const split = partKeys.length > 1;
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(ROSTER_CHUNK);

  // Who to show: everyone, members, members' alts (a guest whose person also has a member seat), or
  // the other guests — the ones "drop guests who aren't alts" would take out.
  const [who, setWho] = useState<'all' | 'members' | 'alts' | 'others'>('all');
  const whoOk = (s: WeeklyStanding) =>
    who === 'all' || (who === 'members' ? s.kind !== 'guest' : s.kind === 'guest' && (who === 'alts') === s.memberAlt);
  const visible = standings.filter((s) => whoOk(s) && (!search.trim() || s.rsn.toLowerCase().includes(search.trim().toLowerCase())));

  // ONE HUMAN, TWO CHARACTERS. The fanout walks seats — (account × clan) — so somebody whose main
  // is a member and whose alt was pinged in as a guest enters twice and races themselves. Nothing
  // said so anywhere, and with prizes coming out of the coffer it is the difference between one
  // person taking first and the same person taking first and third.
  const seats: EntrantSeat[] = standings.map((r) => ({
    participantId: r.participantId,
    rsn: r.rsn,
    playerId: r.playerId,
    kind: r.kind,
    left: r.left,
  }));
  const doubles = doubleEntries(seats);
  const surplus = surplusSeats(seats);
  // Which rows are the SECOND (or third) seat of somebody already in — the ones a "one entry each"
  // pass would drop. Kept as a set so the table can mark them without re-deriving per row.
  const surplusIds = new Set(surplus);
  const enteredGuests = standings.filter((r) => r.kind === 'guest' && !r.left);
  const otherGuests = enteredGuests.filter((r) => !r.memberAlt);
  const altGuests = enteredGuests.length - otherGuests.length;

  async function removeParticipants(ids: number[], said: string, opts: { dropGuests?: boolean | 'non-alts' } = {}) {
    if (ids.length === 0) return;
    await call(
      `/api/admin/weekly/${competitionId}/participants`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantIds: ids, dropGuests: opts.dropGuests ?? false }),
      },
      said,
    );
  }

  async function removeOne(row: WeeklyStanding) {
    const ok = await confirm({
      title: `Take ${row.rsn} out of this competition?`,
      body:
        row.gained > 0
          ? `They have ${weeklyGain(type, row.gained)} on the board and it goes with them. Adding them back later starts a fresh starting line, which is not the same as never having left.`
          : 'They come off the entry list. Adding them back later starts a fresh starting line.',
      confirmLabel: 'Take them out',
    });
    if (!ok) return;
    await removeParticipants([row.participantId], `${row.rsn} removed.`);
  }

  async function dropEveryGuest() {
    const ids = enteredGuests.map((g) => g.participantId);
    const scoring = enteredGuests.filter((g) => g.gained > 0).length;
    const ok = await confirm({
      title: `Take all ${ids.length} guest${ids.length === 1 ? '' : 's'} out?`,
      body:
        scoring > 0
          ? `${scoring} of them ${scoring === 1 ? 'has' : 'have'} already scored, and those standings go with them. Members are untouched, and guests stay out for the rest of this competition.`
          : 'Members are untouched. Guests stay out for the rest of this competition, including ones who join later.',
      confirmLabel: 'Take them out',
    });
    if (!ok) return;
    await removeParticipants(ids, `${ids.length} guest${ids.length === 1 ? '' : 's'} removed.`, { dropGuests: true });
  }

  async function dropNonAltGuests() {
    const ids = otherGuests.map((g) => g.participantId);
    const scoring = otherGuests.filter((g) => g.gained > 0).length;
    const ok = await confirm({
      title: `Take ${ids.length} guest${ids.length === 1 ? '' : 's'} who ${ids.length === 1 ? 'isn\u2019t' : 'aren\u2019t'} an alt out?`,
      body:
        `Guests whose owner also has a member account here stay in (${altGuests}). ` +
        (scoring > 0 ? `${scoring} of the ones leaving already scored, and that goes with them. ` : '') +
        'From now on only members\u2019 alts are entered as guests.',
      confirmLabel: 'Take them out',
    });
    if (!ok) return;
    await removeParticipants(ids, `${ids.length} guest${ids.length === 1 ? '' : 's'} removed — alts kept.`, { dropGuests: 'non-alts' });
  }

  async function keepOnePerPerson() {
    const ok = await confirm({
      title: `Leave one entry each for ${doubles.length} ${doubles.length === 1 ? 'person' : 'people'}?`,
      body:
        'Their member character is kept where they have one, otherwise the first by name — never whichever is winning. Dropping the losing character would quietly rewrite the standings.',
      confirmLabel: 'Leave one each',
    });
    if (!ok) return;
    await removeParticipants(surplus, `${surplus.length} extra ${surplus.length === 1 ? 'entry' : 'entries'} removed.`);
  }

  async function call(url: string, init: RequestInit, okMessage: string): Promise<boolean> {
    setBusy(true);
    setMessage('');
    try {
      const res = await clanFetch(url, init);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMessage(okMessage);
        router.refresh();
        return true;
      }
      setMessage(data.error || 'That did not work.');
      return false;
    } catch {
      setMessage('Network error.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // The comp's guest switch, reversible after creation. Off stops the roster sweep entering guests
  // (the ones already in stay until dropped); on enters them on the next tick.
  async function setIncludeGuests(mode: GuestMode) {
    await call(
      `/api/admin/weekly/${competitionId}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeGuests: mode }),
      },
      mode === 'all' ? 'Guests will be entered on the next sweep.' : mode === 'alts' ? 'Only members\u2019 alts will be entered as guests.' : 'Guests will no longer be entered.',
    );
  }
  const NEXT_GUEST_MODE: Record<GuestMode, GuestMode> = { all: 'alts', alts: 'off', off: 'all' };
  const GUEST_MODE_WORDS: Record<GuestMode, string> = { all: 'on', alts: 'alts only', off: 'off' };

  async function addNames() {
    const rsns = names
      .split(/[\n,]/)
      .map((n) => n.trim())
      .filter(Boolean);
    if (rsns.length === 0) return;
    const ok = await call(
      `/api/admin/weekly/${competitionId}/participants`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rsns }) },
      `Added ${rsns.length} name${rsns.length === 1 ? '' : 's'}.`,
    );
    // Keep the pasted list when the add fails, so it can be fixed and sent again.
    if (ok) setNames('');
  }

  async function toggleKeep(row: WeeklyStanding) {
    await call(
      `/api/admin/weekly/${competitionId}/participants`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: row.participantId, keepIfLeft: !row.keepIfLeft }),
      },
      row.keepIfLeft ? `${row.rsn} dropped from the standings.` : `${row.rsn} kept in the standings.`,
    );
  }

  async function saveBaseline() {
    if (!editing) return;
    // Several bosses or skills: one count each; the starting value is their sum.
    let partsBody: Record<string, number> | null = null;
    if (split) {
      const typed = editing.parts ?? {};
      const nums = partKeys.map((p) => [p.key, typed[p.key]?.trim() === '' || typed[p.key] == null ? NaN : Number(typed[p.key])] as const);
      if (nums.some(([, n]) => !Number.isFinite(n) || n < 0)) {
        setMessage(`Enter a count of 0 or more for each of: ${partKeys.map((p) => p.label).join(', ')}.`);
        return;
      }
      partsBody = Object.fromEntries(nums);
    }
    const value = Number(editing.value);
    if (!partsBody && (!Number.isFinite(value) || value < 0)) {
      setMessage('Baseline must be a non-negative number.');
      return;
    }
    const ok = await call(
      `/api/admin/weekly/${competitionId}/participants`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partsBody ? { participantId: editing.id, baselineParts: partsBody } : { participantId: editing.id, baselineValue: value }),
      },
      `${editing.rsn}'s starting line corrected.`,
    );
    if (ok) setEditing(null);
  }

  async function refresh(rebaseline: boolean) {
    if (rebaseline) {
    const ok = await confirm({
      title: 'Reset every baseline?',
      body:
        'Each participant is re-anchored to their stats right now (hiscores or plugin, whichever is higher), so every gain recorded so far is wiped and the competition effectively restarts.',
      confirmLabel: 'Reset baselines',
    });
    if (!ok) return;
    }
    setBusy(true);
    setMessage('');
    try {
      const res = await clanFetch(`/api/admin/weekly/${competitionId}/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rebaseline }),
      });
      const data = (await res.json().catch(() => ({}))) as { queued?: number; total?: number; error?: string };
      if (!res.ok) {
        setMessage(data.error || 'Couldn\u2019t start the pull. Try again.');
        return;
      }
      const queued = data.queued ?? 0;
      if ((data.total ?? 0) === 0) {
        setMessage('Nothing to read: this competition doesn\u2019t track a hiscores stat.');
        return;
      }
      if (queued === 0) {
        setMessage('A pull is already running. This page updates as the stats come in.');
      } else {
        setMessage(`Reading ${queued} ${queued === 1 ? 'player' : 'players'} in the background. This page updates as the stats come in.`);
      }
      // Forge or the direct reads take about a second a name; give it that, within five minutes.
      setPullingUntil(Date.now() + Math.min(5 * 60_000, Math.max(30_000, queued * 1_500)));
      router.refresh();
    } catch {
      setMessage('Network error.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {mode === 'participants' ? (
        <section className="border border-card-border rounded-xl bg-card-bg p-5">
          <h2 className="text-lg font-bold flex items-center gap-2 mb-1">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Add someone
          </h2>
          <p className="text-sm text-text-muted mb-3">
            {selectedOnly
              ? 'This competition is for selected people: only the names you add here race. Nobody is entered automatically.'
              : 'Everyone on the roster is entered automatically. Add a name here for someone the sweep missed — a guest, or an account that isn\u2019t on the roster yet.'}
          </p>
          <div className="flex flex-wrap gap-2 items-start">
            <textarea
              value={names}
              onChange={(e) => setNames(e.target.value)}
              rows={2}
              placeholder="One RSN per line"
              className="flex-1 min-w-[220px] bg-brown-dark border border-card-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-gold"
            />
            <button
              type="button"
              onClick={addNames}
              disabled={busy || !names.trim()}
              className="px-3 py-2 text-sm font-semibold rounded-lg bg-gold hover:bg-gold-light text-brown-dark transition-colors disabled:opacity-50"
            >
              Add
            </button>
          </div>
          {message && names.trim() && <p className="text-xs text-red-400 mt-2">{message}</p>}
        </section>
      ) : (
        <section className="border border-card-border rounded-xl bg-card-bg p-5">
          <h2 className="text-lg font-bold flex items-center gap-2 mb-1">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Starting lines
          </h2>
          <p className="text-sm text-text-muted mb-3">
            A gain is the difference between someone&apos;s stat now and their stat when the competition started. If the
            hiscores flushed a pre-competition grind on logout, the baseline is too low and the gain is wrong — correct
            it here and the leaderboard follows.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => refresh(false)}
              disabled={busy}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors disabled:opacity-50"
            >
              Pull current stats
            </button>
            <button
              type="button"
              onClick={() => refresh(true)}
              disabled={busy}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-500/30 text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors disabled:opacity-50"
            >
              Reset every baseline
            </button>
          </div>
        </section>
      )}

      {/* THE THING THE FANOUT CANNOT SEE. Enrollment walks seats, so one person with two characters
          is two entrants. Stated here rather than fixed silently: whether an alt should race is a
          decision about what this competition MEANS, and it belongs to whoever runs the clan. */}
      {mode === 'participants' && doubles.length > 0 && doublesHidden && (
        <p className="text-xs text-text-muted">
          {doubles.length} {doubles.length === 1 ? 'person is' : 'people are'} entered more than once.{' '}
          <button type="button" onClick={() => setDoublesHidden(false)} className="font-semibold text-gold hover:text-gold-light">
            Show them
          </button>
        </p>
      )}
      {mode === 'participants' && doubles.length > 0 && !doublesHidden && (
        <section className="rounded-xl border border-amber-400/40 bg-amber-400/[0.08] p-5">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
            <span className="h-5 w-1 rounded-full bg-amber-400" />
            {doubles.length} {doubles.length === 1 ? 'person is' : 'people are'} entered more than once
          </h2>
          <p className="mb-3 text-sm text-amber-100/90">
            Every character counts by itself, so these people can take two places, and two prizes. Fine if
            your clan lets alts race.
          </p>
          <ul className="mb-3 space-y-1.5">
            {doubles.slice(0, 6).map((d) => (
              <li key={d.playerId} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                {d.seats.map((seat, i) => (
                  <span key={seat.participantId} className="flex items-baseline gap-1.5">
                    {i > 0 && <span className="text-amber-200/50">+</span>}
                    <span className={i === 0 ? 'font-medium' : 'text-amber-100/80'}>{seat.rsn}</span>
                    <span className="text-[10px] uppercase tracking-wide text-amber-200/60">
                      {seat.kind ?? 'seat'}
                    </span>
                  </span>
                ))}
              </li>
            ))}
            {doubles.length > 6 && (
              <li className="text-xs text-amber-200/70">and {doubles.length - 6} more</li>
            )}
          </ul>
          <button
            type="button"
            onClick={keepOnePerPerson}
            disabled={busy}
            className="rounded-lg border border-amber-400/50 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-400/15 disabled:opacity-50"
          >
            Leave one entry each
          </button>
          <button
            type="button"
            onClick={() => setDoublesHidden(true)}
            className="ml-2 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-100/80 transition-colors hover:text-amber-100"
          >
            Alts are fine, hide this
          </button>
        </section>
      )}

      <section className="border border-card-border rounded-xl bg-card-bg overflow-hidden">
        <div className="flex items-center justify-between gap-3 p-4 border-b border-card-border flex-wrap">
          <h2 className="flex flex-wrap items-baseline gap-2 text-sm font-bold">
            <span>
              {standings.length} {standings.length === 1 ? 'entry' : 'entries'}
            </span>
            {enteredGuests.length > 0 && (
              <span className="text-[11px] font-normal text-text-muted">
                {enteredGuests.length} guest{enteredGuests.length === 1 ? '' : 's'}
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {mode === 'participants' && includeGuests !== undefined && !selectedOnly && (
              <button
                type="button"
                role="switch"
                aria-checked={includeGuests !== 'off'}
                onClick={() => setIncludeGuests(NEXT_GUEST_MODE[includeGuests])}
                disabled={busy}
                title={
                  includeGuests === 'all'
                    ? 'Every guest is entered automatically — click for members\u2019 alts only'
                    : includeGuests === 'alts'
                      ? 'Only guests who are a member\u2019s alt are entered — click to stop entering guests'
                      : 'Guests are left out — click to enter them'
                }
                className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50 ${
                  includeGuests !== 'off'
                    ? 'border-gold/40 text-gold hover:bg-gold/10'
                    : 'border-card-border text-text-muted hover:border-gold/40 hover:text-gold'
                }`}
              >
                Guests: {GUEST_MODE_WORDS[includeGuests]}
              </button>
            )}
            {/* Drop the guests already entered. Also switches guests off, or the next sweep would
                put every one of them straight back. */}
            {mode === 'participants' && enteredGuests.length > 0 && (
              <button
                type="button"
                onClick={dropEveryGuest}
                disabled={busy}
                className="whitespace-nowrap rounded-lg border border-card-border px-2.5 py-1.5 text-xs text-text-muted transition-colors hover:border-red-500/40 hover:text-red-400 disabled:opacity-50"
              >
                Drop all guests
              </button>
            )}
            {mode === 'participants' && otherGuests.length > 0 && altGuests > 0 && (
              <button
                type="button"
                onClick={dropNonAltGuests}
                disabled={busy}
                title="Keep guests whose owner also has a member account here; take the rest out"
                className="whitespace-nowrap rounded-lg border border-card-border px-2.5 py-1.5 text-xs text-text-muted transition-colors hover:border-red-500/40 hover:text-red-400 disabled:opacity-50"
              >
                Drop guests who aren&apos;t alts
              </button>
            )}
            {message && <span className="text-xs text-text-muted">{message}</span>}
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a name…"
              className="rounded-lg py-1.5 text-xs"
            />
          </div>
        </div>

        {mode === 'participants' && enteredGuests.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-4 pt-3">
            {([
              ['all', `Everyone (${standings.length})`],
              ['members', `Members (${standings.length - standings.filter((s) => s.kind === 'guest').length})`],
              ['alts', `Guests who are alts (${standings.filter((s) => s.kind === 'guest' && s.memberAlt).length})`],
              ['others', `Other guests (${standings.filter((s) => s.kind === 'guest' && !s.memberAlt).length})`],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setWho(k)}
                aria-pressed={who === k}
                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  who === k ? 'border-gold/50 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <StartingStatsSummary
          ids={unreadIds(standings.map((r) => r.participantId), startingStats, startingStatsPoll.lapsed)}
          onRetry={retryOne}
          onDone={() => {
            router.refresh();
            startingStatsPoll.restart();
          }}
          className="px-4 pb-2"
        />

        <div className="overflow-x-auto overflow-y-hidden">
          <table className={`${mode === 'baselines' ? 'stack-phone ' : ''}w-full text-sm`}>
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-text-muted/70">
                <th className="text-left font-medium px-4 py-2">Player</th>
                {mode === 'baselines' && <th className="text-right font-medium px-3 py-2">Started at</th>}
                {mode === 'baselines' && <th className="text-right font-medium px-3 py-2">Now</th>}
                <th className="text-right font-medium px-3 py-2">Gained</th>
                <th className="text-right font-medium px-3 py-2">{mode === 'baselines' ? 'Fix' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, limit).map((row) => (
                <tr key={row.participantId} className="border-t border-card-border/70 hover:bg-white/[0.02]">
                  <td className="px-4 py-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="truncate">{row.rsn}</span>
                      {row.kind === 'guest' && (
                        <span
                          title={row.memberAlt ? 'Their owner also has a member account in this clan' : undefined}
                          className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 whitespace-nowrap"
                        >
                          {row.memberAlt ? 'guest · alt' : 'guest'}
                        </span>
                      )}
                      {surplusIds.has(row.participantId) && (
                        <span
                          title="Another character of the same person is already entered"
                          className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-200 whitespace-nowrap"
                        >
                          2nd entry
                        </span>
                      )}
                      {row.flagged && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/15 text-amber-300 whitespace-nowrap">
                          flagged
                        </span>
                      )}
                      {row.left && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                            row.keepIfLeft ? 'bg-white/[0.06] text-text-muted' : 'bg-red-500/15 text-red-400'
                          }`}
                        >
                          {row.keepIfLeft ? 'left · kept' : 'left the clan'}
                        </span>
                      )}
                    </span>
                    {row.flagged && row.flagReason && (
                      <span className="block text-[11px] text-amber-300/80 mt-0.5">{row.flagReason}</span>
                    )}
                    <StartingStatsLine
                      status={startingStats[row.participantId]}
                      lapsed={startingStatsPoll.lapsed}
                      onRetry={() => retryStartingStats(row.participantId)}
                      className="mt-0.5"
                    />
                  </td>

                  {mode === 'baselines' && (
                    <td data-label="Started at" className="stack-third px-3 py-2 text-right tabular-nums text-xs text-text-muted">
                      {editing?.id === row.participantId && split ? (
                        // One box per boss or skill; the start is their sum.
                        <span className="inline-flex flex-col items-end gap-1">
                          {partKeys.map((p, i) => (
                            <label key={p.key} className="inline-flex items-center gap-2">
                              <span className="text-[11px] text-text-muted">{p.label}</span>
                              <Input
                                value={editing.parts?.[p.key] ?? ''}
                                onChange={(e) => setEditing({ ...editing, parts: { ...(editing.parts ?? {}), [p.key]: e.target.value } })}
                                autoFocus={i === 0}
                                inputMode="numeric"
                                aria-label={`${row.rsn}: ${p.label} at the start`}
                                className="w-24 border-gold px-2 py-1 text-right text-xs"
                              />
                            </label>
                          ))}
                          <span className="text-[11px] text-text-dim">
                            Start: {partKeys.reduce((n, p) => n + (Number(editing.parts?.[p.key]) || 0), 0).toLocaleString()}
                          </span>
                        </span>
                      ) : editing?.id === row.participantId ? (
                        <Input
                          value={editing.value}
                          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          autoFocus
                          className="w-28 max-sm:w-full border-gold px-2 py-1 text-right text-xs"
                        />
                      ) : (
                        <>
                          {weeklyStatValue(type, row.baselineValue)}
                          {split && row.baselineParts && (
                            <span className="block text-[11px] text-text-dim">{partKeys.map((p) => `${p.label} ${(row.baselineParts?.[p.key] ?? 0).toLocaleString()}`).join(' · ')}</span>
                          )}
                        </>
                      )}
                    </td>
                  )}
                  {mode === 'baselines' && (
                    <td data-label="Now" className="stack-third px-3 py-2 text-right tabular-nums text-xs text-text-muted">
                      {weeklyStatValue(type, row.currentValue)}
                      {split && row.currentParts && (
                        <span className="block text-[11px] text-text-dim">{partKeys.map((p) => `${p.label} ${(row.currentParts?.[p.key] ?? 0).toLocaleString()}`).join(' · ')}</span>
                      )}
                    </td>
                  )}

                  <td data-label={mode === 'baselines' ? 'Gained' : undefined} className="stack-third px-3 py-2 text-right tabular-nums text-xs">
                    {row.gained > 0 ? weeklyGain(type, row.gained) : <span className="text-text-muted/60">—</span>}
                  </td>

                  <td className="stack-actions px-3 py-2 text-right whitespace-nowrap">
                    {mode === 'baselines' ? (
                      editing?.id === row.participantId ? (
                        <span className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={saveBaseline}
                            disabled={busy}
                            className="px-2 py-1 text-xs rounded-md border border-gold/40 text-gold hover:bg-gold/10 disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="px-2 py-1 text-xs rounded-md border border-card-border text-text-muted"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              id: row.participantId,
                              rsn: row.rsn,
                              value: String(row.baselineValue ?? row.currentValue ?? 0),
                              // The stored start of each, else where they stand now, else left for staff to fill.
                              parts: Object.fromEntries(partKeys.map((p) => [p.key, String(row.baselineParts?.[p.key] ?? row.currentParts?.[p.key] ?? '')])),
                            })
                          }
                          className="px-2 py-1 text-xs rounded-md border border-card-border hover:border-gold/50 hover:text-gold transition-colors"
                        >
                          Edit
                        </button>
                      )
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        {row.left ? (
                          <button
                            type="button"
                            onClick={() => toggleKeep(row)}
                            disabled={busy}
                            title="They left the clan mid-competition — does their score still count?"
                            className="px-2 py-1 text-xs rounded-md border border-card-border hover:border-gold/50 hover:text-gold transition-colors disabled:opacity-50"
                          >
                            {row.keepIfLeft ? 'Drop' : 'Keep in'}
                          </button>
                        ) : (
                          <span className="text-xs text-text-muted/60">
                            {row.gained > 0 ? 'scoring' : 'no gain yet'}
                          </span>
                        )}
                        {/* Removal, which had no control at all: the fanout could add everybody and
                            the add box could add anybody, and nothing could take one entrant out. */}
                        <button
                          type="button"
                          onClick={() => removeOne(row)}
                          disabled={busy}
                          aria-label={`Remove ${row.rsn} from this competition`}
                          title="Take them out of this competition"
                          className="px-2 py-1 text-xs rounded-md border border-card-border text-text-muted/70 transition-colors hover:border-red-500/40 hover:text-red-400 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ShowMoreButton total={visible.length} shown={limit} chunk={ROSTER_CHUNK} onMore={() => setLimit((n) => n + ROSTER_CHUNK)} className="rounded-none border-x-0 border-b-0" />
      </section>
    </div>
  );
}
