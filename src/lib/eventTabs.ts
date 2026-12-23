import { eventHasStarted } from '@/lib/completionGate';
import { chatAccess, chatUnread, type ChatAccess } from '@/lib/eventChat';
import type { ChatChannel } from '@/lib/eventChatRules';
import type { ScopedEvent } from '@/lib/eventScope';
import { standingsScopeForSession } from '@/lib/standingsAccess';
import { placementOf } from '@/lib/teamPlacement';
import { seatsForLogin, type EventSeat } from '@/lib/teamSeats';

/** Which of the event's pages the viewer gets a tab for (components/events/EventTabs). */
export type EventTabsData = { /** The viewer's own team here (lib/teamSeats), when they hold a seat. */ team: { teamId: number; label: string } | null; stats: boolean; live: boolean; moderate: boolean; unread: boolean; /** Chat lines after their read marker, across the channels they can read. */ unreadCount: number };

/**
 * The event tab bar's tabs for one viewer, shared by the event page and its Stats, Feed & chat and
 * Moderate pages so the bar is the same everywhere:
 * - Stats once the board has started, unless the standings are curtained for this viewer;
 * - Your team for anyone holding a seat on one: a player, its captain, its staff (lib/teamSeats);
 * - Feed & chat for the board's players and the host's staff (lib/eventChat chatAccess member);
 * - Moderate for chat staff, at the host's own address only (a co-host's role says nothing here);
 * - `unread` when a chat channel they can read has lines after their read marker. Skipped on the
 *   Feed & chat page itself, which marks what it shows as read.
 * Callers that already hold the chat access or the curtain pass them in to save the reads.
 */
export async function eventTabsFor(
  event: ScopedEvent,
  opts: {
    userId: number | null;
    apiPrefix: string | null;
    active: 'board' | 'team' | 'stats' | 'live' | 'chat';
    access?: ChatAccess | null;
    curtained?: boolean;
    /** Their seats, when the page has read them already. */
    seats?: EventSeat[];
    /** The team this page is about: with several teams, the tab stays on the one being looked at. */
    teamId?: number | null;
  },
): Promise<EventTabsData> {
  const access = opts.access !== undefined ? opts.access : opts.userId ? await chatAccess(event.id, opts.userId) : null;
  const started = eventHasStarted(event);
  const curtained =
    opts.curtained !== undefined ? opts.curtained : started ? (await standingsScopeForSession(event)).hidden : false;
  const live = !!access?.member;
  const seats = opts.seats ?? (await seatsForLogin(event.id, opts.userId));
  const seat = seats.find((s) => s.teamId === opts.teamId) ?? seats[0] ?? null;

  let unread = false;
  let unreadCount = 0;
  if (live && access?.open && opts.userId && opts.active !== 'live') {
    const channels: ChatChannel[] = ['all', 'announce'];
    if (!access.solo && access.teamId != null) channels.unshift(`team:${access.teamId}`);
    const counts = await chatUnread(access, opts.userId, channels).catch(() => new Map<ChatChannel, number>());
    unreadCount = [...counts.values()].reduce((n, c) => n + c, 0);
    unread = unreadCount > 0;
  }

  return {
    // One entrant per team is a person's own page, not a team's.
    team: seat ? { teamId: seat.teamId, label: placementOf(event) === 'solo' && seat.members <= 1 ? 'Your progress' : 'Your team' } : null,
    stats: started && !curtained,
    live,
    moderate: !opts.apiPrefix && event.chatEnabled && !!access?.staff,
    unread,
    unreadCount,
  };
}
