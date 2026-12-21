'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import { useDialog } from '@/components/Confirm';
import type { FeedClip } from '@/lib/clipFeed';
import ClipPlayer from '@/components/ClipPlayer';
import ClipThumb from '@/components/ClipThumb';
import { ArcadeModal, Segmented } from '@/components/character/arcade/parts';
import { viewsLabel } from '@/lib/contentViewLabels';
import { captionParts, clipAgo } from '@/lib/clipCaptionParts';
import { CLIP_TITLE_MAX } from '@/lib/clipFeedRules';
import Input from '@/components/Input';
import ClanLink from '@/components/ClanLink';

/** The 3D replay, loaded only when a clip's "Game replay" is picked. */
const Replay3DViewer = dynamic(() => import('@/components/Replay3DViewer'), { ssr: false });

const fmtCoins = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}b` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`;

/**
 * One public clip (lib/clipFeed): a still with a play button that loads the video only when pressed
 * (through /api/clips/:id: the site's own copy, or Discord for older clips), and its caption, the
 * anchor moment first. A video that expired from its owner's storage shows ExpiredVideo instead.
 *
 * Its menu (drizzle/0311) holds only what this viewer may do: the owner hides, shows or deletes it;
 * the clan's staff hide it from the clan's feed. A clip whose Discord message is gone says so and,
 * where the list lets it (`onGone`), leaves the list.
 */
export function ClipFigure({
  clip,
  compact = false,
  onGone,
  look = 'feed',
  featured = false,
  onPinChange,
}: {
  clip: FeedClip;
  compact?: boolean;
  onGone?: (id: number) => void;
  /** 'profile': a card with the kind and time on the still and the thing itself as the headline. */
  look?: 'feed' | 'profile';
  /** The big first card of a profile's clips. */
  featured?: boolean;
  /** After a pin or unpin went through: the list re-reads its order. */
  onPinChange?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState<string | null>(clip.title ?? null);
  const { confirm, notify } = useDialog();
  const [hidden, setHidden] = useState(!!clip.hidden);
  const [clanHidden, setClanHidden] = useState(!!clip.clanHidden);
  const [actions, setActions] = useState(clip.actions);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canRender, setCanRender] = useState(!!clip.canRender);
  const [which, setWhich] = useState<VideoPick>('obs');
  const playSrc = videoSrc(clip, which);
  const [head, ...rest] = clip.caption;
  const where = [clip.board, clip.clan].filter(Boolean).join(', ');

  const leave = () => {
    setGone(true);
    // A beat to read "no longer available" before the list closes the gap.
    if (onGone) setTimeout(() => onGone(clip.id), 2500);
  };

  const act = async (action: 'hide' | 'show' | 'clan-hide' | 'clan-show' | 'pin' | 'unpin') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${clip.id}/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'That didn’t work, try again.');
      }
      if (action === 'pin' || action === 'unpin') {
        onPinChange?.();
      } else if (action === 'hide' || action === 'show') {
        setHidden(action === 'hide');
        setActions((a) => (a ? { ...a, hide: action === 'show', show: action === 'hide' } : a));
      } else {
        setClanHidden(action === 'clan-hide');
        // Off the clan's feed: it leaves this list (its owner still sees it on their profile).
        if (action === 'clan-hide') leave();
        else setActions((a) => (a ? { ...a, clanHide: true, clanShow: false } : a));
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: 'Delete this clip?',
      body: 'It’s deleted from the Discord channel it was posted in and from Anvil. This can’t be undone.',
      confirmLabel: 'Delete clip',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${clip.id}/manage`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; result?: string };
      if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
      if (body.result === 'unreachable') notify('Removed from Anvil. Its Discord channel is no longer connected, so delete the message there yourself if it’s still up.');
      leave();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };

  const askRender = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${clip.id}/render`, { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
      setCanRender(false);
      notify('Your replay video is being made from this clip’s scene replay. It shows here when it’s ready, usually within 10 minutes.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That didn’t work, try again.');
    } finally {
      setBusy(false);
    }
  };

  const items: ActionItem[] = [];
  if (canRender) items.push({ label: 'Make a replay video', onClick: () => void askRender(), disabled: busy });
  if (clip.renderSrc && look === 'profile') items.push({ label: 'Download the replay video', onClick: () => downloadRender(clip), disabled: busy });
  if (actions?.rename) items.push({ label: title ? 'Rename (or clear the title)' : 'Rename', onClick: () => setRenaming(true), disabled: busy });
  if (actions?.pin) items.push({ label: 'Pin to the top of my profile', onClick: () => void act('pin'), disabled: busy });
  if (actions?.unpin) items.push({ label: 'Unpin', onClick: () => void act('unpin'), disabled: busy });
  if (actions?.hide) items.push({ label: 'Hide from my profile and the clan feed', onClick: () => void act('hide'), disabled: busy });
  if (actions?.show) items.push({ label: 'Show again', onClick: () => void act('show'), disabled: busy });
  if (actions?.clanHide) items.push({ label: 'Hide from the clan feed', onClick: () => void act('clan-hide'), disabled: busy });
  if (actions?.clanShow) items.push({ label: 'Show on the clan feed again', onClick: () => void act('clan-show'), disabled: busy });
  if (actions?.remove) items.push({ label: 'Delete clip', onClick: () => void remove(), variant: 'danger', separatorBefore: items.length > 0, disabled: busy });

  const hiddenChips = (
    <>
      {hidden && <span className="ml-2 rounded border border-card-border px-1.5 py-px text-[10.5px] uppercase tracking-wide text-text-dim">Hidden</span>}
      {clanHidden && <span className="ml-2 rounded border border-card-border px-1.5 py-px text-[10.5px] uppercase tracking-wide text-text-dim">Hidden by the clan</span>}
    </>
  );

  if (look === 'profile') {
    const { lead, more, headline, kicker } = clipHeadline({ ...clip, title: title ?? undefined });
    return (
      <figure
        className={`group/clip flex min-w-0 flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg transition-[transform,border-color,opacity] hover:-translate-y-0.5 hover:border-gold/40 ${featured ? 'h-full' : ''} ${hidden || clanHidden ? 'opacity-60' : ''}`}
      >
        {gone ? (
          <div className="flex aspect-video w-full items-center justify-center bg-brown-dark/40 text-[13px] text-text-muted">Clip no longer available</div>
        ) : clip.noVideo ? (
          <ReplayOnly clip={clip} className={featured ? 'aspect-video lg:aspect-auto lg:flex-1' : 'aspect-video'} />
        ) : clip.videoExpired ? (
          <ExpiredVideo replay={clip.replay} className={featured ? 'aspect-video lg:aspect-auto lg:flex-1' : 'aspect-video'} />
        ) : (
          <div className={featured ? 'aspect-video min-h-0 lg:aspect-auto lg:flex-1' : ''}>
          <ClipThumb
            src={clip.src}
            poster={clip.poster}
            label={headline}
            onGone={leave}
            fill={featured}
            onOpen={() => setOpen(true)}
            frame=""
            overlay={
              <span className="pointer-events-none absolute inset-0 z-[1]">
                <span className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/60 to-transparent" />
                <span
                  className="absolute top-2.5 left-2.5 rounded-md px-2 py-0.5 text-[10.5px] font-black uppercase tracking-[0.12em] text-black"
                  style={{ background: lead.tone }}
                >
                  {lead.kind}
                </span>
                {clip.pinned && (
                  <span className="absolute top-2.5 left-2.5 translate-y-7 rounded-md bg-black/70 px-2 py-0.5 text-[10.5px] font-bold text-gold ring-1 ring-gold/40">Pinned</span>
                )}
                <span className="absolute top-2.5 right-3 text-[11px] font-semibold text-white/85 drop-shadow">{clipAgo(clip.at)}</span>
                {clip.seconds != null && (
                  <span className="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                    {Math.floor(clip.seconds / 60)}:{String(clip.seconds % 60).padStart(2, '0')}
                  </span>
                )}
              </span>
            }
          />
          </div>
        )}
        <figcaption className={`flex items-start gap-2 ${featured ? 'p-4' : 'flex-1 px-2.5 py-2.5 sm:px-3.5 sm:py-3'}`}>
          <span className="min-w-0 flex-1">
            {kicker && <span className="block truncate text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">{kicker}</span>}
            <span className={`flex items-baseline gap-2 font-bold leading-snug text-foreground ${featured ? 'text-xl' : 'text-[13.5px] sm:text-[15px]'}`}>
              <span className="min-w-0">{headline}</span>
              {lead.coins != null && <span className="shrink-0 font-mono text-[13px] font-bold text-gold">{fmtCoins(lead.coins)}</span>}
              {hiddenChips}
            </span>
            {more.map((m, i) => (
              <span key={i} className="mt-1 flex items-center gap-1.5 text-[12px] text-text-muted">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: m.tone }} aria-hidden />
                {m.kicker ? `${m.kicker}: ${m.title}` : m.title}
              </span>
            ))}
            {where && <span className="mt-1.5 block text-[11.5px] text-text-dim">{where}</span>}
            {clip.views != null && <span className="mt-1 block text-[11.5px] text-text-dim">{viewsLabel(clip.views)}</span>}
          </span>
          {!gone && items.length > 0 && (
            <ActionMenu
              items={items}
              ariaLabel="Clip actions"
              label={
                <>
                  <span className="max-sm:hidden">Clip actions</span>
                  <span className="sm:hidden">More</span>
                </>
              }
            />
          )}
        </figcaption>
        {open && <ClipDialog clip={{ ...clip, title: title ?? undefined }} onClose={() => setOpen(false)} />}
        {renaming && (
          <RenameDialog
            current={title ?? ''}
            fallback={lead.title}
            onClose={() => setRenaming(false)}
            onSave={async (next) => {
              const res = await fetch(`/api/clips/${clip.id}/manage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'rename', title: next }),
              });
              const body = (await res.json().catch(() => ({}))) as { title?: string | null; error?: string };
              if (!res.ok) throw new Error(body.error || 'That didn’t work, try again.');
              setTitle(body.title ?? null);
              setRenaming(false);
            }}
          />
        )}
      </figure>
    );
  }

  return (
    <figure className={`min-w-0 transition-opacity ${hidden || clanHidden ? 'opacity-60' : ''}`}>
      {gone ? (
        <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed border-card-border bg-brown-dark/40 text-[13px] text-text-muted">
          Clip no longer available
        </div>
      ) : clip.noVideo ? (
        <ReplayOnly clip={clip} className="aspect-video rounded-lg border border-card-border" />
      ) : clip.videoExpired ? (
        <ExpiredVideo replay={clip.replay} className="aspect-video rounded-lg border border-dashed border-card-border" />
      ) : (
        <>
          <ClipThumb key={playSrc} src={playSrc} poster={clip.poster} label={head ?? `Clip of ${clip.rsn}`} onGone={leave} />
          <VideoSwitch clip={clip} which={which} onChange={setWhich} className="mt-1.5" />
        </>
      )}
      <figcaption className={`mt-1.5 flex items-start gap-2 text-text-muted ${compact ? 'text-[12px]' : 'text-[12.5px]'}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-foreground">
            {title ? <span className="block font-semibold">{title}</span> : null}
            {head ?? clip.rsn}
            {hidden && <span className="ml-2 rounded border border-card-border px-1.5 py-px text-[10.5px] uppercase tracking-wide text-text-dim">Hidden</span>}
            {clanHidden && (
              <span className="ml-2 rounded border border-card-border px-1.5 py-px text-[10.5px] uppercase tracking-wide text-text-dim">Hidden by the clan</span>
            )}
          </span>
          {rest.map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
          <span className="block text-[11.5px] text-text-dim">
            {clipAgo(clip.at)}
            {where ? `, ${where}` : ''}
          </span>
        </span>
        {!gone && items.length > 0 && <ActionMenu items={items} label="Clip actions" />}
      </figcaption>
    </figure>
  );
}

type VideoPick = 'obs' | 'render';

/** The video to play: the member's OBS clip, or the replay video drawn from its scene replay when picked (or when it is the only one). */
function videoSrc(clip: FeedClip, which: VideoPick): string {
  return clip.renderSrc && (which === 'render' || clip.obs === false) ? clip.renderSrc : clip.src;
}

function downloadRender(clip: FeedClip): void {
  if (!clip.renderSrc) return;
  const a = document.createElement('a');
  a.href = `${clip.renderSrc}?download=1`;
  a.rel = 'noopener';
  a.click();
}

/**
 * Both videos kept (lib/clipRenders): the member's OBS clip and the replay video drawn from the scene
 * replay. A switch between them, and the replay video's download. Nothing when there is only one.
 */
function VideoSwitch({ clip, which, onChange, className = '' }: { clip: FeedClip; which: VideoPick; onChange: (v: VideoPick) => void; className?: string }) {
  if (!clip.renderSrc) return null;
  const both = clip.obs !== false;
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {both && (
        <Segmented
          label="Which video"
          value={which}
          options={[
            ['obs', 'OBS'],
            ['render', 'Replay video'],
          ]}
          onChange={onChange}
        />
      )}
      <a href={`${clip.renderSrc}?download=1`} rel="noopener" className="text-[12px] font-semibold text-gold hover:text-gold-light">
        Download MP4
      </a>
    </div>
  );
}

/**
 * A clip with no video (posted without an OBS clip, lib/clipRenders): the poster still Anvil Reel took at the
 * moment, and its replay. Without a still, the replay link alone.
 */
export function ReplayOnly({ clip, className = 'aspect-video' }: { clip: Pick<FeedClip, 'poster' | 'replay' | 'rsn'>; className?: string }) {
  const [still, setStill] = useState(true);
  return (
    <div className={`relative flex w-full items-center justify-center overflow-hidden bg-brown-dark/40 ${className}`}>
      {still && (
        // eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived link to the private bucket
        <img src={clip.poster} alt={`Still of ${clip.rsn}'s clip`} loading="lazy" onError={() => setStill(false)} className="absolute inset-0 h-full w-full object-cover" />
      )}
      {clip.replay ? (
        <ClanLink href={clip.replay} className="relative rounded-lg border border-gold/60 bg-black/60 px-3 py-1.5 text-[12.5px] font-semibold text-gold hover:border-gold hover:text-gold-light">
          Watch replay
        </ClanLink>
      ) : (
        !still && <span className="text-[13px] text-text-muted">No video for this clip</span>
      )}
    </div>
  );
}

/**
 * In place of a video that expired to make room in its owner's storage (lib/clipStorage): says so, and
 * offers the clip's scene replay when it has one.
 */
export function ExpiredVideo({ replay, className = 'aspect-video' }: { replay?: string; className?: string }) {
  return (
    <div className={`flex w-full flex-col items-center justify-center gap-2 bg-brown-dark/40 px-4 text-center ${className}`}>
      <span className="text-[13px] text-text-muted">This clip&rsquo;s video has expired</span>
      {replay && (
        <ClanLink href={replay} className="rounded-lg border border-gold/40 px-3 py-1 text-[12.5px] font-semibold text-gold hover:border-gold hover:text-gold-light">
          Watch replay
        </ClanLink>
      )}
    </div>
  );
}

/** The card's words: an owner's title leads when there is one, with the caption's own line above it. */
export function clipHeadline(clip: FeedClip) {
  const [head, ...rest] = clip.caption;
  const lead = captionParts(head ?? '', clip.rsn);
  const more = rest.map((line) => captionParts(line, clip.rsn));
  const auto = lead.title || clip.rsn;
  const headline = clip.title || auto;
  const kicker = clip.title ? (lead.kicker ? `${lead.kicker}: ${auto}` : auto) : lead.kicker;
  return { lead, more, headline, kicker };
}

/** A clip in a dialog with Anvil's own player, its words under it. Also opened from a Lately row. */
export function ClipDialog({ clip, onClose }: { clip: FeedClip; onClose: () => void }) {
  const { lead, more, headline, kicker } = clipHeadline(clip);
  const where = [clip.board, clip.clan].filter(Boolean).join(', ');
  const [which, setWhich] = useState<VideoPick | 'replay'>('obs');
  const [linkCopied, setLinkCopied] = useState(false);
  const src = videoSrc(clip, which === 'replay' ? 'obs' : which);
  // Its OBS video and its scene replay both there: a switch between them (the replay drawn here, in 3D).
  const both = !clip.videoExpired && !clip.noVideo && clip.obs !== false && !!clip.replay;
  return (
    <ArcadeModal label={headline} onClose={onClose} wide>
      {clip.noVideo ? (
        <ReplayOnly clip={clip} />
      ) : clip.videoExpired ? (
        <ExpiredVideo replay={clip.replay} />
      ) : which === 'replay' ? (
        <div className="aspect-video w-full bg-black">
          <Replay3DViewer id={clip.id} fixture={false} />
        </div>
      ) : (
        <ClipPlayer key={src} src={src} label={headline} onError={onClose} />
      )}
      {both && (
        <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
          <Segmented
            label="Which to watch"
            value={which === 'replay' ? 'replay' : 'obs'}
            options={[
              ['obs', 'OBS video'],
              ['replay', 'Game replay'],
            ]}
            onChange={setWhich}
          />
          {which === 'replay' && clip.replay && (
            <ClanLink href={clip.replay} className="text-[12px] font-semibold text-gold hover:text-gold-light">
              Open in the studio
            </ClanLink>
          )}
        </div>
      )}
      {!clip.videoExpired && !clip.noVideo && which !== 'replay' && <VideoSwitch clip={clip} which={which} onChange={setWhich} className="px-5 pt-4" />}
      <div className="flex items-start gap-4 p-5">
        <span className="mt-1 rounded-md px-2 py-0.5 text-[10.5px] font-black uppercase tracking-[0.12em] text-black" style={{ background: lead.tone }}>
          {lead.kind}
        </span>
        <span className="min-w-0 flex-1">
          {kicker && <span className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">{kicker}</span>}
          <span className="flex items-baseline gap-2 text-2xl font-black">
            {headline}
            {lead.coins != null && <span className="font-mono text-base text-gold">{fmtCoins(lead.coins)}</span>}
          </span>
          {more.map((m, i) => (
            <span key={i} className="mt-1 flex items-center gap-1.5 text-sm text-text-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: m.tone }} aria-hidden />
              {m.kicker ? `${m.kicker}: ${m.title}` : m.title}
            </span>
          ))}
          <span className="mt-2 block text-xs text-text-dim">
            {clip.rsn}, {clipAgo(clip.at)}
            {where ? `, ${where}` : ''}
          </span>
          {clip.page && (
            <span className="mt-2 flex items-center gap-4">
              <ClanLink href={`${clip.page}?watch=1`} className="text-[12px] font-semibold text-gold hover:text-gold-light">
                Open clip page
              </ClanLink>
              <button
                type="button"
                className="text-[12px] font-semibold text-gold hover:text-gold-light"
                data-testid="clip-dialog-share"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${window.location.origin}${clip.page}`).then(() => setLinkCopied(true));
                }}
              >
                {linkCopied ? 'Link copied' : 'Share'}
              </button>
            </span>
          )}
        </span>
      </div>
    </ArcadeModal>
  );
}

export function RenameDialog({ current, fallback, onClose, onSave }: { current: string; fallback: string; onClose: () => void; onSave: (title: string) => Promise<void> }) {
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (next: string) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t work, try again.');
      setBusy(false);
    }
  };
  return (
    <ArcadeModal label="Rename clip" onClose={onClose}>
      <form
        className="p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save(value);
        }}
      >
        <div className="pr-8 text-lg font-black">Name this clip</div>
        <p className="mt-1 text-xs text-text-muted">Shown on your profile and the clan&rsquo;s feed in place of &ldquo;{fallback}&rdquo;.</p>
        <Input className="mt-3" value={value} onChange={(e) => setValue(e.target.value)} maxLength={CLIP_TITLE_MAX} placeholder={fallback} autoFocus aria-label="Clip title" />
        <div className="mt-1 text-right text-[11px] text-text-dim">
          {value.length}/{CLIP_TITLE_MAX}
        </div>
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        <div className="mt-4 flex items-center justify-end gap-2">
          {current && (
            <button type="button" disabled={busy} onClick={() => void save('')} className="mr-auto text-xs font-semibold text-text-muted hover:text-foreground">
              Clear title
            </button>
          )}
          <button type="button" onClick={onClose} className="rounded-lg border border-card-border px-3 py-1.5 text-sm text-text-muted hover:text-foreground">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded-lg bg-gold px-4 py-1.5 text-sm font-bold text-brown-dark hover:bg-gold-light disabled:opacity-60">
            Save
          </button>
        </div>
      </form>
    </ArcadeModal>
  );
}
