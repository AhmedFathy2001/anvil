// Shared bits of the /staff/boards pages.

import type { BoardStatus } from '@/lib/staffBoardsRules';

export const STATUS_CLS: Record<BoardStatus, string> = {
  running: 'bg-green-500/15 text-green-400',
  upcoming: 'bg-sky-500/15 text-sky-300',
  draft: 'bg-white/5 text-text-muted',
  finished: 'bg-white/5 text-text-dim',
};

/** "Dec 5 to Dec 12", by the stored day (UTC), or what is missing. */
export function dates(start: string | null, end: string | null): string {
  const day = (s: string | null) => {
    if (!s) return null;
    const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };
  const a = day(start);
  const b = day(end);
  if (!a) return 'No start date';
  return b ? `${a} to ${b}` : `From ${a}`;
}

/** Ready-made reasons for stepping into a clan (ManageAsStaff); the clan's owner reads the one picked. */
export const MANAGE_REASONS = ['Helping the clan run this event', 'Fixing a problem with this event', 'Checking a report about this event'];
export const CREATE_REASONS = ['Setting up an event for the clan', 'Testing an event for the clan'];
