'use client';

import { useState, type ReactNode } from 'react';

import { Icon, type IconName } from './icons';

/** Small secondary button (panels, rows). */
export const toolBtn =
  'inline-flex h-7 items-center justify-center gap-1.5 rounded border border-card-border bg-white/[0.02] px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:border-gold/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-40';
/** The one primary action in a place. */
export const primaryBtn =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded bg-gold px-3 text-xs font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:pointer-events-none disabled:opacity-40';

/** A square icon button for toolbars. */
export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  kbd,
  size = 'md',
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  kbd?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={kbd ? `${label} (${kbd})` : label}
      className={`inline-flex shrink-0 items-center justify-center rounded transition-colors disabled:opacity-35 ${size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'} ${
        active ? 'bg-gold/15 text-gold' : 'text-foreground/70 hover:bg-white/[0.06] hover:text-foreground'
      }`}
    >
      <Icon name={icon} size={size === 'sm' ? 14 : 16} />
    </button>
  );
}

/** A collapsible inspector section: a header row, then label-left / control-right rows. */
export function Section({ title, icon, children, defaultOpen = true, aside }: { title: string; icon: IconName; children: ReactNode; defaultOpen?: boolean; aside?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-card-border">
      <div className="flex h-9 items-center gap-2 pl-2 pr-3">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[11px] font-semibold uppercase tracking-[0.1em] text-foreground/80 hover:text-foreground">
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="text-text-dim" />
          <Icon name={icon} size={13} className="text-gold/80" />
          <span className="truncate">{title}</span>
        </button>
        {aside}
      </div>
      {open && <div className="space-y-2 px-3 pb-3">{children}</div>}
    </section>
  );
}

/** One inspector row: a muted label on the left, the control on the right. */
export function Row({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="grid min-h-7 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
      <span className="truncate text-[11px] text-text-muted" title={typeof label === 'string' ? label : undefined}>
        {label}
      </span>
      <div className="flex min-w-0 items-center justify-end gap-1.5">
        {children}
        {hint && <span className="shrink-0 text-[11px] tabular-nums text-text-dim">{hint}</span>}
      </div>
    </div>
  );
}

/** A panel's title strip (left and right panels). */
export function PanelHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-card-border px-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">{title}</h2>
      <div className="ml-auto flex items-center gap-1">{children}</div>
    </div>
  );
}

/** A segmented control for two to four short options (custom, not a native radio). */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-7 overflow-hidden rounded border border-card-border text-[11px]">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`px-2 tabular-nums transition-colors ${i ? 'border-l border-card-border' : ''} ${value === o.value ? 'bg-gold/15 text-gold' : 'text-text-muted hover:bg-white/[0.04] hover:text-foreground'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-card-border bg-black/30 px-1 font-mono text-[10px] text-text-muted">{children}</kbd>;
}

/** Classes for the site's Select at the inspector's row height. */
export const selectSm = 'w-full [&>button]:h-7 [&>button]:px-2 [&>button]:py-0 [&>button]:text-xs';
