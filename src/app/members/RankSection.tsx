/* eslint-disable @next/next/no-img-element -- small game icons and stored stills through our own proxy */
'use client';

import type { Fold, RosterPlayer, RosterUnit } from '@/lib/memberRoster';
import { normalizeRank } from '@/lib/rankRules';
import { statOf } from '@/lib/memberRoster';
import { Face } from './RankBadge';
import { PlayerName, xpWords, type RowProps } from './RosterTable';

/** One rank as the clan list in game shows it: its icon and title, then everyone who holds it. */
export default function RankSection({
  title,
  icon,
  note,
  count,
  units,
  yours = false,
  row,
  isOpen,
  foldOnPhone,
  limit,
  onFold,
}: {
  title: string;
  icon: string | null;
  note?: string;
  count?: number;
  units: RosterUnit[];
  yours?: boolean;
  row: RowProps;
  isOpen: boolean;
  foldOnPhone: boolean;
  limit: number;
  onFold: (f: Fold) => void;
}) {
  const shown = units.slice(0, limit);
  const card = (p: RosterPlayer, player: RosterPlayer) => {
    const xp = statOf(p, 'xp', row.stats);
    const rank = p.altOf != null && !p.isGuest ? row.ranks[normalizeRank(p.rank) ?? '']?.title : null;
    const line = [
      p.altWords ?? (row.markOnAnvil && !p.notOnAnvil && !p.mine && !p.isGuest ? 'On Anvil' : null),
      p.altOf != null && p.isGuest && !player.isGuest ? 'guest' : rank,
      xp != null ? `${xpWords(xp)} XP` : null,
    ].filter(Boolean);
    return row.open(
      p,
      `-mb-px -mr-px flex min-h-[52px] min-w-0 items-center gap-3 border-b border-r border-card-border-soft px-3.5 py-1 transition-colors hover:bg-card-bg-hover ${
        p.mine && p.altOf == null ? 'bg-gold/10' : ''
      }`,
      <>
        <Face name={p.rsn} src={p.face} />
        <span className="min-w-0 leading-tight">
          <PlayerName p={p} row={row} />
          {line.length > 0 && <span className="block truncate text-[12.5px] text-text-muted">{line.join(', ')}</span>}
        </span>
      </>,
    );
  };
  return (
    <section className="mt-3.5 overflow-hidden rounded-xl border border-card-border bg-brown-light">
      <h2>
        <button type="button" onClick={() => onFold(isOpen ? 'shut' : 'open')} aria-expanded={isOpen} className="flex min-h-[54px] w-full items-stretch text-left">
          <span className={`grid w-[60px] shrink-0 place-items-center sm:w-[76px] ${yours ? 'bg-gold/20' : 'bg-tile-bg'}`}>
            {yours ? (
              units[0].player.face ? (
                <img src={units[0].player.face} alt="" width={39} height={39} className="size-[39px] rounded-md object-cover" />
              ) : (
                <Initial name={units[0].player.rsn} />
              )
            ) : icon ? (
              <img src={icon} alt="" width={34} height={34} className="size-[34px] object-contain [image-rendering:pixelated]" />
            ) : (
              <Initial name={title} />
            )}
          </span>
          <span className="min-w-0 flex-1 self-center px-4 py-2.5">
            <span className="display block truncate text-xl font-semibold leading-tight sm:text-2xl">{title}</span>
            {note && <span className="block text-sm text-text-muted">{note}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-4 px-4 text-sm">
            {count != null && <span className="display text-xl font-semibold tabular-nums">{count.toLocaleString('en-US')}</span>}
            <span className="font-semibold text-gold-light max-sm:hidden">{isOpen ? 'Fold' : 'Show'}</span>
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden className={`size-3 text-text-muted sm:hidden ${isOpen ? 'rotate-180' : ''}`}>
              <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
            </svg>
          </span>
        </button>
      </h2>
      {isOpen && (
        <div className={foldOnPhone ? 'max-sm:hidden' : ''}>
          <div className="grid overflow-hidden border-t border-card-border @xl:grid-cols-2 @4xl:grid-cols-3">{shown.flatMap((u) => [u.player, ...u.alts].map((p) => card(p, u.player)))}</div>
          {units.length > shown.length && (
            <button
              type="button"
              onClick={() => onFold('full')}
              className="min-h-11 w-full border-t border-card-border text-center text-sm font-semibold text-gold-light hover:bg-card-bg-hover"
            >
              Show all {units.length.toLocaleString('en-US')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Initial({ name }: { name: string }) {
  return (
    <span aria-hidden className="display text-2xl font-semibold text-gold">
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}
