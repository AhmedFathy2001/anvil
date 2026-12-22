// A game mode's own board (lib/gameModes), above the event's scoreboard, in the slot the challenge
// board uses. Each mode's board fetches its own state for the viewer, so this only picks which one.

import BattleshipBoard from '@/components/board/BattleshipBoard';
import TerritoryBoard from '@/components/board/TerritoryBoard';
import EliminationBoard from '@/components/board/EliminationBoard';
import SnakesBoard from '@/components/board/SnakesBoard';
import type { ModeFrame } from '@/components/eventFrame/modeFrame';
import type { GameModeKey } from '@/lib/gameModes/rules';

export default function GameModeBoard({ eventId, mode, frame }: { eventId: number; mode: GameModeKey | null; frame?: ModeFrame }) {
  if (mode === 'battleship') return <BattleshipBoard eventId={eventId} frame={frame} />;
  if (mode === 'territory') return <TerritoryBoard eventId={eventId} />;
  if (mode === 'elimination') return <EliminationBoard eventId={eventId} frame={frame} />;
  if (mode === 'snakes') return <SnakesBoard eventId={eventId} />;
  return null;
}
