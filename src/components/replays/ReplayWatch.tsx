'use client';

import { useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Replay3DViewer from '@/components/Replay3DViewer';
import { Icon } from '@/components/studio/icons';

const BTN = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-foreground/85 transition-colors hover:border-gold/50 hover:text-gold';

/**
 * A scene replay for someone who may watch it but not edit it: the player with its own controls and
 * clip maker, a share link, and nothing else. The studio (an editor) is only for its owner and their
 * mods (lib/replayStudio replayShareInfo `edit`); everyone else lands here, signed in or not.
 */
export default function ReplayWatch({ id, title, rsn }: { id: number; title: string | null; rsn: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-4" data-testid="replay-watch">
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <ClanLink href="/replays" className="inline-flex h-8 items-center gap-1.5 rounded px-1.5 text-xs text-text-muted hover:text-foreground">
          <Icon name="back" size={15} />
          Replays
        </ClanLink>
        <h1 className="text-lg font-semibold">{title ?? 'Replay'}</h1>
        <BetaTag />
        {rsn && <span className="text-xs text-text-muted">{rsn}</span>}
        <span className="ml-auto">
          <button
            type="button"
            className={BTN}
            onClick={() => {
              void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true));
            }}
          >
            <Icon name="share" size={13} />
            {copied ? 'Link copied' : 'Share'}
          </button>
        </span>
      </div>
      <Replay3DViewer id={id} fixture={false} />
    </div>
  );
}
