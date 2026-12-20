'use client';

import { useState } from 'react';

import Input from '@/components/Input';
import Switch from '@/components/Switch';
import { PRESET_LABELS } from '@/lib/replay3d/camera';
import { viewsLabel } from '@/lib/contentViewLabels';
import type { AspectId, SegmentCamera } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon } from './icons';
import { toolBtn } from './ui';

export const ASPECT_NAMES: Record<AspectId, string> = {
  source: 'As recorded: the whole game window, its own shape, the player\'s own camera',
  '16:9': 'Wide 16:9',
  '9:16': 'Vertical (Shorts/TikTok): the player\'s own camera, cropped round them and what they fight',
  '1:1': 'Square: the player\'s own camera, cropped round them',
};
/** The shapes' short names on their buttons. */
export const ASPECT_SHORT: Record<AspectId, string> = { source: 'As recorded', '16:9': '16:9', '9:16': 'Vertical', '1:1': '1:1' };
/** A shape as CSS aspect-ratio (as recorded: about 16:9 until the recording is known). */
export const aspectCss = (a: AspectId) => (a === 'source' ? '16 / 9' : a.replace(':', ' / '));

export interface CameraChoice {
  value: SegmentCamera;
  label: string;
  hint: string;
}

export function cameraChoices(hasRecorded: boolean, hasPath = false): CameraChoice[] {
  const list: CameraChoice[] = [
    { value: 'game', label: hasRecorded ? 'Your view' : 'Game camera', hint: hasRecorded ? 'The camera as the player had it in game' : 'Turn it yourself in the viewport' },
    { value: 'follow', label: PRESET_LABELS.follow, hint: 'Behind and above, the fight ahead' },
    { value: 'shoulder', label: PRESET_LABELS.shoulder, hint: 'Close over the shoulder, looking at who they fight' },
    { value: 'boss', label: PRESET_LABELS.boss, hint: 'From the side: them and the boss, both whole' },
    { value: 'wide', label: PRESET_LABELS.wide, hint: 'High on one side: everyone round them' },
    { value: 'topDown', label: PRESET_LABELS.topDown, hint: 'Straight down, north up: where everyone stands' },
    { value: 'orbit', label: PRESET_LABELS.orbit, hint: 'Circles slowly round them' },
    { value: 'low', label: PRESET_LABELS.low, hint: 'Low and close, looking up: dramatic' },
  ];
  if (hasPath) list.push({ value: 'path', label: 'Your camera path', hint: 'The move you recorded with the cinematic camera' });
  return list;
}

// ── Share ───────────────────────────────────────────────────────────────────────────────────────

export interface ShareInfo {
  mine: boolean;
  anyone: boolean;
  clanName: string | null;
  title: string | null;
  rsn: string | null;
  /** Views so far (lib/contentViews); absent where it isn't counted. */
  views?: number;
}

export function SharePanel({ replayId, info, playhead }: { replayId: number; info: ShareInfo | null; playhead: () => number }) {
  const [atMoment, setAtMoment] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, bump] = useState(0);
  // Only drawn once the replay has loaded, in the browser.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const t = atMoment ? Math.round(playhead() / 100) / 10 : 0;
  const url = `${origin}/replay/${replayId}${t > 0 ? `?t=${t}` : ''}`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const who = !info
    ? 'This is the built-in sample: there is nothing to share.'
    : info.anyone
      ? 'Anyone with the link can watch this replay.'
      : info.clanName
        ? `Only people who can see this clip in ${info.clanName} can open the link. Others are told it isn’t there.`
        : info.mine
          ? 'Only you can open this replay: the clip hasn’t been posted to a clan. It shows what your screen showed, other players’ chat and names included, so check it before you share. Export a video to share it anywhere.'
          : 'You can watch this because you can see the clip. The link works the same for others who can.';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The field is selectable: copy by hand.
    }
  };

  const sub = 'text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim';
  return (
    <div className="space-y-3">
      <div className={`flex gap-2 rounded border p-2 text-[11px] leading-relaxed ${info?.anyone ? 'border-gold/40 bg-gold/[0.05]' : 'border-card-border bg-black/20'}`}>
        <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${info?.anyone ? 'bg-gold' : 'bg-text-muted'}`} />
        <p className="text-foreground/85">{who}</p>
      </div>
      {info?.views != null && (
        <p className="text-[11px] text-text-muted" data-testid="replay-views">
          {viewsLabel(info.views)}
        </p>
      )}
      {info && (
        <div className="space-y-2">
          <p className={sub}>Link to this replay</p>
          <div className="flex gap-1.5">
            <Input readOnly value={url} aria-label="Replay link" onFocus={(e) => e.currentTarget.select()} className="h-7 px-2 py-0 font-mono text-[11px]" />
            <button type="button" onClick={copy} className={toolBtn}>
              <Icon name="link" size={12} />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Switch
              checked={atMoment}
              onChange={(v) => {
                setAtMoment(v);
                bump((n) => n + 1);
              }}
              className="text-[11px]"
            >
              Start at {formatClock(playhead())}
            </Switch>
            {canNativeShare && (
              <button type="button" className={`${toolBtn} ml-auto`} onClick={() => void navigator.share({ url, title: info.title ?? 'A replay on Anvil' }).catch(() => {})}>
                <Icon name="share" size={12} />
                Share
              </button>
            )}
          </div>
        </div>
      )}
      {info?.anyone && (
        <div className="space-y-1.5">
          <p className={sub}>What Discord shows</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/og/replay/${replayId}`} alt="The card this link unfurls into" className="w-full rounded border border-card-border" loading="lazy" />
        </div>
      )}
      <p className="text-[11px] leading-snug text-text-dim">To post the video anywhere, export it and share the file. On a phone it opens your share sheet.</p>
    </div>
  );
}
