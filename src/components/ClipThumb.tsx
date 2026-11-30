'use client';

import { useState } from 'react';

/**
 * A clip as a still with a play button; the video itself loads only when pressed. The still is the
 * clip's poster route (Discord's media proxy frame, lib/clipFeedRules clipPosterUrl); if that gives
 * nothing, the card falls back to the video's own first frame (preload="metadata", `#t=0.1`).
 */
export default function ClipThumb({ src, poster, label }: { src: string; poster: string; label: string }) {
  const [playing, setPlaying] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const box = 'relative block aspect-video w-full overflow-hidden rounded-lg border border-card-border bg-brown-dark/60';
  if (playing) {
    return <video controls autoPlay src={src} aria-label={label} className={box} />;
  }
  return (
    <button type="button" onClick={() => setPlaying(true)} aria-label={`Play: ${label}`} className={`${box} group`}>
      {posterFailed ? (
        <video preload="metadata" muted playsInline src={`${src}#t=0.1`} aria-hidden className="h-full w-full object-cover" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a redirect to Discord's proxy, not an optimisable asset
        <img src={poster} alt="" loading="lazy" onError={() => setPosterFailed(true)} className="h-full w-full object-cover" />
      )}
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
