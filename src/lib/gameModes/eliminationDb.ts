// STUB: replaced by the elimination build. Signatures are the engine's contract (lib/gameModes/engine).
import type { EliminationRules } from '@/lib/gameModes/rules';
import type { events } from '@/db/schema';
export async function eliminationTick(_event: typeof events.$inferSelect, _rules: EliminationRules, _nowMs: number): Promise<void> {}
export async function eliminationEndOrder(_eventId: number): Promise<number[]> { return []; }
