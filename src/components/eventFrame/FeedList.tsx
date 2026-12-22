import type { ReactNode } from 'react';

import LocalTime from '@/components/LocalTime';

export interface FeedLine {
  key: string | number;
  /** A small pill before the line ("Tile", "Pet"). */
  tag: { label: string; cls: string };
  /** The bold lead: a player or team. */
  who: ReactNode;
  text: ReactNode;
  detail?: ReactNode;
  /** Shown in the viewer's own time. */
  at?: string | null;
}

/** The event frame's feed: a tag, who, what happened, and when. */
export default function FeedList({ lines, className }: { lines: FeedLine[]; className?: string }) {
  return (
    <ul className={className}>
      {lines.map((l) => (
        <li key={l.key} className="flex items-baseline justify-between gap-3 border-t border-card-border/60 py-2.5 text-sm">
          <span className="min-w-0">
            <span className={`mr-2 inline-block rounded border px-1.5 py-px align-middle text-[10px] font-bold uppercase tracking-wide ${l.tag.cls}`}>{l.tag.label}</span>
            <b>{l.who}</b> {l.text}
            {l.detail && <span className="ml-1.5 text-text-muted">{l.detail}</span>}
          </span>
          {l.at && <LocalTime date={l.at} format="short" className="shrink-0 text-xs text-text-muted" />}
        </li>
      ))}
    </ul>
  );
}
