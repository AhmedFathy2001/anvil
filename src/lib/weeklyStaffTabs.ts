import type { UserPayload } from '@/lib/auth';
import type { SidebarItem } from '@/lib/railTypes';
import { redirectFor } from '@/lib/adminAccess';
import { currentClan } from '@/lib/clanContext';
import { weeklyRailGroups } from '@/lib/eventRail';
import { weeklyStage } from '@/lib/weeklyStage';
import { getWeeklyCounts, getWeeklyRow } from '@/lib/weeklyWorkspace';
import { huntStat } from '@/lib/itemHunt';
import { huntStandings } from '@/lib/itemHuntDb';

/**
 * The staff half of a competition's tab bar (components/weekly/CompetitionFeed CompetitionTabs).
 *
 * ONE COMPETITION, ONE PAGE, as an event has (lib/eventStaffTabs): players see Standings and Feed;
 * staff see those, then after a divider the competition's own jobs (Now, Participants, Baselines,
 * Format, Settings). It replaced the workspace's own sidebar and its "Player view" link.
 *
 * Null for anyone the admin gate would not let into the workspace, and on any clan's pages but the
 * host's (a clan racing in someone else's clan vs clan board runs nothing on it).
 */
export async function weeklyStaffTabs(competitionId: number, session: UserPayload | null): Promise<SidebarItem[] | null> {
  if (!session) return null;
  const clan = await currentClan();
  if (!clan) return null;
  const base = `/admin/events/weekly/${competitionId}`;
  const access = {
    role: session.role,
    canEditTiles: session.canEditTiles,
    editorScope: session.editorScope,
    canEditGuides: session.canEditGuides,
    canCreateEvents: session.canCreateEvents,
    treasurerScope: session.treasurerScope,
    settingsScope: session.settingsScope,
  };
  if (redirectFor(base, access) !== null) return null;
  // The host clan's own competition only: getWeeklyRow is scoped to the clan.
  const comp = await getWeeklyRow(clan.id, competitionId);
  if (!comp) return null;

  const baseCounts = await getWeeklyCounts(competitionId);
  // An item hunt scores drops: "moving" is who has one, and a hunt that shows no stat beside them
  // has no starting line to wait for (lib/itemHunt).
  const hunt = comp.type === 'hunt' ? await huntStandings(comp) : null;
  const huntHasStat = hunt ? huntStat(hunt.config) != null : true;
  const counts = hunt
    ? { ...baseCounts, moving: hunt.rows.filter((r) => r.count > 0).length, ...(huntHasStat ? {} : { withBaseline: baseCounts.participants, flagged: 0 }) }
    : baseCounts;
  const groups = weeklyRailGroups({ weeklyId: competitionId, stage: weeklyStage(comp), counts, mode: comp.mode, hunt: hunt ? { hasStat: huntHasStat } : undefined });
  // The first group is the competition's jobs; the "Elsewhere" group (all events, schedule another,
  // player view) is the bar itself or the rail now.
  // The first job is the workspace's home ("Setup", "Now" or "Results" in the old rail): Overview,
  // as an event's is, beside the players' Standings.
  const items = groups[0]?.items ?? [];
  return items.length ? items.map((t, i) => (i === 0 ? { ...t, label: 'Overview' } : t)) : null;
}
