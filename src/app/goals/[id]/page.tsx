import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { isPlatformStaff } from '@/lib/analytics';
import { isApexHost } from '@/lib/apexHost';
import { goalBoardPage, type GoalStream } from '@/lib/goalBoardView';
import { mayManageGoals } from '@/lib/goalBoardRules';

type Params = { params: Promise<{ id: string }> };

async function load(params: Params['params']) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return goalBoardPage(id);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const page = await load(params);
  if (!page) return { title: 'Goals board' };
  return {
    title: `${page.name}: ${page.rsn}`,
    description: `${page.rsn}'s goals: ${page.doneCount} of ${page.goals.length} done.`,
  };
}

export default async function GoalBoardPage({ params }: Params) {
  const host = (await headers()).get('host');
  if (!isApexHost(host)) notFound();
  const page = await load(params);
  if (!page) notFound();

  const session = await verifyUser();
  const canEdit =
    !!session &&
    mayManageGoals(
      { playerId: session.playerId ?? null, isPlatformStaff: await isPlatformStaff(session.userId) },
      { accountPlayerId: page.accountPlayerId, claimedAt: page.claimed ? 'yes' : null },
    );
  const parent = (host ?? '').split(':')[0];

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm font-semibold text-gold">{page.rsn}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2.5">
        <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
        <h1 className="display text-2xl font-semibold">{page.name}</h1>
        {page.modes.map((m) => (
          <span key={m.key} className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-0.5 text-[12px] font-semibold text-gold">
            {m.label}
            {page.mainGameOff ? ' only' : ''}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[15px] text-text-muted">
        {page.doneCount} of {page.goals.length} done. {page.deadline}.
      </p>
      {canEdit && (
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={`/c/${page.hostSlug}/admin/events/${page.eventId}/tiles`} /* clan-prefix: platform -- the board's own host, named */
            className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light"
          >
            Edit goals
          </a>
          <a
            href={`/c/${page.hostSlug}/admin/events/${page.eventId}/settings`} /* clan-prefix: platform -- the board's own host, named */
            className="rounded-xl border border-card-border px-4 py-2 text-sm font-semibold hover:border-gold/40"
          >
            Settings
          </a>
          <a
            href={`/c/${page.hostSlug}/admin/events/${page.eventId}/settings/stream`} /* clan-prefix: platform -- the board's own host, named */
            className="rounded-xl border border-card-border px-4 py-2 text-sm font-semibold hover:border-gold/40"
          >
            Stream overlay
          </a>
        </div>
      )}

      {page.live.length > 0 && <LiveStream stream={page.live[0]} parent={parent} rsn={page.rsn} />}

      {page.goals.length === 0 ? (
        <p className="mt-8 rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">
          No goals yet.{canEdit ? ' Add the first one with Edit goals.' : ''}
        </p>
      ) : (
        <ul className="mt-8 space-y-2.5">
          {page.goals.map((g) => (
            <li key={g.tileId} className={`rounded-xl border bg-card-bg px-4 py-3 ${g.done ? 'border-accent-green/30' : 'border-card-border'}`}>
              <div className="flex items-center gap-3">
                {g.icon && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.icon} alt="" className={`h-8 w-8 flex-shrink-0 object-contain ${g.done ? '' : 'opacity-70'}`} loading="lazy" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={`font-medium ${g.done ? 'text-accent-green-light' : ''}`}>{g.label}</span>
                    {g.text && <span className={`text-[13px] tabular-nums ${g.done ? 'font-semibold text-accent-green-light' : 'text-text-muted'}`}>{g.text}</span>}
                  </div>
                  {g.description && <p className="mt-0.5 text-[13px] text-text-dim">{g.description}</p>}
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/5" role="progressbar" aria-valuenow={g.percent} aria-valuemin={0} aria-valuemax={100} aria-label={g.label}>
                    <div className={`h-full rounded-full ${g.done ? 'bg-accent-green' : 'bg-gold'}`} style={{ width: `${g.percent}%` }} />
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {page.feed.length > 0 && (
        <section className="mt-10" aria-labelledby="goals-feed">
          <h2 id="goals-feed" className="text-lg font-semibold">
            Lately
          </h2>
          <ul className="mt-3 space-y-1.5">
            {page.feed.map((f, i) => (
              <li key={i} className="flex justify-between gap-3 text-sm">
                <span>{f.text}</span>
                <time className="flex-shrink-0 text-[13px] text-text-dim" dateTime={f.at}>
                  {new Date(f.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The owner's stream while they are live: the platform's own player, muted until clicked. */
function LiveStream({ stream, parent, rsn }: { stream: GoalStream; parent: string; rsn: string }) {
  const src =
    stream.platform === 'twitch'
      ? `https://player.twitch.tv/?channel=${encodeURIComponent(stream.channel)}&parent=${encodeURIComponent(parent)}&muted=true`
      : `https://player.kick.com/${encodeURIComponent(stream.channel)}?muted=true`;
  return (
    <section className="mt-6 overflow-hidden rounded-xl border border-card-border bg-card-bg" aria-label="Live now">
      <div className="flex items-center justify-between px-4 py-2.5">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className="h-2 w-2 rounded-full bg-accent-red" aria-hidden />
          Live now on {stream.platform === 'twitch' ? 'Twitch' : 'Kick'}
        </span>
        {stream.url && (
          <a href={stream.url} /* clan-prefix: platform -- a stream's own site */ target="_blank" rel="noopener noreferrer" className="text-[13px] text-gold hover:text-gold-light">
            Open the stream
          </a>
        )}
      </div>
      <div className="aspect-video w-full bg-black">
        <iframe src={src} title={`${rsn} live`} className="h-full w-full" allow="autoplay; fullscreen" allowFullScreen />
      </div>
    </section>
  );
}
