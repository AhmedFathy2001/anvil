// /staff/boards, the pure half: where a board is in its life, in the words the list filters on.
// No database import, so the rules are testable without Postgres.

import { parseStamp } from '@/lib/dbTime';
import { eventStage, type StageEvent } from '@/lib/eventStage';

export const BOARD_STATUSES = ['draft', 'upcoming', 'running', 'finished'] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

export const BOARD_STATUS_LABEL: Record<BoardStatus, string> = {
  draft: 'Draft',
  upcoming: 'Upcoming',
  running: 'Running',
  finished: 'Finished',
};

/** draft = no start date yet; upcoming = a start in the future; then running; finished = ended. */
export function boardStatus(e: StageEvent, now: number = Date.now()): BoardStatus {
  const stage = eventStage(e, now);
  if (stage === 'wrap') return 'finished';
  if (stage === 'run') return 'running';
  return parseStamp(e.startDate) == null ? 'draft' : 'upcoming';
}

export function isBoardStatus(v: unknown): v is BoardStatus {
  return typeof v === 'string' && (BOARD_STATUSES as readonly string[]).includes(v);
}
