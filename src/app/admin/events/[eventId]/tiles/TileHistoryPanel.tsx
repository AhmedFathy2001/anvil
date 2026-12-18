'use client';

import { useCallback, useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';
import SideDrawer from './SideDrawer';
import { HEADER_BTN } from './headerButtons';

interface FieldChange {
  field: string;
  label: string;
  from: unknown;
  to: unknown;
}

interface HistoryEntry {
  id: number;
  tileId: number | null;
  tileLabel: string | null;
  action: 'created' | 'updated' | 'deleted' | 'imported' | 'reordered' | 'duplicated';
  changedFields: string | null;
  oldValue: string | null;
  newValue: string | null;
  occurredAt: string;
  actorUserId: number | null;
  actorName: string | null;
}

const ACTION_META: Record<HistoryEntry['action'], { label: string; cls: string }> = {
  created: { label: 'Created', cls: 'bg-accent-green/15 text-accent-green-light border-accent-green/30' },
  updated: { label: 'Edited', cls: 'bg-gold/15 text-gold border-gold/30' },
  deleted: { label: 'Deleted', cls: 'bg-red-400/10 text-red-400 border-red-400/25' },
  imported: { label: 'Imported', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  reordered: { label: 'Reordered', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  duplicated: { label: 'Duplicated', cls: 'bg-accent-green/10 text-accent-green-light border-accent-green/25' },
};

const FILTERS: { key: 'all' | HistoryEntry['action']; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'updated', label: 'Edits' },
  { key: 'created', label: 'Created' },
  { key: 'duplicated', label: 'Duplicated' },
  { key: 'deleted', label: 'Deleted' },
  { key: 'imported', label: 'Imports' },
  { key: 'reordered', label: 'Reorders' },
];

// The database default is "YYYY-MM-DD HH:MM:SS" in UTC — parse as UTC, render local.
function parseUtc(s: string): Date {
  return new Date(s.replace(' ', 'T') + 'Z');
}

function relativeTime(d: Date): string {
  const secs = Math.round((Date.now() - d.getTime()) / 1000);
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString();
}

// Render a stored field value compactly. JSON arrays/objects are shown short; empty → "(empty)".
function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    const t = v.trim();
    if ((t.startsWith('[') || t.startsWith('{'))) {
      try {
        const parsed = JSON.parse(t);
        if (Array.isArray(parsed)) return parsed.length ? parsed.map((x) => String(x)).join(', ') : '(none)';
        return t.length > 80 ? t.slice(0, 80) + '…' : t;
      } catch {
        /* not JSON — fall through */
      }
    }
    return v.length > 120 ? v.slice(0, 120) + '…' : v;
  }
  return String(v);
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// One-line summary of an import/reorder entry from its newValue counts.
function summaryLine(entry: HistoryEntry): string | null {
  const nv = safeParse<Record<string, number>>(entry.newValue);
  if (!nv) return null;
  if (entry.action === 'imported') {
    const parts: string[] = [];
    if (nv.applied) parts.push(`${nv.applied} edited`);
    if (nv.created) parts.push(`${nv.created} created`);
    if (nv.unchanged) parts.push(`${nv.unchanged} unchanged`);
    if (nv.ignored) parts.push(`${nv.ignored} ignored`);
    return parts.length ? parts.join(', ') : null;
  }
  if (entry.action === 'reordered') return nv.total ? `${nv.total} tiles reordered` : null;
  return null;
}

// Change history for the event's tiles: who created / edited / deleted / imported / reordered a
// tile, and (for edits) the old→new field diff. A "History" button in the page header opens it in a
// drawer (it used to be a section under the board nobody scrolled to); it loads on first open.
export default function TileHistoryPanel({ eventId }: { eventId: number }) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | HistoryEntry['action']>('all');
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/tiles/history`);
      if (!res.ok) throw new Error();
      setEntries(await res.json());
      setLoaded(true);
    } catch {
      setError('Could not load history.');
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  const [open, setOpen] = useState(false);
  function show() {
    setOpen(true);
    // Fresh every time it opens: the board may have changed since the last look.
    if (!loading) void load();
  }

  const shown = (entries ?? []).filter((e) => filter === 'all' || e.action === filter);

  return (
    <>
    <button type="button" onClick={show} className={HEADER_BTN}>
      History
    </button>
    <SideDrawer open={open} onClose={() => setOpen(false)} title="Change history" subtitle="Who changed which tile, and when.">
      <div>
        {/* Filters + refresh */}
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`min-h-11 text-xs px-3 rounded-full border transition-colors ${
                filter === f.key
                  ? 'bg-gold/15 text-gold border-gold/30'
                  : 'text-text-muted border-card-border hover:text-foreground'
              }`}
            >
              {f.label}
            </button>
          ))}
          <button
            onClick={load}
            disabled={loading}
            className="ml-auto min-h-11 text-xs px-3 rounded-full border border-card-border text-text-muted hover:text-foreground disabled:opacity-50"
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}
        {!error && loaded && shown.length === 0 && (
          <p className="text-sm text-text-muted">
            {filter === 'all'
              ? 'No changes recorded yet. Every time someone adds, edits, copies, deletes, imports or reorders a tile on this board, it shows up here with who did it and what changed, so you can see how the board got the way it is.'
              : 'Nothing of this kind yet. Pick “All” to see every change.'}
          </p>
        )}

        <HistoryList entries={shown} />
      </div>
    </SideDrawer>
    </>
  );
}

/** The entries themselves, newest first: shared by the board's History drawer and the tile editor's fold. */
function HistoryList({ entries, hideTile = false }: { entries: HistoryEntry[]; hideTile?: boolean }) {
  return (
  <ol className="space-y-2">
    {entries.map((entry) => {
      const meta = ACTION_META[entry.action];
      const when = parseUtc(entry.occurredAt);
      const changes = safeParse<FieldChange[]>(entry.changedFields) ?? [];
      const summary = summaryLine(entry);
      return (
        <li key={entry.id} className="border border-card-border rounded-lg p-3 bg-brown-dark/40 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border ${meta.cls}`}>
              {meta.label}
            </span>
            {entry.action === 'updated' &&
              safeParse<{ liveOverride?: boolean }>(entry.newValue)?.liveOverride && (
                <span
                  title="A normally-frozen field was edited on a live event by an admin."
                  className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border bg-amber-500/15 text-amber-300 border-amber-500/30"
                >
                  Live override
                </span>
              )}
            {entry.action === 'updated' &&
              safeParse<{ platformStaff?: boolean }>(entry.newValue)?.platformStaff && (
                <span
                  title="Changed by Anvil platform staff. It is also in your clan's audit log."
                  className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border bg-gold/10 text-gold border-gold/30"
                >
                  Anvil staff
                </span>
              )}
            {hideTile ? null : entry.tileLabel ? (
              <span className="font-medium">{entry.tileLabel}</span>
            ) : (
              <span className="text-text-muted italic">board</span>
            )}
            <span className="ml-auto text-xs text-text-muted" title={when.toLocaleString()}>
              {relativeTime(when)}
            </span>
          </div>

          <div className="text-xs text-text-muted mt-1">
            by {entry.actorName ?? 'Unknown'}
          </div>

          {/* Edited: field-by-field diff */}
          {entry.action === 'updated' && changes.length > 0 && (
            <ul className="mt-2 space-y-1">
              {changes.map((c, i) => (
                <li key={i} className="text-xs flex flex-wrap items-baseline gap-1.5">
                  <span className="text-text-muted">{c.label}:</span>
                  <span className="line-through text-red-400/80">{formatValue(c.from)}</span>
                  <span className="text-text-muted">→</span>
                  <span className="text-accent-green-light">{formatValue(c.to)}</span>
                </li>
              ))}
            </ul>
          )}

          {/* Import / reorder summary */}
          {summary && <div className="text-xs text-text-muted mt-1.5">{summary}</div>}
        </li>
      );
    })}
  </ol>
  );
}

/**
 * One tile's history, inside the tile editor: folded shut, and loaded only when someone opens it.
 */
export function SingleTileHistory({ eventId, tileId }: { eventId: number; tileId: number }) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState(false);
  async function load() {
    setError(false);
    try {
      const res = await clanFetch(`/api/events/${eventId}/tiles/history?tileId=${tileId}`);
      if (!res.ok) throw new Error();
      setEntries(await res.json());
    } catch {
      setError(true);
    }
  }
  return (
    <details
      className="group rounded-lg border border-card-border"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) void load();
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm text-text-muted hover:text-foreground">
        <span className="transition-transform group-open:rotate-90">›</span>
        History of this tile
      </summary>
      <div className="px-3 pb-3">
        {error && <p className="text-sm text-red-400">Could not load history.</p>}
        {!error && entries === null && <p className="text-sm text-text-muted">Loading…</p>}
        {entries && entries.length === 0 && <p className="text-sm text-text-muted">No changes recorded for this tile yet.</p>}
        {entries && entries.length > 0 && <HistoryList entries={entries} hideTile />}
      </div>
    </details>
  );
}
