'use client';

import { useState } from 'react';
import ClanActivities from './ClanActivities';
import ClanLuck from './ClanLuck';
import MembersDirectory, { type RosterData } from './MembersDirectory';
import { rememberList } from './BackToMembers';
import type { ClanActivityAnalytics } from '@/lib/memberProfile';

// The roster is what people come here for, so it stays the landing view and keeps the length it
// always had. The clue/minigame/collection-log analytics are a whole page of their own — parked on
// a second tab rather than stacked on top of the member list, which pushed the names off screen.
//
// Both tabs render from data the server already sent, so switching costs nothing.

// Each tab is linkable as ?tab=<key> (the roster, the default, drops it), so a link can open on Luck.
type Tab = 'roster' | 'activities' | 'luck' | 'records' | 'lately';
const isTab = (v: unknown): v is Tab => typeof v === 'string' && ['roster', 'activities', 'luck', 'records', 'lately'].includes(v);

const TABS: { key: Tab; label: string }[] = [
  { key: 'roster', label: 'Roster' },
  { key: 'activities', label: 'Clues & minigames' },
  { key: 'luck', label: 'Luck' },
  { key: 'records', label: 'Records' },
  { key: 'lately', label: 'Lately' },
];

export default function MembersTabs({
  roster,
  activities,
  luck,
  lately,
  records,
  initialTab,
}: {
  roster: RosterData;
  /** ?tab= from the URL; anything unknown is the roster. */
  initialTab?: string;
  activities: ClanActivityAnalytics;
  /** Dry streaks + spoons, from synced collection logs (lib/clogLuckBoard). */
  luck: React.ComponentProps<typeof ClanLuck>;
  /**
   * The clan's moments feed, rendered on the server and handed over whole.
   *
   * It reads the drop dataset and the combat-achievement catalogue to write each line — about a
   * megabyte of JSON — so rendering it here would ship all of that to the browser for a tab most
   * visitors never open. As a node it stays on the server, the same way the profile page passes its
   * account-progress card down.
   */
  lately: React.ReactNode;
  /** Clan record holders (components/records). */
  records: React.ReactNode;
}) {
  const [tab, setTabState] = useState<Tab>(isTab(initialTab) ? initialTab : 'roster');
  // The URL follows the tab without a navigation, keeping ?sort and anything else already there.
  const setTab = (t: Tab) => {
    setTabState(t);
    const url = new URL(window.location.href);
    if (t === 'roster') url.searchParams.delete('tab');
    else url.searchParams.set('tab', t);
    url.searchParams.delete('who');
    window.history.replaceState(window.history.state, '', url);
    rememberList(url);
  };

  return (
    <>
      {/* One line on a phone too: the five share its width. */}
      <div className="mb-4 flex justify-between border-b border-card-border max-sm:-mx-1 sm:justify-start sm:gap-7" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px min-h-11 whitespace-nowrap border-b-2 text-[13px] font-medium transition-colors max-sm:px-1 sm:text-[15px] ${
              tab === t.key ? 'border-gold text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'roster' && <MembersDirectory {...roster} onTab={setTab} />}

      {tab === 'activities' && <ClanActivities activities={activities} />}

      {tab === 'luck' && <ClanLuck {...luck} />}

      {tab === 'records' && records}
      {tab === 'lately' && lately}
    </>
  );
}
