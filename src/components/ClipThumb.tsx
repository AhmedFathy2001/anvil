'use client';

import { useState, type ReactNode } from 'react';

import { clanFetch } from '@/lib/clanFetch';

/** Did the clip's own route say it is gone (410)? A redirect (the usual answer) reads as not gone. */
async function saysGone(url: string): Promise<boolean> {
  try {
    const res = await clanFetch(url, { redirect: 'manual', cache: 'no-store' });
    return res.status === 410;
  } catch {
    return false;
  }
}

/**
 * A clip as a still with a play button; the video itself loads only when pressed. The still is the
 * clip's poster route (Discord's media proxy frame, lib/clipFeedRules clipPosterUrl); if that gives
 * nothing, the card falls back to the video's own first frame (preload="metadata", `#t=0.1`). When the
 * routes say the clip is gone from Discord (410), `onGone` tells the card; anything else that fails
 * shows a plain "couldn't load" box rather than a black one.
 */
export default function ClipThumb({
  src,
  poster,
  label,
  onGone,
  frame = 'rounded-lg border border-card-border',
  overlay,
  fill = false,
  onOpen,
}: {
  src: string;
  poster: string;
  label: string;
  onGone?: () => void;
  /** The box's edge; a card that draws its own border passes ''. */
  frame?: string;
  /** Drawn over the still (not over the playing video): chips, a time. */
  overlay?: ReactNode;
  /** Fill the parent's height instead of keeping 16:9 (the parent sets the size). */
  fill?: boolean;
  /** Pressed: open the clip somewhere else (a dialog) instead of playing it in place. */
  onOpen?: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [broken, setBroken] = useState(false);
  const box = `relative block w-full overflow-hidden bg-brown-dark/60 ${fill ? 'h-full' : 'aspect-video'} ${frame}`;

  const failed = async (url: string, then: () => void) => {
    if (await saysGone(url)) onGone?.();
    else then();
  };

  if (broken) {
    return (
      <div className={`${box} flex items-center justify-center border-dashed text-[13px] text-text-muted`}>
        Couldn&rsquo;t load this clip right now
      </div>
    );
  }
  if (playing) {
    return <video controls autoPlay src={src} aria-label={label} className={box} onError={() => void failed(src, () => setBroken(true))} />;
  }
  return (
    <button type="button" onClick={() => (onOpen ? onOpen() : setPlaying(true))} aria-label={`Play: ${label}`} className={`${box} group`}>
      {posterFailed ? (
        <video
          preload="metadata"
          muted
          playsInline
          src={`${src}#t=0.1`}
          aria-hidden
          className="h-full w-full object-cover"
          onError={() => void failed(src, () => setBroken(true))}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a redirect to Discord's proxy, not an optimisable asset
        <img src={poster} alt="" loading="lazy" onError={() => void failed(poster, () => setPosterFailed(true))} className="h-full w-full object-cover" />
      )}
      {overlay}
      <span className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/35">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/30 transition-transform group-hover:scale-105">
          <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-current" aria-hidden>
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </span>
    </button>
  );
}
