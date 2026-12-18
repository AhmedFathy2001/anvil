import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { getNotifyPrefs, setNotifyPrefs } from '@/lib/notifyPrefsStore';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { reelConfig, reelConfigOff, reelOwnerId } from '@/lib/reelConfig';
import { requireSecret } from '@/lib/env';
import { recordingOn } from '@/lib/recordingSwitch';
import { discoverTip } from '@/lib/reelBrowseRules';
import { db } from '@/db';
import { pluginLinks } from '@/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { pushEnabled, pushHost } from '@/lib/serverInfo';
import { getChatFeedPrefs } from '@/lib/chatFeed';
import { effectiveLook, reelChatLook } from '@/lib/chatLook';
import { supporterForUser } from '@/lib/supporter';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reel/config — Anvil Reel's settings, all from the person's Clips settings on /settings
 * (lib/reelConfig): nothing to paste into the plugin once signed in. Reel tokens only
 * (lib/pluginClient). `character` is null when the played character isn't this login's own; Reel
 * then records and uploads nothing for it.
 *
 * POST /api/reel/config { session: boolean } — Start or Stop in Reel's panel (or its REC box): Record
 * session follows, so /settings and the panel agree.
 *
 * POST /api/reel/config { liveClanChat: true } — Reel's old "Clan chat on public live" switch, sent once by
 * a Reel that had it on: clan chat on live streams turns on here, unless the person has set it on /settings.
 *
 * RECORDING OFF (lib/recordingSwitch, for this person): GET answers 200 with `recording: false` and every
 * switch off (Reel then records, streams and clips nothing, and says recording isn't open yet); POST
 * changes nothing, 409 { error: 'recording_off' }. With it on, GET carries `recording: true`.
 *
 * Either way GET carries `look` (lib/chatLook reelChatLook): the person's in-game chat look from
 * /settings, the same one Anvil's brief hands the Anvil plugin, so Reel's "[Anvil Reel]" lines match.
 * And `owner` (lib/reelConfig reelOwnerId): a stable, non-reversible id for this person, which Reel keeps
 * beside its tapes and clips so a later sign-in still knows them as this person's.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `reel-config:${user.userId}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  const [character, prefs, open, anvil, chatPrefs, supporter] = await Promise.all([
    resolvePluginCharacter(request).catch(() => null),
    getNotifyPrefs(user.userId),
    recordingOn(user.userId),
    // The Discover line: does this person run the Anvil plugin too (a live Anvil sign-in)? The site decides, not Reel.
    db.select({ id: pluginLinks.id }).from(pluginLinks).where(and(eq(pluginLinks.userId, user.userId), eq(pluginLinks.client, 'anvil'), isNull(pluginLinks.revokedAt))).limit(1),
    getChatFeedPrefs(user.userId).catch(() => null),
    supporterForUser(user.userId).catch(() => null),
  ]);
  // The look is cosmetic: a failed read leaves Reel on Anvil's default colours, never fails the config.
  const look = chatPrefs ? reelChatLook(effectiveLook(chatPrefs, supporter?.tier.id ?? null)) : { palette: 'anvil' as const };
  const mine = character != null && character.userId === user.userId;
  const day = Math.floor(Date.now() / 86_400_000);
  const owner = reelOwnerId(user.userId, requireSecret('ADMIN_SESSION_SECRET', 'dev-admin-secret'));
  // Off: no push host either, so Reel opens no socket for clip orders; the Discover line has no live or voice tip.
  if (!open) return NextResponse.json({ ...reelConfigOff(mine), push: false, tip: discoverTip(anvil.length > 0, day, false), look, owner }, { headers: { 'Cache-Control': 'no-store' } });
  const host = pushEnabled() ? pushHost() : null;
  return NextResponse.json(
    {
      ...reelConfig(prefs.clips, mine),
      recording: true,
      push: pushEnabled(),
      ...(host ? { pushHost: host } : {}),
      tip: discoverTip(anvil.length > 0, day),
      look,
      owner,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `plugin-rec:${user.userId}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  if (!(await recordingOn(user.userId))) return NextResponse.json({ error: 'recording_off', recording: false }, { status: 409 });
  const body = (await request.json().catch(() => null)) as { session?: unknown; liveClanChat?: unknown } | null;
  if (body?.liveClanChat === true) {
    const prefs = await getNotifyPrefs(user.userId);
    const clan = typeof prefs.clips.liveChat.clan === 'boolean' ? prefs.clips.liveChat.clan : true;
    if (prefs.clips.liveChat.clan !== clan) await setNotifyPrefs(user.userId, { ...prefs, clips: { ...prefs.clips, liveChat: { ...prefs.clips.liveChat, clan } } });
    return NextResponse.json({ ok: true, liveClanChat: clan });
  }
  if (typeof body?.session !== 'boolean') return NextResponse.json({ error: 'session (boolean) required' }, { status: 400 });
  const prefs = await getNotifyPrefs(user.userId);
  if (prefs.clips.session !== body.session) await setNotifyPrefs(user.userId, { ...prefs, clips: { ...prefs.clips, session: body.session } });
  return NextResponse.json({ ok: true, session: body.session });
}
