'use client';

import { useState } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import { useDialog } from '@/components/Confirm';
import type { FeedClip } from '@/lib/clipFeed';
import ClipThumb from '@/components/ClipThumb';

/**
 * One public clip (lib/clipFeed): a still with a play button that loads the video only when pressed
 * (it plays from Discord through /api/clips/:id), and its caption, the anchor moment first.
 *
 * Its menu (drizzle/0311) holds only what this viewer may do: the owner hides, shows or deletes it;
 * the clan's staff hide it from the clan's feed. A clip whose Discord message is gone says so and,
 * where the list lets it (`onGone`), leaves the list.
 */
export function ClipFigure({ clip, compact = false, onGone }: { clip: FeedClip; compact?: boolean; onGone?: (id: number) => void }) {
  const { confirm, notify } = useDialog();
  const [hidden, setHidden] = useState(!!clip.hidden);
  const [clanHidden, setClanHidden] = useState(!!clip.clanHidden);
  const [actions, setActions] = useState(clip.actions);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [head, ...rest] = clip.caption;
  const where = [clip.board, clip.clan].filter(Boolean).join(', ');

  const leave = () => {
    setGone(true);
    // A beat to read "no longer available" before the list closes the gap.
    if (onGone) setTimeout(() => onGone(clip.id), 2500);
  };

  const act = async (action: 'hide' | 'show' | 'clan-hide' | 'clan-show') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/clips/${clip.id}/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error(String(res.status));
      if (action === 'hide' || action === 'show') {
        setHidden(action === 'hide');
        setActions((a) => (a ? { ...a, hide: action === 'show', show: action === 'hide' } : a));
      } else {
        setClanHidden(action === 'clan-hide');
        // Off the clan's feed: it leaves this list (its owner still sees it on their profile).
        if (action === 'clan-hide') leave();
        else setActions((a) => (a ? { ...a, clanHide: true, clanShow: false } : a));
      }
    } catch {
      notify('That didn’t work, try again.');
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

  const items: ActionItem[] = [];
  if (actions?.hide) items.push({ label: 'Hide from my profile and the clan feed', onClick: () => void act('hide'), disabled: busy });
  if (actions?.show) items.push({ label: 'Show again', onClick: () => void act('show'), disabled: busy });
  if (actions?.clanHide) items.push({ label: 'Hide from the clan feed', onClick: () => void act('clan-hide'), disabled: busy });
  if (actions?.clanShow) items.push({ label: 'Show on the clan feed again', onClick: () => void act('clan-show'), disabled: busy });
  if (actions?.remove) items.push({ label: 'Delete clip', onClick: () => void remove(), variant: 'danger', separatorBefore: items.length > 0, disabled: busy });

  return (
    <figure className={`min-w-0 transition-opacity ${hidden || clanHidden ? 'opacity-60' : ''}`}>
      {gone ? (
        <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed border-card-border bg-brown-dark/40 text-[13px] text-text-muted">
          Clip no longer available
        </div>
      ) : (
        <ClipThumb src={clip.src} poster={clip.poster} label={head ?? `Clip of ${clip.rsn}`} onGone={leave} />
      )}
      <figcaption className={`mt-1.5 flex items-start gap-2 text-text-muted ${compact ? 'text-[12px]' : 'text-[12.5px]'}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-foreground">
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
            {clip.at.slice(0, 10)}
            {where ? `, ${where}` : ''}
          </span>
        </span>
        {!gone && items.length > 0 && <ActionMenu items={items} label="Clip actions" />}
      </figcaption>
    </figure>
  );
}
