'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import BetaTag from '@/components/BetaTag';
import Input from '@/components/Input';
import { ASPECT_IDS, type AspectId } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon } from './icons';
import { ASPECT_NAMES, ASPECT_SHORT } from './panels';
import { IconButton, Segmented } from './ui';

export type Mode = 'edit' | 'camera' | 'export';
const MODES: { id: Mode; label: string }[] = [
  { id: 'edit', label: 'Edit' },
  { id: 'camera', label: 'Camera' },
  { id: 'export', label: 'Export' },
];

/** The title, shown as text and edited in place. */
function InlineTitle({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const done = (save: boolean) => {
    if (save) onChange(text.trim());
    setEditing(false);
  };
  if (editing)
    return (
      <Input
        ref={field}
        aria-label="Title"
        value={text}
        maxLength={60}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done(true);
          else if (e.key === 'Escape') done(false);
        }}
        className="h-7 w-64 max-w-full px-2 py-0 text-sm"
      />
    );
  return (
    <button
      type="button"
      onClick={() => {
        setText(value);
        setEditing(true);
      }}
      title="Rename (also the title card's words)"
      className="min-w-0 max-w-[22rem] truncate rounded px-2 py-1 text-left text-sm font-medium text-foreground hover:bg-white/[0.05]"
    >
      {value || <span className="text-text-muted">{placeholder}</span>}
    </button>
  );
}

/** The export button and its menu: shape, size, preview, and the sequence. */
function ExportMenu(p: {
  aspect: AspectId;
  onAspect: (a: AspectId) => void;
  quality: '720p' | '1080p';
  onQuality: (q: '720p' | '1080p') => void;
  outLength: number;
  sequenceCount: number;
  sequenceLength: number;
  disabled: boolean;
  /** The whole video. */
  onExport: () => void;
  onPreviewSequence: () => void;
  /** The selected clip alone. */
  onExportClip: () => void;
  onPreview: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('[role="listbox"]')) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const item = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-foreground/90 hover:bg-white/[0.06] disabled:pointer-events-none disabled:opacity-40';
  const run = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  return (
    <div ref={box} className="relative flex">
      <button
        type="button"
        onClick={p.onExport}
        disabled={p.disabled}
        data-testid="studio-export"
        className="inline-flex h-8 items-center gap-1.5 rounded-l bg-gold pl-3 pr-2.5 text-xs font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-40"
      >
        <Icon name="download" size={14} />
        Export
      </button>
      <button
        type="button"
        aria-label="Export options"
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={p.disabled}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 w-7 items-center justify-center rounded-r border-l border-brown-dark/30 bg-gold text-brown-dark hover:bg-gold-light disabled:opacity-40"
      >
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-72 rounded-md border border-card-border bg-card-bg p-2 shadow-2xl shadow-black/60">
          <div className="space-y-2 border-b border-card-border px-1 pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-text-muted">Shape</span>
              <Segmented label="Shape" value={p.aspect} onChange={p.onAspect} options={ASPECT_IDS.map((a) => ({ value: a, label: ASPECT_SHORT[a], title: ASPECT_NAMES[a] }))} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-text-muted">Quality</span>
              <Segmented label="Quality" value={p.quality} onChange={p.onQuality} options={(['720p', '1080p'] as const).map((q) => ({ value: q, label: q }))} />
            </div>
          </div>
          <div className="pt-1.5">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim">
              The video, {p.sequenceCount} clip{p.sequenceCount === 1 ? '' : 's'}, {formatClock(p.sequenceLength)}
            </p>
            <button type="button" role="menuitem" className={item} onClick={run(p.onExport)} data-testid="sequence-export">
              <Icon name="download" size={13} className="text-gold" />
              Export video
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(p.onPreviewSequence)} data-testid="studio-preview-open">
              <Icon name="play" size={13} className="text-text-muted" />
              Preview video
            </button>
            <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim">Selected clip only, {formatClock(p.outLength)}</p>
            <button type="button" role="menuitem" className={item} onClick={run(p.onExportClip)}>
              <Icon name="download" size={13} className="text-text-muted" />
              Export clip
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(p.onPreview)}>
              <Icon name="play" size={13} className="text-text-muted" />
              Preview clip
            </button>
            <p className="px-2 pt-2 text-[10px] leading-snug text-text-dim">Made in your browser, nothing is uploaded.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TopBar(p: {
  title: string;
  titlePlaceholder: string;
  onTitle: (v: string) => void;
  mode: Mode;
  onMode: (m: Mode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onHelp: () => void;
  helpOn: boolean;
  exportMenu: Parameters<typeof ExportMenu>[0];
  /** "Something looks wrong" (components/replay3d/ReplayProblemButton), for a signed-in viewer. */
  report?: ReactNode;
}) {
  const router = useRouter();
  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push('/');
  };
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2">
      <button type="button" onClick={back} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Back">
        <Icon name="back" size={15} />
        <span className="max-sm:hidden">Back</span>
      </button>
      <span aria-hidden className="h-5 w-px bg-card-border" />
      <span className="ml-1 hidden text-[11px] font-semibold uppercase tracking-[0.12em] text-gold md:inline">Studio</span>
      <InlineTitle value={p.title} placeholder={p.titlePlaceholder} onChange={p.onTitle} />
      <BetaTag />

      <nav role="tablist" aria-label="Studio mode" className="mx-auto hidden h-full items-stretch sm:flex">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={p.mode === m.id}
            onClick={() => p.onMode(m.id)}
            className={`relative px-4 text-xs font-medium transition-colors ${p.mode === m.id ? 'text-foreground' : 'text-text-muted hover:text-foreground'}`}
          >
            {m.label}
            {p.mode === m.id && <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 bg-gold" />}
          </button>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-0.5 sm:ml-0">
        {p.report}
        <IconButton icon="undo" label="Undo" kbd="Ctrl+Z" onClick={p.onUndo} disabled={!p.canUndo} />
        <IconButton icon="redo" label="Redo" kbd="Ctrl+Shift+Z" onClick={p.onRedo} disabled={!p.canRedo} />
        <IconButton icon="help" label="Keyboard shortcuts" kbd="?" onClick={p.onHelp} active={p.helpOn} />
        <span aria-hidden className="mx-1.5 h-5 w-px bg-card-border" />
        <ExportMenu {...p.exportMenu} />
      </div>
    </header>
  );
}
