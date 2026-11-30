import type { FeedClip } from '@/lib/clipFeed';
import ClipThumb from '@/components/ClipThumb';

/**
 * One public clip (lib/clipFeed): a still with a play button that loads the video only when pressed
 * (it plays from Discord through /api/clips/:id), and its caption, the anchor moment first.
 */
export function ClipFigure({ clip, compact = false }: { clip: FeedClip; compact?: boolean }) {
  const [head, ...rest] = clip.caption;
  const where = [clip.board, clip.clan].filter(Boolean).join(', ');
  return (
    <figure className="min-w-0">
      <ClipThumb src={clip.src} poster={clip.poster} label={head ?? `Clip of ${clip.rsn}`} />
      <figcaption className={`mt-1.5 text-text-muted ${compact ? 'text-[12px]' : 'text-[12.5px]'}`}>
        <span className="block text-foreground">{head ?? clip.rsn}</span>
        {rest.map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
        <span className="block text-[11.5px] text-text-dim">
          {clip.at.slice(0, 10)}
          {where ? `, ${where}` : ''}
        </span>
      </figcaption>
    </figure>
  );
}
