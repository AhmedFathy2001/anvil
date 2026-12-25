/* eslint-disable @next/next/no-img-element -- small game icons and stored stills through our own proxy */
'use client';

import { useState, type ReactNode } from 'react';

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

/** A picture that may be gone by now: the fallback once it fails, never a broken image. */
export function Picture({ src, size, className, fallback }: { src?: string | null; size: number; className: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || src === failed) return <>{fallback}</>;
  return (
    <img
      // It can fail before React attaches onError, so ask the element once too.
      ref={(img) => {
        if (img?.complete && img.currentSrc && img.naturalWidth === 0) setFailed(src);
      }}
      onError={() => setFailed(src)}
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className={`${className} object-cover`}
    />
  );
}

/** A player's picture, else their initial. */
export function Face({ name, src }: { name: string; src?: string | null }) {
  const box = 'size-[42px] shrink-0 rounded-lg border border-card-border';
  return (
    <Picture
      src={src}
      size={42}
      className={box}
      fallback={
        <span aria-hidden className={`${box} display grid place-items-center bg-brown-dark text-lg font-semibold text-text-muted`}>
          {(name.trim()[0] ?? '?').toUpperCase()}
        </span>
      }
    />
  );
}
