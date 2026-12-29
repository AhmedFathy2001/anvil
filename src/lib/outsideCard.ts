import { getClientIp } from '@/lib/clientIp';
import { anyHiscoresCard, tableHiscoresCard, type PublicHiscoresCardResult } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';

/** Somebody not on Anvil, off the hiscores (or one table of them), within one visitor's fair share of lookups: every page that shows one spends from the same share. */
export async function outsideCard(name: string, visitor: { get(name: string): string | null }, table?: string): Promise<PublicHiscoresCardResult> {
  if (!(await rateLimitByKey('outside-profile', getClientIp({ headers: visitor }), { limit: 30, windowMs: 60_000 })).ok) return { kind: 'busy', retryAfterSec: 60 };
  return table ? tableHiscoresCard(name, table) : anyHiscoresCard(name);
}
