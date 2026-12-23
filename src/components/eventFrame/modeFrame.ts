import type { ReactNode } from 'react';

/**
 * What the event page hands a game mode's board, so the board can place the event's one standings
 * itself or add the event's numbers to its own. Manage passes its own standings panel; Edit
 * passes none.
 */
export interface ModeFrame {
  eventId: number;
  /** The event's standings, with the mode's own line on each team's card. */
  standings: (lines?: Record<number, string>) => ReactNode;
  /** A team's points over the whole event; null when this viewer may not see them. */
  eventPoints: (teamId: number) => number | null;
  /** "Standings are hidden until…", while they are. */
  hiddenNotice: ReactNode;
}
