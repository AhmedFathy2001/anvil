import ClanLink from '@/components/ClanLink';
import { LINK_CHANNEL_PATH, streamingOn, type PlatformLiveCard } from '@/lib/spectateRules';

const DOT: Record<string, string> = { twitch: '#9b6bff', youtube: '#ff4e45', kick: '#53fc18' };

/**
 * Live now's first list: people streaming on Twitch, YouTube or Kick right now (lib/platformLiveNow).
 * Each opens their stream page on Anvil (/live/<name>): their video with the game data beside it.
 */
export default function PlatformLiveList({ cards }: { cards: PlatformLiveCard[] }) {
  return (
    <section className="mb-10" aria-labelledby="live-streaming-title" data-testid="live-streaming-list">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="live-streaming-title" className="flex items-center gap-2 text-lg font-semibold">
          <span className="h-5 w-1 rounded-full bg-gold" />
          Streaming on Twitch, YouTube or Kick
        </h2>
        <ClanLink href={LINK_CHANNEL_PATH} className="text-[13px] text-gold hover:text-gold-light" data-testid="live-link-channel">
          Streamers: link your channel
        </ClanLink>
      </div>
      {cards.length === 0 ? (
        <p className="rounded-xl border border-dashed border-card-border bg-card-bg px-4 py-3 text-sm text-text-muted" data-testid="live-streaming-empty">
          Nobody with a linked channel is streaming right now.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => (
            <li key={c.userId} data-testid="live-streaming-row">
              <ClanLink href={c.path} className="group flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3.5 py-3 transition-colors hover:border-gold/50">
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0b0908]">
                  <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="text-gold">
                    <rect x="2" y="5" width="15" height="14" rx="2" />
                    <path d="M17 10l5-3v10l-5-3" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold group-hover:text-gold">{c.rsn}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                    {streamingOn(c.platforms)}
                    {c.platforms.map((p) => (
                      <span key={p.platform} className="inline-flex items-center gap-1">
                        <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: DOT[p.platform] }} />
                        {p.handle}
                      </span>
                    ))}
                  </span>
                </span>
              </ClanLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
