'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ClanPulse from './ClanPulse';
import RosterSources from './RosterSources';
import { rememberList } from './BackToMembers';
import type { ClanAnalytics, RosterEvent } from '@/lib/memberProfile';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';
import type { SupporterLook } from '@/lib/supporterStyle';

/**
 * The clan's week over the roster: one line, which opens to the numbers, roster changes, the year and
 * where it all comes from. Open is part of the address (?week=1), so a trip to a profile keeps it.
 */
export default function WeekStrip({
  line,
  analytics,
  rosterLog,
  tracked,
  supporterLooks,
  heat,
  hiscores,
}: {
  line: { lead: string; rest: string };
  analytics: ClanAnalytics;
  rosterLog: RosterEvent[];
  tracked: number;
  supporterLooks: Record<string, SupporterLook>;
  /** Percent of members on a weekly activity streak. */
  heat: number;
  hiscores?: HiscoresRosterView;
}) {
  const params = useSearchParams();
  const [open, setOpen] = useState(params.get('week') === '1');
  const toggle = () => {
    const next = !open;
    setOpen(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('week', '1');
    else url.searchParams.delete('week');
    window.history.replaceState(window.history.state, '', url);
    rememberList(url);
  };
  const c = hiscores?.counts;
  return (
    <section id="clan-week" className="mb-4 scroll-mt-24 rounded-[10px] border border-card-border bg-card-bg">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-4 px-4 py-2.5 text-left text-sm">
        <span className="min-w-0">
          <b className="font-semibold">{line.lead}</b> <span className="text-text-muted">{line.rest}</span>
          {c && c.anvil < c.total && (
            <span className="text-text-muted max-sm:hidden">
              {' '}
              {c.anvil.toLocaleString('en-US')} of {c.total.toLocaleString('en-US')} players are on Anvil.
            </span>
          )}
        </span>
        <span className="ml-auto shrink-0 font-semibold text-gold-light">
          {open ? 'Close' : <><span className="sm:hidden">Open</span><span className="max-sm:hidden">Week and activity</span></>}
        </span>
      </button>
      {open && (
        <div className="border-t border-card-border p-4 sm:p-[18px]">
          <ClanPulse analytics={analytics} rosterLog={rosterLog} tracked={tracked} supporterLooks={supporterLooks} heat={heat}>
            {c && <RosterSources counts={c} />}
          </ClanPulse>
        </div>
      )}
    </section>
  );
}
