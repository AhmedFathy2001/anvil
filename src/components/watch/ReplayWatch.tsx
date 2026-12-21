'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import ClanLink from '@/components/ClanLink';
import { RenameDialog, clipHeadline, ExpiredVideo } from '@/components/ClipCard';
import ClipPlayer from '@/components/ClipPlayer';
import { Segmented } from '@/components/character/arcade/parts';
import { useDialog } from '@/components/Confirm';
import { Icon } from '@/components/studio/icons';
import ViewCounter from '@/components/ViewCounter';
import WatchFrame, { type UpNextItem } from '@/components/watch/WatchFrame';
import { WATCH_BTN } from '@/components/watch/watchStyles';
import { viewsLabel } from '@/lib/contentViewLabels';
import type { FeedClip } from '@/lib/clipFeed';
import type { LiveWho } from '@/lib/liveViewerMeta';

/** The 3D replay, loaded only when it is on screen. */
const Replay3DViewer = dynamic(() => import('@/components/Replay3DViewer'), { ssr: false });

type Which = 'obs' | 'render' | 'replay';

/**
 * A kept or posted clip's own page (/replay/<id>), in the watch family. Its videos (the OBS clip, the
 * replay video drawn from the scene, the scene replay itself in 3D) play in one big player with a switch
 * between whichever exist. Under it: the title, the player with Follow, Share, Download, the studio for
 * its owner and mods, and a menu of what this viewer may do (the same actions the profile card offers,
 * the server checks each again at /api/clips/:id/manage). The caption lines are the moments.
 */
export default function ReplayWatch({
  id,
  clip,
  title,
  rsn,
  who,
  signedIn,
  views,
  viewTicket,
  canStudio,
  hasScene = true,
  upNext,
}: {
  id: number;
  /** As the profile would draw it for this viewer; null when only the replay itself is on offer. */
  clip: FeedClip | null;
  title: string | null;
  rsn: string;
  who: LiveWho | null;
  signedIn: boolean;
  views: number;
  viewTicket: string | null;
  canStudio: boolean;
  /** False: an OBS video alone, so the player has no scene to switch to. */
  hasScene?: boolean;
  upNext: UpNextItem[];
}) {
  const { confirm, notify } = useDialog();
  const hasObs = !!clip && !clip.noVideo && !clip.videoExpired && clip.obs !== false;
  const hasRender = !!clip && !!clip.renderSrc && !clip.noVideo;
  const [which, setWhich] = useState<Which>(hasObs ? 'obs' : hasRender ? 'render' : hasScene ? 'replay' : 'obs');
  const [copied, setCopied] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState<string | null>(clip?.title ?? null);
  const [hidden, setHidden] = useState(!!clip?.hidden);
  const [clanHidden, setClanHidden] = useState(!!clip?.clanHidden);
  const [actions, setActions] = useState(clip?.actions);
  const [canRender, setCanRender] = useState(!!clip?.canRender);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);

  const head = clip ? clipHeadline({ ...clip, title: name ?? undefined }) : null;
  const shownTitle = head?.headline ?? title ?? 'Replay';

  const act = async (action: 'hide' | 'show' | 'clan-hide' | 'clan-show' | 'pin' | 'unpin') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${id}/manage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'That didn’t work, try again.');
      if (action === 'pin' || action === 'unpin') setActions((a) => (a ? { ...a, pin: action === 'unpin', unpin: action === 'pin' } : a));
      else if (action === 'hide' || action === 'show') {
        setHidden(action === 'hide');
        setActions((a) => (a ? { ...a, hide: action === 'show', show: action === 'hide' } : a));
      } else {
        setClanHidden(action === 'clan-hide');
        setActions((a) => (a ? { ...a, clanHide: action === 'clan-show', clanShow: action === 'clan-hide' } : a));
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const ok = await confirm({ title: 'Delete this clip?', body: 'It’s deleted from the Discord channel it was posted in and from Anvil. This can’t be undone.', confirmLabel: 'Delete clip', tone: 'danger' });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${id}/manage`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; result?: string };
      if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
      if (body.result === 'unreachable') notify('Removed from Anvil. Its Discord channel is no longer connected, so delete the message there yourself if it’s still up.');
      setGone(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };
  const askRender = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${id}/render`, { method: 'POST' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'That didn’t work, try again.');
      setCanRender(false);
      notify('Your replay video is being made from this clip’s scene replay. It shows here when it’s ready, usually within 10 minutes.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };

  if (gone) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">Clip deleted</h1>
        <ClanLink href="/replays" className="mt-6 inline-block text-sm text-gold hover:underline">
          Your replays
        </ClanLink>
      </main>
    );
  }

  const items: ActionItem[] = [];
  if (canRender) items.push({ label: 'Make a replay video', onClick: () => void askRender(), disabled: busy });
  if (actions?.rename) items.push({ label: name ? 'Rename (or clear the title)' : 'Rename', onClick: () => setRenaming(true), disabled: busy });
  if (actions?.pin) items.push({ label: 'Pin to the top of my profile', onClick: () => void act('pin'), disabled: busy });
  if (actions?.unpin) items.push({ label: 'Unpin', onClick: () => void act('unpin'), disabled: busy });
  if (actions?.hide) items.push({ label: 'Hide from my profile and the clan feed', onClick: () => void act('hide'), disabled: busy });
  if (actions?.show) items.push({ label: 'Show again', onClick: () => void act('show'), disabled: busy });
  if (actions?.clanHide) items.push({ label: 'Hide from the clan feed', onClick: () => void act('clan-hide'), disabled: busy });
  if (actions?.clanShow) items.push({ label: 'Show on the clan feed again', onClick: () => void act('clan-show'), disabled: busy });
  if (actions?.remove) items.push({ label: 'Delete clip', onClick: () => void remove(), variant: 'danger', separatorBefore: items.length > 0, disabled: busy });

  const options: [Which, string][] = [];
  if (hasObs) options.push(['obs', 'OBS video']);
  if (hasRender) options.push(['render', 'Replay video']);
  if (hasScene) options.push(['replay', 'Game replay']);
  const videoSrc = which === 'render' && clip?.renderSrc ? clip.renderSrc : clip?.src;

  const player =
    which === 'replay' && hasScene ? (
      <div className="aspect-video w-full bg-black lg:aspect-auto">
        <Replay3DViewer id={id} fixture={false} />
      </div>
    ) : videoSrc ? (
      <ClipPlayer key={videoSrc} src={videoSrc} label={shownTitle} onError={() => hasScene && setWhich('replay')} />
    ) : (
      <ExpiredVideo replay={clip?.replay} />
    );

  const actionRow = (
    <>
      <button
        type="button"
        className={WATCH_BTN}
        data-testid="replay-share"
        onClick={() => {
          void navigator.clipboard?.writeText(`${window.location.origin}/replay/${id}`).then(() => setCopied(true));
        }}
      >
        <Icon name="share" size={14} />
        {copied ? 'Link copied' : 'Share'}
      </button>
      {clip?.renderSrc && (
        <a href={`${clip.renderSrc}?download=1`} rel="noopener" className={WATCH_BTN} data-testid="replay-download">
          <Icon name="download" size={14} />
          Download
        </a>
      )}
      {canStudio && (
        <ClanLink href={`/replay/${id}`} className={`${WATCH_BTN} !border-gold/50 !text-gold`} data-testid="replay-studio">
          <Icon name="film" size={14} />
          Edit in the studio
        </ClanLink>
      )}
      {items.length > 0 && <ActionMenu items={items} label="More" ariaLabel="More for this clip" triggerClassName={WATCH_BTN} />}
    </>
  );

  const where = clip ? [clip.board, clip.clan].filter(Boolean).join(', ') : '';
  return (
    <>
      <ViewCounter ticket={viewTicket} />
      <WatchFrame
        testid="replay-watch"
        player={
          <>
            {options.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 bg-card-bg px-3 py-2" data-testid="replay-which">
                <Segmented label="Which to watch" value={which} options={options} onChange={setWhich} />
              </div>
            )}
            {player}
          </>
        }
        title={shownTitle}
        titleExtra={
          <>
            {hidden && <span className="rounded border border-card-border px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide text-text-dim">Hidden</span>}
            {clanHidden && <span className="rounded border border-card-border px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide text-text-dim">Hidden by the clan</span>}
            {clip?.pinned && <span className="rounded border border-gold/40 px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide text-gold">Pinned</span>}
          </>
        }
        who={who}
        rsn={rsn}
        signedIn={signedIn}
        meta={[viewsLabel(views), clip ? new Date(clip.at).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null, where || null].filter(Boolean).join(', ')}
        actions={actionRow}
        upNext={upNext}
        upNextTitle={`More from ${rsn}`}
      >
        {head && (head.kicker || head.more.length > 0) && (
          <ul className="flex flex-col gap-1 text-sm text-text-muted" data-testid="replay-moments" aria-label="Moments in this clip">
            {head.kicker && <li className="font-semibold uppercase tracking-[0.1em] text-[11px]">{head.kicker}</li>}
            {head.more.map((m, i) => (
              <li key={i} className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: m.tone }} aria-hidden />
                {m.kicker ? `${m.kicker}: ${m.title}` : m.title}
              </li>
            ))}
          </ul>
        )}
      </WatchFrame>
      {renaming && head && (
        <RenameDialog
          current={name ?? ''}
          fallback={head.lead.title}
          onClose={() => setRenaming(false)}
          onSave={async (next) => {
            const res = await fetch(`/api/clips/${id}/manage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rename', title: next }) });
            const body = (await res.json().catch(() => ({}))) as { title?: string | null; error?: string };
            if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
            setName(body.title ?? null);
            setRenaming(false);
          }}
        />
      )}
    </>
  );
}
