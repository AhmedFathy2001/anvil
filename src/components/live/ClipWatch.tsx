'use client';

import { useCallback, useState } from 'react';

import ActionMenu, { type ActionItem } from '@/components/ActionMenu';
import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { Icon } from '@/components/studio/icons';
import ViewCounter from '@/components/ViewCounter';
import WatchFrame, { type UpNextItem } from '@/components/watch/WatchFrame';
import { WATCH_BTN } from '@/components/watch/watchStyles';
import { clanFetch } from '@/lib/clanFetch';
import { viewsLabel } from '@/lib/contentViewLabels';
import type { ClipRights } from '@/lib/liveViewerRules';
import type { LiveWho } from '@/lib/liveViewerMeta';

/**
 * A clip cut from a live stream, on its own page (/clip/<code>), in the watch family: the player large,
 * the title, the streamer with Follow, Share, Download and More, then Up next. The viewer who cut it sees
 * it credited to them (watch, share, download, never edit); the streamer and their mods also rename it and
 * open it in the studio; the streamer deletes it. The server checks every one of those again
 * (/api/clips/code/:code).
 */
export default function ClipWatch({
  clip,
  startS,
}: {
  clip: {
    id: number;
    code: string;
    path: string;
    title: string;
    rsn: string;
    clippedBy: string | null;
    createdAt: string;
    rights: ClipRights;
    /** Views so far (lib/contentViews), and this viewer's ticket to count theirs (null for the streamer). */
    views?: number;
    viewTicket?: string | null;
    /** The streamer's row (picture, clan, Follow), what comes next, and whether this viewer is signed in. */
    who?: LiveWho | null;
    upNext?: UpNextItem[];
    signedIn?: boolean;
  };
  startS: number;
}) {
  const { confirm } = useDialog();
  const [title, setTitle] = useState(clip.title);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(clip.title);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const onScene = useCallback(
    (s: ViewerScene | null) => {
      if (s && startS > 0) s.playback.seek(Math.min(s.playback.duration - 1, startS * 1000));
    },
    [startS],
  );
  const url = typeof location !== 'undefined' ? `${location.origin}${clip.path}` : clip.path;
  const save = async () => {
    const r = await clanFetch(`/api/clips/code/${clip.code}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: draft }) }).catch(() => null);
    if (r?.ok) {
      setTitle(draft.trim() || clip.title);
      setEditing(false);
      setErr(null);
    } else setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Not saved.');
  };
  const remove = async () => {
    const ok = await confirm({ title: 'Delete this clip for everyone?', body: 'The link stops working. This can’t be undone.', confirmLabel: 'Delete clip', tone: 'danger' });
    if (!ok) return;
    const r = await clanFetch(`/api/clips/code/${clip.code}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) setGone(true);
    else setErr('Not deleted.');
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
  const made = new Date(clip.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const items: ActionItem[] = [];
  if (clip.rights.edit) items.push({ label: 'Rename', onClick: () => setEditing(true) });
  if (clip.rights.remove) items.push({ label: 'Delete clip', variant: 'danger', separatorBefore: items.length > 0, onClick: () => void remove() });
  const actions = (
    <>
      <button
        type="button"
        className={WATCH_BTN}
        onClick={() => {
          void navigator.clipboard?.writeText(url).then(() => setCopied(true));
        }}
        data-testid="clip-share"
      >
        <Icon name="share" size={14} />
        {copied ? 'Link copied' : 'Share'}
      </button>
      {/* eslint-disable-next-line clan-scope/clan-prefix -- a file download from a platform API path (lib/clanScopedPaths), never a clan page */}
      <a href={`/api/clips/code/${clip.code}/download`} className={WATCH_BTN} data-testid="clip-download" title="The clip's scene replay as a file">
        <Icon name="download" size={14} />
        Download
      </a>
      {clip.rights.edit && (
        <ClanLink href={`/replay/${clip.id}`} className={`${WATCH_BTN} !border-gold/50 !text-gold`} data-testid="clip-edit">
          <Icon name="film" size={14} />
          Edit in the studio
        </ClanLink>
      )}
      {items.length > 0 && <ActionMenu items={items} label="More" ariaLabel="More for this clip" triggerClassName={WATCH_BTN} />}
    </>
  );
  return (
    <>
      <ViewCounter ticket={clip.viewTicket ?? null} />
      <WatchFrame
        testid="clip-watch"
        player={<Replay3DViewer id={clip.id} src={`/api/clips/code/${clip.code}/replay`} fixture={false} onScene={onScene} />}
        title={editing ? '' : title}
        titleExtra={
          editing ? (
            <span className="flex flex-wrap items-center gap-2">
              <Input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} aria-label="Clip title" className="!w-64" />
              <button type="button" onClick={() => void save()} className={WATCH_BTN}>
                Save
              </button>
              <button type="button" onClick={() => setEditing(false)} className={WATCH_BTN}>
                Cancel
              </button>
            </span>
          ) : undefined
        }
        who={clip.who ?? null}
        rsn={clip.rsn}
        signedIn={!!clip.signedIn}
        meta={[viewsLabel(clip.views ?? 0), made, !clip.rights.clipper && clip.clippedBy ? `Clipped by ${clip.clippedBy}` : null].filter(Boolean).join(', ')}
        actions={actions}
        notices={
          <>
            {clip.rights.clipper && (
              <p className="rounded-xl border border-card-border bg-card-bg px-4 py-2.5 text-xs text-text-muted" data-testid="clip-credit">
                You clipped this from {clip.rsn}&rsquo;s stream. It is {clip.rsn}&rsquo;s clip: you can watch, share and download it, and {clip.rsn} and their mods can edit it.
              </p>
            )}
            {err && <p className="text-xs text-accent-red">{err}</p>}
          </>
        }
        upNext={clip.upNext ?? []}
        upNextTitle="Up next"
      />
    </>
  );
}
