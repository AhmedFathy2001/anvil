'use client';

import { useCallback, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import type { ClipRights } from '@/lib/liveViewerRules';
import { viewsLabel } from '@/lib/contentViewLabels';
import ViewCounter from '@/components/ViewCounter';

const BTN = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-foreground/85 transition-colors hover:border-gold/50 hover:text-gold';

/**
 * A clip cut from a live stream, on its own page (/clip/<code>): a clean player for anyone it
 * reaches. The viewer who cut it sees it credited to them (watch, share, download, never edit); the
 * streamer and their mods also rename it and open it in the studio; the streamer deletes it. The
 * server checks every one of those again (/api/clips/code/:code).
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
  };
  startS: number;
}) {
  const [title, setTitle] = useState(clip.title);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(clip.title);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [sure, setSure] = useState(false);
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
    if (!sure) {
      setSure(true);
      return;
    }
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
  const made = new Date(clip.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-4" data-testid="clip-watch">
      <ViewCounter ticket={clip.viewTicket ?? null} />
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <ClanLink href="/replays" className="inline-flex h-8 items-center gap-1.5 rounded px-1.5 text-xs text-text-muted hover:text-foreground">
          <Icon name="back" size={15} />
          Replays
        </ClanLink>
        {editing ? (
          <span className="flex items-center gap-2">
            <Input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} aria-label="Clip title" className="!w-64" />
            <button type="button" onClick={() => void save()} className={BTN}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className={BTN}>
              Cancel
            </button>
          </span>
        ) : (
          <h1 className="text-lg font-semibold" data-testid="clip-title">
            {title}
          </h1>
        )}
        <BetaTag />
        <span className="text-xs text-text-muted">
          {clip.rsn}, {made}
          {clip.views ? `, ${viewsLabel(clip.views).toLowerCase()}` : ''}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={BTN}
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => setCopied(true));
            }}
            data-testid="clip-share"
          >
            <Icon name="share" size={13} />
            {copied ? 'Link copied' : 'Share'}
          </button>
          {/* eslint-disable-next-line clan-scope/clan-prefix -- a file download from a platform API path (lib/clanScopedPaths), never a clan page */}
          <a href={`/api/clips/code/${clip.code}/download`} className={BTN} data-testid="clip-download" title="The clip's scene replay as a file">
            <Icon name="download" size={13} />
            Download
          </a>
          {clip.rights.edit && (
            <>
              <button type="button" className={BTN} onClick={() => setEditing(true)} data-testid="clip-rename">
                Rename
              </button>
              <ClanLink href={`/replay/${clip.id}`} className={`${BTN} border-gold/50 text-gold`} data-testid="clip-edit">
                <Icon name="film" size={13} />
                Edit in the studio
              </ClanLink>
            </>
          )}
          {clip.rights.remove && (
            <button type="button" className={`${BTN} hover:!border-accent-red/50 hover:!text-accent-red`} onClick={() => void remove()}>
              {sure ? 'Delete for everyone?' : 'Delete'}
            </button>
          )}
        </span>
      </div>
      {clip.rights.clipper && (
        <p className="mb-3 rounded-xl border border-card-border bg-card-bg px-4 py-2.5 text-xs text-text-muted" data-testid="clip-credit">
          You clipped this from {clip.rsn}&rsquo;s stream. It is {clip.rsn}&rsquo;s clip: you can watch, share and download it, and {clip.rsn} and their mods can edit it.
        </p>
      )}
      {!clip.rights.clipper && clip.clippedBy && <p className="mb-3 text-xs text-text-muted">Clipped by {clip.clippedBy}</p>}
      {err && <p className="mb-2 text-xs text-accent-red">{err}</p>}
      <Replay3DViewer id={clip.id} src={`/api/clips/code/${clip.code}/replay`} fixture={false} onScene={onScene} />
    </div>
  );
}
