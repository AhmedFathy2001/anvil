'use client';

import type { ReactNode } from 'react';

import { RankIcon } from './shared';

const COLS = 'sm:grid sm:grid-cols-[minmax(9rem,1.1fr)_5.5rem_minmax(0,1.6fr)_minmax(0,2.2fr)_3.5rem] sm:gap-3.5';

export function RankTableHead({ who = true }: { who?: boolean }) {
  return (
    <div className={`hidden pb-2 text-[12.5px] text-text-muted ${COLS}`} aria-hidden>
      <span>Rank</span>
      <span>{who && 'Who has it'}</span>
      <span>What they get</span>
      <span>How to earn it</span>
      <span />
    </div>
  );
}

/** One rank as a line that reads across; pressing it opens `children` underneath. */
export function RankLine({ name, icon, who, gets, earn, open, onToggle, children }: { name: string; icon?: boolean; who: string; gets: ReactNode; earn: ReactNode; open: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <li className="border-t border-card-border-soft">
      <button type="button" aria-expanded={open} onClick={onToggle} className={`group block w-full items-center py-2.5 text-left text-sm ${COLS}`}>
        <span className="flex items-center gap-2 font-semibold">
          {icon && <RankIcon rank={name} />}
          <span className="min-w-0 break-words group-hover:text-gold">{name}</span>
          <span className="ml-auto text-[13px] font-normal text-gold sm:hidden">{open ? 'Close' : 'Change'}</span>
        </span>
        <span className="block text-[13px] text-text-muted max-sm:mt-1">{who}</span>
        <span className="block min-w-0 break-words max-sm:mt-1">
          <span className="text-text-muted sm:hidden">Gets: </span>
          {gets}
        </span>
        <span className="block min-w-0 break-words max-sm:mt-1">
          <span className="text-text-muted sm:hidden">To earn it: </span>
          {earn}
        </span>
        <span className="hidden text-right text-[13px] text-gold sm:block">{open ? 'Close' : 'Change'}</span>
      </button>
      {open && <div className="mb-3 rounded-lg border border-card-border bg-brown-dark p-4">{children}</div>}
    </li>
  );
}

export const Dim = ({ children }: { children: ReactNode }) => <span className="text-text-muted">{children}</span>;

/** "1500 total level, 60 days in the clan", starting with a capital. */
export const sentence = (parts: string[]) => {
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
