import { NextResponse } from 'next/server';

import { completeDiscordLogin } from '@/lib/discord-login';
import { exchangeActivityCode, fetchDiscordUser } from '@/lib/discord-oauth';
import { rateLimit } from '@/lib/rate-limit';

/**
 * POST /api/activity/session { code }
 *
 * The Discord Activity's sign-in (lib/discordActivity). Inside Discord the SDK's `authorize` hands
 * the page a code; here it becomes the same Anvil login the site's own Discord sign-in makes (same
 * person, same claims, bans refused), with the session set for the Activity's frame. The Discord
 * access token goes back too: the SDK needs it to finish (`authenticate`).
 */
export async function POST(request: Request) {
  // Inside Discord this is same-origin (its proxy); a post from another site is someone else's login.
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const limit = await rateLimit(request, 'activity-session', { limit: 20, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many tries.' }, { status: 429 });
  const b = await request.json().catch(() => null);
  const code = typeof b?.code === 'string' && b.code.length < 200 ? b.code : null;
  if (!code) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  let accessToken: string;
  let discordUser;
  try {
    const set = await exchangeActivityCode(code);
    accessToken = set.accessToken;
    discordUser = await fetchDiscordUser(accessToken);
  } catch {
    return NextResponse.json({ error: 'Discord didn’t accept the sign-in.' }, { status: 502 });
  }
  return completeDiscordLogin(discordUser, { returnTo: '/', request, activity: { body: { accessToken } } });
}
