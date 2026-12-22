import type { ReactNode } from 'react';

/** The heading inside a card on an event board (Shot feed, Knocked out), with small text on the right. */
export default function FrameCardTitle({ children, aside, className = '' }: { children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-2 ${className}`}>
      <div className="flex items-center gap-2">
        <span aria-hidden className="h-5 w-1 rounded bg-gold" />
        <h3 className="font-semibold text-foreground">{children}</h3>
      </div>
      {aside && <span className="text-xs text-text-muted">{aside}</span>}
    </div>
  );
}
