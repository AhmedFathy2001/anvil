import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clanKickChannels } from '@/db/schema';
import { sendKickChat } from '@/lib/gates/kickChat';
import { ReplyLimiter } from '@/lib/twitchBot/wire';

import { commandOwner, streamStats, twitchCommandChannels } from './db';
import { COMMAND_COOLDOWN_MS, replyFor, type ChatPlatform, type StreamCommand } from './rules';

// A streamer's chat commands (!stats, !board, !pb, !anvil), on the integrations the site already has:
//
//   Twitch  the existing chat bot (bot/twitchChat.ts, EventSub + Send Chat Message as the bot account):
//           it sits in every channel whose owner switched commands on and asks the site what to say
//           (api/internal/twitch-bot op=cmd). The channel is the one they PROVED by Twitch sign-in.
//   Kick    the existing webhook (api/webhooks/kick): the channel they connected to a streaming space
//           through Kick sign-in, whose webhooks and chat:write token are already there; replies go
//           out through lib/gates/kickChat as `!join` does.
//   YouTube not planned: YouTube needs app verification.
//
// Opt-in per platform, replies only to these words, one answer per command per channel per
// COMMAND_COOLDOWN_MS, under the bots' global budgets. Answers are read as of the stream's delay.

export { twitchCommandChannels };

/** What the bot says, or null to stay quiet (not switched on, not theirs, tools closed to them). */
export async function streamCommandReply(platform: ChatPlatform, channelId: string, cmd: StreamCommand): Promise<string | null> {
  const userId = await commandOwner(platform, channelId);
  if (userId == null) return null;
  const stats = await streamStats(userId, { delayed: true });
  return stats ? replyFor(cmd, stats) : null;
}

export const kickCommandLimiter = new ReplyLimiter({ channelMs: COMMAND_COOLDOWN_MS });

/** Answer a Kick chat command, after the webhook has answered Kick. Never throws. */
export async function answerKickStreamCommand(opts: { broadcasterId: string; replyTo: string | null; cmd: StreamCommand }, now = Date.now()): Promise<boolean> {
  if (!kickCommandLimiter.take(`kick:${opts.broadcasterId}:${opts.cmd}`, now)) return false;
  const reply = await streamCommandReply('kick', opts.broadcasterId, opts.cmd).catch(() => null);
  if (!reply) return false;
  // The space the channel is connected to holds its token (the app's bot speaks with it).
  // clan-scope: global -- the connected channel by its Kick id; only the clan id is read.
  const conn = await db.query.clanKickChannels.findFirst({ where: eq(clanKickChannels.kickUserId, opts.broadcasterId), columns: { clanId: true } });
  if (!conn) return false;
  return sendKickChat({ clanId: conn.clanId, broadcasterId: opts.broadcasterId, content: reply, replyTo: opts.replyTo });
}
