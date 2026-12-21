import ClanLink from '@/components/ClanLink';
import { ClipFigure } from '@/components/ClipCard';
import { verifyUser } from '@/lib/auth';
import { hiddenNamesForViewer } from '@/lib/clanInsider';
import { clanFeedClips, type FeedClip } from '@/lib/clipFeed';
import { recordingOn } from '@/lib/recordingSwitch';

/**
 * "Recent clips" on a clan's home: the newest few clips posted to the clan's clips channel, the same
 * ones (and the same gates) as the Members page's Lately feed (lib/clipFeed clanFeedClips): only
 * clips the clan shares, nothing hidden by their owner or the clan's staff, nobody the viewer may
 * not see named. Nothing when there are none, or with the recording module off (lib/recordingSwitch):
 * it is part of that release.
 */
export default async function ClanRecentClips({ clanId, className = '' }: { clanId: number; className?: string }) {
  let clips: FeedClip[] = [];
  try {
    const session = await verifyUser().catch(() => null);
    if (!(await recordingOn(session?.userId ?? null))) return null;
    const hidden = await hiddenNamesForViewer(clanId);
    clips = await clanFeedClips(clanId, session ? { playerId: session.playerId, userId: session.userId } : null, { before: null, from: null, hidden, limit: 3 });
  } catch (e) {
    console.error('[clan-recent-clips]', e);
  }
  if (!clips.length) return null;
  return (
    <section className={className} aria-label="Recent clips" data-testid="clan-recent-clips">
      <div className="mb-3 flex items-center gap-2">
        <span className="h-5 w-1 rounded-full bg-gold" />
        <h2 className="text-lg font-semibold">Recent clips</h2>
        <ClanLink href="/members" className="ml-auto text-xs font-semibold text-gold hover:underline">
          All of Lately
        </ClanLink>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {clips.map((c) => (
          <ClipFigure key={c.id} clip={c} look="profile" />
        ))}
      </div>
    </section>
  );
}
