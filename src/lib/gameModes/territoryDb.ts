// STUB: replaced by the territory build. Signatures are the engine's contract (lib/gameModes/engine).
import type { TerritoryRules } from '@/lib/gameModes/rules';
import type { events } from '@/db/schema';
export async function territoryTick(_event: typeof events.$inferSelect, _rules: TerritoryRules, _nowMs: number): Promise<void> {}
export async function territoryBonus(_eventId: number, _rules: TerritoryRules, _nowMs: number): Promise<Record<number, number>> { return {}; }
