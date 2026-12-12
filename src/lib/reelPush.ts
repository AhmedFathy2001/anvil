import { sql } from 'drizzle-orm';

import { db } from '@/db';
import type { ClipReply } from '@/lib/clipStore';
import { log } from '@/lib/logger';
import { reelChatNotice, reelNotice } from '@/lib/push/reelWire';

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

/**
 * A viewer's line in a live stream's chat, to the streamer's Anvil Reel for their game's chat box
 * (lib/push/reelWire reelChatNotice). Only lines that were posted and kept: lib/streamChat sendLine
 * calls this after its checks (banned, timed out, too fast, a bad body all stop before). Never fails.
 */
export async function offerChatToReel(accountId: number, name: string, text: string, at = Date.now()): Promise<void> {
  const notice = reelChatNotice(accountId, name, text, at);
  if (!notice) return;
  await db.execute(sql`select pg_notify('anvil_push', ${notice})`).catch((err: unknown) => log.warn('reel.chat-notify-failed', { accountId }, err));
}
