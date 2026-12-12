/**
 * The "Beta" tag on recordings and live streams (session player, studio, /live, the watch page, the
 * Discord Activity): a small gold pill, the same look as the early-bird badge. Its title says what
 * beta means here, and `href` can point at the plugin request queue.
 */
export const BETA_TITLE = 'Replays and live streams are in beta: some plugins and parts of the game may not show yet.';

export default function BetaTag({ className = '' }: { className?: string }) {
  return (
    <span
      title={BETA_TITLE}
      aria-label="Beta"
      data-testid="beta-tag"
      className={`inline-flex shrink-0 items-center rounded-full border border-gold/45 bg-gold/10 px-2 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-[0.1em] text-gold ${className}`}
    >
      Beta
    </span>
  );
}
