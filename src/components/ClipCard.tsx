import type { FeedClip } from '@/lib/clipFeed';

/**
 * One public clip (lib/clipFeed): the video, which loads nothing until it is pressed (it plays from
 * Discord through /api/clips/:id), and its caption, the anchor moment first.
 */
export function ClipFigure({ clip, compact = false }: { clip: FeedClip; compact?: boolean }) {
  const [head, ...rest] = clip.caption;
  return (
    <figure className="min-w-0">
      <video
        controls
        preload="none"
        src={clip.src}
        aria-label={head ?? `Clip of ${clip.rsn}`}
        className="aspect-video w-full rounded-lg border border-card-border bg-brown-dark/60"
      />
      <figcaption className={`mt-1.5 text-text-muted ${compact ? 'text-[12px]' : 'text-[12.5px]'}`}>
        <span className="block text-foreground">{head ?? clip.rsn}</span>
        {rest.map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
        <span className="block text-[11.5px] text-text-dim">{clip.at.slice(0, 10)}</span>
      </figcaption>
    </figure>
  );
}

/** A member's clips on their profile: those posted to a clan's channel this viewer may read. */
export default function MemberClips({ clips }: { clips: FeedClip[] }) {
  if (clips.length === 0) return null;
  return (
    <section className="mb-6 rounded-xl border border-card-border bg-card-bg p-5">
      <div className="mb-4 flex items-center gap-2">
        <span className="h-5 w-1 rounded-full bg-gold" />
        <h2 className="text-lg font-semibold">Clips</h2>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {clips.map((c) => (
          <ClipFigure key={c.id} clip={c} />
        ))}
      </div>
    </section>
  );
}
