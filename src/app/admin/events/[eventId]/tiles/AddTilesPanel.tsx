'use client';

// Every way to add tiles, laid out on the page rather than in a menu: the paste box (or a dropped
// .txt) first, the generators beside it, the file and library round-trips as a quiet row of links.
// When nothing can be added it says why once, instead of greying out every item with the same reason.

import { useRef, useState } from 'react';

type Generator = 'board' | 'library' | 'clog' | 'skill' | 'boss';

const SOURCES: { key: Generator; name: string; what: string; tint: string; path: string }[] = [
  { key: 'library', name: 'Task library', what: 'Draw tiles other hosts made', tint: 'text-gold bg-gold/15', path: 'M4 5h6v14H4zM14 5h6v14h-6z' },
  { key: 'clog', name: 'Collection log page', what: 'Every item on a page', tint: 'text-sky-300 bg-sky-400/15', path: 'M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM9 8h6M9 12h6' },
  { key: 'skill', name: 'Skill XP', what: 'XP goals per skill', tint: 'text-accent-green-light bg-accent-green/15', path: 'M4 18l5-6 4 4 7-9' },
  { key: 'boss', name: 'Boss KC and times', what: 'Kills or speed runs', tint: 'text-red-300 bg-red-400/15', path: 'M12 3a7 7 0 0 0-4 12.7V19h8v-3.3A7 7 0 0 0 12 3zM10 21h4' },
];

export interface FileLink {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export default function AddTilesPanel({
  generate = true,
  canAdd,
  offReason,
  noun,
  onList,
  onGenerator,
  files,
  library,
}: {
  /** Offer the generator here. Off while it is already open above. */
  generate?: boolean;
  canAdd: boolean;
  /** Why nothing can be added right now (full grid, started, locked). */
  offReason?: string;
  noun: string;
  /** Open Quick add with this list (typed here or read from a .txt). */
  onList: (text: string) => void;
  onGenerator: (g: Generator) => void;
  files: FileLink[];
  library: FileLink[];
}) {
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState('');
  const txtRef = useRef<HTMLInputElement>(null);

  async function readTxt(file: File | undefined) {
    setFileError('');
    if (!file) return;
    if (!/\.txt$/i.test(file.name) && file.type && !file.type.startsWith('text/')) {
      setFileError('That is not a text file. Spreadsheets go through Upload CSV or Excel below.');
      return;
    }
    if (file.size > 512_000) {
      setFileError('That file is too big for a list. Keep it under 500 KB.');
      return;
    }
    const body = await file.text();
    if (!body.trim()) {
      setFileError('That file is empty.');
      return;
    }
    onList(body);
  }

  return (
    <section id="add-tiles-panel" aria-labelledby="add-tiles-title" className="rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="add-tiles-title" className="font-bold flex items-center gap-2">
          <span className="w-1 h-4 bg-gold rounded-full" aria-hidden />
          Add {noun}s
        </h3>
        {canAdd && <span className="text-xs text-text-muted">Fills blank squares first</span>}
      </div>

      {!canAdd && offReason && (
        <p className="rounded-lg border border-gold/30 bg-gold/5 px-3 py-2.5 text-sm">{offReason}</p>
      )}

      {canAdd && generate && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-gold/[0.06] p-3 sm:p-4">
          <p className="min-w-0 text-sm">
            <b className="block text-base">Generate them for me</b>
            <span className="text-text-muted">Bosses, raids, skills and drops, weighed by how long they really take. Reroll until you like it.</span>
          </p>
          <button type="button" onClick={() => onGenerator('board')} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-bold text-brown-dark hover:bg-gold-light">
            Generate {noun}s
          </button>
        </div>
      )}

      {canAdd && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void readTxt(e.dataTransfer.files?.[0]);
            }}
            className={`flex flex-col gap-2 rounded-xl border-[1.5px] border-dashed p-3 transition-colors ${dragging ? 'border-gold bg-gold/5' : 'border-gold/30 bg-brown-dark'}`}
          >
            <label htmlFor="add-tiles-paste" className="text-sm font-semibold">
              Paste a list, or drop a .txt
            </label>
            <textarea
              id="add-tiles-paste"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              placeholder={'Five ToA purples\n<0:52 Araxxor\nAny Virtus piece'}
              className="w-full resize-y rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm leading-6 focus:border-gold focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onList(text)}
                className="min-h-11 rounded-lg bg-gold px-4 text-sm font-bold text-brown-dark hover:bg-gold/90"
              >
                {text.trim() ? 'Match my list' : 'Open quick add'}
              </button>
              <button
                type="button"
                onClick={() => txtRef.current?.click()}
                className="min-h-11 rounded-lg border border-card-border px-3 text-sm text-text-muted hover:text-foreground hover:border-gold/40"
              >
                Choose a .txt file
              </button>
              <input
                ref={txtRef}
                type="file"
                accept=".txt,text/plain"
                className="hidden"
                onChange={(e) => {
                  void readTxt(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            {fileError ? (
              <p className="text-xs text-red-400">{fileError}</p>
            ) : (
              <p className="text-xs text-text-muted">One {noun} per line. Each line is matched to an item, boss, time or skill.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 content-start">
          {SOURCES.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => onGenerator(g.key)}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-card-border bg-brown-dark p-3 text-left transition-colors hover:border-gold/50"
            >
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${g.tint}`} aria-hidden>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={g.path} />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{g.name}</span>
                <span className="block text-xs text-text-muted">{g.what}</span>
              </span>
            </button>
          ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-card-border pt-2 text-sm">
        <span className="text-text-muted">Files:</span>
        {files.map((f) => (
          <button key={f.label} type="button" onClick={f.onClick} disabled={f.disabled} className="min-h-9 text-foreground/80 underline-offset-2 hover:text-gold hover:underline disabled:opacity-50">
            {f.label}
          </button>
        ))}
        <span className="text-text-muted sm:ml-3">Library:</span>
        {library.map((f) => (
          <button key={f.label} type="button" onClick={f.onClick} disabled={f.disabled} className="min-h-9 text-foreground/80 underline-offset-2 hover:text-gold hover:underline disabled:opacity-50">
            {f.label}
          </button>
        ))}
      </div>
    </section>
  );
}
