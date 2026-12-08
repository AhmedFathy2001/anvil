import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { isPlatformStaff } from '@/lib/analytics';
import { isApexHost } from '@/lib/apexHost';
import { BOSSES, CA_TIERS, SKILLS } from '@/lib/constants';
import { clogPageNames } from '@/lib/clogDataset';
import { goalBoard } from '@/lib/goalBoards';
import { goalBoardPage, type GoalBoardPage, type GoalStream } from '@/lib/goalBoardView';
import { mayManageGoals } from '@/lib/goalBoardRules';
import CopyLinkButton from '@/components/CopyLinkButton';
import BoardTools from './BoardTools';
import GoalGrid from './GoalGrid';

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

export default async function GoalBoardPageView({ params }: Params) {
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
  const versus = page.versus.length > 1;
  const parent = (host ?? '').split(':')[0];
  const endDate = canEdit ? (await goalBoard(page.eventId))?.event.endDate ?? null : null;
  const admin = `/c/${page.hostSlug}/admin/events/${page.eventId}`;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <header>
        <p className="text-[15px] font-semibold text-gold">{page.rsn}</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <h1 className="display text-3xl font-semibold sm:text-4xl">{page.name}</h1>
          {page.modes.map((m) => (
            <span key={m.key} className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-0.5 text-[12px] font-semibold text-gold">
              {m.label}
              {page.mainGameOff ? ' only' : ''}
            </span>
          ))}
        </div>
        {versus ? <Scoreboard page={page} /> : <Shelf page={page} />}
        {canEdit && (
          <BoardTools
            boardId={page.eventId}
            name={page.name}
            endDay={endDate ? endDate.slice(0, 10) : ''}
            overlayHref={`${admin}/settings/stream`}
            advancedHref={`${admin}/tiles`}
            canChallenge={!versus && !page.waiting && !page.over && page.goals.length > 0}
          />
        )}
      </header>

      {page.waiting && (
        <div className="mt-6 rounded-xl border border-gold/30 bg-gold/[0.06] p-4">
          <p className="text-sm font-semibold">Waiting for an opponent</p>
          <p className="mt-1 text-[13px] text-text-muted">The race starts for both of you when they accept.</p>
          {canEdit && page.inviteToken && (
            <div className="mt-3">
              <CopyLinkButton path={`/goals/join/${page.inviteToken}`} label="Copy the invite link" />
            </div>
          )}
        </div>
      )}

      {page.live.length > 0 && <LiveStream stream={page.live[0]} parent={parent} rsn={page.rsn} />}

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <section aria-label="Goals">
          <GoalGrid
            boardId={page.eventId}
            goals={page.goals}
            versus={versus}
            canEdit={canEdit}
            locked={versus}
            options={{
              skills: [...SKILLS],
              bosses: [...BOSSES].map((b) => ({ key: b.key, label: b.label })).sort((a, b) => a.label.localeCompare(b.label)),
              caTiers: [...CA_TIERS],
              clogPages: canEdit ? clogPageNames() : [],
            }}
          />
        </section>
        <aside aria-labelledby="goals-feed">
          <h2 id="goals-feed" className="text-[15px] font-semibold">
            Lately
          </h2>
          {page.feed.length === 0 ? (
            <p className="mt-2 text-[13px] text-text-dim">Progress shows here as the plugin and hiscores pick it up.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {page.feed.map((f, i) => (
                <li key={i} className="border-l-2 border-gold/30 pl-3">
                  <p className="text-[13px] leading-snug">{f.text}</p>
                  <time className="text-[12px] text-text-dim" dateTime={f.at}>
                    {new Date(f.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}

/** One segment per goal, each filled to how far along it is: the whole sheet at a glance. */
function Shelf({ page }: { page: GoalBoardPage }) {
  return (
    <div className="mt-6">
      <div className="flex items-baseline justify-between gap-4 text-[14px]">
        <p>
          <span className="font-semibold text-foreground">{page.doneCount}</span>
          <span className="text-text-muted"> of {page.goals.length} done</span>
        </p>
        <p className="text-text-muted">{page.deadline}</p>
      </div>
      {page.goals.length > 0 && (
        <div className="mt-2.5 flex h-3 gap-1" role="img" aria-label={`${page.doneCount} of ${page.goals.length} goals done`}>
          {page.goals.map((g) => (
            <div key={g.tileId} className="relative flex-1 overflow-hidden rounded-[3px] bg-white/[0.07]" title={g.label}>
              <div
                className={`absolute inset-y-0 left-0 ${g.done ? 'bg-gold shadow-[0_0_10px_rgba(212,160,23,0.7)]' : 'bg-gold/45'}`}
                style={{ width: `${g.done ? 100 : g.percent}%` }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Scoreboard({ page }: { page: GoalBoardPage }) {
  const [a, b] = page.versus;
  return (
    <div className="mt-6 flex items-center gap-6 rounded-xl border border-card-border bg-card-bg px-6 py-4">
      <Side v={a} />
      <div className="text-center">
        <p className="text-[12px] text-text-dim">of {page.goals.length}</p>
        <p className="text-[13px] text-text-muted">{page.deadline}</p>
      </div>
      <Side v={b} right />
    </div>
  );
}

function Side({ v, right = false }: { v: GoalBoardPage['versus'][number]; right?: boolean }) {
  return (
    <div className={`flex-1 ${right ? 'text-right' : ''}`}>
      <p className="font-semibold" style={{ color: v.color ?? undefined }}>
        {v.name}
      </p>
      <p className="display text-4xl font-semibold tabular-nums">{v.done}</p>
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
    <section className="mt-8 overflow-hidden rounded-xl border border-card-border bg-card-bg" aria-label="Live now">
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
