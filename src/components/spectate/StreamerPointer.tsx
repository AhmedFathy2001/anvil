import ClanLink from '@/components/ClanLink';
import { LINK_CHANNEL_PATH, STREAMER_POINTER } from '@/lib/spectateRules';

/**
 * The pointer for streamers (canvas C4a): Spectate is for players who don't stream; a streamer links
 * their Twitch, YouTube or Kick channel in settings and their page shows their video instead.
 */
export default function StreamerPointer({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  return (
    <div className={`rounded-xl border border-dashed border-card-border ${compact ? 'px-3 py-2.5' : 'p-3.5'} ${className}`} data-testid="spectate-streamer-pointer">
      <p className="text-[13px] font-semibold">{STREAMER_POINTER.title}</p>
      {!compact && <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">{STREAMER_POINTER.body}</p>}
      <ClanLink href={LINK_CHANNEL_PATH} className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-gold hover:text-gold-light">
        <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
          <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
        </svg>
        {STREAMER_POINTER.link}
      </ClanLink>
    </div>
  );
}
