import { verifyUser, type UserPayload } from '@/lib/auth';
import type { ScopedEvent } from '@/lib/eventScope';
import type { SidebarItem } from '@/lib/railTypes';
import { redirectFor, type AdminAccess } from '@/lib/adminAccess';
import { atLeast } from '@/lib/clanRoles';
import { currentClan } from '@/lib/clanContext';
import { isEventEditor, isEventTreasurer, settingsEventIdsForUser } from '@/lib/eventEditors';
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
import { KEPT_OFF_ERROR, tileWorkKeptOff } from '@/lib/boardOwner';
import { STAFF_HIDE_ERROR, staffKeptOutOfAuthoring } from '@/lib/raceHideAheadDb';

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
  /** The board's modes for this person (BoardModes); null when they run nothing on the board. */
  board: BoardModes | null;
}

/**
 * ONE BOARD. The Board tab is the only board: members see it, and staff switch it between
 * "View as a member" (the event page), Manage (marks, proofs, what needs a look) and Edit (writing
 * tiles). These were three tabs that each drew the board with their own actions: Board, Overview and
 * Edit tiles. The addresses stay, so every old link still lands; only the bar changed.
 *
 * Each mode is an address this person may open, or null. `editLocked` keeps Edit in sight with the
 * reason it is shut (a race that hides its tiles from staff), instead of the switch losing a button.
 * `landing` is where the Board tab takes staff: Edit before the start, Manage once it runs.
 */
export interface BoardModes {
  view: string;
  manage: string | null;
  edit: string | null;
  editLocked: string | null;
  landing: string;
}

type Access = Parameters<typeof redirectFor>[1];

export async function boardModesFor(event: ScopedEvent, access: Access): Promise<BoardModes | null> {
  const base = `/admin/events/${event.id}`;
  const manage = redirectFor(base, access) === null ? base : null;
  const edit = redirectFor(`${base}/tiles`, access) === null ? `${base}/tiles` : null;
  if (!manage && !edit) return null;
  // "Hide the tiles from other staff" (lib/boardOwner), then a race's "Also hide from event staff".
  const editLocked = !edit
    ? null
    : (await tileWorkKeptOff(event.id).catch(() => false))
      ? KEPT_OFF_ERROR
      : (await staffKeptOutOfAuthoring(event).catch(() => false))
        ? STAFF_HIDE_ERROR
        : null;
  const view = `/events/${event.id}`;
  const building = eventStage(event) === 'build';
  // Before the start there is nothing to manage yet, so Manage carries ?mode=manage to get past the
  // landing (the Manage page sends a bare visit before the start on to Edit).
  const manageHref = manage && building && edit && !editLocked ? `${manage}?mode=manage` : manage;
  const landing = building ? (edit && !editLocked ? edit : manageHref ?? view) : (manageHref ?? edit ?? view);
  return { view, manage: manageHref, edit, editLocked, landing };
}

/** The board's modes for the signed-in person, for a board page that only needs the switch. */
export async function boardModesForSession(event: ScopedEvent): Promise<BoardModes | null> {
  if (event.practice) return null;
  const session = await verifyUser();
  if (!session) return null;
  const access = await accessOnEvent(session, event.id);
  return access ? boardModesFor(event, access) : null;
}

/**
 * What this person holds on THIS board. The session says a scoped editor or treasurer has boards
 * somewhere in the clan; the tabs must only offer the jobs they were given here. Null for scoped
 * staff with neither job on it.
 */
async function accessOnEvent(session: UserPayload, eventId: number): Promise<Access | null> {
  const access: AdminAccess = {
    role: session.role,
    canEditTiles: session.canEditTiles,
    editorScope: session.editorScope,
    canEditGuides: session.canEditGuides,
    canCreateEvents: session.canCreateEvents,
    treasurerScope: session.treasurerScope,
  };
  const { edits, money, settings } = await boardJobsOn(session, eventId);
  access.settingsScope = settings ? 'all' : 'none';
  // Their one job here is its settings: no role that would offer the tiles or the money.
  const settingsOnly: Access | null = settings ? { ...access, role: 'member', canEditTiles: false } : null;
  if (session.role === 'editor' && session.editorScope === 'assigned') {
    if (edits) return { ...access, boardMoney: money };
    return money ? { ...access, role: 'treasurer', treasurerScope: 'assigned', canEditTiles: false } : settingsOnly;
  }
  if (session.role === 'treasurer' && session.treasurerScope === 'assigned') return money ? access : settingsOnly;
  return { ...access, boardMoney: money };
}

/** Which board jobs this person does on this board: its tiles, its money, its settings. Unscoped staff keep their own reach. */
export async function boardJobsOn(session: UserPayload, eventId: number): Promise<{ edits: boolean; money: boolean; settings: boolean }> {
  const scopedEditor = session.role === 'editor' && session.editorScope === 'assigned';
  const boardTreasurer = session.role === 'treasurer' && session.treasurerScope === 'assigned';
  const [edits, money, settings] = await Promise.all([
    scopedEditor ? isEventEditor(session.userId, eventId) : session.canEditTiles,
    session.boardMoney || boardTreasurer ? isEventTreasurer(session.userId, eventId) : false,
    session.settingsScope === 'assigned'
      ? currentClan().then(async (clan) => !!clan && (await settingsEventIdsForUser(session.userId, clan.id)).includes(eventId))
      : session.settingsScope === 'all',
  ]);
  return { edits, money, settings };
}

export async function eventStaffTabs(event: ScopedEvent, session: UserPayload | null): Promise<EventStaffTabs | null> {
  if (!session || event.practice) return null;
  const clan = await currentClan();
  if (!clan || clan.id !== event.clanId) return null;

  const access = await accessOnEvent(session, event.id);
  if (!access) return null;
  const base = `/admin/events/${event.id}`;
  if (redirectFor(base, access) !== null && redirectFor(`${base}/tiles`, access) !== null && redirectFor(`${base}/signups`, access) !== null && redirectFor(`${base}/settings`, access) !== null) {
    return null;
  }

  // The scoped grants: an editor of named boards, a treasurer of named boards, or both on this one.
  const isEditor = access.role === 'editor';
  const isBoardTreasurer = (access.role === 'treasurer' && access.treasurerScope === 'assigned') || (isEditor && !!access.boardMoney);

  const [counts, features] = await Promise.all([getStageCounts(event.id), getClanFeatures(event.clanId)]);
  const started = !!event.forceEndedAt || (!!event.startDate && new Date(event.startDate) <= new Date());
  const isAdmin = atLeast(session.role, 'admin');
  const groups = eventRailGroups({
    eventId: event.id,
    stage: eventStage(event),
    counts,
    tilesOnly: isEditor || (!isAdmin && access.canEditTiles),
    moneyOnly: isBoardTreasurer,
    settingsJob: !isAdmin && access.settingsScope === 'all',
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

  const stage = eventStage(event);
  // ONE BAR, NO TWINS. The players' half already has Board, Stats and Rules, so the staff's half holds
  // only what they can't do from there: the board is managed and edited from the Board tab itself
  // (BoardModes), and Stats is the players' tab, which shows staff its tools at the bottom.
  // The rest follow the event: Proofs once it has started, Prizes once it is over (or as soon as a
  // prize is set), and the Survey under More then. A board's treasurer, with no Overview, always gets
  // Sign-ups and Prizes.
  const hasHome = redirectFor(base, access) === null;
  // "As soon as a prize is set" includes the split per place (Settings, Prizes sets it), not only payout rows.
  const prizeSet = !!event.placementSplitPct || !!event.placementPrizes;
  const showPrizes = !hasHome || stage === 'wrap' || counts.payoutCount > 0 || prizeSet;
  // Overview and Edit tiles are modes of the Board tab now (BoardModes), not tabs of their own.
  const board = await boardModesFor(event, access);
  const tabs = pick([
    `${base}/players`,
    ...(stage !== 'build' ? [`${base}/proofs`] : []),
    ...(hasHome ? [] : [`${base}/signups`]),
    ...(showPrizes ? [`${base}/payouts`] : []),
    `${base}/settings`,
  ]);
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
  return tabs.length || more.length || board ? { tabs, more, board } : null;
}
