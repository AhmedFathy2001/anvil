'use client';

import { useEffect, useMemo, useState } from 'react';

import { agoWords, catchUpDismissKey, catchUpLines, joinedWords, jumpWhere, showCatchUpOnJoin, type CatchUpLine } from '@/lib/liveLayer/catchUp';

import { useLiveLayer } from './LiveLayerProvider';

/** The summary lines at the layer's playhead (only what the picture has shown). */
export function useCatchUp(): CatchUpLine[] {
  const layer = useLiveLayer();
  const part = layer?.part ?? null;
  const stats = layer?.stats ?? null;
  return useMemo(() => (part && stats ? catchUpLines({ part, stats, levels: part.levels }) : []), [part, stats]);
}

function Line({ l, onJump }: { l: CatchUpLine; onJump: (l: CatchUpLine) => void }) {
  const layer = useLiveLayer();
  const where = layer ? jumpWhere(l.ms, { firstMs: layer.tick.firstMs, headMs: layer.tick.headMs }, !!layer.meta?.replay) : 'none';
  return (
    <li className="flex items-center gap-3 rounded-lg bg-card-bg px-3 py-2.5" data-testid="live-catchup-line">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold">{l.title}</p>
        <p className="truncate text-[12px] text-text-muted">
          {l.detail}
          {layer?.tick.headMs != null ? `, ${agoWords(l.ms, layer.tick.headMs)}` : ''}
        </p>
      </div>
      {where === 'none' ? (
        <span className="shrink-0 text-[11.5px] text-text-muted" title="The stream keeps the last 2 minutes; the streamer doesn’t keep a replay">
          Not kept
        </span>
      ) : (
        <button type="button" onClick={() => onJump(l)} className="inline-flex h-8 shrink-0 items-center rounded-md border border-card-border px-2.5 text-xs text-foreground/85 hover:border-gold hover:text-gold">
          {where === 'recording' ? 'Watch replay' : 'Watch'}
        </button>
      )}
    </li>
  );
}

/** The rail's Catch me up tab (canvas B3b): the stream so far; each line jumps to its moment. */
export default function LiveCatchUpPanel() {
  const layer = useLiveLayer();
  const lines = useCatchUp();
  if (!layer) return null;
  return (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3" data-testid="live-layer-catchup">
      {layer.tick.headMs != null && <p className="text-[13px] text-text-muted">{joinedWords(layer.startMs, layer.tick.headMs)}. Here is what happened:</p>}
      {lines.length ? (
        <ol className="space-y-2">
          {lines.map((l) => (
            <Line key={l.key} l={l} onJump={(x) => layer.jump(x.ms, x.title)} />
          ))}
        </ol>
      ) : (
        !layer.notes.length && <p className="text-xs text-text-muted">Nothing to catch up on yet.</p>
      )}
      {layer.notes.length > 0 && (
        <ul className="space-y-1.5" data-testid="live-catchup-notes">
          {layer.notes.map((n) => (
            <li key={n} className="rounded-lg border border-card-border bg-card-bg px-3 py-2 text-[13px]">
              {n}
            </li>
          ))}
        </ul>
      )}
      <p className="pt-1 text-[11.5px] text-text-muted">Replays play the game scene from our data. A video from the streamer’s channel stays where it is.</p>
    </div>
  );
}

/**
 * Catch me up on join (canvas B3a): once, when the stream is at least 15 minutes old; dismissing it
 * remembers that for this stream. "Watch live" is the one filled action.
 */
export function LiveCatchUpCard({ className = '' }: { className?: string }) {
  const layer = useLiveLayer();
  const lines = useCatchUp();
  const [dismissed, setDismissed] = useState(true);
  const key = layer ? catchUpDismissKey(layer.streamKey) : '';
  useEffect(() => {
    try {
      setDismissed(!!key && localStorage.getItem(key) === '1');
    } catch {
      setDismissed(false);
    }
  }, [key]);
  if (!layer || !showCatchUpOnJoin({ streamStartMs: layer.startMs, headMs: layer.tick.headMs, dismissed, lines: lines.length })) return null;
  const close = () => {
    setDismissed(true);
    try {
      localStorage.setItem(key, '1');
    } catch {
      // For this visit.
    }
  };
  return (
    <section className={`w-[360px] max-w-full rounded-xl border border-card-border bg-card-bg/95 p-4 shadow-2xl backdrop-blur-sm ${className}`} data-testid="live-catchup-card" aria-label="Catch me up">
      <p className="text-[15px] font-semibold">{joinedWords(layer.startMs, layer.tick.headMs!)}</p>
      <p className="text-[12px] text-text-muted">What you missed</p>
      <ol className="mt-3 space-y-1.5">
        {lines.map((l) => (
          <Line
            key={l.key}
            l={l}
            onJump={(x) => {
              layer.jump(x.ms, x.title);
              close();
            }}
          />
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-2">
        <span className="text-[11.5px] text-text-muted">Kept in Catch me up</span>
        <button type="button" onClick={close} className="ml-auto inline-flex h-9 items-center rounded-lg bg-gold px-4 text-[13px] font-semibold text-brown-dark hover:bg-gold-light" data-testid="live-catchup-live">
          Watch live
        </button>
      </div>
    </section>
  );
}
