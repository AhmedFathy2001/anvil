/**
 * The "Beta" tag on the whole recording module: recordings, replays and their clips, the studio, live
 * streams, voice, OBS clips, their settings and their nav entries. One small gold pill per surface, never
 * a banner, and never a second one inside a surface that already wears it. `small` is the nav's size.
 */
export const BETA_TITLE = 'Recordings, replays, clips, live streams and voice are in beta: some plugins and parts of the game may not show yet, and things may change.';

/** `title`: the hover line, for a beta surface outside the recording module (rank-ups, trials, clan points). */
export default function BetaTag({ className = '', small = false, title = BETA_TITLE }: { className?: string; small?: boolean; title?: string }) {
  return (
    <span
      title={title}
      aria-label="Beta"
      data-testid="beta-tag"
      className={`inline-flex shrink-0 items-center rounded-full border border-gold/45 bg-gold/10 font-semibold uppercase leading-none text-gold ${small ? 'px-1.5 py-px text-[9px] tracking-[0.08em]' : 'px-2 py-0.5 text-[10px] tracking-[0.1em]'} ${className}`}
    >
      Beta
    </span>
  );
}
