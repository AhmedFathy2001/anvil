'use client';

import { useEffect, useState } from 'react';

import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import { publicReplayNote } from '@/lib/liveReplayRules';
import type { LiveVisibility } from '@/lib/liveStreamRules';

/** How often the switch asks whether saving stopped early (a length cap, storage) while the stream runs. */
const STOP_POLL_MS = 30_000;

/**
 * The streamer's "Keep a replay" switch in the host bar (POST /api/live/:key/host {publicReplay}). On saves the
 * stream itself as a replay as it runs (lib/liveKeep), shared with the stream's own audience once it ends,
 * through the recording's gate and chat filters; off stops saving and keeps what was saved private to them.
 * When saving stops early (the length cap, storage) the reason shows here.
 */
export default function PublicReplaySwitch({
  streamKey,
  initial,
  visibility,
  live,
  initialStop,
}: {
  streamKey: string;
  initial: boolean;
  visibility: LiveVisibility;
  live: boolean;
  initialStop: string | null;
}) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [stop, setStop] = useState<string | null>(initialStop);
  const [offNote, setOffNote] = useState(false);

  useEffect(() => {
    if (!on || !live) return;
    const id = window.setInterval(() => {
      void clanFetch(`/api/live/${streamKey}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((x: { keep?: { stop: string | null } } | null) => x?.keep && setStop(x.keep.stop))
        .catch(() => undefined);
    }, STOP_POLL_MS);
    return () => window.clearInterval(id);
  }, [on, live, streamKey]);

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
    setOffNote(!j.publicReplay && live);
    if (j.publicReplay) setStop(null);
  };
  const note = publicReplayNote(visibility);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="live-public-replay" title={note}>
      <Switch checked={on} onChange={(v) => void flip(v)} disabled={busy}>
        Keep a replay
      </Switch>
      {err ? (
        <span className="text-[11px] text-accent-red">{err}</span>
      ) : stop && on ? (
        <span className="text-[11px] text-accent-red" data-testid="live-keep-stop">
          {stop}
        </span>
      ) : on && live ? (
        <span className="text-[11px] text-text-muted">{note}</span>
      ) : offNote ? (
        <span className="text-[11px] text-text-muted">Not saving. What was saved stays private in your recordings.</span>
      ) : null}
    </span>
  );
}
