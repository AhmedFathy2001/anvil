import type { UpNextItem } from '@/components/watch/WatchFrame';
import { recentlyEnded, streamClips } from '@/lib/liveViewerMeta';
import { sessionLength } from '@/lib/replaySessionRules';
import { streamTitle } from '@/lib/watchBrowseRules';

/**
 * "Up next" for a streamer's clip: the other clips cut from the same stream, then their streams that
 * ended lately. Both readers already hold back what this viewer may not watch (liveViewerMeta), and each
 * link opens its own page, which checks again. A failed read leaves its part out.
 */
export async function streamerUpNext(o: { userId: number; streamId: number | null; skipPath: string; viewerId: number | null; insider: (clanId: number) => Promise<boolean> }): Promise<UpNextItem[]> {
  const now = Date.now();
  const [clips, ended] = await Promise.all([
    o.streamId != null ? streamClips(o.streamId, 8).catch(() => []) : Promise.resolve([]),
    recentlyEnded(o.viewerId, o.insider, now, 12).catch(() => []),
  ]);
  const out: UpNextItem[] = clips
    .filter((c) => c.path !== o.skipPath)
    .map((c) => ({ path: c.path, title: c.title, sub: c.by ? `Clipped by ${c.by}` : 'Clip', tag: 'Clip' }));
  for (const e of ended.filter((x) => x.userId === o.userId).slice(0, 4)) {
    out.push({ path: e.replay ?? e.path, title: streamTitle(e.title, e.rsn), sub: `${e.rsn}, ended ${sessionLength(Math.max(0, now - e.endedAtMs))} ago`, tag: e.replay ? 'Replay' : 'Ended' });
  }
  return out.slice(0, 10);
}
