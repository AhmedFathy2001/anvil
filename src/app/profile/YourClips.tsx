import { and, inArray, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays } from '@/db/schema';
import ClanLink from '@/components/ClanLink';
import { ExpiredVideo } from '@/components/ClipCard';
import { parseClipMoments } from '@/lib/clipRules';
import { postedClipsFor } from '@/lib/clipStore';
import { recordingOn } from '@/lib/recordingSwitch';

/**
 * Your clips (lib/clipRules): your last few, posted or kept here with nowhere to post. Each plays through /api/profile/clips/:id
 * (the site's own copy, or a fresh Discord link for older clips) when it is pressed. Nothing loads until
 * then. A video that expired from your storage (lib/clipStorage) offers its scene replay instead.
 */
export default async function YourClips({ userId }: { userId: number }) {
  const rows = await postedClipsFor(userId, 6).catch(() => []);
  if (rows.length === 0) return null;
  const expired = rows.filter((c) => c.videoExpiredAt && !c.videoKey).map((c) => c.id);
  // The scene replay is offered only while the recording module is open to them (lib/recordingSwitch).
  const recording = await recordingOn(userId);
  const replays = new Set(
    expired.length && recording
      ? (await db.select({ id: clipReplays.clipId }).from(clipReplays).where(and(inArray(clipReplays.clipId, expired), isNotNull(clipReplays.uploadedAt))).catch(() => [])).map((r) => r.id)
      : [],
  );
  return (
    <section className="border border-card-border rounded-xl bg-card-bg p-5">
      <div className="flex items-center gap-2 mb-4">
        <span className="w-1 h-5 bg-gold rounded-full" />
        <h2 className="text-lg font-semibold">Your clips</h2>
        {/* Off, the Clips settings are hidden (lib/recordingSwitch): no link to them. */}
        {recording && (
          <ClanLink href="/settings/posts#posts-clips" className="ml-auto text-xs text-gold hover:text-gold-light">
            Clip settings
          </ClanLink>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {rows.map((c) => {
          const first = parseClipMoments(c.moments)[0];
          const more = parseClipMoments(c.moments).length - 1;
          return (
            <figure key={c.id} className="min-w-0">
              {expired.includes(c.id) ? (
                <ExpiredVideo replay={replays.has(c.id) ? `/replay/${c.id}` : undefined} className="aspect-video rounded-lg border border-dashed border-card-border" />
              ) : (
                <video
                  controls
                  preload="none"
                  src={`/api/profile/clips/${c.id}`}
                  className="aspect-video w-full rounded-lg border border-card-border bg-brown-dark/60"
                />
              )}
              <figcaption className="mt-1.5 text-[12.5px] text-text-muted">
                <span className="text-foreground">{first ? first.text.charAt(0).toUpperCase() + first.text.slice(1) : 'Clip'}</span>
                {more > 0 && <> and {more} more</>}
                <span className="block text-[11.5px] text-text-dim">{c.saveAt.toISOString().slice(0, 10)}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </section>
  );
}
