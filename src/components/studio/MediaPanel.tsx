'use client';

import ClanLink from '@/components/ClanLink';
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';

import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { sessionLength } from '@/lib/replaySessionRules';
import { MAX_SEGMENTS, MAX_SOURCES, sourcesOf, type AspectId, type Segment, type SequenceDraft } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon } from './icons';
import { REPLAY_DRAG_TYPE } from './StudioTimeline';
import { PanelHeader, toolBtn } from './ui';
import type { DraftState } from './useSequenceDraft';

interface MyReplay {
  id: number;
  title: string;
  createdAt: string;
  ticks: number | null;
}
/** A recorded session (lib/replaySession MySession): opened on its own page to pick a stretch. */
interface MySessionRow {
  id: number;
  name: string;
  raid: string | null;
  startedAt: string;
  durationMs: number;
  live: boolean;
}
interface SavedSeq {
  id: number;
  title: string;
  aspect: AspectId;
  segments: Segment[];
  audio?: SequenceDraft['audio'];
  updatedAt: string;
}

/** When a replay was recorded, local: "9 Dec, 14:32" (the year too when it isn't this one). */
export function recordedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}`;
  return `${day}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A replay's still from the server when it has one (a video clip's poster), else the film icon. */
function ReplayThumb({ id, still }: { id: number; still?: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const src = still ?? (failed ? null : `/api/clips/${id}/poster`);
  return (
    <span className="relative flex h-8 w-14 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-card-border bg-black/40 text-text-dim">
      <Icon name="film" size={12} />
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" draggable={false} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} className={`absolute inset-0 h-full w-full object-cover ${still || loaded ? '' : 'opacity-0'}`} />
      )}
    </span>
  );
}

/** A clip's thumbnail: its first moment of action, shot close on you, once drawn, its place in its replay as a bar, and its number. */
function Swatch({ n, from, to, of, current, thumb }: { n: ReactNode; from: number; to: number; of: number | null; current?: boolean; thumb?: string }) {
  const span = of && of > 0 ? of : null;
  return (
    <span className={`relative flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm border ${current ? 'border-gold/60 bg-gold/[0.08]' : 'border-card-border bg-black/40'}`}>
      {thumb && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumb} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      )}
      {thumb ? (
        // The number as a small chip in the corner, so the picture stays clear.
        <span className={`absolute left-0.5 top-0.5 rounded-[2px] bg-black/70 px-1 text-[9px] font-semibold leading-[13px] tabular-nums ${current ? 'text-gold' : 'text-white'}`}>{n}</span>
      ) : (
        <span className={`relative text-xs font-semibold tabular-nums ${current ? 'text-gold' : 'text-foreground/70'}`}>{n}</span>
      )}
      <span aria-hidden className="absolute inset-x-1 bottom-1 h-0.5 bg-white/10">
        {span && <span className="absolute inset-y-0 bg-gold/80" style={{ left: `${(from / span) * 100}%`, width: `${Math.max(2, ((to - from) / span) * 100)}%` }} />}
      </span>
    </span>
  );
}

/** Replays dragged from this panel, by id: the timeline's drop reads the title and length from here. */
export const dragged = new Map<number, { id: number; title: string; ticks: number | null }>();

export type SaveState = 'saved' | 'unsaved' | 'empty';

/**
 * The left panel: the clip being edited, the sequence it can join (cards in order, a transition
 * between each), the person's other replays to add from, and the sequences they keep. The sequence
 * lives in this browser (useSequenceDraft) so clips can be gathered across replay pages.
 */
export default function MediaPanel(p: {
  replayId: number;
  replayTitle: string;
  active: number;
  onSelect: (i: number) => void;
  /** Adds a replay as a new clip at the end (whole replay, or its first minute). */
  onAddReplay: (r: { id: number; title: string; ticks: number | null }) => void;
  durationOf: (replayId: number) => number | undefined;
  draft: DraftState;
  setDraft: (d: DraftState | ((d: DraftState) => DraftState)) => void;
  lengths: number[];
  signedIn: boolean;
  ready: boolean;
  onSaved: (state: SaveState) => void;
  /** Starts a new video from this replay alone. */
  onNew: () => void;
  /** A clip's first frame, once the studio has drawn it. */
  thumbOf?: (s: Segment) => string | undefined;
  onClipMenu?: (i: number, e: MouseEvent) => void;
  onReplayMenu?: (r: { id: number; title: string; ticks: number | null }, e: MouseEvent) => void;
}) {
  const { draft, setDraft, onSaved } = p;
  const [mine, setMine] = useState<MyReplay[] | null>(null);
  const [saved, setSaved] = useState<SavedSeq[]>([]);
  const [sessions, setSessions] = useState<MySessionRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!p.signedIn) return;
    let gone = false;
    void fetch('/api/replays/mine')
      .then((r) => (r.ok ? r.json() : { replays: [] }))
      .then((j: { replays: MyReplay[] }) => !gone && setMine(j.replays))
      .catch(() => !gone && setMine([]));
    void fetch('/api/replays/sequences')
      .then((r) => (r.ok ? r.json() : { sequences: [] }))
      .then((j: { sequences: SavedSeq[] }) => !gone && setSaved(j.sequences))
      .catch(() => {});
    void fetch('/api/replays/sessions')
      .then((r) => (r.ok ? r.json() : { sessions: [] }))
      .then((j: { sessions: MySessionRow[] }) => !gone && setSessions(j.sessions))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [p.signedIn]);

  const segs = draft.segments;
  const total = p.lengths.reduce((a, b) => a + b, 0);
  const sources = sourcesOf(segs);
  const full = segs.length >= MAX_SEGMENTS;
  const others = useMemo(() => (mine ?? []).filter((r) => r.id !== p.replayId), [mine, p.replayId]);
  const whenOf = useMemo(() => new Map((mine ?? []).map((r) => [r.id, recordedAt(r.createdAt)])), [mine]);
  const key = JSON.stringify({ t: draft.title, a: draft.aspect, s: draft.segments });
  const state: SaveState = !segs.length ? 'empty' : draft.savedId && savedKey === key ? 'saved' : 'unsaved';
  useEffect(() => onSaved(state), [state, onSaved]);

  const remove = (i: number) => setDraft((d) => ({ ...d, segments: d.segments.filter((_, j) => j !== i) }));

  /** Saves the sequence; a recording's version goes to its versions route (`asNew`: a new version beside the one loaded). */
  const save = async (asNew = false) => {
    setMsg(null);
    setBusy(true);
    const body = JSON.stringify({ title: draft.title, aspect: draft.aspect, segments: draft.segments, audio: draft.audio });
    const sid = draft.sessionId ?? null;
    const over = draft.savedId && !asNew ? draft.savedId : null;
    const url = sid != null ? `/api/replays/sessions/${sid}/versions${over ? `/${over}` : ''}` : over ? `/api/replays/sequences/${over}` : '/api/replays/sequences';
    const r = await clanFetch(url, { method: over ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { sequence?: SavedSeq; version?: { id: number }; error?: string } | null;
    setBusy(false);
    const savedAs = j?.sequence?.id ?? j?.version?.id ?? null;
    if (!r?.ok || savedAs == null) {
      setMsg(j?.error ?? 'Couldn’t save it. Try again.');
      return;
    }
    setDraft((d) => ({ ...d, savedId: savedAs }));
    setSavedKey(key);
    const s = j?.sequence;
    if (s) setSaved((list) => [s, ...list.filter((x) => x.id !== s.id)]);
  };

  const del = async (id: number) => {
    const r = await clanFetch(`/api/replays/sequences/${id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) {
      setSaved((list) => list.filter((x) => x.id !== id));
      if (draft.savedId === id) setDraft((d) => ({ ...d, savedId: null }));
    }
  };

  const open = (s: SavedSeq) => {
    setDraft({ title: s.title, aspect: s.aspect, segments: s.segments, ...(s.audio ? { audio: s.audio } : {}), savedId: s.id });
    setSavedKey(JSON.stringify({ t: s.title, a: s.aspect, s: s.segments }));
  };

  const sub = 'px-3 pb-1.5 pt-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Media">
        <button type="button" onClick={p.onNew} disabled={!p.ready} className="h-6 rounded px-1.5 text-[11px] text-text-muted hover:bg-white/[0.05] hover:text-foreground disabled:opacity-40" title="Start a new video from this replay">
          New
        </button>
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {/* The project: the sequence being made */}
        <div className={`${sub} flex items-center gap-2`}>
          <span>Project</span>
          {segs.length > 0 && (
            <span className="ml-auto font-normal normal-case tracking-normal tabular-nums text-text-muted">
              {segs.length} of {MAX_SEGMENTS} clips, {formatClock(total)}
            </span>
          )}
        </div>
        <div className="px-2">
          <Input
            aria-label="Project name"
            placeholder="Name it (also the title card)"
            value={draft.title}
            maxLength={80}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            className="h-7 px-2 py-0 text-xs"
          />
        </div>
        {segs.length > 0 && (
          <ol className="mt-2 space-y-1 px-2" aria-label="Clips in the video">
            {segs.map((s, i) => {
              const on = i === p.active;
              return (
                <li key={i} className="group relative">
                  <button
                    type="button"
                    onClick={() => p.onSelect(i)}
                    onContextMenu={p.onClipMenu ? (e) => p.onClipMenu?.(i, e) : undefined}
                    aria-current={on ? 'true' : undefined}
                    className={`flex w-full items-center gap-2.5 rounded border p-1.5 text-left transition-colors ${on ? 'border-gold/60 bg-gold/[0.07]' : 'border-card-border bg-white/[0.02] hover:bg-white/[0.04]'}`}
                  >
                    <Swatch n={i + 1} from={s.inMs} to={s.outMs} of={p.durationOf(s.replayId) ?? null} current={on} thumb={p.thumbOf?.(s)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{s.label || `Replay ${s.replayId}`}</span>
                      <span className="block truncate text-[11px] tabular-nums text-text-muted">
                        {whenOf.get(s.replayId) ? `${whenOf.get(s.replayId)}, ` : ''}
                        {formatClock(s.inMs)} to {formatClock(s.outMs)}
                      </span>
                    </span>
                    <span className="pr-5 text-[11px] tabular-nums text-foreground/80">{formatClock(p.lengths[i] ?? 0)}</span>
                  </button>
                  <button type="button" aria-label={`Remove clip ${i + 1}`} onClick={() => remove(i)} className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded p-1 text-text-muted hover:text-accent-red group-hover:block focus-visible:block">
                    <Icon name="cross" size={11} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 px-2">
          {p.signedIn && segs.length > 0 && (
            <button type="button" onClick={() => void save()} disabled={busy || state === 'saved'} className={toolBtn}>
              <Icon name={state === 'saved' ? 'check' : 'download'} size={12} />
              {state === 'saved' ? 'Saved' : draft.sessionId != null ? (draft.savedId ? 'Save this version' : 'Save as a version') : draft.savedId ? 'Save changes' : 'Save'}
            </button>
          )}
          {p.signedIn && segs.length > 0 && draft.sessionId != null && draft.savedId != null && (
            <button type="button" onClick={() => void save(true)} disabled={busy} className={toolBtn} title="Keeps the version you loaded as it was">
              <Icon name="plus" size={12} />
              Save as a new version
            </button>
          )}
          {p.signedIn && draft.sessionId != null && (
            <>
              <ClanLink href={`/replay/session/${draft.sessionId}`} className={toolBtn} title="Opens the recording as it was; this version stays saved" data-testid="studio-revert">
                <Icon name="undo" size={12} />
                Revert to original
              </ClanLink>
              <span className="w-full text-[11px] text-text-dim">Edits never touch the recording. Each version is saved on top of it.</span>
            </>
          )}
          {msg && (
            <span className="text-[11px] text-accent-red" role="status">
              {msg}
            </span>
          )}
        </div>

        {/* Replays to add */}
        <div className={`${sub} flex items-center`}>
          <span>Replays</span>
          <span className="ml-auto font-normal normal-case tracking-normal text-text-dim">drag onto the timeline</span>
        </div>
        <ul className="px-2">
          {[{ id: p.replayId, title: p.replayTitle, createdAt: '', ticks: null as number | null, here: true }, ...others.map((r) => ({ ...r, here: false }))].map((r) => {
            const blocked = !p.ready || full || (!sources.includes(r.id) && sources.length >= MAX_SOURCES);
            return (
              <li
                key={r.id}
                draggable={!blocked}
                onDragStart={(e) => {
                  e.dataTransfer.setData(REPLAY_DRAG_TYPE, String(r.id));
                  e.dataTransfer.effectAllowed = 'copy';
                  dragged.set(r.id, { id: r.id, title: r.title, ticks: r.ticks });
                }}
                onContextMenu={p.onReplayMenu ? (e) => p.onReplayMenu?.({ id: r.id, title: r.title, ticks: r.ticks }, e) : undefined}
                className={`flex items-center gap-2 rounded px-1 py-1 hover:bg-white/[0.03] ${blocked ? '' : 'cursor-grab'}`}
              >
                <ReplayThumb id={r.id} still={(() => {
                  const first = segs.find((g) => g.replayId === r.id);
                  return first ? p.thumbOf?.(first) : undefined;
                })()} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-foreground/90">{r.title}</p>
                  <p className="truncate text-[10px] tabular-nums text-text-dim">
                    {[r.here ? 'This replay' : null, whenOf.get(r.id) || (r.createdAt ? recordedAt(r.createdAt) : null), (() => {
                      const ms = p.durationOf(r.id) ?? (r.ticks ? r.ticks * 600 : null);
                      return ms ? formatClock(ms) : null;
                    })()]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => p.onAddReplay({ id: r.id, title: r.title, ticks: r.ticks })}
                  disabled={blocked}
                  className={`${toolBtn} h-6 px-1.5`}
                  title={full ? 'The video is full' : blocked && p.ready ? `Up to ${MAX_SOURCES} replays in one video` : 'Add to the end of the video'}
                >
                  <Icon name="plus" size={11} />
                  Add
                </button>
              </li>
            );
          })}
        </ul>
        {p.signedIn && mine === null && <p className="px-3 pt-1 text-[11px] text-text-dim">Loading your replays…</p>}

        {/* Recorded sessions: each opens on its own page, where a stretch of it becomes a replay here */}
        {p.signedIn && sessions.length > 0 && (
          <>
            <p className={`${sub} flex items-center`}>
              <span>Sessions</span>
              <span className="ml-auto font-normal normal-case tracking-normal text-text-dim">kept 90 days</span>
            </p>
            <ul className="px-2">
              {sessions.map((s) => (
                <li key={s.id}>
                  <ClanLink href={`/replay/session/${s.id}`} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-white/[0.03]">
                    <span className="flex h-7 w-9 shrink-0 items-center justify-center rounded-sm border border-card-border bg-black/40 text-text-dim">
                      <Icon name="stack" size={12} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-foreground/90">{s.name}</span>
                      <span className="block text-[10px] tabular-nums text-text-dim">
                        {s.startedAt.slice(0, 10)}, {sessionLength(s.durationMs)}
                      </span>
                    </span>
                    {s.live && <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-accent-red">Recording</span>}
                  </ClanLink>
                </li>
              ))}
            </ul>
          </>
        )}

        {/* Kept sequences */}
        {p.signedIn && saved.length > 0 && (
          <>
            <p className={sub}>Saved sequences</p>
            <ul className="px-2">
              {[...saved].sort((x, y) => Number(y.segments.some((g) => g.replayId === p.replayId)) - Number(x.segments.some((g) => g.replayId === p.replayId))).map((s) => (
                <li key={s.id} className="flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-white/[0.03]">
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-foreground/90 hover:text-gold" onClick={() => open(s)}>
                    {s.title || 'Untitled sequence'}
                  </button>
                  {s.segments.some((g) => g.replayId === p.replayId) && <span className="shrink-0 text-[10px] text-text-muted">has this replay</span>}
                  <span className="shrink-0 text-[10px] tabular-nums text-text-dim">{s.segments.length} clips</span>
                  {draft.savedId === s.id && <span className="text-[10px] uppercase tracking-wider text-gold">Open</span>}
                  <button type="button" aria-label={`Delete ${s.title || 'this sequence'}`} onClick={() => del(s.id)} className="rounded p-0.5 text-text-dim hover:text-accent-red">
                    <Icon name="cross" size={11} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {!p.signedIn && <p className="px-3 pt-3 text-[11px] text-text-muted">Sign in to add your other replays and keep sequences.</p>}
      </div>
    </div>
  );
}
