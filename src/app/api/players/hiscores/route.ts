import { NextResponse } from 'next/server';

import { getClientIp } from '@/lib/clientIp';
import { outsideName } from '@/lib/outsideYearRules';
import { publicHiscoresCard } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';

/**
 * The second step of every player search: a whole name nobody on Anvil has, asked of the hiscores.
 * Says the same for a name Anvil hides as for one it has never seen (lib/publicHiscoresCard).
 *
 * Asked while somebody is still typing, so it doesn't start daily readings: "Zezi" is not a player
 * anyone wanted. Opening their page does.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rsn = outsideName(new URL(request.url).searchParams.get('rsn') ?? '');
  if (!rsn) return NextResponse.json({ kind: 'none' });
  if (!(await rateLimitByKey('hiscores-search', getClientIp(request), { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ kind: 'busy' });
  }
  const r = await publicHiscoresCard(rsn, { track: async () => {} });
  if (r.kind !== 'card') return NextResponse.json({ kind: r.kind === 'busy' ? 'busy' : 'none' });
  const { totalLevel, combatLevel, overallXp } = r.card;
  return NextResponse.json({ kind: 'found', player: { rsn: r.card.rsn, totalLevel, combatLevel, overallXp } });
}
