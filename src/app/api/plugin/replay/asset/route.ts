import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { acceptPluginClients, BOTH } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { recordingPluginRefusal } from '@/lib/recordingPlugin';
import { isImageHash } from '@/lib/replay3d/imageRefs';
import { takeImage, takeSettings } from '@/lib/replayAssets';
import { IMAGE_MAX_BYTES, SETTINGS_MAX_BYTES } from '@/lib/replayAssetRules';

/**
 * POST /api/plugin/replay/asset?kind=img|rl&hash=<sha256>: one thing a v2 tape named and the site asked
 * for in a stored chunk's reply (`need`, lib/reelTape). `img`: an info box or plugin sprite PNG (at most 800 x 600 and 512 KB;
 * stored once for everybody, re-encoded by the site; `hash` over its pixels). `rl`: the exact JSON bytes of
 * the plugin settings `hash` names (at most 512 KB; kept for this person). Anything not asked of this
 * person is refused (409), as is one whose bytes don't match the hash (400). 200 { ok } kept.
 * Recording off for this person (lib/recordingSwitch): 409 { error: 'recording_off' }, nothing kept.
 */
export async function POST(request: Request) {
  // Anvil Reel uploads what its tapes name too (lib/pluginClient).
  acceptPluginClients(request, BOTH);
  const auth = await verifyPluginTokenUser(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await recordingOn(auth.userId))) return recordingPluginRefusal(request);
  const limit = await rateLimit(request, `plugin-replay-asset:${auth.userId}`, { limit: 600, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many uploads' }, { status: 429, headers: rateLimitHeaders(limit) });
  const q = new URL(request.url).searchParams;
  const kind = q.get('kind');
  const hash = q.get('hash');
  if ((kind !== 'img' && kind !== 'rl') || !isImageHash(hash)) return NextResponse.json({ error: 'Bad asset' }, { status: 400 });
  const max = kind === 'img' ? IMAGE_MAX_BYTES : SETTINGS_MAX_BYTES;
  if (Number(request.headers.get('content-length') || 0) > max) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  const body = await readCapped(request, max);
  if (!body) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  const r = kind === 'img' ? await takeImage(auth.userId, hash, body) : await takeSettings(auth.userId, hash, body);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
}

/** The body, or null once it passes `max` bytes (reading stops there). */
async function readCapped(request: Request, max: number): Promise<Buffer | null> {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}
