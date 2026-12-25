'use client';

import { useState } from 'react';
import ClanActivities from './ClanActivities';
import ClanLuck from './ClanLuck';
import MembersDirectory from './MembersDirectory';
import WeekStrip from './WeekStrip';
import { rememberList } from './BackToMembers';
import type { ClanActivityAnalytics, ClanAnalytics, RosterEvent } from '@/lib/memberProfile';
import type { RankLooks } from './RankBadge';
import type { RosterPlayer, RosterStats } from '@/lib/memberRoster';
import type { SupporterLook } from '@/lib/supporterStyle';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';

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
  players,
  stats,
  ranks,
  rankOrder,
  week,
  activities,
  luck,
  supporterLooks,
  boosters = {},
  lately,
  records,
  initialTab,
  hiscores,
}: {
  players: RosterPlayer[];
  stats: RosterStats;
  /** Title and icon of each rank held here, by normalised rank. */
  ranks: RankLooks;
  /** The clan's ranks, most senior first (lib/rankRules effectiveRankOrder). */
  rankOrder: string[];
  /** The week strip: its line, and what it opens to. */
  week: { line: { lead: string; rest: string }; analytics: ClanAnalytics; rosterLog: RosterEvent[]; tracked: number };
  /** Names not on Anvil, read from the hiscores (lib/hiscoresMembers). Clan insiders only. */
  hiscores?: HiscoresRosterView;
  /** ?tab= from the URL; anything unknown is the roster. */
  initialTab?: string;
  /** This clan's boosting characters by name, for the Booster mark (lib/clanBoosts boosterMarks). */
  boosters?: Record<string, number>;
  activities: ClanActivityAnalytics;
  /** Dry streaks + spoons, from synced collection logs (lib/clogLuckBoard). */
  luck: React.ComponentProps<typeof ClanLuck>;
  /** Supporter look (tier and colours) by roster name, supporters only (lib/supporter supporterLooksByName). */
  supporterLooks: Record<string, SupporterLook>;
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

      {tab === 'roster' && (
        <>
          <WeekStrip {...week} supporterLooks={supporterLooks} heat={heatOf(players, stats.streaks)} hiscores={hiscores} />
          <MembersDirectory players={players} stats={stats} ranks={ranks} rankOrder={rankOrder} supporterLooks={supporterLooks} boosters={boosters} hiscores={hiscores} />
        </>
      )}

      {tab === 'activities' && <ClanActivities activities={activities} />}

      {tab === 'luck' && <ClanLuck {...luck} />}

      {tab === 'records' && records}
      {tab === 'lately' && lately}
    </>
  );
}

/** Clan heat from the streaks the page already has: the share of members (not guests) on a weekly streak. */
function heatOf(players: RosterPlayer[], streaks: Record<string, number>): number {
  const members = players.filter((p) => !p.isGuest && p.altOf == null);
  const on = members.filter((p) => (streaks[p.rsn] ?? 0) > 0).length;
  return members.length ? Math.round((on / members.length) * 100) : 0;
}
