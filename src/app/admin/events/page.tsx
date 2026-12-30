import { placementOf } from '@/lib/teamPlacement';
import { eventStage } from '@/lib/eventStage';
import { weeklyBadge, weeklyStage } from '@/lib/weeklyStage';
import { db } from '@/db';
import { clanEvents, events, teams, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { currentOccurrence, pastOccurrences } from '@/lib/clanEventTimes';
import { verifyUser } from '@/lib/auth';
import { assignedEventIdsForUser, cohostBoardEventIds, settingsEventIdsForUser } from '@/lib/eventEditors';
import CohostInvites from '@/components/CohostInvites';
import { coHostedBoardLinks, pendingCoHostInvites } from '@/lib/coHost';
import { eventTileCount } from '@/lib/utils';
import {
  getAttentionItems,
  getPastEventResults,
  getPastWeeklyResults,
  getRunningEventSummaries,
  getSetupProgress,
  setupAttentionItems,
  type AttentionItem,
} from '@/lib/adminEventsOverview';
import EventsClient, { type ListItem } from './EventsClient';
import { atLeast } from '@/lib/clanRoles';
import { requireClan } from '@/lib/clanContext';
import { activePracticeBoard } from '@/lib/practice';
import { practiceAllowedForPlan } from '@/lib/practiceRules';
import EventsTabs from './EventsTabs';

export const dynamic = 'force-dynamic';

export default async function AdminEventsPage() {
  const session = await verifyUser();
  // Board-scoped editors only ever see the events they're granted — and never the weekly
  // competitions surface (that stays a broader-staff tool). Everyone else sees everything.
  const isScopedEditor = session?.role === 'editor' && session.editorScope === 'assigned';
  // A board treasurer is scoped the same way, by their treasurer grants rather than editor ones.
  const isBoardTreasurer = session?.role === 'treasurer' && session.treasurerScope === 'assigned';
  // Event settings with no tier and no tiles: those events, and never the weeks or masses.
  const isSettingsOnly = !!session && !session.canEditTiles && !atLeast(session.role, 'moderator');
  const scoped = isScopedEditor || isBoardTreasurer || isSettingsOnly;
  // Everybody with a say over every event sees them all; anyone else, the ones they hold a job on.
  const everyEvent = session?.settingsScope === 'all' || (!scoped && session?.canEditTiles === true);
  // THIS CLAN'S boards and weeks. Both reads were unscoped, so the events list — the main admin
  // screen — showed every clan on the deployment their neighbours' events, names and dates included.
  const clan = await requireClan();

  // A scoped editor's boards here: their explicit grants, plus any board a co-host clan they staff
  // was let onto (lib/eventEditors.cohostBoardEventIds) — which holds no grant row to find.
  const assignedIds = !everyEvent
    ? new Set([
        // Either board job: someone may edit one board and collect for another.
        ...(await assignedEventIdsForUser(session!.userId)),
        ...(session!.settingsScope === 'assigned' ? await settingsEventIdsForUser(session!.userId, clan.id) : []),
        ...(isScopedEditor ? await cohostBoardEventIds(session!.userId, { hostClanId: clan.id }) : []),
      ])
    : null;

  // Boards on OTHER clans that this one co-hosts. They live at the host's address, so they are
  // listed here and linked across rather than being rows of this clan's own.
  const cohosted = session ? await coHostedBoardLinks(clan.id, session.userId, scoped) : [];
  const [allEventsRaw, allWeeklyRaw, clanEventRows] = await Promise.all([
    // Never a practice board (lib/practice): it has its own strip and page, below.
    db.select().from(events).where(and(eq(events.clanId, clan.id), eq(events.practice, false))).orderBy(desc(events.createdAt)),
    scoped
      ? Promise.resolve([])
      : db
          .select()
          .from(weeklyCompetitions)
          .where(eq(weeklyCompetitions.clanId, clan.id))
          .orderBy(desc(weeklyCompetitions.startDate)),
    // Clan events (masses, hangouts) live in their own table and were never read here, so this list
    // called itself every event while leaving them out. Board-scoped staff don't get them, like weeks.
    scoped
      ? Promise.resolve([])
      : db
          .select()
          .from(clanEvents)
          .where(and(eq(clanEvents.clanId, clan.id), isNull(clanEvents.cancelledAt))),
  ]);

  const allEvents = assignedIds ? allEventsRaw.filter((e) => assignedIds.has(e.id)) : allEventsRaw;
  const allWeekly = allWeeklyRaw;

  const teamCounts: Record<number, number> = {};
  const participantCounts: Record<number, number> = {};
  await Promise.all([
    allEvents.length > 0
      ? db
          .select({ eventId: teams.eventId, c: count() })
          .from(teams)
          .groupBy(teams.eventId)
          .then((rows) => {
            for (const r of rows) teamCounts[r.eventId] = r.c;
          })
      : Promise.resolve(),
    allWeekly.length > 0
      ? db
          .select({ competitionId: weeklyParticipants.competitionId, c: count() })
          .from(weeklyParticipants)
          .groupBy(weeklyParticipants.competitionId)
          .then((rows) => {
            for (const r of rows) participantCounts[r.competitionId] = r.c;
          })
      : Promise.resolve(),
  ]);

  const now = new Date().toISOString();
  const nowMs = Date.parse(now);

  // A weekly series is listed once, at the occurrence on now or next; a finished one at its last.
  const clanItems: ListItem[] = clanEventRows.flatMap((e) => {
    const o = currentOccurrence(e, nowMs) ?? pastOccurrences(e, nowMs, 1)[0] ?? null;
    if (!o) return [];
    return [
      {
        kind: 'clan' as const,
        id: e.id,
        title: e.title,
        repeat: e.repeat === 'weekly' ? ('weekly' as const) : ('none' as const),
        location: e.location,
        host: e.host,
        startDate: o.start,
        endDate: o.end,
        createdAt: e.createdAt,
      },
    ];
  });

  const eventItems: ListItem[] = allEvents.map((e) => ({
    kind: 'event',
    id: e.id,
    name: e.name,
    boardSize: e.boardSize,
    boardCols: e.boardCols,
    format: e.format,
    scoringMode: e.scoringMode,
    rules: e.rules,
    startDate: e.startDate,
    endDate: e.endDate,
    forceEndedAt: e.forceEndedAt,
    createdAt: e.createdAt,
    teamCount: teamCounts[e.id] ?? 0,
    tilesRevealed: !!e.tilesRevealed,
  }));

  const weeklyItems: ListItem[] = allWeekly.map((w) => ({
    kind: 'weekly',
    id: w.id,
    title: w.title,
    type: w.type === 'boss' ? 'boss' : w.type === 'efficiency' ? 'efficiency' : w.type === 'hunt' ? 'hunt' : 'skill',
    metric: w.metric,
    status: w.status,
    startDate: w.startDate,
    endDate: w.endDate,
    participantCount: participantCounts[w.id] ?? 0,
    createdAt: w.createdAt,
    badge: weeklyBadge(w.type, w.hunt, 'SOTW'),
  }));

  // A weekly is past once its status says so OR its end has simply passed. Honouring endDate here —
  // not only the status the weekly-lifecycle cron writes — means an ended competition leaves "Running
  // now" the moment it ends, instead of lingering as "LIVE" for the up-to-15-min gap until the cron
  // closes it (and indefinitely wherever that cron isn't firing). The Finished bucket fills its row
  // from weekly_participants (getPastWeeklyResults), which never needed the 'completed' status.
  // The shared derivations (lib/eventStage, lib/weeklyStage) — the same ones every badge reads.
  const stageOfItem = (item: ListItem): 'build' | 'run' | 'wrap' =>
    item.kind === 'event'
      ? eventStage(item, nowMs)
      : item.kind === 'clan'
        ? item.endDate < now ? 'wrap' : item.startDate <= now ? 'run' : 'build'
        : weeklyStage(item, nowMs);
  const isPast = (item: ListItem) => stageOfItem(item) === 'wrap';

  // "Running" is narrower than "not past": a board with no start date, or one scheduled for next
  // week, is being SET UP — a different job, and a different card.
  const isRunning = (item: ListItem) => stageOfItem(item) === 'run';

  const sortKey = (item: ListItem) =>
    item.kind === 'event' ? item.startDate ?? item.createdAt : item.startDate;
  const byDateDesc = (a: ListItem, b: ListItem) => (sortKey(a) < sortKey(b) ? 1 : -1);
  const byDateAsc = (a: ListItem, b: ListItem) => (sortKey(a) < sortKey(b) ? -1 : 1);

  const all: ListItem[] = [...eventItems, ...weeklyItems, ...clanItems];
  const running = all.filter(isRunning).sort(byDateAsc);
  // Scheduled things first, soonest first; undated drafts fall to the end — a board with a date on
  // it is the one with a deadline attached.
  const upcoming = all
    .filter((i) => !isPast(i) && !isRunning(i))
    .sort((a, b) => {
      if (!!a.startDate !== !!b.startDate) return a.startDate ? -1 : 1;
      return byDateAsc(a, b);
    });
  const past = all.filter(isPast).sort(byDateDesc);

  const canManage = atLeast(session?.role, 'admin');
  const canPractice = canManage && practiceAllowedForPlan(clan.plan);
  const practiceRow = canManage ? await activePracticeBoard(clan.id) : null;
  const practice = practiceRow ? { id: practiceRow.id, name: practiceRow.name, endDate: practiceRow.endDate } : null;

  // ---- the numbers ------------------------------------------------------------------------
  // Editors don't get the operational reads: they author tiles, and every href in the attention
  // strip points at a tab their role can't open anyway.
  const runningEventRows = allEvents.filter((e) => running.some((r) => r.kind === 'event' && r.id === e.id));
  const upcomingEventRows = allEvents.filter((e) => upcoming.some((u) => u.kind === 'event' && u.id === e.id));
  const pastEventIds = past.filter((p) => p.kind === 'event').map((p) => p.id);
  const pastWeeklyIds = past.filter((p) => p.kind === 'weekly').map((p) => p.id);

  const [summaries, setup, pastResults, pastWeekly] = await Promise.all([
    getRunningEventSummaries(runningEventRows.map((e) => ({ id: e.id, scoringMode: e.scoringMode }))),
    getSetupProgress(
      upcomingEventRows.map((e) => ({
        id: e.id,
        expectedTiles: eventTileCount(e.format, e.scoringMode, e.boardSize, e.boardCols),
        draftStatus: e.draftStatus,
        hasDates: !!e.startDate && !!e.endDate,
        placement: placementOf(e),
      })),
    ),
    getPastEventResults(pastEventIds),
    getPastWeeklyResults(pastWeeklyIds),
  ]);

  let attention: AttentionItem[] = [];
  if (canManage) {
    attention = await getAttentionItems({
      clanId: clan.id,
      liveEventIds: runningEventRows.map((e) => e.id),
      upcomingEventIds: upcomingEventRows.map((e) => e.id),
      endedEventIds: pastEventIds,
    });
    for (const e of upcomingEventRows) {
      const progress = setup.get(e.id);
      if (progress) attention.push(...setupAttentionItems(e, progress));
    }
    // Urgent first, then whatever came back in query order. Six is a strip; more is a report,
    // and the rest are one click away on the event itself.
    const rank = { urgent: 0, warn: 1, info: 2 } as const;
    attention.sort((a, b) => rank[a.severity] - rank[b.severity]);
    attention = attention.slice(0, 6);
  }

  return (
    <>
      <EventsTabs />
      {canManage && <CohostInvites initial={await pendingCoHostInvites(clan.id)} />}
    <EventsClient
      running={running}
      upcoming={upcoming}
      past={past}
      canManage={canManage}
      canCreate={session?.canCreateEvents === true}
      boardPage={session?.canEditTiles ? 'tiles' : 'settings'}
      summaries={Object.fromEntries(summaries)}
      setup={Object.fromEntries(setup)}
      pastResults={Object.fromEntries(pastResults)}
      pastWeekly={Object.fromEntries(pastWeekly)}
      attention={attention}
      cohosted={cohosted}
      practice={practice}
      canPractice={canPractice}
    />
    </>
  );
}
