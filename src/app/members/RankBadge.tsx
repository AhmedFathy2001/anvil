/* eslint-disable @next/next/no-img-element -- small game icons and stored stills through our own proxy */
'use client';

import { useState, type ReactNode } from 'react';

/** Title and icon (lib/clanRankIcons) by normalised rank. */
export type RankLooks = Record<string, { title: string; icon: string | null }>;

/** The icon a rank wears in game, after a name. */
export function RankIcon({ look }: { look?: { title: string; icon: string | null } }) {
  if (!look?.icon) return null;
  return <img src={look.icon} alt={look.title} title={look.title} width={15} height={15} className="size-[15px] shrink-0 object-contain [image-rendering:pixelated]" />;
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

/**
 * A player's picture, else what they mostly did this week, else their initial. A gold edge is somebody
 * who played this week, and the green dot somebody in game now.
 */
export function Face({ name, src, icon, online, active = !!icon, size = 'md' }: { name: string; src?: string | null; icon?: string | null; online?: boolean; active?: boolean; size?: 'md' | 'lg' }) {
  const px = size === 'lg' ? 64 : 42;
  const box = `${size === 'lg' ? 'size-16' : 'size-[42px]'} rounded-lg border ${active ? 'border-gold-dark' : 'border-card-border'}`;
  return (
    <span className="relative inline-block shrink-0">
      <Picture
        src={src}
        size={px}
        className={box}
        fallback={
          <span aria-hidden className={`${box} display grid place-items-center bg-brown-dark font-semibold text-text-muted ${size === 'lg' ? 'text-[28px]' : 'text-lg'}`}>
            {icon ? <img src={icon} alt="" loading="lazy" className="size-[62%] object-contain" /> : (name.trim()[0] ?? '?').toUpperCase()}
          </span>
        }
      />
      {online && (
        <span className="absolute -bottom-[3px] -right-[3px] size-[11px] rounded-full border-2 border-card-bg bg-accent-green-light">
          <span className="sr-only">In game now</span>
        </span>
      )}
    </span>
  );
}
