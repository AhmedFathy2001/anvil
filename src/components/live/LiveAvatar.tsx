/* eslint-disable @next/next/no-img-element -- small stored stills and wiki icons through our own proxy */
import { WIKI_ASSET_PREFIX } from '@/lib/assetUrls';
import { nameColour } from '@/lib/liveChatLook';

/**
 * A streamer's or chatter's picture: their profile picture (a still), else their clan rank's icon, else
 * their initial on their name colour. `rankIcon` is a wiki file name (lib/liveChatLook rankIconFile).
 */
export default function LiveAvatar({ name, avatar, rankIcon, userId = null, size = 32, className = '' }: { name: string; avatar?: string | null; rankIcon?: string | null; userId?: number | null; size?: number; className?: string }) {
  const box = { width: size, height: size };
  if (avatar) return <img src={avatar} alt="" style={box} className={`shrink-0 rounded-full object-cover ring-1 ring-card-border ${className}`} />;
  if (rankIcon)
    return (
      <span style={box} className={`inline-flex shrink-0 items-center justify-center rounded-full bg-card-bg ring-1 ring-card-border ${className}`}>
        <img src={`${WIKI_ASSET_PREFIX}${rankIcon}`} alt="" style={{ width: Math.round(size * 0.55), height: Math.round(size * 0.55) }} className="object-contain [image-rendering:pixelated]" />
      </span>
    );
  return (
    <span
      aria-hidden
      style={{ ...box, color: nameColour(userId), fontSize: Math.round(size * 0.45) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-card-bg font-semibold ring-1 ring-card-border ${className}`}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}
