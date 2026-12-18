import type { Metadata } from 'next';

import ReplayStudio from '@/components/studio/ReplayStudio';
import ReplayWatch from '@/components/replays/ReplayWatch';
import type { ShareInfo } from '@/components/studio/panels';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ fixture?: string }> };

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
  const image = id ? `/api/og/replay/${id}` : '/api/og/site';
  let title = 'Replay';
  if (id) {
    try {
      const { publicReplayCard } = await import('@/lib/replayStudio');
      const card = await publicReplayCard(id);
      if (card) title = `${card.title}${card.rsn ? ` by ${card.rsn}` : ''}`;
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
  let share: (ShareInfo & { edit?: boolean }) | null = null;
  let signedIn = false;
  if (!fixture && id) {
    try {
      const [{ verifyUser }, { replayShareInfo }] = await Promise.all([import('@/lib/auth'), import('@/lib/replayStudio')]);
      const session = await verifyUser();
      signedIn = !!session?.userId;
      share = await replayShareInfo(id, session?.userId ? { userId: session.userId, playerId: session.playerId } : null);
    } catch (e) {
      console.error('[replay] share info', e);
    }
  }
  // Watching is not editing: anyone else who may see it (signed out included) gets the player alone.
  if (!fixture && !share?.edit) return <ReplayWatch id={id} title={share?.title ?? null} rsn={share?.rsn ?? null} />;
  // The studio is a full-window editor of its own (fixed over the site's chrome, with its own way back).
  return <ReplayStudio id={id} fixture={fixture} share={share} signedIn={signedIn} />;
}
