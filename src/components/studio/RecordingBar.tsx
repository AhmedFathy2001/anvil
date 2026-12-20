'use client';

import { overlayNoteLine } from '@/lib/replay3d/overlays/overlayMap';
import { viewsLabel } from '@/lib/contentViewLabels';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { RECORDING_VISIBILITIES, RECORDING_VISIBILITY_LABELS, type RecordingRights, type RecordingVisibility } from '@/lib/recordingRules';
import type { SequenceDraft } from '@/lib/studio/sequence';

import { Icon } from './icons';
import { selectSm, toolBtn } from './ui';
import { useSequenceDraft } from './useSequenceDraft';

/** What the recording page knows about who is looking (lib/recordingAccess), for its header. */
export interface RecordingView {
  rights: RecordingRights;
  visibility: RecordingVisibility;
  clanId: number | null;
  /** Its address to share (with the link code for a link share; the owner's view only). */
  path: string | null;
  /** ?k=<code> when it was opened by its link, for the page's own reads; else ''. */
  query: string;
  /** Who recorded it (the viewer's byline line). */
  ownerName: string;
  /** Versions saved on top of it (owner and mods only). */
  versions: { id: number; title: string; byline: string; when: string; firstReplayId: number | null; draft: SequenceDraft; mine: boolean }[];
  /** Clans the owner may share it to. */
  clans: { id: number; name: string }[];
  /** The owner only: plugins on their screen the site doesn't redraw yet (lib/overlayGaps). */
  notDrawn?: string[];
  /** Views so far (lib/contentViews), shown once it has any. */
  views?: number;
}

/**
 * The recording page's header controls: Watch and Edit (owner and their mods), the Versions menu
 * (the original, locked, with its download for the owner; every version saved on top, opened in the
 * studio) and Share (who else may watch, owner only).
 */
export default function RecordingBar({ sessionId, rec, mode, onMode }: { sessionId: number; rec: RecordingView; mode: 'watch' | 'edit'; onMode: (m: 'watch' | 'edit') => void }) {
  const router = useRouter();
  const [, setDraft] = useSequenceDraft();
  const [open, setOpen] = useState<'versions' | 'share' | null>(null);
  const [versions, setVersions] = useState(rec.versions);
  const [vis, setVis] = useState(rec.visibility);
  const [clanId, setClanId] = useState<number | null>(rec.clanId ?? rec.clans[0]?.id ?? null);
  const [path, setPath] = useState(rec.path);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const openVersion = (v: RecordingView['versions'][number]) => {
    if (v.firstReplayId == null) return;
    setDraft({ ...v.draft, savedId: v.id, sessionId });
    router.push(`/replay/${v.firstReplayId}`);
  };

  const removeVersion = async (id: number) => {
    const r = await clanFetch(`/api/replays/sessions/${sessionId}/versions/${id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) setVersions((l) => l.filter((x) => x.id !== id));
    else setMsg('Couldn’t delete that version.');
  };

  const share = async (v: RecordingVisibility, clan = clanId) => {
    setMsg(null);
    const r = await clanFetch(`/api/replays/sessions/${sessionId}/visibility`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: v, clanId: v === 'clan' ? clan : undefined }),
    }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { visibility?: RecordingVisibility; path?: string; error?: string } | null;
    if (!r?.ok || !j?.visibility) {
      setMsg(j?.error ?? 'Couldn’t change that. Try again.');
      return;
    }
    setVis(j.visibility);
    setPath(j.path ?? null);
  };

  const copy = async () => {
    if (!path) return;
    await navigator.clipboard?.writeText(`${location.origin}${path}`).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div ref={box} className="ml-auto flex items-center gap-2" data-testid="recording-bar">
      {!!rec.views && (
        <span className="text-xs text-text-muted" data-testid="recording-views">
          {viewsLabel(rec.views)}
        </span>
      )}
      {rec.rights.edit && (
        <div role="group" aria-label="Watch or edit" className="inline-flex overflow-hidden rounded border border-card-border">
          {(['watch', 'edit'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => onMode(m)} className={`h-7 px-3 text-xs ${mode === m ? 'bg-gold/15 font-semibold text-gold' : 'text-text-muted hover:text-foreground'}`} data-testid={`recording-${m}`}>
              {m === 'watch' ? 'Watch' : 'Edit'}
            </button>
          ))}
        </div>
      )}
      {rec.rights.edit && (
        <div className="relative">
          <button type="button" className={toolBtn} aria-expanded={open === 'versions'} onClick={() => setOpen(open === 'versions' ? null : 'versions')} data-testid="recording-versions">
            <Icon name="stack" size={12} />
            Versions
            <Icon name="chevronDown" size={10} />
          </button>
          {open === 'versions' && (
            <div role="menu" className="absolute right-0 top-9 z-50 w-80 rounded-xl border border-card-border bg-card-bg p-2 shadow-lg" data-testid="recording-versions-menu">
              <div className="flex items-center gap-2 rounded-lg border border-gold/30 bg-gold/5 px-2.5 py-2">
                <Icon name="film" size={13} className="shrink-0 text-gold" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold">Original recording</p>
                  <p className="text-[11px] text-text-dim">Locked. Edits never change it.</p>
                </div>
                {rec.rights.owner && (
                  // eslint-disable-next-line clan-scope/clan-prefix -- a file download from a platform API path, never a clan page
                  <a href={`/api/replays/sessions/${sessionId}/download`} className="inline-flex h-7 items-center gap-1 rounded border border-card-border px-2 text-[11px] hover:border-gold/50 hover:text-gold" data-testid="recording-download">
                    <Icon name="download" size={11} />
                    Download
                  </a>
                )}
              </div>
              <p className="px-1 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-dim">Saved versions</p>
              {versions.length === 0 && <p className="px-1 pb-1 text-[11px] text-text-dim">None yet. Cut clips in Edit, open them in the studio and save a version there.</p>}
              <ul>
                {versions.map((v) => (
                  <li key={v.id} className="group flex items-center gap-1 rounded px-1 hover:bg-white/[0.04]">
                    <button type="button" role="menuitem" disabled={v.firstReplayId == null} onClick={() => openVersion(v)} className="min-w-0 flex-1 py-1.5 text-left">
                      <span className="block truncate text-xs">{v.title}</span>
                      <span className="block truncate text-[11px] text-text-dim">
                        {v.byline}, {v.when}
                      </span>
                    </button>
                    {v.mine && (
                      <button type="button" aria-label={`Delete ${v.title}`} onClick={() => void removeVersion(v.id)} className="rounded p-1 text-text-dim opacity-0 hover:text-accent-red group-hover:opacity-100 focus-visible:opacity-100">
                        <Icon name="cross" size={10} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-1 border-t border-card-border px-1 pt-2 text-[11px] text-text-dim">Revert to original is always here: this page plays the recording as it was.</p>
              {msg && <p className="px-1 pt-1 text-[11px] text-accent-red">{msg}</p>}
            </div>
          )}
        </div>
      )}
      {rec.rights.owner && rec.notDrawn && rec.notDrawn.length > 0 && (
        <span className="text-[11px] text-text-muted/70" title={rec.notDrawn.join(', ')} data-testid="recording-not-drawn">
          {overlayNoteLine(rec.notDrawn)}
        </span>
      )}
      {rec.rights.owner && (
        <div className="relative">
          <button type="button" className={toolBtn} aria-expanded={open === 'share'} onClick={() => setOpen(open === 'share' ? null : 'share')} data-testid="recording-share">
            <Icon name="share" size={12} />
            Share
          </button>
          {open === 'share' && (
            <div className="absolute right-0 top-9 z-50 w-80 rounded-xl border border-card-border bg-card-bg p-3 shadow-lg" data-testid="recording-share-menu">
              <div className="mb-2 flex items-center gap-2">
                <span aria-hidden className="h-5 w-1 bg-gold" />
                <p className="text-sm font-semibold">Who may watch it</p>
              </div>
              <div role="radiogroup" aria-label="Who may watch it" className="flex flex-col gap-1">
                {RECORDING_VISIBILITIES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={vis === v}
                    disabled={v === 'clan' && rec.clans.length === 0}
                    onClick={() => void share(v)}
                    className={`flex items-center gap-2 rounded border px-2 py-1.5 text-left text-xs disabled:opacity-40 ${vis === v ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border hover:border-gold/40'}`}
                  >
                    <span aria-hidden className={`h-2.5 w-2.5 rounded-full border ${vis === v ? 'border-gold bg-gold' : 'border-text-dim'}`} />
                    {RECORDING_VISIBILITY_LABELS[v]}
                  </button>
                ))}
              </div>
              {vis === 'clan' && rec.clans.length > 1 && (
                <Select
                  ariaLabel="Clan"
                  value={String(clanId ?? '')}
                  onChange={(v) => {
                    setClanId(Number(v));
                    void share('clan', Number(v));
                  }}
                  options={rec.clans.map((c) => ({ value: String(c.id), label: c.name }))}
                  searchable={false}
                  className={`${selectSm} mt-2 w-full`}
                />
              )}
              <p className="mt-2 text-[11px] text-text-dim">Your mods can always watch and edit it. Only you can download the original. It is kept 90 days; clips cut from it stay after that.</p>
              {vis !== 'private' && path && (
                <button type="button" onClick={() => void copy()} className={`${toolBtn} mt-2 w-full justify-center`} data-testid="recording-copy">
                  <Icon name={copied ? 'check' : 'link'} size={12} />
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              )}
              {msg && <p className="pt-1 text-[11px] text-accent-red">{msg}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
