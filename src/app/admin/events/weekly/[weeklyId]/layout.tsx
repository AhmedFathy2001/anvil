import { huntStat } from '@/lib/itemHunt';
import { huntStandings } from '@/lib/itemHuntDb';
import { enteredWord } from '@/lib/weeklyCountWords';
import { requireClan } from '@/lib/clanContext';
import { notFound } from 'next/navigation';
import EventLifecycleBar from '../../[eventId]/EventLifecycleBar';
import { getWeeklyCounts, getWeeklyRow } from '@/lib/weeklyWorkspace';
import { weeklyBadge, weeklyLifecycleSteps, weeklyStage } from '@/lib/weeklyStage';
import { weeklyRailGroups } from '@/lib/eventRail';
import RailHere from '@/components/shell/RailHere';
import { weeklyMetricLabel } from '@/lib/weeklyLabels';
import ClanLink from '@/components/ClanLink';
import { CompetitionTabs } from '@/components/weekly/CompetitionFeed';
import { weeklyStaffTabs } from '@/lib/weeklyStaffTabs';
import RepeatBar from '@/components/weekly/RepeatBar';
import { repeatState } from '@/lib/weeklyRepeat';
import { verifyUser } from '@/lib/auth';
import { redirectFor } from '@/lib/adminAccess';
import { creatorAway } from '@/lib/creatorGuard';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

/**
 * A weekly competition's workspace — the same shell a board event gets.
 *
 * Weeklies used to live as rows in one long page: to see whether a competition needed anything you
 * expanded an accordion. They have a window, a roster, a leaderboard and a winner like everything
 * else here, so they get the same header, the same lifecycle strip and the same rail.
 */
export default async function WeeklyLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ weeklyId: string }>;
}) {
  // In-game clans only (lib/creatorSpaces CREATOR_HIDDEN_ADMIN_PATHS).
  await creatorAway('/admin/events/weekly');
  const { weeklyId } = await params;
  const id = idParam(weeklyId);

  // Whose competition is this? The id came from the URL.
  const clan = await requireClan();
  const comp = await getWeeklyRow(clan.id, id);
  if (!comp) notFound();

  const baseCounts = await getWeeklyCounts(id);
  // An item hunt scores drops: "moving" is who has one, and a hunt that shows no stat beside them
  // has no starting line to wait for (lib/itemHunt).
  const hunt = comp.type === 'hunt' ? await huntStandings(comp) : null;
  const huntHasStat = hunt ? huntStat(hunt.config) != null : true;
  const counts = hunt
    ? { ...baseCounts, moving: hunt.rows.filter((r) => r.count > 0).length, ...(huntHasStat ? {} : { withBaseline: baseCounts.participants, flagged: 0 }) }
    : baseCounts;
  const stage = weeklyStage(comp);
  const steps = weeklyLifecycleSteps(comp, counts);

  const status =
    stage === 'wrap'
      ? { label: 'Ended', cls: 'bg-text-muted/15 text-text-muted border-text-muted/25' }
      : stage === 'run'
        ? { label: 'Live', cls: 'bg-accent-green/15 text-accent-green-light border-accent-green/25' }
        : { label: 'Upcoming', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/25' };

  const rail = weeklyRailGroups({ weeklyId: id, stage, counts, mode: comp.mode, hunt: hunt ? { hasStat: huntHasStat } : undefined });
  // ONE TAB BAR, as an event has: the players' Standings and Feed, then the staff's pages
  // (lib/weeklyStaffTabs). It replaces the workspace's own sidebar and its "Player view" link.
  const session = await verifyUser();
  const staffTabs = await weeklyStaffTabs(id, session);
  const repeat = await repeatState(comp);
  // The events list is not every moderator's to open; their way back is the schedule.
  const canOpenEvents = redirectFor('/admin/events', session) === null;

  return (
    <div className="lg:flex lg:gap-6">
      {/* The competition's pages are its tab bar. Only without one are they listed in the side panel. */}
      {!staffTabs && <RailHere title={comp.title} note={stage === 'wrap' ? 'ended' : stage === 'run' ? 'live' : 'upcoming'} groups={rail} />}
      <div className="flex-1 min-w-0">
      <ClanLink
        href={canOpenEvents ? '/admin/events' : '/admin/schedule'}
        className="inline-flex items-center gap-1 text-text-muted text-sm hover:text-gold transition-colors mb-4"
      >
        &larr; {canOpenEvents ? 'All events' : 'Schedule'}
      </ClanLink>

      <div className="flex items-start justify-between gap-3 flex-wrap mb-2">
        <h1 className="text-2xl sm:text-3xl font-bold text-gold">{comp.title}</h1>
        <span className={`text-xs font-medium px-2.5 py-1 rounded-full border ${status.cls}`}>{status.label}</span>
      </div>

      <div className="flex items-center gap-2.5 text-sm text-text-muted mb-6 flex-wrap">
        <span className="bg-purple-400/15 text-purple-300 px-2 py-0.5 rounded-full text-xs font-medium">
          {weeklyBadge(comp.type, comp.hunt)}
        </span>
        <span className="bg-gold/15 text-gold px-2 py-0.5 rounded-full text-xs font-medium">
          {weeklyMetricLabel(comp.type, comp.metric)}
        </span>
        <span>{enteredWord(counts.participants)},</span>
        <span>{hunt ? `${counts.moving} with a drop` : `${counts.moving} scored`}</span>
      </div>

      {staffTabs && <CompetitionTabs competitionId={id} active="staff" recap={stage === 'wrap'} staff={staffTabs} />}

      <RepeatBar key={repeat.latestId} competitionId={id} state={repeat} />

      <EventLifecycleBar
        steps={steps}
        hrefFor={{
          enrolled: `/admin/events/weekly/${id}/participants`,
          baselines: `/admin/events/weekly/${id}/baselines`,
          running: `/admin/events/weekly/${id}`,
          results: `/admin/events/weekly/${id}`,
        }}
      />

      {children}
      </div>
    </div>
  );
}
