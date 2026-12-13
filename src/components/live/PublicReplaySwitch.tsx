'use client';

import { useState } from 'react';

import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import { publicReplayNote } from '@/lib/liveReplayRules';
import type { LiveVisibility } from '@/lib/liveStreamRules';

/**
 * The streamer's "Keep a replay" switch in the host bar (POST /api/live/:key/host {publicReplay}): on
 * shares their recording of the stream with the stream's own audience once it ends (lib/liveReplay),
 * through the recording's gate and chat filters; off takes that share back.
 */
export default function PublicReplaySwitch({ streamKey, initial, visibility }: { streamKey: string; initial: boolean; visibility: LiveVisibility }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const flip = async (next: boolean) => {
    setBusy(true);
    setErr(null);
    const r = await clanFetch(`/api/live/${streamKey}/host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publicReplay: next }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { publicReplay?: boolean; error?: string } | null) : null;
    setBusy(false);
    if (!r?.ok || typeof j?.publicReplay !== 'boolean') {
      setErr(j?.error ?? 'Could not reach Anvil.');
      return;
    }
    setOn(j.publicReplay);
  };
  return (
    <span className="flex items-center gap-2" data-testid="live-public-replay" title={publicReplayNote(visibility)}>
      <Switch checked={on} onChange={(v) => void flip(v)} disabled={busy}>
        Keep a replay
      </Switch>
      {err && <span className="text-[11px] text-accent-red">{err}</span>}
    </span>
  );
}
