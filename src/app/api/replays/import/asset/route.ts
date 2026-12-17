import { NextResponse } from 'next/server';

import { isImageHash } from '@/lib/replay3d/imageRefs';
import { takeImage, takeSettings } from '@/lib/replayAssets';
import { IMAGE_MAX_BYTES, SETTINGS_MAX_BYTES } from '@/lib/replayAssetRules';

import { binaryBody, fail, importGate, noStore, readCapped } from '../shared';

export const dynamic = 'force-dynamic';

/**
 * POST /api/replays/import/asset?kind=img|rl&hash=<sha256> — an image or settings file of a recording folder that a
 * chunk upload asked for (`need`), as Reel's own /api/plugin/replay/asset: only what was asked of this person within
 * a day is kept (409 otherwise), and only when its bytes match the hash (400). Images are decoded and written
 * again by the site. 200 { ok }.
 */
export async function POST(request: Request) {
  const g = await importGate(request, 'replay-import-asset', 600);
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const kind = q.get('kind');
  const hash = q.get('hash');
  if ((kind !== 'img' && kind !== 'rl') || !isImageHash(hash)) return fail(400, 'Bad asset');
  if (!binaryBody(request, kind === 'img' ? ['image/png', 'application/octet-stream'] : ['application/json', 'application/octet-stream'])) return fail(415, 'Send the file itself.');
  const body = await readCapped(request, kind === 'img' ? IMAGE_MAX_BYTES : SETTINGS_MAX_BYTES);
  if (!body) return fail(413, 'Too large');
  const r = kind === 'img' ? await takeImage(g.userId, hash, body) : await takeSettings(g.userId, hash, body);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : fail(r.status, r.error);
}
