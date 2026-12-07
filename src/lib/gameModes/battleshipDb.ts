// STUB: replaced by the battleship build. Signatures are the engine's contract (lib/gameModes/engine).
import type { BattleshipRules } from '@/lib/gameModes/rules';
import type { events } from '@/db/schema';
export async function battleshipTick(_event: typeof events.$inferSelect, _rules: BattleshipRules, _nowMs: number): Promise<void> {}
export async function battleshipBonus(_eventId: number, _rules: BattleshipRules): Promise<Record<number, number>> { return {}; }
