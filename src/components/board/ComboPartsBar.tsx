import { cn } from '@/lib/utils';
import type { ComboSegment } from '@/lib/comboPartView';

/**
 * A combo's bar in segments, one per part, each filled to that part's own progress (lib/comboPartView
 * comboSegments). A mix part's segment is as wide as its weight. Done parts are green.
 */
export default function ComboPartsBar({ segments, className, label }: { segments: ComboSegment[]; className?: string; label: string }) {
  return (
    <div role="img" aria-label={label} className={cn('flex w-full gap-px', className)}>
      {segments.map((s) => (
        <div key={s.id} className="h-full min-w-0 overflow-hidden bg-brown-dark/70" style={{ flexGrow: s.grow, flexBasis: 0 }}>
          <div
            className="h-full transition-all duration-500"
            style={{
              width: `${s.pct}%`,
              background: s.done ? 'linear-gradient(90deg, #22c55e, #4ade80)' : 'linear-gradient(90deg, #eab308cc, #eab308)',
            }}
          />
        </div>
      ))}
    </div>
  );
}
