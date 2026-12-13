import crypto from 'node:crypto';

import { overlayCsp } from '@/lib/overlay/overlayPage';
import { rateLimit } from '@/lib/rate-limit';
import { overlayOwner } from '@/lib/streamTools/db';
import { streamOverlayHtml } from '@/lib/streamTools/overlayPage';
import { isStreamOverlayKey } from '@/lib/streamTools/rules';

export const dynamic = 'force-dynamic';

/**
 * A streamer's OBS browser source (canvas board C2b): /overlay/stream/<key>?layers=board,splits,ticker,drop
 *
 * Transparent, 1920 by 1080. A route handler outside every layout (as the event overlay). An unknown
 * key, or one whose owner the recording module is closed to, is a plain 404 with nothing in it: the
 * page exists only while the "Recording and live (beta)" switch is open to its streamer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const rl = await rateLimit(request, 'stream-overlay-page', { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return new Response('Too many requests', { status: 429 });
  if (!isStreamOverlayKey(key) || !(await overlayOwner(key))) return new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex, nofollow' } });
  const nonce = crypto.randomBytes(16).toString('base64');
  return new Response(streamOverlayHtml(key, new URL(request.url).searchParams.get('layers'), nonce), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': overlayCsp(nonce),
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
