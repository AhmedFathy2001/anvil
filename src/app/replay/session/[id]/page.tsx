import type { Metadata } from 'next';
import ClanLink from '@/components/ClanLink';
import ViewCounter from '@/components/ViewCounter';

import type { RecordingView } from '@/components/studio/RecordingBar';
import SessionBrowser from '@/components/studio/SessionBrowser';
import { requireRecording } from '@/lib/recordingSwitch';

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> };

export const dynamic = 'force-dynamic';
const validId = (raw: string) => (/^\d{1,10}$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2_147_483_647 ? Number(raw) : null);

/** The link card: the recording's title and maker only when anyone may watch it (lib/replayTitle publicRecordingName). */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  await requireRecording();
  const id = validId((await params).id);
  let title = 'Recorded session';
  if (id) {
    try {
      const card = await (await import('@/lib/replayTitle')).publicRecordingName(id);
      if (card) title = `${card.name} by ${card.rsn}`;
    } catch {
      // No database (or it failed): the plain title.
    }
  }
  // The layout's card picture, kept (a page's openGraph replaces the layout's whole).
  const image = '/api/og/site';
  return {
    title,
    robots: { index: false },
    openGraph: { title, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', title, images: [image] },
  };
}

/**
 * A recorded session (lib/replaySession), Watch first. Its owner and the mods of their creator space
 * may switch to Edit and see its versions; anyone it is shared with watches it (lib/recordingRules,
 * a link share by its ?k= code). Anyone else sees that it isn't there.
 */
export default async function SessionPage({ params, searchParams }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const [{ id: raw }, sp] = await Promise.all([params, searchParams]);
  const id = validId(raw);
  const code = typeof sp.k === 'string' ? sp.k : null;
  let session = null;
  let recording: RecordingView | null = null;
  let viewTicket: string | null = null;
  if (id) {
    try {
      const [{ verifyUser }, { sessionOverview }, ra, rules, { viewerIsClanInsider }, { clansOfPerson }] = await Promise.all([
        import('@/lib/auth'),
        import('@/lib/replaySession'),
        import('@/lib/recordingAccess'),
        import('@/lib/recordingRules'),
        import('@/lib/clanInsider'),
        import('@/lib/myClans'),
      ]);
      const viewer = await verifyUser().catch(() => null);
      const viewerId = viewer?.userId ?? null;
      const access = await ra.recordingFor(viewerId, id, code, viewerIsClanInsider);
      if (access) {
        const o = await sessionOverview(access.ownerId, id, access.range);
        if (o) {
          session = access.rights.edit ? o : { ...o, cuts: [] };
          const [versions, clans] = await Promise.all([
            access.rights.edit ? ra.versionsOf(id) : Promise.resolve([]),
            access.rights.owner ? clansOfPerson(viewer?.playerId ?? null, viewerId).catch(() => []) : Promise.resolve([]),
          ]);
          recording = {
            rights: access.rights,
            visibility: access.visibility,
            clanId: access.clanId,
            path: access.rights.owner && access.visibility !== 'private' ? rules.recordingPath(id, access.visibility, access.shareCode) : null,
            query: !access.rights.edit && code && access.visibility === 'link' ? `?k=${code}` : '',
            ownerName: access.rsn,
            versions: versions.map((v) => ({
              id: v.id,
              title: v.title,
              byline: rules.versionByline(v.madeBy, access.ownerId, viewerId, v.madeByName),
              when: new Date(v.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
              firstReplayId: v.firstReplayId,
              draft: v.draft,
              mine: rules.mayChangeVersion(access.rights, viewerId, v.madeBy),
            })),
            clans: clans.map((c) => ({ id: c.id, name: c.name })),
            // The recorder alone: plugins on their screen not shown here yet (never to anyone it is shared with).
            notDrawn: access.rights.owner && viewerId === access.ownerId ? await (await import('@/lib/overlayGaps')).ownOverlayNote({ session: id }, viewerId).catch(() => []) : undefined,
          };
          // Its views (lib/contentViews); the recorder watching their own is not one.
          const cv = await import('@/lib/contentViews');
          recording.views = await cv.viewTotal('recording', id).catch(() => 0);
          if (viewerId !== access.ownerId) viewTicket = cv.viewTicket('recording', id, access.ownerId);
        }
      }
    } catch (e) {
      console.error('[replay-session] overview', e);
    }
  }
  if (!session || !recording) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">This recording isn’t there</h1>
        <p className="mt-2 text-sm text-text-muted">A recording is seen by the player who made it, their mods, and whoever they share it with. Recordings are kept for 90 days. Sign in if it was shared with your clan.</p>
        <ClanLink href="/" className="mt-6 inline-block text-sm text-gold hover:underline">
          Home
        </ClanLink>
      </main>
    );
  }
  return (
    <>
      <ViewCounter ticket={viewTicket} />
      <SessionBrowser session={session} recording={recording} />
    </>
  );
}
