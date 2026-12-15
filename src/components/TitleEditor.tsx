'use client';

import { useState } from 'react';
import { twMerge } from 'tailwind-merge';

import Input from '@/components/Input';
import { TITLE_MAX } from '@/lib/replayTitleRules';

/**
 * A title its owner can change in place (a live stream's, a recording's): the title as plain text with a
 * Rename button, then a text box with Save and Cancel. Enter saves, Escape cancels; an empty box clears the
 * title (the default name shows again). `onSave` answers the error to show, or null when it saved.
 */
export default function TitleEditor({
  value,
  shown,
  placeholder,
  onSave,
  disabled = false,
  label = 'Title',
  className,
  textClassName,
  as: Tag = 'span',
  testid,
}: {
  /** The stored title (null: none yet). */
  value: string | null;
  /** What shows when not editing (the title, or the default name). Nothing: only the button shows. */
  shown?: string | null;
  placeholder?: string;
  onSave: (next: string | null) => Promise<string | null>;
  disabled?: boolean;
  label?: string;
  className?: string;
  textClassName?: string;
  as?: 'span' | 'h1' | 'p';
  testid?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setDraft(value ?? '');
    setError(null);
    setEditing(true);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const err = await onSave(draft.trim() ? draft : null).catch(() => 'Could not reach Anvil.');
    setBusy(false);
    if (err) setError(err);
    else setEditing(false);
  };

  if (!editing) {
    return (
      <span className={twMerge('inline-flex min-w-0 items-center gap-2', className)} data-testid={testid}>
        {shown ? <Tag className={twMerge('min-w-0 truncate', textClassName)}>{shown}</Tag> : null}
        <button
          type="button"
          onClick={open}
          disabled={disabled}
          className="shrink-0 rounded-md border border-card-border px-2 py-0.5 text-[11px] text-text-muted hover:border-gold/50 hover:text-gold disabled:opacity-50"
          aria-label={shown ? `Rename ${shown}` : `Add a ${label.toLowerCase()}`}
        >
          {shown ? 'Rename' : `Add a ${label.toLowerCase()}`}
        </button>
      </span>
    );
  }
  return (
    <span className={twMerge('inline-flex min-w-0 flex-wrap items-center gap-2', className)} data-testid={testid}>
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setEditing(false);
          }
        }}
        maxLength={TITLE_MAX}
        placeholder={placeholder}
        aria-label={label}
        autoFocus
        disabled={busy}
        className="w-64 max-w-full py-1 text-xs"
      />
      <button type="button" onClick={() => void save()} disabled={busy} className="rounded-md border border-gold/50 px-2.5 py-1 text-xs font-semibold text-gold hover:bg-gold/10 disabled:opacity-50">
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={() => setEditing(false)} disabled={busy} className="rounded-md border border-card-border px-2.5 py-1 text-xs text-text-muted hover:text-foreground disabled:opacity-50">
        Cancel
      </button>
      {error && <span className="w-full text-[11px] text-accent-red">{error}</span>}
    </span>
  );
}
