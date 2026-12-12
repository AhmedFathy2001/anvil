import type { UserPayload } from '@/lib/auth';
import type { ScopedEvent } from '@/lib/eventScope';
import type { SidebarItem } from '@/lib/railTypes';
import { redirectFor } from '@/lib/adminAccess';
import { atLeast } from '@/lib/clanRoles';
import { currentClan } from '@/lib/clanContext';
import { isEventEditor, isEventTreasurer } from '@/lib/eventEditors';
import { eventRailGroups } from '@/lib/eventRail';
import { eventStage } from '@/lib/eventStage';
import { getStageCounts } from '@/lib/eventStageCounts';
import { authoringModel } from '@/lib/tileAuthoring';
import { getClanFeatures } from '@/lib/clanFeatures';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { submissions, tiles } from '@/db/schema';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { isFriendsHost } from '@/lib/friendEventRules';

/**
 * The staff half of an event's tab bar (components/events/EventTabs).
 *
 * ONE EVENT, ONE PAGE. Players had the board, its feed and its rules at /events/12; staff had a
 * different page at /admin/events/12 with its own header and its own sidebar, and the two only met
 * through a "Player view" link one way. Now both carry the same bar: the players' tabs, then after a
 * divider the staff's, so walking from the board to its sign-ups is one tab over and back again.
 *
 * Null for anyone who runs nothing on this event, and on any clan's pages but the host's (a co-host's
 * staff run it from the host's address; lib/coHost).
 *
 * `tabs` are the jobs, in the order an event goes through them. `more` holds what is opened rarely.
 * Each item is only there when the admin gate would let this person open it (lib/adminAccess), and
 * the gate and every page still check for themselves.
 */
export interface EventStaffTabs {
  tabs: SidebarItem[];
  more: SidebarItem[];
}

export async function eventStaffTabs(event: ScopedEvent, session: UserPayload | null): Promise<EventStaffTabs | null> {
  if (!session || event.practice) return null;
  const clan = await currentClan();
  if (!clan || clan.id !== event.clanId) return null;

  const access = {
    role: session.role,
    canEditTiles: session.canEditTiles,
    editorScope: session.editorScope,
    canEditGuides: session.canEditGuides,
    treasurerScope: session.treasurerScope,
  };
  const base = `/admin/events/${event.id}`;
  if (redirectFor(base, access) !== null && redirectFor(`${base}/tiles`, access) !== null && redirectFor(`${base}/signups`, access) !== null) {
    return null;
  }

  // The scoped grants: an editor of named boards, a treasurer of named boards.
  const isEditor = session.role === 'editor';
  if (isEditor && session.editorScope === 'assigned' && !(await isEventEditor(session.userId, event.id))) return null;
  const isBoardTreasurer = session.role === 'treasurer' && session.treasurerScope === 'assigned';
  if (isBoardTreasurer && !(await isEventTreasurer(session.userId, event.id))) return null;

  const [counts, features] = await Promise.all([getStageCounts(event.id), getClanFeatures(event.clanId)]);
  const started = !!event.forceEndedAt || (!!event.startDate && new Date(event.startDate) <= new Date());
  const isAdmin = atLeast(session.role, 'admin');
  const groups = eventRailGroups({
    eventId: event.id,
    stage: eventStage(event),
    counts,
    tilesOnly: isEditor,
    moneyOnly: isBoardTreasurer,
    taskNounPlural: authoringModel(event).nounPlural,
    surveyOn: features.on('survey'),
    homeSettings:
      isAdmin && !isFriendsHost(clan)
        ? isCreatorSpace(clan)
          ? { href: '/admin/space', label: 'Space settings' }
          : { href: '/admin/clan', label: 'Clan settings' }
        : null,
    testBoardHref: isAdmin && !started ? `/admin/events/practice?from=${event.id}` : null,
  });

  const all = groups.flatMap((g) => g.items);
  const byHref = new Map(all.map((i) => [i.href, i]));
  const pick = (paths: string[]) =>
    paths
      .map((p) => byHref.get(p))
      .filter((i): i is SidebarItem => !!i && redirectFor(i.href.split('?')[0], access) === null);

  const home = byHref.get(base);
  const stage = eventStage(event);
  // ONE BAR, NO TWINS. The players' half already has Board, Stats and Rules, so the staff's half holds
  // only what they can't do from there: the board is edited under "Edit tiles" (not a second "Board"),
  // and Stats is the players' tab, which shows staff its tools at the bottom.
  // The rest follow the event: Proofs once it has started, Prizes once it is over (or as soon as a
  // prize is set), and the Survey under More then. A board's treasurer, with no Overview, always gets
  // Sign-ups and Prizes.
  const hasHome = redirectFor(base, access) === null;
  // "As soon as a prize is set" includes the split per place (Settings, Prizes sets it), not only payout rows.
  const prizeSet = !!event.placementSplitPct || !!event.placementPrizes;
  const showPrizes = !hasHome || stage === 'wrap' || counts.payoutCount > 0 || prizeSet;
  const tabs = pick([
    base,
    `${base}/tiles`,
    `${base}/players`,
    ...(stage !== 'build' ? [`${base}/proofs`] : []),
    ...(hasHome ? [] : [`${base}/signups`]),
    ...(showPrizes ? [`${base}/payouts`] : []),
    `${base}/settings`,
  ]).map((i) =>
    i === home ? { ...i, label: 'Overview' } : i.href === `${base}/tiles` ? { ...i, label: `Edit ${authoringModel(event).nounPlural}` } : i,
  );
  // The proofs flagged for a look, on the Proofs tab itself: the one place that lists them.
  const proofsTab = tabs.find((t) => t.href === `${base}/proofs`);
  if (proofsTab) {
    const [row] = await db
      .select({ n: count() })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(and(eq(tiles.eventId, event.id), isNotNull(submissions.flaggedReason)));
    const n = row?.n ?? 0;
    if (n > 0) Object.assign(proofsTab, { badge: `${n} to check`, attn: true });
  }
  const more = [
    // The survey is read once, after the end: under More, where the bar has room for it.
    ...(stage === 'wrap' ? pick([`${base}/survey`]) : []),
    ...pick([`${base}/discord`]),
    // The board's way out to the rest: a practice copy, and the clan's own settings.
    ...all.filter((i) => i.href.includes('/admin/events/practice') || i.href === '/admin/clan' || i.href === '/admin/space'),
  ];
  return tabs.length || more.length ? { tabs, more } : null;
}
