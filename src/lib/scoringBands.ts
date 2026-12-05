import type { TierBand } from '@/lib/tileFilter';

/**
 * The host clan's tier bands, for scoring a board that sets tier bonuses (rules.tierBonus,
 * lib/boardScoring). Undefined when the board sets none, so a scoring read without them costs
 * nothing. pluginConfig is loaded on demand: it is a heavy module, and the scoring readers that call
 * this are imported from all over.
 */
export async function tierBandsForScoring(
  clanId: number | null | undefined,
  rules: { tierBonus?: Record<string, number> },
): Promise<TierBand[] | undefined> {
  if (clanId == null || !rules.tierBonus || Object.keys(rules.tierBonus).length === 0) return undefined;
  const { getTierBands } = await import('@/lib/pluginConfig');
  return getTierBands(clanId);
}
