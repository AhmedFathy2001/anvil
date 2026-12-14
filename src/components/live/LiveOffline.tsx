import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import LiveAvatar from '@/components/live/LiveAvatar';
import LiveFollowButton from '@/components/live/LiveFollowButton';
import NextStreamWatch from '@/components/live/NextStreamWatch';
import type { EndedStream, LiveWho } from '@/lib/liveViewerMeta';

function ago(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 48) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

/**
 * A streamer's address (/live/<name>) while they aren't live: who they are, Follow (hear when they go
 * live), and their last stream's replay and clips when this viewer may watch them. Only drawn for a
 * viewer who may watch one of their streams (lib/liveFollow watchableStreamerByName).
 */
export default function LiveOffline({ name, who, last, signedIn }: { name: string; who: LiveWho; last: EndedStream | null; signedIn: boolean }) {
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-12" data-testid="live-offline">
      <NextStreamWatch name={name} />
      <div className="rounded-xl border border-card-border bg-card-bg p-6">
        <div className="flex flex-wrap items-center gap-4">
          <LiveAvatar name={who.rsn} avatar={who.avatar} rankIcon={who.rankIcon} size={64} />
          <div className="min-w-0 flex-1">
            <h1 className="flex min-w-0 items-center gap-2.5 text-2xl font-bold">
              <span className="truncate">{who.rsn}</span>
              <BetaTag />
            </h1>
            <p className="text-sm text-text-muted">
              {who.clan ? `${who.clan.name}. ` : ''}
              {last ? `Last live ${ago(now - last.endedAtMs)}.` : 'Not live right now.'}
            </p>
          </div>
          {!who.own && <LiveFollowButton target={{ name }} initial={who.follow} signedIn={signedIn} />}
        </div>
        {!who.own && (
          <p className="mt-4 text-sm text-text-muted">
            {who.follow?.following ? 'You’ll hear when they go live, here and in Discord.' : 'Follow and you’ll hear when they go live, here and in Discord.'}
          </p>
        )}
      </div>

      {last && (last.replay || last.clips.length > 0) && (
        <section className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
          <h2 className="text-sm font-semibold text-text-muted">Their last stream</h2>
          {last.replay && (
            <ClanLink href={last.replay} className="mt-3 inline-flex h-9 items-center rounded-md bg-gold px-3.5 text-xs font-semibold text-brown-dark hover:bg-gold-light" data-testid="live-offline-replay">
              Watch the replay
            </ClanLink>
          )}
          {last.clips.length > 0 && (
            <ul className="mt-3 space-y-1">
              {last.clips.map((c) => (
                <li key={c.path}>
                  <ClanLink href={c.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-white/[0.04] hover:text-gold">
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    {c.by && <span className="shrink-0 text-xs text-text-muted">by {c.by}</span>}
                  </ClanLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p className="mt-6 text-center text-sm">
        <ClanLink href="/live" className="text-gold hover:underline">
          See who&rsquo;s live now
        </ClanLink>
      </p>
    </main>
  );
}
