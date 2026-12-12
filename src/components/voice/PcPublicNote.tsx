'use client';

import { useEffect, useState } from 'react';

import Switch from '@/components/Switch';

interface VoiceState {
  live: { key: string; visibility: string } | null;
  prefs: { pcOn: boolean; mutePcPublic: boolean };
}

/**
 * The streamer's own watch page, a public stream with PC audio on: whether public viewers hear the PC
 * audio ("Keep PC audio off public streams", on by default), with the switch right there. Viewers who
 * aren't the streamer see nothing. Listeners already in pick the change up when their voice socket
 * reconnects (a minute or so).
 */
export default function PcPublicNote({ streamKey }: { streamKey: string }) {
  const [state, setState] = useState<VoiceState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    void fetch('/api/voice/state', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<VoiceState>) : null))
      .then((s) => !gone && setState(s))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [streamKey]);
  if (!state?.live || state.live.key !== streamKey || state.live.visibility !== 'public' || !state.prefs.pcOn) return null;
  const off = state.prefs.mutePcPublic;
  const flip = async (hear: boolean) => {
    setBusy(true);
    const res = await fetch('/api/voice/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mutePcPublic: !hear }),
    }).catch(() => null);
    if (res?.ok) {
      const { prefs } = (await res.json()) as { prefs: VoiceState['prefs'] };
      setState((s) => (s ? { ...s, prefs } : s));
    }
    setBusy(false);
  };
  return (
    <div className="hidden items-center gap-2 text-xs text-text-muted lg:flex" data-testid="pc-public-note">
      <span>{off ? 'PC audio is off for public viewers' : 'Public viewers hear your PC audio'}</span>
      <Switch checked={!off} onChange={(v) => void flip(v)} disabled={busy}>
        <span className="sr-only">Public viewers hear PC audio</span>
      </Switch>
    </div>
  );
}
