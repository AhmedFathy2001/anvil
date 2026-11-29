import ClanLink from '@/components/ClanLink';
import { parseClipMoments } from '@/lib/clipRules';
import { postedClipsFor } from '@/lib/clipStore';

/**
 * Your clips (lib/clipRules): the last few your plugin posted. Each plays from Discord through
 * /api/profile/clips/:id, which fetches a fresh link when it is pressed. Nothing loads until then.
 */
export default async function YourClips({ userId }: { userId: number }) {
  const rows = await postedClipsFor(userId, 6).catch(() => []);
  if (rows.length === 0) return null;
  return (
    <section className="border border-card-border rounded-xl bg-card-bg p-5">
      <div className="flex items-center gap-2 mb-4">
        <span className="w-1 h-5 bg-gold rounded-full" />
        <h2 className="text-lg font-semibold">Your clips</h2>
        <ClanLink href="/settings/posts#posts-clips" className="ml-auto text-xs text-gold hover:text-gold-light">
          Clip settings
        </ClanLink>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {rows.map((c) => {
          const first = parseClipMoments(c.moments)[0];
          const more = parseClipMoments(c.moments).length - 1;
          return (
            <figure key={c.id} className="min-w-0">
              <video
                controls
                preload="none"
                src={`/api/profile/clips/${c.id}`}
                className="aspect-video w-full rounded-lg border border-card-border bg-brown-dark/60"
              />
              <figcaption className="mt-1.5 text-[12.5px] text-text-muted">
                <span className="text-foreground">{first ? first.text.charAt(0).toUpperCase() + first.text.slice(1) : 'Clip'}</span>
                {more > 0 && <> and {more} more</>}
                {c.postedAt && <span className="block text-[11.5px] text-text-dim">{c.postedAt.toISOString().slice(0, 10)}</span>}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </section>
  );
}
