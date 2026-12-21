import { headers } from 'next/headers';

import ClanLink from '@/components/ClanLink';
import type ClipWatch from '@/components/live/ClipWatch';
import { SHARE_CODE_LOOKUPS_PER_MIN } from '@/lib/liveViewerRules';

export type ClipCard = React.ComponentProps<typeof ClipWatch>['clip'];

/**
 * A clip page's card by its code, when this viewer may watch it (lib/liveClips rightsFor: a long
 * code opens a link clip, a short one only a public clip). Lookups count per address against the
 * same budget as the API's. Null for not there, not theirs, malformed and too many alike.
 */
export async function loadClip(code: string): Promise<{ card: ClipCard; rsn: string } | null> {
  try {
    const [{ rateLimit }, { verifyUser }, { viewerIsClanInsider }, lc, rules] = await Promise.all([
      import('@/lib/rate-limit'),
      import('@/lib/auth'),
      import('@/lib/clanInsider'),
      import('@/lib/liveClips'),
      import('@/lib/liveViewerRules'),
    ]);
    if (!rules.isShareCode(code) && !rules.isPublicCode(code)) return null;
    const req = new Request('https://anvil.local/clip', { headers: await headers() });
    if (!(await rateLimit(req, 'clip-code', { limit: SHARE_CODE_LOOKUPS_PER_MIN, windowMs: 60_000 })).ok) return null;
    const clip = await lc.clipByCode(code);
    if (!clip) return null;
    const viewer = await verifyUser().catch(() => null);
    const rights = await lc.rightsFor(clip, viewer?.userId ?? null, code, viewerIsClanInsider);
    if (!rights.watch) return null;
    const cv = await import('@/lib/contentViews');
    const views = await cv.viewTotal('clip', clip.id).catch(() => 0);
    // The streamer watching their own clip is not a view.
    const viewTicket = viewer?.userId === clip.ownerId ? null : cv.viewTicket('clip', clip.id, clip.ownerId);
    const path = rules.clipPath(code, clip.rsn);
    const [who, upNext] = await Promise.all([
      (await import('@/lib/watchWho')).ownerWho({ userId: clip.ownerId, accountId: clip.accountId, clanId: clip.clanId, rsn: clip.rsn }, viewer?.userId ?? null),
      (await import('@/lib/watchUpNext')).streamerUpNext({ userId: clip.ownerId, streamId: clip.streamId, skipPath: path, viewerId: viewer?.userId ?? null, insider: viewerIsClanInsider }).catch(() => []),
    ]);
    return {
      rsn: clip.rsn,
      card: { id: clip.id, code, path, title: lc.liveClipName(clip), rsn: clip.rsn, clippedBy: clip.clipperName, createdAt: clip.createdAt.toISOString(), rights, views, viewTicket, who, upNext, signedIn: viewer?.userId != null },
    };
  } catch (e) {
    console.error('[clip] page', e);
    return null;
  }
}

export function ClipMissing() {
  return (
    <main className="mx-auto max-w-md px-4 py-20 text-center">
      <h1 className="text-lg font-semibold">This clip isn&rsquo;t there</h1>
      <p className="mt-2 text-sm text-text-muted">It may have been deleted, or it is for the streamer&rsquo;s clan only. Sign in if you&rsquo;re in their clan.</p>
      <ClanLink href="/live" className="mt-6 inline-block text-sm text-gold hover:underline">
        Who is live now
      </ClanLink>
    </main>
  );
}
