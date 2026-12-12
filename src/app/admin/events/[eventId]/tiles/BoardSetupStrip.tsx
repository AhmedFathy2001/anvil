'use client';

// The board's type and size, at the top of the tiles page instead of buried in Settings. Both can
// change until the event starts. A type change that keeps the shape only swaps the rules; a size
// change on the same type resizes in place (action 'resize', every tile keeps its settings); a type
// change that moves the shape rebuilds through change-mode, which keeps titles and icons and resets
// every other per-tile setting, so that one asks first.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/Select';
import NumberInput from '@/components/NumberInput';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import { EVENT_MODES, modeKeyFor, rawRules, rulesForMode, rulesPatchForMode, type EventMode } from '@/lib/eventModes';
import type { Event } from '@/lib/types';

/** Square-grid types: the size is rows, and columns when the board supports rectangles. */
function sizeWords(square: boolean, cols: number, rows: number, noun: string): string {
  return square ? `${cols} by ${rows}` : `${rows} ${noun}${rows === 1 ? '' : 's'}`;
}

const stepBtn =
  'w-11 h-11 grid place-items-center rounded-lg border border-card-border bg-brown-dark text-lg font-bold text-foreground hover:border-gold/50 disabled:opacity-40';

/** − field + for one dimension. Top level so typing in the field keeps its focus across renders. */
function Stepper({ label, value, set, min, max, locked }: { label: string; value: number; set: (n: number) => void; min: number; max: number; locked: boolean }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" className={stepBtn} disabled={locked || value <= min} onClick={() => set(Math.max(min, value - 1))} aria-label={`Fewer ${label.toLowerCase()}`}>
        −
      </button>
      <NumberInput value={value} onChange={set} min={min} max={max} disabled={locked} aria-label={label} className="w-16 h-11 text-center bg-brown-dark border border-card-border rounded-lg text-base font-bold text-foreground focus:border-gold focus:outline-none" />
      <button type="button" className={stepBtn} disabled={locked || value >= max} onClick={() => set(Math.min(max, value + 1))} aria-label={`More ${label.toLowerCase()}`}>
        +
      </button>
    </div>
  );
}

export default function BoardSetupStrip({
  event,
  locked,
  tileCount,
  blankCount,
  noun,
  poolLine = null,
}: {
  event: Event;
  /** Started (or force-ended): type and size are fixed. */
  locked: boolean;
  /** Board tiles (missions excluded). */
  tileCount: number;
  /** Blank "Tile N" placeholders among them. */
  blankCount: number;
  noun: string;
  /** A draw pool's live state ("4 open, 20 waiting to be drawn."), once the event runs. */
  poolLine?: string | null;
}) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const currentMode = modeKeyFor(event.format, event.scoringMode, event.rules);
  // Rectangular grids arrive with events.board_cols; until then a grid is square.
  const storedCols = (event as Event & { boardCols?: number | null }).boardCols;
  // Only classic bingo takes columns by rows; battleship and the rest stay square or a count.
  const rectSupported = storedCols !== undefined;
  const currentCols = storedCols ?? event.boardSize;
  const [mode, setMode] = useState<EventMode>(currentMode);
  const [rows, setRows] = useState(event.boardSize);
  const [cols, setCols] = useState(currentCols);
  const [saving, setSaving] = useState(false);
  const meta = EVENT_MODES.find((m) => m.key === mode)!;
  const rectReady = rectSupported && mode === 'classic';
  const square = meta.square;
  const shownCols = square ? (rectReady ? cols : rows) : rows;
  const total = square ? shownCols * rows : rows;
  const dirty = mode !== currentMode || rows !== event.boardSize || (square && rectReady && cols !== currentCols);
  const filled = Math.max(0, tileCount - blankCount);
  const pct = tileCount ? Math.round((filled / tileCount) * 100) : 0;

  function pickMode(next: string) {
    const m = EVENT_MODES.find((x) => x.key === next);
    if (!m) return;
    setMode(m.key);
    // Keep the size when it fits the new type, else its default.
    const keep = m.square === EVENT_MODES.find((x) => x.key === currentMode)?.square && event.boardSize >= m.min && event.boardSize <= m.max;
    setRows(keep ? event.boardSize : m.default);
    setCols(keep ? currentCols : m.default);
  }

  function reset() {
    setMode(currentMode);
    setRows(event.boardSize);
    setCols(currentCols);
  }

  async function apply() {
    if (square && total > 1000) {
      notify(`A board holds up to 1000 tiles. ${shownCols} by ${rows} is ${total}.`, 'error');
      return;
    }
    if (rows < meta.min || rows > meta.max) {
      notify(`${meta.label} takes ${meta.min} to ${meta.max}${square ? ' rows' : ` ${noun}s`}.`, 'error');
      return;
    }
    const sameShape =
      meta.format === event.format &&
      meta.scoringMode === event.scoringMode &&
      rows === event.boardSize &&
      (!square || !rectReady || cols === currentCols);
    setSaving(true);
    try {
      let res: Response;
      if (sameShape) {
        res = await clanFetch(`/api/events/${event.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rules: rulesPatchForMode(mode, rawRules(event.rules)) }),
        });
      } else if (mode === currentMode) {
        // Same type, new size: resized in place, every tile keeps its settings. Shrinking only
        // drops blank squares; the server refuses if a written one would fall off.
        res = await clanFetch(`/api/events/${event.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resize', boardSize: rows, ...(square && rectReady ? { boardCols: cols } : {}) }),
        });
      } else {
        const ok = await confirm({
          title: `Make this ${meta.label}, ${sizeWords(square, shownCols, rows, noun)}?`,
          body: `The board is rebuilt at ${total} ${noun}s. Titles and icons stay where their squares still exist; points, tracking and goals on each ${noun} reset.`,
          confirmLabel: 'Rebuild the board',
        });
        if (!ok) return;
        res = await clanFetch(`/api/events/${event.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'change-mode',
            format: meta.format,
            scoringMode: meta.scoringMode,
            boardSize: rows,
            ...(square && rectReady ? { boardCols: cols } : {}),
            rules: rulesForMode(mode),
          }),
        });
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Could not change the board.', 'error');
        return;
      }
      notify(sameShape ? `This is now ${meta.label}.` : mode === currentMode ? `The board is now ${sizeWords(square, shownCols, rows, noun)}.` : `Rebuilt as ${meta.label}, ${sizeWords(square, shownCols, rows, noun)}.`);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="The board's type and size" className="rounded-xl border border-card-border bg-card-bg px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-[12rem] flex-1 sm:flex-none sm:w-60">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Type</span>
          <Select
            value={mode}
            onChange={pickMode}
            disabled={locked}
            ariaLabel="Board type"
            options={EVENT_MODES.map((m) => ({ value: m.key, label: m.label }))}
          />
        </div>
        <div>
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">
            {square ? 'Size' : meta.sizeLabel}
          </span>
          {square ? (
            <div className="flex flex-wrap items-center gap-2">
              {rectReady && (
                <>
                  <Stepper min={meta.min} max={meta.max} locked={locked} label="Columns" value={cols} set={setCols} />
                  <span className="text-text-muted text-sm">by</span>
                </>
              )}
              <Stepper min={meta.min} max={meta.max} locked={locked} label={rectReady ? 'Rows' : 'Squares per side'} value={rows} set={(n) => { setRows(n); if (!rectReady) setCols(n); }} />
            </div>
          ) : (
            <Stepper min={meta.min} max={meta.max} locked={locked} label={meta.sizeLabel} value={rows} set={setRows} />
          )}
        </div>
        <div className="flex-1 min-w-[12rem]">
          <div className="flex justify-between text-xs mb-1">
            <span className="text-text-muted">Filled</span>
            <span className="font-semibold">
              {filled} of {tileCount}
            </span>
          </div>
          <div className="h-2 rounded-full bg-brown-dark overflow-hidden">
            <div className="h-2 rounded-full bg-gold" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-xs text-text-muted mt-1">
            {locked
              ? 'Type and size are fixed once the event starts.'
              : blankCount
                ? `${blankCount} blank ${blankCount === 1 ? noun : `${noun}s`} left to write.`
                : `Every ${noun} is written.`}
            {poolLine && ` ${poolLine}`}
          </p>
        </div>
      </div>
      {dirty && !locked && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-card-border pt-3">
          <p className="text-sm flex-1 min-w-[14rem]">
            {meta.label}, {sizeWords(square, shownCols, rows, noun)}
            {square ? ` (${total} squares)` : ''}. {meta.blurb}
          </p>
          <button type="button" onClick={reset} disabled={saving} className="min-h-11 px-4 rounded-lg border border-card-border text-sm text-text-muted hover:text-foreground">
            Cancel
          </button>
          <button type="button" onClick={() => void apply()} disabled={saving} className="min-h-11 px-4 rounded-lg bg-gold text-brown-dark text-sm font-bold hover:bg-gold/90 disabled:opacity-60">
            {saving ? 'Saving…' : 'Apply'}
          </button>
        </div>
      )}
    </section>
  );
}
