import type { ReactNode } from 'react';

import LocalTime from '@/components/LocalTime';

export interface FeedLine {
  key: string | number;
  /** A small pill before the line ("Tile", "Sunk"). */
  tag?: { label: string; cls: string } | null;
  /** A picture before the line. */
  lead?: ReactNode;
  /** The bold start of the line: a player or team. */
  who?: ReactNode;
  whoColor?: string;
  text: ReactNode;
  detail?: ReactNode;
  /** Shown in the viewer's own time. */
  at?: string | null;
  /** The time already in words ("3m ago"), instead of `at`. */
  when?: string;
}

/** The event frame's feed: who, what happened, and when. `compact` is the side card on a game mode. */
export default function FeedList({ lines, compact = false, className = '' }: { lines: FeedLine[]; compact?: boolean; className?: string }) {
  return (
    <ul className={`${compact ? 'space-y-2.5' : ''} ${className}`}>
      {lines.map((l) => (
        <li key={l.key} className={`flex items-baseline justify-between gap-3 text-sm ${compact ? 'leading-snug' : 'border-t border-card-border/60 py-2.5'}`}>
          {l.lead}
          <span className={`min-w-0 ${l.lead ? 'flex-1' : ''}`}>
            {l.tag && <span className={`mr-2 inline-block rounded border px-1.5 py-px align-middle text-[10px] font-bold uppercase tracking-wide ${l.tag.cls}`}>{l.tag.label}</span>}
            {l.who != null && <><b style={l.whoColor ? { color: l.whoColor } : undefined}>{l.who}</b>{' '}</>}
            {l.text}
            {l.detail && <span className="ml-1.5 text-text-muted">{l.detail}</span>}
          </span>
          {l.when ? <span className="shrink-0 text-xs text-text-muted">{l.when}</span> : l.at && <LocalTime date={l.at} format="short" className="shrink-0 text-xs text-text-muted" />}
        </li>
      ))}
    </ul>
  );
}
