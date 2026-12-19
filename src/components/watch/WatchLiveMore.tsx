import ClanLink from '@/components/ClanLink';
import LiveAvatar from '@/components/live/LiveAvatar';
import { compactCount } from '@/lib/contentViewLabels';

export interface MoreClip {
  path: string;
  title: string;
  lengthS: number | null;
  by: string | null;
}

export interface MoreEarlier {
  path: string;
  title: string;
  replay: boolean;
  ago: string;
  views: number;
}

export interface MoreLive {
  path: string;
  rsn: string;
  title: string;
  avatar: string | null;
  userId: number;
  watching: number;
  activity: string | null;
  clan: string | null;
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[17px] font-bold">
      <span className="h-[18px] w-1 rounded-sm bg-gold" />
      {children}
    </h2>
  );
}

const length = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Under the watch page (drawn by the server page, nothing live): clips cut from this stream, more from
 * this streamer, and other streams on now. Each card opens its own page, which checks who may watch again.
 */
export default function WatchLiveMore({ rsn, clips, earlier, related }: { rsn: string; clips: MoreClip[]; earlier: MoreEarlier[]; related: MoreLive[] }) {
  if (!clips.length && !earlier.length && !related.length) return null;
  return (
    <div className="flex flex-col gap-8" data-testid="watch-live-more">
      {clips.length > 0 && (
        <section id="stream-clips" className="flex scroll-mt-20 flex-col gap-3" data-testid="watch-live-clips">
          <Heading>Clips from this stream</Heading>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {clips.map((c) => (
              <ClanLink key={c.path} href={c.path} className="group flex flex-col gap-1.5">
                <span className="watch-scene block aspect-video rounded-[10px] group-hover:outline-2 group-hover:outline-gold">
                  {c.lengthS != null && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[11px]">{length(c.lengthS)}</span>}
                </span>
                <span className="line-clamp-2 text-sm font-bold leading-snug group-hover:text-gold-light">{c.title}</span>
                {c.by && <span className="-mt-1 text-xs text-text-muted">Clipped by {c.by}</span>}
              </ClanLink>
            ))}
          </div>
        </section>
      )}
      {earlier.length > 0 && (
        <section className="flex flex-col gap-3" data-testid="watch-live-earlier">
          <Heading>More from {rsn}</Heading>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {earlier.map((e) => (
              <ClanLink key={e.path} href={e.path} className="group flex gap-3 sm:flex-col sm:gap-2">
                <span className="watch-scene block aspect-video w-[140px] shrink-0 rounded-[10px] group-hover:outline-2 group-hover:outline-gold sm:w-auto">
                  <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold">{e.replay ? 'Replay' : 'Ended'}</span>
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="line-clamp-2 text-sm font-bold leading-snug group-hover:text-gold-light">{e.title}</span>
                  <span className="text-xs text-text-muted">
                    {e.ago}
                    {e.views > 0 ? `, ${compactCount(e.views)} ${e.views === 1 ? 'view' : 'views'}` : ''}
                  </span>
                </span>
              </ClanLink>
            ))}
          </div>
        </section>
      )}
      {related.length > 0 && (
        <section className="flex flex-col gap-3" data-testid="watch-live-related">
          <Heading>Live now</Heading>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {related.map((r) => (
              <ClanLink key={r.path} href={r.path} className="group flex flex-col gap-2">
                <span className="watch-scene flex aspect-video items-center justify-center rounded-[10px] group-hover:outline-2 group-hover:outline-gold">
                  <LiveAvatar name={r.rsn} avatar={r.avatar} userId={r.userId} size={44} />
                  <span className="absolute left-2 top-2 rounded bg-accent-red px-1.5 py-0.5 text-[11px] font-extrabold uppercase text-white">Live</span>
                  <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px]">{r.watching === 1 ? '1 watching' : `${r.watching} watching`}</span>
                </span>
                <span className="line-clamp-2 text-sm font-bold leading-snug group-hover:text-gold-light">{r.title}</span>
                <span className="-mt-1 text-[13px] text-text-muted">
                  {r.rsn}
                  {r.clan ? `, ${r.clan}` : ''}
                  {r.activity ? `, ${r.activity}` : ''}
                </span>
              </ClanLink>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
