import { rateLimit } from '@/lib/rate-limit';
import { ownerOfChannel, streamStats, streamToolsFor } from '@/lib/streamTools/db';
import { panelPayload } from '@/lib/streamTools/rules';
import { twitchExtConfig, twitchExtOriginOk, verifyTwitchExtJwt } from '@/lib/streamTools/twitchExt';

export const dynamic = 'force-dynamic';

// GET /api/twitch-ext/panel — the Anvil Twitch panel extension's backend (extensions/twitch/).
//
// The panel sends the JWT Twitch's extension helper gave it (Authorization: Bearer <token>). The token
// is verified with the extension's secret; its channel_id is matched to the Anvil login that proved it
// owns that Twitch account by signing in (user_twitch_links), and answered only when that person
// switched the panel on in Your stream tools and the recording module is open to them. The answer is
// read as of their stream's delay, like chat replies: never ahead of the picture.
//
//   200 { panel }      the panel's payload
//   200 { off: true }  nothing to show: not linked, panel off, or the tools closed to them
//   401                no or bad token
//   503 { error: 'not_configured' }  TWITCH_EXTENSION_CLIENT_ID / TWITCH_EXTENSION_SECRET not set

function cors(request: Request, clientId: string | null): Record<string, string> {
  const origin = request.headers.get('origin');
  const ok = clientId && twitchExtOriginOk(origin, clientId);
  return {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    ...(ok ? { 'Access-Control-Allow-Origin': origin!, 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '600' } : {}),
  };
}

export function OPTIONS(request: Request) {
  const cfg = twitchExtConfig();
  return new Response(null, { status: 204, headers: cors(request, cfg?.clientId ?? null) });
}

export async function GET(request: Request) {
  const cfg = twitchExtConfig();
  const headers = cors(request, cfg?.clientId ?? null);
  if (!cfg) return Response.json({ error: 'not_configured' }, { status: 503, headers });
  const rl = await rateLimit(request, 'twitch-ext-panel', { limit: 120, windowMs: 60_000 });
  if (!rl.ok) return Response.json({ error: 'Too many requests' }, { status: 429, headers });
  const auth = request.headers.get('authorization') ?? '';
  const claims = verifyTwitchExtJwt(auth.startsWith('Bearer ') ? auth.slice(7).trim() : null, cfg.secret);
  if (!claims) return Response.json({ error: 'Unauthorized' }, { status: 401, headers });

  const userId = await ownerOfChannel('twitch', claims.channelId);
  if (userId == null || !(await streamToolsFor(userId)).twitchPanel) return Response.json({ off: true }, { headers });
  const stats = await streamStats(userId, { delayed: true });
  if (!stats) return Response.json({ off: true }, { headers });
  return Response.json({ panel: panelPayload(stats) }, { headers });
}
