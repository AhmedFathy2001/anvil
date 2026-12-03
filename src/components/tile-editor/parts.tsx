'use client';

// Small pieces the tile editor's sections share: a labelled section, a pill radio group with arrow
// keys, the "Coming soon" chip and a toggle card.

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

/** Visible focus and a 44px touch target (36px with a mouse): every control here uses it. */
export const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';
export const TAP = 'min-h-11 sm:min-h-9';

export function EditorSection({ title, hint, children, id }: { title: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  const auto = useId();
  const hid = `${id ?? auto}-h`;
  return (
    <section aria-labelledby={hid} className="space-y-2">
      <div>
        <h3 id={hid} className="text-base font-semibold text-foreground">
          {title}
        </h3>
        {hint && <p className="text-xs text-text-muted mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** "Coming soon": the feature needs the next Anvil plugin (lib/pluginFeatureGate). */
export function ComingSoonChip({ className = '' }: { className?: string }) {
  return (
    <span
      title="Needs the next Anvil plugin update"
      className={`inline-flex shrink-0 items-center rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[10px] font-medium leading-none text-sky-200 ${className}`}
    >
      Coming soon
    </span>
  );
}

export interface PillOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Shown after the label, inside the pill. */
  extra?: ReactNode;
  disabled?: boolean;
}

/**
 * One choice of several, as pills: a radio group that Tab reaches once and the arrow keys move
 * through (the WAI radio group pattern).
 */
export function PillGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  size = 'md',
  selectOnArrow = true,
}: {
  label: string;
  options: PillOption<T>[];
  value: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
  size?: 'md' | 'sm';
  /** False where picking costs something (a type switch clears the old settings): arrows only move focus. */
  selectOnArrow?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  const move = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let n = 1; n <= options.length; n++) {
      const j = (i + step * n + options.length) % options.length;
      if (!options[j].disabled) {
        refs.current[j]?.focus();
        if (selectOnArrow) onChange(options[j].value);
        return;
      }
    }
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={i === at ? 0 : -1}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => move(e, i)}
            className={`${TAP} ${FOCUS} inline-flex items-center gap-1.5 rounded-full border ${size === 'sm' ? 'px-3 text-xs' : 'px-3.5 text-sm'} transition-colors disabled:opacity-50 ${
              on ? 'border-gold bg-gold/15 text-gold' : 'border-card-border bg-brown-dark/60 text-foreground/85 hover:border-gold/50'
            }`}
          >
            {o.label}
            {o.extra}
          </button>
        );
      })}
    </div>
  );
}

/** A pill that toggles on and off on its own (a pick of several). */
export function TogglePill({ on, onClick, children, disabled, label }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`${TAP} ${FOCUS} inline-flex items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors disabled:opacity-50 ${
        on ? 'border-gold bg-gold/15 text-gold' : 'border-card-border bg-brown-dark/60 text-foreground/85 hover:border-gold/50'
      }`}
    >
      {children}
    </button>
  );
}

/** One stat in the side rail. */
export function RailStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-3">
      <p className="text-xs font-medium text-text-muted">{label}</p>
      <div className="mt-0.5 text-sm text-foreground">{children}</div>
    </div>
  );
}
