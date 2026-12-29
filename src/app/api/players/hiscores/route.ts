import { NextResponse } from 'next/server';

import { getClientIp } from '@/lib/clientIp';
import { outsideName } from '@/lib/outsideYearRules';
import { anyHiscoresCard, publicHiscoresCard, tableHiscoresCard } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';
import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { accounts } from '@/db/schema';
import { rosterTypeLabel, rosterTypeOf } from '@/lib/accountType';
import { normalizeRsn } from '@/lib/auth';
import { ownerNotBanned } from '@/lib/bannedPeople';
import { isSearchType, SEARCH_TYPE_LABEL, SEARCH_TYPE_TABLE } from '@/lib/searchTypes';

/**
 * The second step of every player search: a whole name nobody on Anvil has, asked of the hiscores.
 * Says the same for a name Anvil hides as for one it has never seen (lib/publicHiscoresCard).
 *
 * `type` asks that account type's own table (lib/searchTypes); without one, a name the main table has
 * nothing for is tried on Hardcore Worlds too, as its page does.
 *
 * Asked while somebody is still typing, so it doesn't start daily readings: "Zezi" is not a player
 * anyone wanted. Opening their page does.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rsn = outsideName(params.get('rsn') ?? '');
  const asked = params.get('type');
  const type = isSearchType(asked) ? asked : null;
  const table = type ? SEARCH_TYPE_TABLE[type] : null;
  // Nothing ranks that type one by one: don't spend a lookup on it.
  if (!rsn || table === undefined) return NextResponse.json({ kind: 'none' });
  if (!(await rateLimitByKey('hiscores-search', getClientIp(request), { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ kind: 'busy' });
  }
  const read: typeof publicHiscoresCard = (name, deps) => publicHiscoresCard(name, { ...deps, track: async () => {} });
  const r = table ? await tableHiscoresCard(rsn, table, read) : type ? await read(rsn) : await anyHiscoresCard(rsn, read);
  if (r.kind !== 'card') return NextResponse.json({ kind: r.kind === 'busy' ? 'busy' : 'none' });
  const { totalLevel, combatLevel, overallXp } = r.card;
  const on = r.card.statsFrom?.label ?? (type && type !== 'main' ? SEARCH_TYPE_LABEL[type] : null);
  // Asked for one type, a player who is on Anvil as another (or whose type nobody has said yet) lands
  // here too: say so rather than "not on Anvil".
  // clan-scope: global -- one character by name.
  const [known] = await db
    .select({ accountType: accounts.accountType, hardcoreWorldsAt: accounts.hardcoreWorldsAt })
    .from(accounts)
    .where(and(eq(accounts.rsnNormalized, normalizeRsn(rsn)), isNotNull(accounts.claimedAt), ownerNotBanned))
    .limit(1);
  const anvilType = known ? rosterTypeLabel(rosterTypeOf(known.accountType, known.hardcoreWorldsAt != null)) : null;
  return NextResponse.json({ kind: 'found', player: { rsn: r.card.rsn, totalLevel, combatLevel, overallXp, on, type, onAnvil: !!known, anvilType } });
}
