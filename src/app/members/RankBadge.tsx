/* eslint-disable @next/next/no-img-element -- small game icons and stored stills through our own proxy */

/** Title and icon (lib/clanRankIcons) by normalised rank. */
export type RankLooks = Record<string, { title: string; icon: string | null }>;

/** A rank as an outlined pill with the icon it wears in game. */
export default function RankBadge({ look }: { look: { title: string; icon: string | null } }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-card-border py-0.5 pl-[7px] pr-2.5 text-[13px] text-foreground/80">
      {look.icon && <img src={look.icon} alt="" width={13} height={13} className="size-[13px] shrink-0 object-contain [image-rendering:pixelated]" />}
      <span className="truncate">{look.title}</span>
    </span>
  );
}

/** A player's picture, else their initial. */
export function Face({ name, src }: { name: string; src?: string | null }) {
  const box = 'size-[42px] shrink-0 rounded-lg border border-card-border';
  if (src) return <img src={src} alt="" width={42} height={42} loading="lazy" className={`${box} object-cover`} />;
  return (
    <span aria-hidden className={`${box} display grid place-items-center bg-brown-dark text-lg font-semibold text-text-muted`}>
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}
