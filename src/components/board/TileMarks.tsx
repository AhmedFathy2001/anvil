'use client';

import { useCallback, useEffect, useState } from 'react';

import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';

/**
 * A clan admin marking a team's progress by hand, inside a tile's window (TileDetailModal): "Mark got"
 * on each piece of an item list a team is still missing, and "Mark done" / "Mark not done" for the
 * whole tile. The server is /api/events/<id>/tiles/<tileId>/marks (lib/boardMarks).
 *
 * Shown only when that route answers: it answers the host clan's admins and nobody else, so a captain
 * (whose window is also "managing") sees nothing here rather than buttons that would be refused.
 */

interface MarkItem {
  itemId: number;
  name: string;
  requiredAmount: number;
}

interface MarkTeam {
  id: number;
  name: string;
  color: string | null;
  done: boolean;
  items: { itemId: number; current: number }[];
}

export default function TileMarks({
  eventId,
  tileId,
  tileLabel,
  onlyTeamId,
  onChanged,
  progress,
}: {
  eventId: number;
  tileId: number;
  tileLabel: string;
  /** A one-team view: only that team's row. */
  onlyTeamId?: number;
  /** The board's own copy of credits and completions to fetch again after a mark. */
  onChanged?: () => void | Promise<void>;
  /** Each team's progress so far ("3/10 kills"), shown beside "Not done". */
  progress?: Record<number, string>;
}) {
  const { ask, notify } = useDialog();
  const [state, setState] = useState<{ items: MarkItem[]; teams: MarkTeam[] } | null>(null);
  const [open, setOpen] = useState<number | null>(onlyTeamId ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await clanFetch(`/api/events/${eventId}/tiles/${tileId}/marks`).catch(() => null);
    if (!res?.ok) {
      setState(null);
      return;
    }
    setState(await res.json());
  }, [eventId, tileId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the controls' own state, fetched once per tile
    void load();
  }, [load]);

  if (!state) return null;
  const teams = onlyTeamId != null ? state.teams.filter((t) => t.id === onlyTeamId) : state.teams;
  if (teams.length === 0) return null;
  const hasItems = state.items.length > 0;

  async function send(key: string, body: Record<string, unknown>, okLine: string) {
    setBusy(key);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/tiles/${tileId}/marks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; changed?: boolean };
      if (!res.ok) {
        setError(data.error || 'That did not go through.');
        return;
      }
      notify(data.changed === false ? 'Nothing to change: it already was.' : okLine);
      await load();
      await onChanged?.();
    } finally {
      setBusy(null);
    }
  }

  async function markItem(team: MarkTeam, item: MarkItem) {
    const reason = await ask({
      title: `Mark ${item.name} got for ${team.name}?`,
      body: `It is added as a staff credit with no screenshot${item.requiredAmount > 1 ? ', for what the team still needs of it' : ''}. To undo it, remove that credit under Contributors.`,
      label: 'Reason (optional)',
      placeholder: 'Got it from a coffin, not an NPC',
      confirmLabel: 'Mark got',
      tone: 'gold',
    });
    if (reason === null) return;
    await send(`item:${team.id}:${item.itemId}`, { action: 'item', teamId: team.id, itemId: item.itemId, reason }, `${item.name} marked got for ${team.name}.`);
  }

  async function markDone(team: MarkTeam, done: boolean) {
    const reason = await ask({
      title: done ? `Mark ${tileLabel} done for ${team.name}?` : `Mark ${tileLabel} not done for ${team.name}?`,
      body: done
        ? 'The tile counts as finished for this team and is announced in your Discord like any completion.'
        : 'The completion is taken off. Credits on the tile stay, and a new credit can complete it again.',
      label: 'Reason (optional)',
      confirmLabel: done ? 'Mark done' : 'Mark not done',
      tone: done ? 'gold' : 'danger',
    });
    if (reason === null) return;
    await send(`done:${team.id}`, { action: done ? 'done' : 'not-done', teamId: team.id, reason }, done ? `Marked done for ${team.name}.` : `Marked not done for ${team.name}.`);
  }

  const btn = 'rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40';

  return (
    <div className="rounded-lg border border-gold/30 bg-gold/[0.04] p-3">
      <h3 className="text-sm font-semibold text-foreground">{progress ? 'Teams' : 'Mark by hand'}</h3>
      <p className="mt-0.5 text-xs text-text-muted">
        {progress ? 'Where each team is. Mark by hand what the plugin cannot see; each mark goes in your clan\u2019s audit log with your name.' : <>For things the plugin cannot see. Each mark goes in your clan&apos;s audit log with your name.</>}
      </p>
      <ul className="mt-2 space-y-2">
        {teams.map((team) => {
          const have = new Map(team.items.map((i) => [i.itemId, i.current]));
          const missing = state.items.filter((it) => (have.get(it.itemId) ?? 0) < it.requiredAmount);
          const gotCount = state.items.length - missing.length;
          const expanded = open === team.id;
          return (
            <li key={team.id} className="rounded-lg border border-card-border bg-brown-dark/50 p-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: team.color ?? '#888' }} />
                <span className="font-semibold text-foreground">{team.name}</span>
                <span className={team.done ? 'text-accent-green-light' : 'text-text-muted'}>{team.done ? 'Done' : progress?.[team.id] ?? 'Not done'}</span>
                {hasItems && (
                  <>
                    <span className="text-text-muted">
                      {gotCount} of {state.items.length} items got
                    </span>
                    <button type="button" onClick={() => setOpen(expanded ? null : team.id)} className="text-[11px] text-gold hover:underline">
                      {expanded ? 'Hide items' : 'Show items'}
                    </button>
                  </>
                )}
                <span className="flex-1" />
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void markDone(team, !team.done)}
                  className={
                    team.done
                      ? `${btn} border-red-400/40 text-red-400 hover:border-red-300 hover:text-red-300`
                      : `${btn} border-gold/50 text-gold hover:border-gold`
                  }
                >
                  {busy === `done:${team.id}` ? 'Saving…' : team.done ? 'Mark not done' : 'Mark done'}
                </button>
              </div>
              {hasItems && expanded && (
                missing.length === 0 ? (
                  <p className="mt-2 text-xs text-accent-green-light">Every item is in.</p>
                ) : (
                  <ul className="mt-2 space-y-1 border-t border-card-border/60 pt-2">
                    {missing.map((item) => {
                      const current = have.get(item.itemId) ?? 0;
                      return (
                        <li key={item.itemId} className="flex items-center gap-2 text-xs">
                          <span className="flex-1 text-foreground/90">
                            {item.name}
                            {item.requiredAmount > 1 && <span className="text-text-muted"> ({current} of {item.requiredAmount})</span>}
                          </span>
                          <button
                            type="button"
                            disabled={busy != null}
                            onClick={() => void markItem(team, item)}
                            className={`${btn} border-gold/50 text-gold hover:border-gold`}
                          >
                            {busy === `item:${team.id}:${item.itemId}` ? 'Saving…' : 'Mark got'}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-xs text-red-400">{error}</p>}
    </div>
  );
}
