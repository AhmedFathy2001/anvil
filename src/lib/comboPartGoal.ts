import { isMilestoneBasis } from '@/lib/statTracking';
import { statLabel, statUnit } from '@/lib/tileKinds';

/** The columns a combo part's goal reads. */
export interface PartGoalLike {
  tileType?: string | null;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  statBasis?: string | null;
  requiredAmount?: number | null;
}

/**
 * A combo part's target, short: "Gain 100,000 Runecrafting XP", "Gain 50 Wintertodt KC", "1,024 needed".
 * A part's own row names WHAT counts (items, monsters); this says HOW MANY, which nothing else on the
 * combo said before the team had progress to show. Null when there's no number to state.
 */
export function partGoalText(p: PartGoalLike): string | null {
  if (p.trackedStat && p.statGoal && p.statGoal > 0) {
    const kc = p.statType === 'boss' || p.statType === 'kc';
    const stat = statLabel(p.trackedStat, kc ? 'boss' : p.statType);
    return `${isMilestoneBasis(p.statBasis) ? 'Reach' : 'Gain'} ${p.statGoal.toLocaleString('en-US')} ${stat}${unitSuffix(statUnit(p.trackedStat, p.statType))}`;
  }
  const n = p.requiredAmount ?? 0;
  if (n <= 0) return null;
  const amt = n.toLocaleString('en-US');
  switch (p.tileType) {
    case 'gain': return `${amt} needed`;
    case 'kill': case 'kills': return `${amt} kill${n === 1 ? '' : 's'}`;
    case 'lap': return `${amt} needed`;
    case 'drop': return n > 1 ? `${amt} needed` : null;
    // A value part's gp target is already in its own row (TileTargets).
    case 'value': case 'valuetotal': return null;
    default: return n > 1 ? `${amt} needed` : null;
  }
}

/** An item part's amount said in front of its items in the plugin line ("1,024× Raw jumbo squid, …"). */
export function partAmountPrefix(p: PartGoalLike): string {
  const n = p.requiredAmount ?? 0;
  return (p.tileType === 'gain' || p.tileType === 'drop') && n > 1 ? `${n.toLocaleString('en-US')}× ` : '';
}

/** ' XP' / ' KC', or nothing for a level goal ("1,500 Total level"). */
export function unitSuffix(unit: string): string {
  return unit ? ` ${unit}` : '';
}
