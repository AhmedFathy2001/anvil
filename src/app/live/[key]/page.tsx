import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import LivePlayer from '@/components/live/LivePlayer';
import type { StreamState } from '@/lib/liveStream';
import { isStreamKey } from '@/lib/liveStreamRules';

type Params = { params: Promise<{ key: string }> };

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Live on Anvil', robots: { index: false } };

/**
 * A live stream (lib/liveStream): the streamer's game rebuilt from their plugin's scene data, their
 * delay behind. Who may watch is the stream's visibility (public, their clan, anyone with the link);
 * anyone else, a wrong key and a stream that never was all see the same page.
 */
export default async function LivePage({ params }: Params) {
  const key = (await params).key;
  let state: StreamState | null = null;
  if (isStreamKey(key)) {
    try {
      const [{ verifyUser }, { viewerIsClanInsider }, { mayWatch, streamByKey, streamState }] = await Promise.all([import('@/lib/auth'), import('@/lib/clanInsider'), import('@/lib/liveStream')]);
      const stream = await streamByKey(key);
      const viewer = await verifyUser().catch(() => null);
      const userId = viewer?.userId ?? null;
      if (stream && (await mayWatch(stream, userId, viewerIsClanInsider))) state = await streamState(stream, { viewer: null, own: userId === stream.userId });
    } catch (e) {
      console.error('[live] page', e);
    }
  }
  if (!state) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">This stream isn&rsquo;t there</h1>
        <p className="mt-2 text-sm text-text-muted">It may have ended a while ago, or it is for the streamer&rsquo;s clan only. Sign in if you&rsquo;re in their clan.</p>
        <ClanLink href="/" className="mt-6 inline-block text-sm text-gold hover:underline">
          Home
        </ClanLink>
      </main>
    );
  }
  return <LivePlayer initial={state} />;
}
