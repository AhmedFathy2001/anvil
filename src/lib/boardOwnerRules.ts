import { atLeast } from './clanRoles.ts';

// A board's organizer, as pure rules (lib/boardOwner has the database side). No db import, so it is
// unit-tested (tests/board-owner).

export interface OwnedBoard {
  id: number;
  clanId: number;
  ownerUserId: number | null;
  ownerOnly: boolean;
}

export interface BoardViewer {
  userId: number;
  role: string;
  isOwner?: boolean;
}

/** Owner of the clan (the session's own clan). */
function clanOwner(user: BoardViewer): boolean {
  return user.isOwner === true || atLeast(user.role, 'owner');
}

/**
 * Has the organizer's say over this board: its organizer, or the clan's owner (always, and as the stand-in on a board
 * with no organizer). Pure, so the rule is unit-tested.
 */
export function runsBoard(user: BoardViewer | null | undefined, event: Pick<OwnedBoard, 'ownerUserId'>): boolean {
  if (!user) return false;
  if (clanOwner(user)) return true;
  return event.ownerUserId != null && event.ownerUserId === user.userId;
}

/** May change the organizer and the tile switch: the organizer or the clan's owner. */
export const mayChangeOwner = runsBoard;

