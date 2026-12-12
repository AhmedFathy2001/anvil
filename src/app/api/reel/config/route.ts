import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { getNotifyPrefs, setNotifyPrefs } from '@/lib/notifyPrefsStore';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { reelConfig } from '@/lib/reelConfig';
import { pushEnabled, pushHost } from '@/lib/serverInfo';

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
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `reel-config:${user.userId}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  const [character, prefs] = await Promise.all([resolvePluginCharacter(request).catch(() => null), getNotifyPrefs(user.userId)]);
  const host = pushEnabled() ? pushHost() : null;
  return NextResponse.json(
    { ...reelConfig(prefs.clips, character != null && character.userId === user.userId), push: pushEnabled(), ...(host ? { pushHost: host } : {}) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `plugin-rec:${user.userId}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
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
