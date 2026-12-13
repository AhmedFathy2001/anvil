import { atLeast } from './clanRoles.ts';

// Who runs a board, as pure rules (lib/boardOwner has the database side). No db import, so it is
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
 * Runs this board outright: its owner, or the clan's owner (always, and as the stand-in on a board with
 * no owner). Pure, so the rule is unit-tested.
 */
export function runsBoard(user: BoardViewer | null | undefined, event: Pick<OwnedBoard, 'ownerUserId'>): boolean {
  if (!user) return false;
  if (clanOwner(user)) return true;
  return event.ownerUserId != null && event.ownerUserId === user.userId;
}

/** May change who owns it and the fairness switch: whoever runs it. */
export const mayChangeOwner = runsBoard;

