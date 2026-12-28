import type { Metadata } from 'next';
import ClanLink from '@/components/ClanLink';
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
import AnvilNote from './AnvilNote';
import { cachedShared } from '@/lib/pulseCache';
import { viewerState } from '@/lib/goalViewers';
import { isGoalHelper } from '@/lib/goalHelpers';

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
  // A helper the owner let in (lib/goalHelpers): runs the board, minus deleting it and its switches.
  const helper = !owner && !!session && (await isGoalHelper(page.eventId, session.userId));
  const manager = owner || helper;
  // "View as a viewer" (?as=viewer): the owner sees the page the way their audience does.
  const asViewer = manager && (await searchParams)?.as === 'viewer';
  const canEdit = manager && !asViewer;
  // Whoever runs the board watches their own edits land: never the shared copy.
  if (manager) page = (await goalBoardPage(page.eventId, { itemNames: canEdit })) ?? page;
  const versus = page.versus.length > 1;
  const viewers = await viewerState(page.eventId, session?.userId ?? null, canEdit);
  const loginHref = `/login?next=/goals/${page.eventId}`;
  const pickGoal = viewers.pick ? page.goals.find((g) => g.tileId === viewers.pick!.tileId) : undefined;
  // One feed: viewers' cheers and the board's own progress, newest first.
  const labelOf = (tileId: number) => page.goals.find((g) => g.tileId === tileId)?.label ?? 'a goal';
  const chat = [
    ...viewers.cheers.filter((c) => !c.hidden).map((c) => ({ key: `c${c.id}`, at: c.at, who: c.name, text: c.body, meta: `cheered ${labelOf(c.tileId)}` })),
    ...page.feed.map((f, i) => ({ key: `f${i}`, at: f.at, who: '', text: f.text, meta: '' })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10);
  // Nothing has happened yet on a board nobody streams: the goals take the room.
  const showChat = page.streams || chat.length > 0;
  const showAside = showChat || !!pickGoal || viewers.callers.length > 0;
  const parent = (host ?? '').split(':')[0];
  const endDate = canEdit ? (await goalBoard(page.eventId))?.event.endDate ?? null : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      {asViewer && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/40 bg-gold/[0.08] px-4 py-3">
          <p className="text-sm">
            <span className="font-semibold text-gold">{page.streams ? 'Viewing as a viewer.' : 'This is what others see.'}</span> <span className="text-text-muted">Your edit controls are hidden.</span>
          </p>
          <a href={`/goals/${page.eventId}`} /* clan-prefix: platform -- the board's own page */ className="text-sm font-semibold text-gold hover:text-gold-light">
            Back to editing
          </a>
        </div>
      )}
      {/* Not overflow-hidden: the owner's tools open pickers that must hang below the header. */}
      <header className="relative rounded-2xl border border-card-border bg-[#1b140d]">
        {page.media?.banner && (
          <div className="absolute inset-0 overflow-hidden rounded-2xl">
            <picture>
              {page.media.bannerStill && <source srcSet={page.media.bannerStill} media="(prefers-reduced-motion: reduce)" />}
              <img src={page.media.banner} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: `50% ${page.media.bannerPosition}%` }} />
            </picture>
          </div>
        )}
        <div
          className={`relative rounded-2xl px-5 pb-6 pt-6 sm:px-8 sm:pt-8 ${
            page.media?.banner
              ? 'bg-[linear-gradient(90deg,rgba(27,20,13,0.96)_0%,rgba(27,20,13,0.86)_55%,rgba(27,20,13,0.78)_100%)]'
              : 'bg-[radial-gradient(120%_140%_at_0%_0%,rgba(212,160,23,0.14),transparent_55%)]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            <Avatar page={page} />
            <div className="min-w-0 flex-1 basis-[18rem]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {page.live[0] && <LivePill stream={page.live[0]} />}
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
              </div>
              <h1 className="display mt-1 text-[2rem] font-bold leading-[1.05] sm:text-[3.1rem]">{page.name}</h1>
            </div>
            {!versus && page.goals.length > 0 && (
              <div className="shrink-0 sm:text-right">
                <p className="display text-5xl font-bold leading-none tabular-nums text-gold sm:text-6xl">
                  {page.doneCount}
                  <span className="text-2xl text-text-dim sm:text-3xl"> / {page.goals.length}</span>
                </p>
                <p className="mt-1.5 text-[13px] text-text-muted">goals done{page.deadline !== 'No end date' ? `. ${page.deadline}` : ''}</p>
              </div>
            )}
            {FOLLOW_ON && (
              <div className="shrink-0">
                <FollowButton boardId={page.eventId} following={viewers.mine ? viewers.mine.following : null} followers={viewers.followers} loginHref={loginHref} />
              </div>
            )}
          </div>
          {versus ? <Scoreboard page={page} /> : <Shelf page={page} />}
          {/* For whoever is looking at somebody else's board: its owner knows. */}
          {!canEdit && <AnvilNote rsn={page.rsn} />}
          {canEdit && (
            <BoardTools
              boardId={page.eventId}
              name={page.name}
              endDay={endDate ? endDate.slice(0, 10) : ''}
              canChallenge={!versus && !page.waiting && !page.over && page.goals.length > 0}
              viewerHref={`/goals/${page.eventId}?as=viewer`}
              invite={page.invite}
              role={owner ? 'owner' : 'helper'}
              rsn={page.rsn}
              streams={page.streams}
            />
          )}
        </div>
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

      <div className={`mt-8 grid gap-10 ${showAside ? 'lg:grid-cols-[minmax(0,1fr)_15rem]' : ''}`}>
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
            invite={page.invite}
          />
        </section>
        {showAside && (
        <aside aria-label={page.streams ? 'Chat' : 'Latest'} className="space-y-6">
          {(pickGoal || viewers.callers.length > 0) && (
            <div className="rounded-2xl border border-card-border bg-card-bg p-4">
              {pickGoal && (
                <p className="text-[13px] text-text-muted">
                  {page.streams ? 'Chat’s calling' : 'Friends are calling'} <span className="font-semibold text-[#ff8a5c]">{pickGoal.label}</span> ({viewers.pick!.calls})
                </p>
              )}
              {viewers.callers.length > 0 && (
                <>
                  <h2 className={`display text-[18px] font-semibold ${pickGoal ? 'mt-4' : ''}`}>Called it</h2>
                  <ol className="mt-3 space-y-2">
                    {viewers.callers.map((c, i) => (
                      <li key={c.name} className="flex items-center gap-3 text-[13px]">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tabular-nums ${
                            i === 0 ? 'bg-gold text-brown-dark' : i < 3 ? 'bg-gold/15 text-gold' : 'bg-white/[0.05] text-text-muted'
                          }`}
                          aria-hidden
                        >
                          {i + 1}
                        </span>
                        <span className={`min-w-0 flex-1 truncate ${i === 0 ? 'font-semibold text-gold' : ''}`}>{c.name}</span>
                        <span className="tabular-nums text-text-muted">{c.right} right</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          )}
          {showChat && (
          <div className="rounded-2xl border border-card-border bg-card-bg p-4">
            <h2 className="display text-[18px] font-semibold">{page.streams ? 'Chat' : 'Latest'}</h2>
            {chat.length === 0 ? (
              <p className="mt-2 text-[13px] text-text-dim">Cheers and finished goals show here as they happen.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {chat.map((c) => (
                  <li key={c.key}>
                    <p className="text-[13px] leading-snug">
                      {c.who && <span className="font-semibold text-gold">{c.who} </span>}
                      {c.text}
                    </p>
                    <p className="text-[12px] text-text-dim">
                      {c.meta}
                      {c.meta ? ', ' : ''}
                      <time dateTime={c.at}>{new Date(c.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</time>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          )}
        </aside>
        )}
      </div>

      <p className="mt-12 flex items-center justify-center gap-2 border-t border-card-border pt-5 text-center text-[13px] text-text-dim">
        {/* eslint-disable-next-line @next/next/no-img-element -- our own mark */}
        <img src="/icon-48.png" alt="" className="h-4 w-4" />
        <span>
          Board by{' '}
          <ClanLink href="/" className="text-gold hover:text-gold-light">
            Anvil
          </ClanLink>
          , the RuneLite plugin for goal boards, clan bingos and competitions.
        </span>
      </p>
    </div>
  );
}

/** One segment per goal, its icon beside how far along it is: the whole sheet at a glance. */
function Shelf({ page }: { page: GoalBoardPage }) {
  if (page.goals.length === 0) return null;
  return (
    <div
      className="mt-6 grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(5.5rem,1fr))]"
      role="img"
      aria-label={`${page.doneCount} of ${page.goals.length} goals done`}
    >
      {page.goals.map((g) => (
        <div
          key={g.tileId}
          title={g.label}
          className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${g.done ? 'border-gold/60 bg-gold/[0.12]' : 'border-white/[0.06] bg-black/30'}`}
        >
          {g.icon ? (
            // eslint-disable-next-line @next/next/no-img-element -- wiki sprites and uploads through our cache
            <img src={g.icon} alt="" className={`h-5 w-5 shrink-0 object-contain ${g.icon.startsWith('/img/') ? '[image-rendering:pixelated]' : 'rounded'} ${g.done ? '' : 'opacity-60 saturate-[0.5]'}`} />
          ) : (
            <span className={`display w-5 shrink-0 text-center text-[13px] font-bold ${g.done ? 'text-gold' : 'text-white/30'}`}>{g.label.trim().charAt(0).toUpperCase()}</span>
          )}
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
            <div className={`h-full rounded-full ${g.done ? 'bg-gold shadow-[0_0_8px_rgba(212,160,23,0.7)]' : 'bg-gold/55'}`} style={{ width: `${g.done ? 100 : g.percent}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The streamer's picture: their own upload, else the game mode's icon, else their first letter. */
function Avatar({ page }: { page: GoalBoardPage }) {
  const ring = 'h-16 w-16 shrink-0 overflow-hidden rounded-full border-[3px] border-gold sm:h-20 sm:w-20';
  if (page.media?.avatar) {
    return (
      <picture className={ring}>
        {page.media.avatarStill && <source srcSet={page.media.avatarStill} media="(prefers-reduced-motion: reduce)" />}
        <img src={page.media.avatar} alt="" className="h-full w-full object-cover" />
      </picture>
    );
  }
  return (
    <span className={`${ring} flex items-center justify-center bg-[#120e0a]`}>
      {page.modes[0]?.icon ? (
        // eslint-disable-next-line @next/next/no-img-element -- the mode's own wiki icon
        <img src={page.modes[0].icon} alt="" className="h-9 w-9 object-contain [image-rendering:pixelated]" />
      ) : (
        <span className="display text-3xl font-bold text-gold">{page.rsn.charAt(0).toUpperCase()}</span>
      )}
    </span>
  );
}

function LivePill({ stream }: { stream: GoalStream }) {
  const kick = stream.platform === 'kick';
  const body = (
    <>
      <span className={`h-2 w-2 animate-pulse rounded-full motion-reduce:animate-none ${kick ? 'bg-[#0b1a04]' : 'bg-white'}`} aria-hidden />
      Live on {kick ? 'Kick' : 'Twitch'}
    </>
  );
  const cls = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-bold ${kick ? 'bg-[#53fc18] text-[#0b1a04]' : 'bg-[#9146ff] text-white'}`;
  return stream.url ? (
    <a href={stream.url} /* clan-prefix: platform -- a stream's own site */ target="_blank" rel="noopener noreferrer" className={cls}>
      {body}
    </a>
  ) : (
    <span className={cls}>{body}</span>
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
