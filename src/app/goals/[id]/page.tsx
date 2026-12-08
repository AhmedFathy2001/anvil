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
import FollowButton from './FollowButton';
import { cachedShared } from '@/lib/pulseCache';
import { viewerState } from '@/lib/goalViewers';

// Follow (a Discord DM per finished goal) is off until streamers ask for it: a big stream's followers
// would be thousands of DMs from the shared bot at once. Existing follows stay and still get theirs.
const FOLLOW_ON = false;

type Params = { params: Promise<{ id: string }>; searchParams?: Promise<{ as?: string }> };

async function load(params: Params['params']) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return null;
  // A stream can send its whole chat here at once: viewers share one build per few seconds.
  return cachedShared(`goal-page:${id}`, () => goalBoardPage(id), 3000);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const page = await load(params);
  if (!page) return { title: 'Goals board' };
  return {
    title: `${page.name}: ${page.rsn}`,
    description: `${page.rsn}'s goals: ${page.doneCount} of ${page.goals.length} done.`,
  };
}

export default async function GoalBoardPageView({ params, searchParams }: Params) {
  const host = (await headers()).get('host');
  if (!isApexHost(host)) notFound();
  let page = await load(params);
  if (!page) notFound();

  const session = await verifyUser();
  const owner =
    !!session &&
    mayManageGoals(
      { playerId: session.playerId ?? null, isPlatformStaff: await isPlatformStaff(session.userId) },
      { accountPlayerId: page.accountPlayerId, claimedAt: page.claimed ? 'yes' : null },
    );
  // "View as a viewer" (?as=viewer): the owner sees the page the way their audience does.
  const asViewer = owner && (await searchParams)?.as === 'viewer';
  const canEdit = owner && !asViewer;
  // The owner watches their own edits land: never the shared copy.
  if (owner) page = (await goalBoardPage(page.eventId)) ?? page;
  const versus = page.versus.length > 1;
  const viewers = await viewerState(page.eventId, session?.userId ?? null, canEdit);
  const loginHref = `/login?next=/goals/${page.eventId}`;
  const pickGoal = viewers.pick ? page.goals.find((g) => g.tileId === viewers.pick!.tileId) : undefined;
  const cheerLines = viewers.cheers
    .filter((c) => !c.hidden)
    .slice(0, 6)
    .map((c) => ({ ...c, goal: page.goals.find((g) => g.tileId === c.tileId)?.label ?? 'a goal' }));
  const parent = (host ?? '').split(':')[0];
  const endDate = canEdit ? (await goalBoard(page.eventId))?.event.endDate ?? null : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      {asViewer && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-gold/[0.08] px-4 py-3">
          <p className="text-sm">
            <span className="font-semibold text-gold">Viewing as a viewer.</span> <span className="text-text-muted">This is the board your audience sees; your edit controls are hidden.</span>
          </p>
          <a href={`/goals/${page.eventId}`} /* clan-prefix: platform -- the board's own page */ className="text-sm font-semibold text-gold hover:text-gold-light">
            Back to editing
          </a>
        </div>
      )}
      <header className="relative overflow-hidden rounded-2xl border border-card-border bg-[radial-gradient(120%_140%_at_0%_0%,rgba(212,160,23,0.10),transparent_55%),linear-gradient(180deg,rgba(255,255,255,0.02),transparent)] px-5 pb-6 pt-6 sm:px-8 sm:pt-8">
        <div className="flex items-start gap-4">
          {page.modes[0]?.icon && (
            // eslint-disable-next-line @next/next/no-img-element -- the mode's own wiki icon
            <img src={page.modes[0].icon} alt="" className="mt-1 h-12 w-12 shrink-0 object-contain [image-rendering:pixelated] drop-shadow-[0_2px_3px_rgba(0,0,0,0.8)]" />
          )}
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-gold">
              {page.rsn}
              {page.modes.length > 0 && (
                <span className="font-normal text-text-muted">
                  {' '}
                  on {page.modes.map((m) => m.label).join(' and ')}
                  {page.mainGameOff ? ' only' : ''}
                </span>
              )}
            </p>
            <h1 className="display mt-0.5 text-3xl font-semibold leading-tight sm:text-[2.6rem]">{page.name}</h1>
          </div>
          <div className="ml-auto shrink-0 pt-1">
            {FOLLOW_ON && <FollowButton boardId={page.eventId} following={viewers.mine ? viewers.mine.following : null} followers={viewers.followers} loginHref={loginHref} />}
          </div>
        </div>
        {versus ? <Scoreboard page={page} /> : <Shelf page={page} />}
        {canEdit && (
          <BoardTools
            boardId={page.eventId}
            name={page.name}
            endDay={endDate ? endDate.slice(0, 10) : ''}
            canChallenge={!versus && !page.waiting && !page.over && page.goals.length > 0}
            viewerHref={`/goals/${page.eventId}?as=viewer`}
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

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_15rem]">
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
            viewers={viewers}
            signedIn={!!session}
            loginHref={loginHref}
          />
        </section>
        <aside aria-labelledby="goals-feed" className="space-y-8">
          {(pickGoal || viewers.callers.length > 0) && (
            <div>
              {pickGoal && (
                <p className="text-[13px] text-text-muted">
                  Chat&apos;s calling <span className="font-semibold text-gold">{pickGoal.label}</span> ({viewers.pick!.calls})
                </p>
              )}
              {viewers.callers.length > 0 && (
                <>
                  <h2 className={`text-[15px] font-semibold ${pickGoal ? 'mt-5' : ''}`}>Called it</h2>
                  <ol className="mt-2 space-y-1.5">
                    {viewers.callers.map((c, i) => (
                      <li key={c.name} className="flex items-baseline justify-between gap-3 text-[13px]">
                        <span className={i === 0 ? 'font-semibold text-gold' : ''}>{c.name}</span>
                        <span className="tabular-nums text-text-muted">{c.right === 1 ? '1 call' : `${c.right} calls`}</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          )}
          {cheerLines.length > 0 && (
            <div>
              <h2 className="text-[15px] font-semibold">Cheers</h2>
              <ul className="mt-3 space-y-3">
                {cheerLines.map((c) => (
                  <li key={c.id} className="border-l-2 border-gold/30 pl-3">
                    <p className="text-[13px] leading-snug">
                      <span className="font-semibold text-gold">{c.name}</span> {c.body}
                    </p>
                    <p className="text-[12px] text-text-dim">on {c.goal}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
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
          </div>
        </aside>
      </div>
    </div>
  );
}

/** One segment per goal, each filled to how far along it is: the whole sheet at a glance. */
function Shelf({ page }: { page: GoalBoardPage }) {
  const left = page.goals.length - page.doneCount;
  return (
    <div className="mt-6">
      <p className="text-[14px] text-text-muted">
        <span className="font-semibold text-foreground">
          {page.doneCount} of {page.goals.length}
        </span>{' '}
        done{left > 0 && page.doneCount > 0 ? `, ${left} to go` : ''}. {page.deadline}
      </p>
      {page.goals.length > 0 && (
        <div className="mt-2.5 flex h-2.5 gap-1" role="img" aria-label={`${page.doneCount} of ${page.goals.length} goals done`}>
          {page.goals.map((g) => (
            <div key={g.tileId} className="relative flex-1 overflow-hidden rounded-[3px] bg-white/[0.08]" title={g.label}>
              <div
                className={`absolute inset-y-0 left-0 ${g.done ? 'bg-gold shadow-[0_0_10px_rgba(212,160,23,0.7)]' : 'bg-gold/50'}`}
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
