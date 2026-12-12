import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { clipByCode, rightsFor, type LiveClipRow } from '@/lib/liveClips';
import { isPublicCode, isShareCode, SHARE_CODE_LOOKUPS_PER_MIN, type ClipRights } from '@/lib/liveViewerRules';
import { rateLimit } from '@/lib/rate-limit';

export const noStore = { 'Cache-Control': 'private, no-store' };
export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

/**
 * A stream clip by its code, for a /api/clips/code/<code> route: rate-limited per address (every
 * lookup counts, found or not, so codes can't be walked), and only when this viewer may watch it
 * (lib/liveViewerRules clipRights, codeUnlocks: a long code opens a link clip, a short one only a
 * public clip). Not
 * there, not theirs to see and a malformed code all answer the same 404.
 */
export async function codeGate(
  request: Request,
  _bucket: string,
  params: Promise<{ code: string }>,
): Promise<{ clip: LiveClipRow; rights: ClipRights; userId: number | null } | NextResponse> {
  if (!(await rateLimit(request, 'clip-code', { limit: SHARE_CODE_LOOKUPS_PER_MIN, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const code = (await params).code;
  if (!isShareCode(code) && !isPublicCode(code)) return notFound();
  const clip = await clipByCode(code);
  if (!clip) return notFound();
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  const rights = await rightsFor(clip, userId, code, viewerIsClanInsider);
  if (!rights.watch) return notFound();
  return { clip, rights, userId };
}
