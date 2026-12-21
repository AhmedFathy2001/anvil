import type { Metadata } from 'next';

import ReplayStudio from '@/components/studio/ReplayStudio';
import ViewCounter from '@/components/ViewCounter';
import ReplayWatch from '@/components/watch/ReplayWatch';
import type { UpNextItem } from '@/components/watch/WatchFrame';
import type { FeedClip } from '@/lib/clipFeed';
import type { LiveWho } from '@/lib/liveViewerMeta';
import type { ShareInfo } from '@/components/studio/panels';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string; watch?: string }> };

const validId = (raw: string) => (/^\d{1,10}$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2_147_483_647 ? Number(raw) : null);

/**
 * The link card: the replay's own picture (/api/og/replay/:id draws it only for a replay anyone may
 * watch, the site's card otherwise). The title is the clip's only when it is public, so a private
 * clip's name never reaches a link preview.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const id = validId((await params).id);
  let title = 'Replay';
  let image = id ? `/api/og/replay/${id}` : '/api/og/site';
  if (id) {
    try {
      const { publicReplayCard } = await import('@/lib/replayStudio');
      const card = await publicReplayCard(id);
      if (card) {
        title = `${card.title}${card.rsn ? ` by ${card.rsn}` : ''}`;
        // An OBS video alone: its own poster is the picture.
        if (!card.hasScene) image = `/api/clips/${id}/poster`;
      }
    } catch {
      // No database (or it failed): the plain title.
    }
  }
  const description = 'A scene replay on Anvil, drawn in 3D from the game itself. Watch it, clip it, share it.';
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { title, description, images: [{ url: image, width: 1200, height: 630 }], type: 'video.other' },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

/**
 * The replay studio: a clip's scene replay played in 3D from the game cache (lib/replay3d), with the
 * timeline, effects, stitching, export and sharing around it (components/studio). Who may see the
 * replay is decided by /api/replays/:id: its owner, or anyone who may see the clip.
 * `?fixture=1` (development only) draws a built-in sample instead, with no database or login.
 */
export default async function ReplayPage({ params, searchParams }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const [{ id: raw }, sp] = await Promise.all([params, searchParams]);
  const id = validId(raw) ?? 0;
  const fixture = process.env.NODE_ENV !== 'production' && sp.fixture === '1';
  let share: (ShareInfo & { edit?: boolean; hasScene?: boolean }) | null = null;
  let signedIn = false;
  let viewTicket: string | null = null;
  let watch: { clip: FeedClip | null; who: LiveWho | null; upNext: UpNextItem[] } | null = null;
  if (!fixture && id) {
    try {
      const [{ verifyUser }, { replayShareInfo }] = await Promise.all([import('@/lib/auth'), import('@/lib/replayStudio')]);
      const session = await verifyUser();
      signedIn = !!session?.userId;
      share = await replayShareInfo(id, session?.userId ? { userId: session.userId, playerId: session.playerId } : null);
      // A replay this viewer may watch (replayShareInfo found it, so it has a title): its views, and a
      // ticket to count theirs unless it is their own.
      if (share?.title != null) {
        const cv = await import('@/lib/contentViews');
        share = { ...share, views: await cv.viewTotal('clip', id).catch(() => 0) };
        if (!share.mine) viewTicket = cv.viewTicket('clip', id, null);
        // Watching (anyone who may see it but not edit it, or an editor who asked for the page): the clip
        // as the profile would draw it for this viewer, its player's row and more from them.
        if (!share.edit || sp.watch === '1' || !share.hasScene) {
          const { watchClipFor } = await import('@/lib/clipFeed');
          const got = await watchClipFor(id, session?.userId ? { userId: session.userId, playerId: session.playerId } : null).catch(() => null);
          const who = got ? await (await import('@/lib/watchWho')).ownerWho({ userId: got.userId, accountId: got.accountId, clanId: got.clanId, rsn: got.clip.rsn }, session?.userId ?? null) : null;
          const upNext: UpNextItem[] = (got?.more ?? [])
            .filter((c) => c.page)
            .map((c) => ({ path: c.page!, title: c.title ?? c.caption[0] ?? `${c.rsn}'s clip`, sub: c.rsn, poster: c.noVideo ? undefined : c.poster, tag: c.kind }));
          watch = { clip: got?.clip ?? null, who, upNext };
        }
      }
    } catch (e) {
      console.error('[replay] share info', e);
    }
  }
  if (watch && share) return <ReplayWatch id={id} clip={watch.clip} title={share.title} rsn={share.rsn ?? watch.clip?.rsn ?? 'Replay'} who={watch.who} signedIn={signedIn} views={share.views ?? 0} viewTicket={viewTicket} canStudio={!!share.edit} hasScene={share.hasScene !== false} upNext={watch.upNext} />;
  // The studio is a full-window editor of its own (fixed over the site's chrome, with its own way back).
  return (
    <>
      <ViewCounter ticket={viewTicket} />
      <ReplayStudio id={id} fixture={fixture} share={share} signedIn={signedIn} />
    </>
  );
}
