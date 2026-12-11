'use client';

import { useEffect, useMemo, useState } from 'react';

import { CheckboxBox } from '@/components/Checkbox';
import { EVENT_COLOURS, EVENT_LABELS, type ReplayEventKind } from '@/lib/studio/events';
import { cutGroups, FIND_KINDS, findMoments, inSessionOrder, nudge, type Proposal, type SessionMomentLike } from '@/lib/studio/findMoments';
import { MAX_SEGMENTS, MAX_SOURCES } from '@/lib/studio/sequence';

import { Icon } from './icons';
import { Segmented, primaryBtn, toolBtn } from './ui';

/** One press of a nudge button moves an edge this far. */
const NUDGE_MS = 2_000;
/** Picked by default: the moments people clip (hits and drops are there to add). */
const DEFAULT_PICK: ReadonlySet<ReplayEventKind> = new Set(['death', 'kill', 'level']);

export type FoundStretch = { key: string; inMs: number; outMs: number; label: string };

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const length = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

/**
 * Find moments (the session player's side panel): clip-worthy stretches across the whole session
 * (lib/studio/findMoments), best first or in order. Tick the ones wanted (all, none, or by kind),
 * nudge their in and out, then open them in the studio as one video or cut each as its own clip.
 * The picked ones show on the session's timeline (`onPicked`).
 */
export default function MomentFinder({
  moments,
  durationMs,
  busy,
  onSeek,
  onClose,
  onPicked,
  onOpenTogether,
  onCutEach,
}: {
  moments: readonly SessionMomentLike[];
  durationMs: number;
  busy: boolean;
  onSeek: (ms: number) => void;
  onClose: () => void;
  onPicked: (list: FoundStretch[]) => void;
  onOpenTogether: (list: FoundStretch[]) => void;
  /** Resolves with the keys cut. */
  onCutEach: (list: FoundStretch[]) => Promise<string[]>;
}) {
  const [kinds, setKinds] = useState<Set<ReplayEventKind>>(() => new Set(FIND_KINDS));
  const [order, setOrder] = useState<'best' | 'time'>('best');
  // Found once from every kind: the kind chips only show and hide, so picks survive a filter.
  const found = useMemo(() => findMoments(moments, durationMs), [moments, durationMs]);
  const [edits, setEdits] = useState<Record<string, { inMs: number; outMs: number }>>({});
  const [picked, setPicked] = useState<Set<string>>(() => new Set(found.filter((p) => DEFAULT_PICK.has(p.kind)).map((p) => p.key)));
  const [cutKeys, setCutKeys] = useState<Set<string>>(() => new Set());

  const rows = useMemo(() => {
    const list = found.filter((p) => kinds.has(p.kind)).map((p) => ({ ...p, ...(edits[p.key] ?? {}) }));
    return order === 'time' ? inSessionOrder(list) : list;
  }, [found, kinds, edits, order]);
  const chosen = useMemo(() => inSessionOrder(rows.filter((p) => picked.has(p.key))).map(({ key, inMs, outMs, label }) => ({ key, inMs, outMs, label })), [rows, picked]);
  const total = chosen.reduce((t, p) => t + (p.outMs - p.inMs), 0);
  const counts = useMemo(() => {
    const c = new Map<ReplayEventKind, number>();
    for (const p of found) c.set(p.kind, (c.get(p.kind) ?? 0) + 1);
    return c;
  }, [found]);

  useEffect(() => onPicked(chosen), [chosen, onPicked]);
  useEffect(() => () => onPicked([]), [onPicked]);

  const toggle = (key: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  const move = (p: Proposal, edge: 'in' | 'out', delta: number) => {
    const next = nudge(p, edge, delta, durationMs);
    setEdits((e) => ({ ...e, [p.key]: next }));
    onSeek(edge === 'in' ? next.inMs : Math.max(next.inMs, next.outMs - 3_000));
  };
  // One video draws from MAX_SOURCES cuts at most (neighbours share one) and holds MAX_SEGMENTS clips.
  const cuts = useMemo(() => cutGroups(chosen).length, [chosen]);
  const tooMany = cuts > MAX_SOURCES || chosen.length > MAX_SEGMENTS;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="moment-finder">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-card-border pl-3 pr-1.5">
        <Icon name="sparkle" size={13} className="text-gold/80" />
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">Found moments</h2>
        <span className="text-[11px] tabular-nums text-text-dim">{found.length}</span>
        <button type="button" onClick={onClose} aria-label="Close Find moments" title="Back to the moments list" className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded text-text-muted hover:bg-white/[0.06] hover:text-foreground">
          <Icon name="cross" size={11} />
        </button>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-card-border p-2">
        {FIND_KINDS.map((k) => {
          const on = kinds.has(k);
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              disabled={!counts.get(k)}
              onClick={() =>
                setKinds((s) => {
                  const n = new Set(s);
                  if (on) n.delete(k);
                  else n.add(k);
                  return n;
                })
              }
              className={`inline-flex h-6 items-center gap-1.5 rounded border px-1.5 text-[11px] disabled:opacity-40 ${on ? 'border-gold/50 text-foreground' : 'border-card-border text-text-dim'}`}
            >
              <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: EVENT_COLOURS[k] }} />
              {k === 'hit' ? 'Big hits' : EVENT_LABELS[k]}
              <span className="tabular-nums text-text-dim">{counts.get(k) ?? 0}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 border-b border-card-border px-2 py-1.5">
        <button type="button" className={toolBtn} onClick={() => setPicked((s) => new Set([...s, ...rows.map((p) => p.key)]))} disabled={!rows.length}>
          All
        </button>
        <button type="button" className={toolBtn} onClick={() => setPicked((s) => new Set([...s].filter((k) => !rows.some((p) => p.key === k))))} disabled={!chosen.length}>
          None
        </button>
        <div className="ml-auto">
          <Segmented
            label="Order"
            value={order}
            onChange={setOrder}
            options={[
              { value: 'best', label: 'Best first' },
              { value: 'time', label: 'In order' },
            ]}
          />
        </div>
      </div>

      <ol className="min-h-0 flex-1 overflow-y-auto p-1" aria-label="Found moments">
        {found.length === 0 && <li className="px-2 py-3 text-[11px] text-text-dim">Nothing to clip found yet: no kills, deaths, level-ups, drops or big hits in this session.</li>}
        {found.length > 0 && rows.length === 0 && <li className="px-2 py-3 text-[11px] text-text-dim">None of these kinds. Turn a kind back on above.</li>}
        {rows.map((p) => {
          const on = picked.has(p.key);
          return (
            <li key={p.key} className={`rounded px-1.5 py-1 ${on ? 'bg-gold/[0.06]' : 'hover:bg-white/[0.03]'}`} data-testid="found-moment">
              <div className="flex items-center gap-2">
                <CheckboxBox checked={on} onChange={(e) => toggle(p.key, e.target.checked)} aria-label={`Pick ${p.label}`} />
                <button type="button" onClick={() => onSeek(p.inMs)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs" title="Watch it">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: EVENT_COLOURS[p.kind] }} />
                  <span className="min-w-0 truncate">{p.label}</span>
                </button>
                <span className="shrink-0 text-[10px] tabular-nums text-text-dim">{length(p.outMs - p.inMs)}</span>
              </div>
              <div className="mt-1 flex items-center gap-1 pl-6 text-[10px] tabular-nums text-text-dim">
                <Edge label="in" at={p.inMs} onEarlier={() => move(p, 'in', -NUDGE_MS)} onLater={() => move(p, 'in', NUDGE_MS)} />
                <span aria-hidden className="px-0.5">to</span>
                <Edge label="out" at={p.outMs} onEarlier={() => move(p, 'out', -NUDGE_MS)} onLater={() => move(p, 'out', NUDGE_MS)} />
                {cutKeys.has(p.key) ? (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-gold/80" title="Already cut into Clips from this session">
                    <Icon name="check" size={10} />
                    Clipped
                  </span>
                ) : (
                  p.count > 1 && <span className="ml-auto shrink-0">{p.count} moments</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="shrink-0 space-y-1.5 border-t border-card-border p-2">
        <p className="text-[11px] text-text-dim" role="status" data-testid="found-summary">
          {chosen.length ? `${chosen.length} picked, ${length(total)} in all.` : 'Tick the moments to keep.'}
          {tooMany && (chosen.length > MAX_SEGMENTS ? ` One video holds ${MAX_SEGMENTS} at most: pick fewer, or make separate clips.` : ` Too spread out for one video (it draws from ${MAX_SOURCES} stretches of 5 min at most): pick fewer, or make separate clips.`)}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={primaryBtn} disabled={busy || !chosen.length || tooMany} onClick={() => onOpenTogether(chosen)} data-testid="found-open" title="Cut them and open them in the studio one after another">
            <Icon name="film" size={13} />
            Open as one video
          </button>
          <button
            type="button"
            className={`${toolBtn} h-8`}
            disabled={busy || !chosen.length}
            data-testid="found-cut"
            title="Cut each into a clip of its own, in Clips from this session"
            onClick={async () => {
              const done = await onCutEach(chosen);
              if (done.length) {
                setCutKeys((s) => new Set([...s, ...done]));
                setPicked((s) => new Set([...s].filter((k) => !done.includes(k))));
              }
            }}
          >
            <Icon name="scissors" size={12} />
            Make separate clips
          </button>
        </div>
      </div>
    </div>
  );
}

/** One edge of a found stretch: its time between earlier and later nudge buttons. */
function Edge({ label, at, onEarlier, onLater }: { label: 'in' | 'out'; at: number; onEarlier: () => void; onLater: () => void }) {
  const btn = 'inline-flex h-5 w-5 items-center justify-center rounded border border-card-border text-text-muted hover:border-gold/50 hover:text-foreground';
  return (
    <span className="inline-flex items-center gap-0.5">
      <button type="button" className={btn} onClick={onEarlier} aria-label={`Move the ${label} point 2 seconds earlier`} title="2 s earlier">
        <span aria-hidden className="text-[12px] leading-none">‹</span>
      </button>
      <span className="min-w-[2.6rem] text-center text-foreground/80">{clock(at)}</span>
      <button type="button" className={btn} onClick={onLater} aria-label={`Move the ${label} point 2 seconds later`} title="2 s later">
        <span aria-hidden className="text-[12px] leading-none">›</span>
      </button>
    </span>
  );
}
