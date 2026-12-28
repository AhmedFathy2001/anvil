import { getClientIp } from '@/lib/clientIp';
import { publicHiscoresCard, type PublicHiscoresCardResult } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';

/** Somebody not on Anvil, off the hiscores, within one visitor's fair share of lookups: every page that shows one spends from the same share. */
export async function outsideCard(name: string, visitor: { get(name: string): string | null }): Promise<PublicHiscoresCardResult> {
  if (!(await rateLimitByKey('outside-profile', getClientIp({ headers: visitor }), { limit: 30, windowMs: 60_000 })).ok) return { kind: 'busy', retryAfterSec: 60 };
  return publicHiscoresCard(name);
}
