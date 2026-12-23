'use client';

/** Two or more views of the same thing, one at a time: Board or Tiles, Standings or Latest. */
export default function ViewSwitch<K extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: K;
  onChange: (v: K) => void;
  options: { key: K; label: string; count?: number }[];
  /** What is being switched, for a screen reader. */
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto rounded-lg border border-card-border bg-brown-dark/50 p-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm transition-colors sm:min-h-8 ${
            value === o.key ? 'bg-gold/15 font-semibold text-gold' : 'text-text-muted hover:text-foreground'
          }`}
        >
          {o.label}
          {o.count != null && <span className="text-xs tabular-nums opacity-70">{o.count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}
