'use client';

import { useEffect, useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import { useDialog } from '@/components/Confirm';
import DateTimePicker from '@/components/DateTimePicker';
import LocalTime from '@/components/LocalTime';
import Select from '@/components/Select';
import { useModalA11y } from '@/hooks/useModalA11y';
import { clanFetch } from '@/lib/clanFetch';
import { clearQuestion, idsForPick, kindChangeQuestion, type ClearableCredit, type KeepPick } from '@/lib/tileCreditClearRules';

interface Listing {
  credits: ClearableCredit[];
  teams: { id: number; name: string; color: string | null }[];
  completions: { teamId: number; tileId: number }[];
  recounts: boolean;
}

export interface ClearResultLine {
  removed: number;
  kept: number;
  completionsRemoved: number;
}

const PAGE = 50;

/**
 * "Clear credits" on a tile (lib/tileCreditClear): every credit on it, for all teams or one, or all
 * but the ones ticked to keep. Lists the credits a page at a time (a tile can hold hundreds), with
 * quick picks for what to keep, then asks once, saying exactly what goes.
 *
 * `guard`: opened by the tile editor because a save changes what the tile tracks while it holds
 * credits. It first asks "Keep them, or clear them?": Keep saves as is, Clear opens the list, and the
 * tile is saved (`beforeClear`) before the credits go, so the recount reads the tile as it now is.
 */
export default function ClearTileCredits({
  eventId,
  tile,
  guard = null,
  extraBody,
  onClose,
  onDone,
}: {
  eventId: number;
  tile: { id: number; label: string };
  guard?: { count: number; onKeep: () => void; beforeClear: () => Promise<boolean> } | null;
  /** Sent with the clear (platform staff's lock override). */
  extraBody?: Record<string, unknown>;
  onClose: () => void;
  onDone?: (r: ClearResultLine) => void;
}) {
  const { confirm, notify } = useDialog();
  const ref = useModalA11y<HTMLDivElement>({ onClose });
  const [step, setStep] = useState<'ask' | 'pick'>(guard ? 'ask' : 'pick');
  const [data, setData] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string>('all');
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const [page, setPage] = useState(0);
  const [after, setAfter] = useState('');
  const [player, setPlayer] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (step !== 'pick' || data) return;
    let live = true;
    void (async () => {
      const res = await clanFetch(`/api/events/${eventId}/tiles/${tile.id}/credits`);
      const body = await res.json().catch(() => ({}));
      if (!live) return;
      if (!res.ok) setLoadError(body.error || 'Could not load the credits.');
      else setData(body as Listing);
    })();
    return () => {
      live = false;
    };
  }, [step, data, eventId, tile.id]);

  const scoped = useMemo(() => {
    if (!data) return [];
    return teamId === 'all' ? data.credits : data.credits.filter((c) => String(c.teamId) === teamId);
  }, [data, teamId]);
  const keptInScope = useMemo(() => scoped.filter((c) => keep.has(c.id)), [scoped, keep]);
  const removeCount = scoped.length - keptInScope.length;
  const pages = Math.max(1, Math.ceil(scoped.length / PAGE));
  const shown = scoped.slice(page * PAGE, page * PAGE + PAGE);
  const teamName = (id: number) => data?.teams.find((t) => t.id === id)?.name ?? `Team ${id}`;
  const players = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of scoped) if (c.playerId != null) m.set(c.playerId, c.playerName ?? `Player ${c.playerId}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [scoped]);

  function addPick(pick: KeepPick) {
    const ids = idsForPick(scoped, pick);
    setKeep((k) => new Set([...k, ...ids]));
    if (ids.length === 0) notify('No credits match that.');
  }

  function toggle(id: number, on: boolean) {
    setKeep((k) => {
      const next = new Set(k);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function clear() {
    if (!data || removeCount === 0) return;
    // How many completions sit on the teams losing credits (said only when credits decide them).
    const losing = new Set(scoped.filter((c) => !keep.has(c.id)).map((c) => c.teamId));
    const completions = data.recounts ? data.completions.filter((d) => d.tileId === tile.id && losing.has(d.teamId)).length : null;
    const question = clearQuestion({
      tileLabel: tile.label,
      remove: removeCount,
      keep: keptInScope.length,
      teamName: teamId === 'all' ? null : teamName(Number(teamId)),
      completions,
    });
    const ok = await confirm({
      title: question,
      body: `This can't be undone.${guard ? ' The tile is saved first.' : ''} A copy of the removed credits is kept in the clan audit log.`,
      confirmLabel: keptInScope.length ? `Clear all except ${keptInScope.length} kept` : 'Clear credits',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (guard && !(await guard.beforeClear())) {
        notify('The tile did not save, so no credits were cleared.', 'error');
        return;
      }
      const res = await clanFetch(`/api/events/${eventId}/tiles/${tile.id}/credits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId: teamId === 'all' ? null : Number(teamId), keepIds: keptInScope.map((c) => c.id), ...(extraBody ?? {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(body.error || 'Could not clear the credits.', 'error');
        return;
      }
      const r = body as ClearResultLine;
      const parts = [`Removed ${r.removed.toLocaleString()} ${r.removed === 1 ? 'credit' : 'credits'}`];
      if (r.kept) parts.push(`kept ${r.kept.toLocaleString()}`);
      notify(`${parts.join(', ')}. ${r.completionsRemoved === 1 ? '1 completion' : `${r.completionsRemoved} completions`} removed.`);
      onDone?.(r);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const btn = 'min-h-9 rounded-lg border border-card-border px-3 text-xs text-text-muted transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-40';

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto sm:p-6">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-credits-title"
        tabIndex={-1}
        className="relative flex w-full max-w-3xl min-h-dvh sm:min-h-0 flex-col rounded-none sm:rounded-2xl border border-card-border bg-card-bg shadow-2xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-card-border px-4 sm:px-6 py-4">
          <div className="min-w-0">
            <p className="text-xs text-text-muted">Clear credits</p>
            <h2 id="clear-credits-title" className="break-words text-lg font-bold text-foreground">
              {tile.label}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-card-border text-lg text-text-muted hover:text-foreground">
            &times;
          </button>
        </div>

        {step === 'ask' && guard ? (
          <div className="px-4 sm:px-6 py-5 text-sm">
            <p className="text-foreground">{kindChangeQuestion(guard.count)}</p>
            <p className="mt-2 text-text-muted">
              They were counted for what the tile tracked before. Kept, they still count toward the tile as it is now. Cleared, they are removed and each team&apos;s completion is worked out again.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={onClose} className={btn}>
                Cancel
              </button>
              <button type="button" onClick={guard.onKeep} className="min-h-9 rounded-lg border border-gold/40 px-3 text-xs font-medium text-gold hover:bg-gold/10">
                Keep them and save
              </button>
              <button type="button" onClick={() => setStep('pick')} className="min-h-9 rounded-lg bg-accent-red/90 px-3 text-xs font-semibold text-white hover:bg-accent-red">
                Clear credits
              </button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col px-4 sm:px-6 py-4 text-sm">
            {loadError && <p className="rounded-lg border border-accent-red/40 bg-accent-red/10 px-3 py-2 text-red-200">{loadError}</p>}
            {!data && !loadError && <p className="text-text-muted">Loading the credits…</p>}
            {data && data.credits.length === 0 && <p className="text-text-muted">This tile has no credits.</p>}
            {data && data.credits.length > 0 && (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-[12rem] flex-col gap-1">
                    <span className="text-xs text-text-muted">Which team</span>
                    <Select
                      value={teamId}
                      onChange={(v) => {
                        setTeamId(v);
                        setPage(0);
                        setPlayer('');
                      }}
                      ariaLabel="Which team"
                      options={[
                        { value: 'all', label: `All teams (${data.credits.length.toLocaleString()})` },
                        ...data.teams
                          .map((t) => ({ t, n: data.credits.filter((c) => c.teamId === t.id).length }))
                          .filter((x) => x.n > 0)
                          .map(({ t, n }) => ({ value: String(t.id), label: `${t.name} (${n.toLocaleString()})`, dot: t.color ?? undefined })),
                      ]}
                    />
                  </label>
                  <p className="text-xs text-text-muted">
                    {keptInScope.length
                      ? `${keptInScope.length.toLocaleString()} ticked to keep, ${removeCount.toLocaleString()} to remove.`
                      : `All ${scoped.length.toLocaleString()} would be removed. Tick any to keep.`}
                  </p>
                </div>

                <div className="mt-3 rounded-lg border border-card-border bg-brown-dark/40 px-3 py-3">
                  <p className="mb-2 text-xs font-semibold text-text-muted">Quick picks to keep</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <button type="button" className={btn} onClick={() => addPick({ kind: 'with-item' })}>
                      Keep credits with an item
                    </button>
                    <button type="button" className={btn} onClick={() => addPick({ kind: 'with-proof' })}>
                      Keep credits with a picture
                    </button>
                    <span className="flex items-end gap-2">
                      <span className="w-44">
                        <Select
                          value={player}
                          onChange={setPlayer}
                          ariaLabel="Player"
                          placeholder="Pick a player"
                          searchable
                          options={players.map(([id, name]) => ({ value: String(id), label: name }))}
                        />
                      </span>
                      <button type="button" className={btn} disabled={!player} onClick={() => addPick({ kind: 'player', playerId: Number(player) })}>
                        Keep this player&apos;s
                      </button>
                    </span>
                    <span className="flex items-end gap-2">
                      <span className="w-52">
                        <DateTimePicker value={after} onChange={setAfter} ariaLabel="From after" placeholder="Pick a date and time" />
                      </span>
                      <button type="button" className={btn} disabled={!after} onClick={() => addPick({ kind: 'after', at: after })}>
                        Keep credits from after it
                      </button>
                    </span>
                    {keep.size > 0 && (
                      <button type="button" className={btn} onClick={() => setKeep(new Set())}>
                        Untick all
                      </button>
                    )}
                  </div>
                </div>

                <ul className="mt-3 divide-y divide-card-border/60 rounded-lg border border-card-border">
                  {shown.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
                      <Checkbox checked={keep.has(c.id)} onChange={(on) => toggle(c.id, on)} label="Keep" labelClassName="text-xs" />
                      <span className="min-w-0 break-words font-medium text-foreground">{c.playerName ?? 'No player named'}</span>
                      <span className="tabular-nums text-gold">{c.amount.toLocaleString()}</span>
                      {c.itemId != null && <span className="text-text-muted">{c.itemName ?? `Item ${c.itemId}`}</span>}
                      {teamId === 'all' && <span className="text-text-muted">{teamName(c.teamId)}</span>}
                      <LocalTime date={c.createdAt} format="short" className="text-text-muted" />
                      {c.imageUrl ? (
                        <a href={c.imageUrl} target="_blank" rel="noreferrer" className="ml-auto shrink-0" title="Open the picture">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a small proof thumbnail from the clan's own storage */}
                          <img src={c.imageUrl} alt="Proof" loading="lazy" className="h-10 w-14 rounded border border-card-border object-cover" />
                        </a>
                      ) : (
                        <span className="ml-auto text-text-muted">No picture</span>
                      )}
                    </li>
                  ))}
                </ul>
                {pages > 1 && (
                  <div className="mt-2 flex items-center justify-between text-xs text-text-muted">
                    <span>
                      Page {page + 1} of {pages}
                    </span>
                    <span className="flex gap-2">
                      <button type="button" className={btn} disabled={page === 0} onClick={() => setPage(page - 1)}>
                        Previous
                      </button>
                      <button type="button" className={btn} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                        Next
                      </button>
                    </span>
                  </div>
                )}
              </>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-card-border pt-4">
              <button type="button" onClick={onClose} className={btn}>
                Cancel
              </button>
              <button
                type="button"
                disabled={!data || removeCount === 0 || busy}
                onClick={() => void clear()}
                className="min-h-9 rounded-lg bg-accent-red/90 px-3 text-xs font-semibold text-white hover:bg-accent-red disabled:opacity-40"
              >
                {busy ? 'Clearing…' : keptInScope.length ? `Clear all except ${keptInScope.length.toLocaleString()} kept` : scoped.length === 1 ? 'Clear the only credit' : `Clear all ${scoped.length.toLocaleString()} credits`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
