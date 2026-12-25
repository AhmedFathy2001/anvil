import { and, eq, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts } from '@/db/schema';
import { HARDCORE_WORLDS } from '@/lib/competitionGame';
import { log } from '@/lib/logger';
import { worldModeOf } from '@/lib/worldModeRequest';

/**
 * Whether a character lives on Hardcore Worlds, read off the world its own plugin reports from.
 *
 * A death there does not say: the player picks Reset (a fresh start, still on Hardcore Worlds) or
 * Transfer (out to the main game for good). The world they play on next does. So a push from a
 * Hardcore World marks the character, and a push from a main-game world clears it. Leagues, Deadman
 * and the rest are a side trip and say nothing, and neither does a request that names no world (an
 * older plugin, or a client that is not in a world).
 */
export function hardcoreHomeOf(request: Request): boolean | null {
  const mode = worldModeOf(request);
  if (mode) return mode.key === HARDCORE_WORLDS ? true : null;
  return request.headers.get('X-World-Types')?.trim() ? false : null;
}

/** Keep the character's mark in step with where it is playing. Writes only on a change; never fails the push. */
export async function noteHardcoreHome(request: Request, accountId: number): Promise<void> {
  const home = hardcoreHomeOf(request);
  if (home == null) return;
  try {
    // clan-scope: global -- a fact about the character itself, whichever clans hold seats for it.
    await db
      .update(accounts)
      .set({ hardcoreWorldsAt: home ? new Date().toISOString() : null })
      .where(and(eq(accounts.id, accountId), home ? isNull(accounts.hardcoreWorldsAt) : isNotNull(accounts.hardcoreWorldsAt)));
  } catch (e) {
    log.warn('hardcore-home.failed', { accountId, error: (e as Error).message });
  }
}
