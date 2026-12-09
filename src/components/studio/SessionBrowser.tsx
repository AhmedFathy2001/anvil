'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import Input from '@/components/Input';
import Replay3DViewer from '@/components/Replay3DViewer';
import { clanFetch } from '@/lib/clanFetch';
import { EVENT_COLOURS, EVENT_LABELS, type ReplayEventKind } from '@/lib/studio/events';

import { Icon } from './icons';
import { primaryBtn, toolBtn } from './ui';

export interface SessionView {
  id: number;
  name: string;
  raid: string | null;
  startedAt: string;
  durationMs: number;
  live: boolean;
  expiresAt: string;
  spans: [number, number][];
  moments: { at: number; kind: ReplayEventKind; label: string; amount: number | null }[];
}

/** h:mm:ss (or m:ss): a place in a session that may run for hours. */
export function sessionClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const LENGTHS = [
  { ms: 30_000, label: '30 s' },
  { ms: 60_000, label: '1 min' },
  { ms: 120_000, label: '2 min' },
  { ms: 300_000, label: '5 min' },
];

const KINDS: ReplayEventKind[] = ['kill', 'death', 'drop', 'level', 'hit'];

/**
 * A recorded session (lib/replaySession): its whole length as one bar with the stretches held and its
 * marked moments, a stretch of up to 5 minutes picked on it, that stretch drawn in 3D on request, and
 * "Open in studio" keeping it as a replay of its own (the studio then trims, stitches and exports it).
 * Only a stretch is ever loaded, so a 4-hour session opens as fast as a clip.
 */
export default function SessionBrowser({ session }: { session: SessionView }) {
  const router = useRouter();
  const dur = Math.max(1, session.durationMs);
  const [len, setLen] = useState(() => Math.min(60_000, dur));
  const [from, setFrom] = useState(0);
  const [kinds, setKinds] = useState<Set<ReplayEventKind>>(() => new Set(['kill', 'death', 'drop', 'level']));
  const [shown, setShown] = useState<{ from: number; to: number } | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const span = Math.min(len, dur);
  const to = Math.min(dur, from + span);
  const place = (start: number) => setFrom(Math.max(0, Math.min(Math.round(start), dur - span)));
  const moments = useMemo(() => session.moments.filter((m) => kinds.has(m.kind)), [session.moments, kinds]);
  const inWindow = moments.filter((m) => m.at >= from && m.at <= to).length;

  const fromPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const at = ((e.clientX - r.left) / r.width) * dur;
    place(at - span / 2);
  };

  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push('/');
  };

  const open = async () => {
    setMsg(null);
    setBusy(true);
    const r = await clanFetch(`/api/replays/sessions/${session.id}/cut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, title: title.trim() || undefined }),
    }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { id?: number; error?: string } | null;
    setBusy(false);
    if (!r?.ok || !j?.id) {
      setMsg(j?.error ?? 'Couldn’t keep that stretch. Try again.');
      return;
    }
    router.push(`/replay/${j.id}`);
  };

  const del = async () => {
    if (!sure) {
      setSure(true);
      return;
    }
    const r = await clanFetch(`/api/replays/sessions/${session.id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) back();
    else setMsg('Couldn’t delete it. Try again.');
  };

  const pct = (ms: number) => `${(ms / dur) * 100}%`;
  const started = new Date(session.startedAt);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="session-browser">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2">
        <button type="button" onClick={back} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Back">
          <Icon name="back" size={15} />
          <span className="max-sm:hidden">Back</span>
        </button>
        <span aria-hidden className="h-5 w-px bg-card-border" />
        <span className="ml-1 hidden text-[11px] font-semibold uppercase tracking-[0.12em] text-gold md:inline">Session</span>
        <h1 className="min-w-0 truncate text-sm font-semibold">{session.name}</h1>
        <span className="hidden text-xs tabular-nums text-text-muted sm:inline">
          {started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, {sessionClock(session.durationMs)}
        </span>
        {session.live && <span className="rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red">Recording</span>}
        <button type="button" onClick={del} onBlur={() => setSure(false)} className={`${toolBtn} ml-auto ${sure ? 'border-accent-red/60 text-accent-red' : ''}`}>
          <Icon name="cross" size={11} />
          {sure ? 'Delete the whole session?' : 'Delete'}
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="relative min-h-[240px] flex-1 bg-black">
          {shown ? (
            <Replay3DViewer
              key={`${shown.from}-${shown.to}`}
              id={0}
              src={`/api/replays/sessions/${session.id}/replay?from=${shown.from}&to=${shown.to}`}
              fixture={false}
              bare
              autoplay
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="max-w-sm text-sm text-text-muted">Pick a stretch on the bar below, or a moment from the list, then preview it here or open it in the studio to cut and export.</p>
              <button type="button" className={primaryBtn} onClick={() => setShown({ from, to })}>
                <Icon name="play" size={13} />
                Preview {sessionClock(from)} to {sessionClock(to)}
              </button>
            </div>
          )}
        </main>

        <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-card-border bg-brown-dark lg:max-h-none lg:w-72 lg:border-l lg:border-t-0" aria-label="Moments">
          <div className="flex flex-wrap gap-1 border-b border-card-border p-2">
            {KINDS.map((k) => {
              const on = kinds.has(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setKinds((s) => {
                    const n = new Set(s);
                    if (on) n.delete(k);
                    else n.add(k);
                    return n;
                  })}
                  className={`inline-flex h-6 items-center gap-1.5 rounded border px-1.5 text-[11px] ${on ? 'border-gold/50 text-foreground' : 'border-card-border text-text-dim'}`}
                >
                  <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: EVENT_COLOURS[k] }} />
                  {k === 'hit' ? 'Big hits' : EVENT_LABELS[k]}
                </button>
              );
            })}
          </div>
          <ol className="min-h-0 flex-1 overflow-y-auto p-1">
            {moments.length === 0 && <li className="px-2 py-3 text-[11px] text-text-dim">No moments of these kinds. The bar still holds the whole session.</li>}
            {moments.slice(0, 500).map((m, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => place(m.at - span * 0.3)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-white/[0.04] ${m.at >= from && m.at <= to ? 'bg-gold/[0.06]' : ''}`}
                >
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: EVENT_COLOURS[m.kind] }} />
                  <span className="min-w-0 flex-1 truncate">{m.label}</span>
                  <span className="shrink-0 tabular-nums text-[10px] text-text-dim">{sessionClock(m.at)}</span>
                </button>
              </li>
            ))}
          </ol>
        </aside>
      </div>

      <footer className="shrink-0 border-t border-card-border bg-brown-dark px-3 pb-3 pt-2">
        <div
          ref={bar}
          role="slider"
          tabIndex={0}
          aria-label="Stretch of the session"
          aria-valuemin={0}
          aria-valuemax={Math.round(dur / 1000)}
          aria-valuenow={Math.round(from / 1000)}
          aria-valuetext={`${sessionClock(from)} to ${sessionClock(to)}`}
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            fromPointer(e);
          }}
          onPointerMove={(e) => dragging.current && fromPointer(e)}
          onPointerUp={() => (dragging.current = false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') place(from - span / 2);
            else if (e.key === 'ArrowRight') place(from + span / 2);
            else return;
            e.preventDefault();
          }}
          className="relative h-14 cursor-pointer touch-none select-none rounded border border-card-border bg-black/40 outline-none focus-visible:border-gold/60"
        >
          {session.spans.map(([f, t], i) => (
            <span key={i} aria-hidden className="absolute inset-y-4 bg-white/[0.08]" style={{ left: pct(f), width: pct(Math.max(t - f, dur / 1000)) }} />
          ))}
          {moments.map((m, i) => (
            <span key={i} aria-hidden title={`${sessionClock(m.at)} ${m.label}`} className="absolute top-1 h-2.5 w-[2px] -translate-x-1/2 rounded-sm" style={{ left: pct(m.at), background: EVENT_COLOURS[m.kind] }} />
          ))}
          <span aria-hidden className="absolute inset-y-0 rounded-sm border-2 border-gold bg-gold/15" style={{ left: pct(from), width: pct(Math.max(to - from, dur / 400)) }} />
          <span aria-hidden className="absolute bottom-0.5 left-1.5 text-[10px] tabular-nums text-text-dim">0:00</span>
          <span aria-hidden className="absolute bottom-0.5 right-1.5 text-[10px] tabular-nums text-text-dim">{sessionClock(dur)}</span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Stretch length" className="inline-flex overflow-hidden rounded border border-card-border">
            {LENGTHS.filter((l, i) => i === 0 || l.ms <= dur * 1.5).map((l) => (
              <button
                key={l.ms}
                type="button"
                aria-pressed={len === l.ms}
                onClick={() => {
                  setLen(l.ms);
                  setFrom((f) => Math.max(0, Math.min(f, dur - Math.min(l.ms, dur))));
                }}
                className={`h-7 px-2 text-[11px] ${len === l.ms ? 'bg-gold/15 text-gold' : 'text-text-muted hover:text-foreground'}`}
              >
                {l.label}
              </button>
            ))}
          </div>
          <button type="button" className={toolBtn} onClick={() => place(from - span)} disabled={from <= 0} aria-label="The stretch before">
            <Icon name="stepBack" size={12} />
          </button>
          <span className="text-xs tabular-nums text-foreground/85">
            {sessionClock(from)} to {sessionClock(to)}
          </span>
          <button type="button" className={toolBtn} onClick={() => place(from + span)} disabled={to >= dur} aria-label="The stretch after">
            <Icon name="stepFwd" size={12} />
          </button>
          <span className="text-[11px] text-text-dim">{inWindow === 1 ? '1 moment' : `${inWindow} moments`} in it</span>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button type="button" className={toolBtn} onClick={() => setShown({ from, to })}>
              <Icon name="play" size={12} />
              Preview
            </button>
            <Input aria-label="Name for the clip" placeholder="Name it (optional)" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} className="h-8 w-44 px-2 py-0 text-xs" />
            <button type="button" className={primaryBtn} onClick={open} disabled={busy}>
              <Icon name="scissors" size={13} />
              {busy ? 'Keeping it…' : 'Open in studio'}
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-text-dim" role="status">
          {msg ?? `Kept until ${new Date(session.expiresAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}. Stretches you open in the studio are kept as your own replays and stay after that.`}
        </p>
      </footer>
    </div>
  );
}
