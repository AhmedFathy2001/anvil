import { sql } from 'drizzle-orm';

import { db } from '@/db';
import type { ClipReply } from '@/lib/clipStore';
import { log } from '@/lib/logger';
import { reelNotice } from '@/lib/push/reelWire';

/**
 * Clips the site ordered off the Anvil plugin's push, to the character's Anvil Reel: Reel holds OBS
 * and the scene recorder, so it saves the buffer and uploads (lib/push/reelWire). One order, one
 * token: whichever plugin uploads first posts it (lib/clipStore claimClip), so a character running
 * both never posts the same clip twice. Nobody listening is not an error. Never fails the push.
 */
export async function offerClipsToReel(accountId: number, reply: ClipReply): Promise<void> {
  const notice = reelNotice(accountId, reply);
  if (!notice) return;
  await db.execute(sql`select pg_notify('anvil_push', ${notice})`).catch((err: unknown) => log.warn('reel.notify-failed', { accountId }, err));
}
