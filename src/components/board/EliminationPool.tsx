// Elimination's shrinking pool (lib/gameModes/elimination): every tile of the event, struck through
// once its round closed, live in this round, locked until its round. Shared by the event page's board
// (components/board/EliminationBoard) and the landing's format card.
//
// NO 'use client' and no hooks, so it renders on the server where it can.

import ThingIcon from '@/components/ThingIcon';
import type { EliminationView } from '@/lib/gameModes/eliminationDb';

function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="flex items-center gap-2">
        <div className="w-1 h-5 bg-gold rounded" />
        <h3 className="font-semibold text-foreground">{children}</h3>
      </div>
      {aside && <span className="text-xs text-text-muted">{aside}</span>}
    </div>
  );
}

export default function EliminationPool({ v, compact = false }: { v: Pick<EliminationView, 'pool' | 'phase' | 'roundTotal'>; compact?: boolean }) {
  const all = v.pool.filter((t) => t.state !== 'spare');
  // The landing's card: whole rows of a size you can read, five across, or six when there are more.
  const across = all.length <= 15 ? 5 : 6;
  const shown = compact ? all.slice(0, across === 5 ? 15 : 24) : all;
  const gone = shown.filter((t) => t.state === 'gone').length;
  const sealed = shown.filter((t) => t.state === 'hidden').length;
  return (
    <div className={compact ? '' : 'rounded-xl border border-card-border bg-card-bg p-4 space-y-3'}>
      {!compact && <SectionTitle aside={v.phase === 'setup' ? `${sealed} tiles over ${v.roundTotal} ${v.roundTotal === 1 ? 'round' : 'rounds'}` : `${gone} gone, ${sealed} sealed`}>The board shrinks</SectionTitle>}
      <div className={`grid gap-1.5 ${compact ? '' : 'grid-cols-[repeat(auto-fill,minmax(44px,1fr))]'}`} style={compact ? { gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` } : undefined}>
        {shown.map((t, i) => (
          <div
            key={i}
            title={t.label ?? (t.round ? (t.round === v.roundTotal ? 'Sealed until the final' : `Sealed until round ${t.round}`) : 'Sealed')}
            className={`relative flex aspect-square min-h-11 items-center justify-center rounded-lg border ${
              t.state === 'live' ? 'border-gold bg-[#2a2117]' : t.state === 'gone' ? 'border-card-border bg-[#141010] opacity-35' : 'border-dashed border-card-border bg-brown-dark/50'
            }`}
          >
            {t.state === 'hidden' ? (
              <span className="flex flex-col items-center text-[10px] leading-tight text-text-muted">
                <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-current opacity-70"><path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7zm1.5 0h3V5a1.5 1.5 0 0 0-3 0z" /></svg>
                {t.round === v.roundTotal ? 'Final' : t.round ? `R${t.round}` : ''}
              </span>
            ) : (
              <>
                <ThingIcon src={t.icon} alt={compact ? '' : t.label ?? ''} size={compact ? 38 : 30} />
                {t.state === 'gone' && <span aria-hidden className="absolute left-1 right-1 top-1/2 h-0.5 -rotate-[20deg] bg-[#b7442c]" />}
              </>
            )}
          </div>
        ))}
      </div>
      {!compact && <p className="text-xs text-text-muted">
        Each round opens a few tiles and closes them at the cut, done or not. The hardest come first, so later rounds are short and frantic. Struck-through tiles are gone; locked ones open in their round.
      </p>}
    </div>
  );
}
