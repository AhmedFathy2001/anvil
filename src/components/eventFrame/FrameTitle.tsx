import type { ReactNode } from 'react';

/** The event frame's gold-bar section heading (Board Overview, Standings, Latest). */
export default function FrameTitle({
  children,
  aside,
  className = '',
}: {
  children: ReactNode;
  /** Small text or a control beside the heading. */
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
        <span aria-hidden className="h-5 w-1 rounded-full bg-gold" />
        {children}
      </h2>
      {aside}
    </div>
  );
}
