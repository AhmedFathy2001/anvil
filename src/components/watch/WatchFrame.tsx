import ClanLink from '@/components/ClanLink';
import LiveAvatar from '@/components/live/LiveAvatar';
import FollowButton from '@/components/follow/FollowButton';
import BetaTag from '@/components/BetaTag';
import { Icon } from '@/components/studio/icons';
import { compactCount } from '@/lib/contentViewLabels';
import type { LiveWho } from '@/lib/liveViewerMeta';

/** One entry in the "Up next" list beside (desktop) or under (phone) a watch page. */
export interface UpNextItem {
  path: string;
  title: string;
  /** Under the title: who and when. */
  sub: string;
  /** A still of it (a signed redirect), when it has one. */
  poster?: string;
  /** Small tag on the still, e.g. "Replay". */
  tag?: string;
}

/**
 * The shared watch page for a clip or a replay (the live page's family: video first, title, the owner
 * row with Follow, the buttons, the words, then Up next). No hooks: the server page draws it and the
 * client parts go in the slots. `player` is the video, `actions` the right side of the owner row.
 */
export default function WatchFrame({
  testid,
  player,
  title,
  titleExtra,
  who,
  rsn,
  signedIn,
  meta,
  actions,
  notices,
  children,
  upNext,
  upNextTitle,
}: {
  testid: string;
  player: React.ReactNode;
  title: string;
  titleExtra?: React.ReactNode;
  who: LiveWho | null;
  rsn: string;
  signedIn: boolean;
  /** "1.2k views, today": under the name. */
  meta: string;
  actions: React.ReactNode;
  notices?: React.ReactNode;
  /** Under the owner row: the description and moments. */
  children?: React.ReactNode;
  upNext: UpNextItem[];
  upNextTitle: string;
}) {
  const followers = who?.follow?.followers ?? 0;
  return (
    <div className="mx-auto w-full max-w-[1500px] px-0 py-3 sm:px-4 lg:px-8" data-testid={testid}>
      <div className="mb-2.5 flex items-center gap-2.5 px-3 sm:px-0">
        <ClanLink href="/live" className="inline-flex h-8 items-center gap-1.5 rounded px-1.5 text-xs text-text-muted hover:text-foreground" data-testid="watch-back">
          <Icon name="back" size={15} />
          Watch
        </ClanLink>
        <BetaTag />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="overflow-hidden bg-black sm:rounded-[14px]">{player}</div>
          <div className="flex min-w-0 flex-col gap-3 px-3 sm:px-0">
            <h1 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-lg font-extrabold leading-snug sm:text-[22px]" data-testid="watch-title">
              {title}
              {titleExtra}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5" data-testid="watch-owner">
              <LiveAvatar name={rsn} avatar={who?.avatar} rankIcon={who?.rankIcon} size={44} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[15px] font-extrabold leading-tight">{rsn}</span>
                <span className="truncate text-[13px] text-text-muted">
                  {who?.clan ? (
                    <ClanLink href={`/c/${who.clan.slug}`} className="hover:text-gold">
                      {who.clan.name}
                    </ClanLink>
                  ) : null}
                  {who?.clan && followers > 0 ? ', ' : ''}
                  {followers > 0 ? `${compactCount(followers)} ${followers === 1 ? 'follower' : 'followers'}` : ''}
                </span>
              </span>
              {who && !who.own && <FollowButton target={{ name: rsn }} initial={who.follow} signedIn={signedIn} compact />}
              <span className="flex flex-wrap items-center gap-2 sm:ml-auto" data-testid="watch-actions">
                {actions}
              </span>
            </div>
            <p className="text-[13px] text-text-muted" data-testid="watch-meta">
              {meta}
            </p>
            {notices}
            {children}
          </div>
        </div>
        {upNext.length > 0 && (
          <aside aria-label={upNextTitle} className="flex min-w-0 flex-col gap-3 px-3 sm:px-0" data-testid="watch-upnext">
            <h2 className="flex items-center gap-2 text-[15px] font-bold lg:text-[17px]">
              <span className="h-4 w-1 rounded-sm bg-gold" />
              {upNextTitle}
            </h2>
            <div className="flex flex-col gap-3">
              {upNext.map((u) => (
                <ClanLink key={u.path} href={u.path} className="group flex gap-2.5">
                  <span className="watch-scene block aspect-video w-[150px] shrink-0 rounded-lg group-hover:outline-2 group-hover:outline-gold lg:w-[168px]">
                    {u.poster && (
                      // eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived link to the private bucket; the gradient shows when there is no still
                      <img src={u.poster} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />
                    )}
                    {u.tag && <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold">{u.tag}</span>}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="line-clamp-2 text-sm font-bold leading-snug group-hover:text-gold-light">{u.title}</span>
                    <span className="text-xs text-text-muted">{u.sub}</span>
                  </span>
                </ClanLink>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
