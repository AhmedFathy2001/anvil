import { etagMatches, overlayEtag } from '@/lib/overlay/overlayView';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';
import { overlayOwner, streamStats } from '@/lib/streamTools/db';
import { isStreamOverlayKey, layersForUrl, overlayPayload } from '@/lib/streamTools/rules';
import { itemIconUrl } from '@/lib/tileIcons';
import { safeIcon } from '@/lib/overlay/overlayView';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Cache-Control': 'private, no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

/**
 * GET /api/overlay/stream/<key>?layers=board,ticker — a streamer's OBS overlay data (lib/streamTools).
 *
 * The overlay is part of the streamer's own video, so it reads their tally as it stands (no delay),
 * and only the layers they left on, narrowed by the URL's. A malformed key never reaches the database;
 * an unknown or replaced key, or one whose owner the tools are closed to (the recording switch off
 * for them, banned, suspended from live), is the same plain 404. An unchanged payload is a 304.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const ip = await rateLimit(request, 'stream-overlay-data', { limit: 120, windowMs: 60_000 });
  if (!ip.ok) return Response.json({ error: 'Too many requests' }, { status: 429, headers: HEADERS });
  if (!isStreamOverlayKey(key)) return Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS });
  const perKey = await rateLimitByKey('stream-overlay-data-key', key, { limit: 240, windowMs: 60_000 });
  if (!perKey.ok) return Response.json({ error: 'Too many requests' }, { status: 429, headers: HEADERS });

  const owner = await overlayOwner(key);
  if (!owner) return Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS });
  const stats = await streamStats(owner.userId, { delayed: false });
  if (!stats) return Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS });

  const layers = layersForUrl(owner.layers, new URL(request.url).searchParams.get('layers'));
  const json = JSON.stringify({ ...overlayPayload(stats, layers, (id) => safeIcon(itemIconUrl(id))), chat: owner.chat });
  const etag = overlayEtag(json);
  if (etagMatches(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers: { ...HEADERS, ETag: etag } });
  return new Response(json, { headers: { ...HEADERS, 'Content-Type': 'application/json', ETag: etag } });
}
