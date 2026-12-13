'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import Switch from '@/components/Switch';
import { delayLabel } from '@/lib/liveStreamRules';
import { canGoLive, canRecord, LiveSender, openMic, openPcAudio, openPcInput, PageClock, SegmentUploader, sharedLiveTab, VoiceSource } from '@/lib/voice/capture';
import { detectPlatform, inputGone, inputOptions, parseSavedPcSource, pcModes, PC_SOURCE_KEY, pickInput, pickMode, type AudioInputInfo, type PcMode, type SavedPcSource, type VoicePlatform } from '@/lib/voice/pcSource';
import type { VoicePrefs, VoiceTarget } from '@/lib/voice/voiceStore';
import type { VoiceTrackKind } from '@/lib/voice/voiceRules';

import BetaTag from '@/components/BetaTag';
import PcSourcePicker from './PcSourcePicker';

type State = VoiceTarget & { prefs: VoicePrefs; push: boolean; storage: boolean };

const PC_WARNING = 'Everyone you can hear, including people in your Discord call, will be recorded and streamed.';

/**
 * The voice page (/live/voice): the streamer keeps it open beside the game. Their mic is on from the
 * moment it opens; PC audio is theirs to switch on (a warning the first time, on any device, then a
 * plain switch that remembers). Each is its own track: sent live with their stream (behind its delay)
 * and kept with the session the plugin records. Every few seconds it asks what is running now.
 */
export default function VoicePage() {
  const { confirm } = useDialog();
  const [state, setState] = useState<State | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [pcOn, setPcOn] = useState(false);
  const [muted, setMuted] = useState<Record<VoiceTrackKind, boolean>>({ mic: false, pc: false });
  const [micErr, setMicErr] = useState<string | null>(null);
  const [pcErr, setPcErr] = useState<string | null>(null);
  const [ctxHeld, setCtxHeld] = useState(false);
  // Where PC audio comes from (lib/voice/pcSource): read after mount (the server can't know the browser).
  const [platform, setPlatform] = useState<VoicePlatform | null>(null);
  const [hasDisplayMedia, setHasDisplayMedia] = useState(true);
  const [devices, setDevices] = useState<AudioInputInfo[]>([]);
  const [saved, setSaved] = useState<SavedPcSource | null>(null);
  const [pcMode, setPcMode] = useState<PcMode>('device');
  const [pcDevice, setPcDevice] = useState<string | null>(null);
  const [pcWarn, setPcWarn] = useState<string | null>(null);
  // The PC source in use: its way in and, for an input, which one (for the device-gone check).
  const pcInUse = useRef<{ mode: PcMode; deviceId: string | null; label: string | null } | null>(null);
  // What the render shows of the rig (read from it whenever it changes; the rig itself stays in a ref).
  const [view, setView] = useState<{ sender: LiveSender['status'] | null; up: { pending: number; sent: number; failed: number } | null; sources: VoiceTrackKind[] }>({ sender: null, up: null, sources: [] });

  const rig = useRef<{ ctx: AudioContext | null; clock: PageClock | null; sender: LiveSender | null; uploader: SegmentUploader | null; sources: Partial<Record<VoiceTrackKind, VoiceSource>>; session: number | null }>({
    ctx: null,
    clock: null,
    sender: null,
    uploader: null,
    sources: {},
    session: null,
  });
  const rerender = useCallback(() => {
    const r = rig.current;
    setView({ sender: r.sender?.status ?? null, up: r.uploader ? { pending: r.uploader.pending, sent: r.uploader.sent, failed: r.uploader.failed } : null, sources: (Object.keys(r.sources) as VoiceTrackKind[]).filter((k) => r.sources[k]) });
  }, []);

  // The rig: one audio context, the clock, the live socket and the uploader, for the page's life.
  useEffect(() => {
    const r = rig.current;
    r.ctx = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
    r.clock = new PageClock();
    r.sender = new LiveSender(() => {
      const on = r.sender?.status === 'on';
      for (const s of Object.values(r.sources)) if (s) s.live = on;
      rerender();
    });
    r.uploader = new SegmentUploader(rerender);
    const held = () => setCtxHeld(r.ctx?.state === 'suspended');
    r.ctx.addEventListener('statechange', held);
    void r.ctx.resume().catch(() => undefined).finally(held);
    const wake = () => void r.ctx?.resume().catch(() => undefined);
    window.addEventListener('pointerdown', wake, true);
    const leave = (e: BeforeUnloadEvent) => {
      if ((r.uploader?.pending ?? 0) > 0 || Object.values(r.sources).some(Boolean)) e.preventDefault();
    };
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('beforeunload', leave);
      for (const s of Object.values(r.sources)) s?.stop();
      r.sources = {};
      r.sender?.stop();
      r.clock?.stop();
      void r.ctx?.close();
    };
  }, [rerender]);

  // What is running now, every few seconds.
  useEffect(() => {
    let gone = false;
    const ask = async () => {
      try {
        const res = await fetch('/api/voice/state', { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status === 401 ? 'Sign in again.' : 'The site did not answer.');
        const s = (await res.json()) as State;
        if (gone) return;
        setState(s);
        setErr(null);
      } catch (e) {
        if (!gone) setErr((e as Error).message);
      }
    };
    void ask();
    const t = setInterval(ask, 5_000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, []);

  const tracksChanged = useCallback(() => {
    const r = rig.current;
    r.sender?.setTracks((['mic', 'pc'] as const).filter((k) => r.sources[k]));
    rerender();
  }, [rerender]);

  const addSource = useCallback(
    async (kind: VoiceTrackKind, stream: MediaStream) => {
      const r = rig.current;
      if (!r.ctx || !r.clock) return;
      r.sources[kind]?.stop();
      const src = new VoiceSource({
        kind,
        stream,
        ctx: r.ctx,
        clock: r.clock,
        onSegment: (seg) => {
          if (seg.session != null) r.uploader?.add(seg, seg.session);
        },
        onFrame: (k, f) => r.sender?.frame(k, f),
        onMuteRange: (k, from, to) => {
          if (r.session != null) void r.uploader?.mute(r.session, k, from, to);
        },
        onEnded: () => {
          // The share was stopped from the browser's own bar.
          if (r.sources[kind] === src) {
            src.stop();
            delete r.sources[kind];
            if (kind === 'pc') {
              setPcOn(false);
              const used = pcInUse.current;
              pcInUse.current = null;
              if (used?.mode === 'device') setPcWarn(`${used.label ?? 'The PC sound input'} stopped (unplugged or turned off). PC audio is off; your mic keeps going.`);
            } else setMicOn(false);
            tracksChanged();
          }
        },
      });
      await src.start();
      src.live = r.sender?.status === 'on';
      r.sources[kind] = src;
      src.setRecording(r.session != null, r.session);
      // Its track is made now, while the session records (a session that has stopped takes no new ones).
      if (r.session != null) void r.uploader?.trackFor(r.session, kind);
      tracksChanged();
    },
    [tracksChanged],
  );

  const removeSource = useCallback(
    (kind: VoiceTrackKind) => {
      const r = rig.current;
      r.sources[kind]?.stop();
      delete r.sources[kind];
      setMuted((m) => ({ ...m, [kind]: false }));
      tracksChanged();
    },
    [tracksChanged],
  );

  // The audio inputs, read now, once the mic is allowed, and whenever one comes or goes. An input in
  // use for PC audio that is gone turns PC audio off with a warning; the mic keeps going.
  const refreshDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
    const list = all.filter((d) => d.kind === 'audioinput').map((d) => ({ deviceId: d.deviceId, label: d.label, groupId: d.groupId }));
    setDevices(list);
    const used = pcInUse.current;
    if (used?.mode === 'device' && used.deviceId && list.length && inputGone(list, used.deviceId)) {
      pcInUse.current = null;
      removeSource('pc');
      setPcOn(false);
      setPcWarn(`${used.label ?? 'The PC sound input'} went away. PC audio is off; your mic keeps going. Pick another input and turn it on again.`);
    }
  }, [removeSource]);

  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string; brands?: { brand: string }[] } };
    // Read once on mount: the browser is only known here, never on the server. The way in starts on
    // what this browser used last, if it is still offered.
    const plat = detectPlatform({ userAgent: nav.userAgent, uaPlatform: nav.userAgentData?.platform, brands: nav.userAgentData?.brands });
    const dm = typeof nav.mediaDevices?.getDisplayMedia === 'function';
    let s: SavedPcSource | null = null;
    try {
      s = parseSavedPcSource(JSON.parse(localStorage.getItem(PC_SOURCE_KEY) ?? 'null'));
    } catch {
      s = null;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(plat);
    setHasDisplayMedia(dm);
    setSaved(s);
    setPcMode(pickMode(pcModes(plat, dm), s?.mode));
    void refreshDevices();
    const onChange = () => void refreshDevices();
    nav.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => nav.mediaDevices?.removeEventListener?.('devicechange', onChange);
  }, [refreshDevices]);

  const modes = platform ? pcModes(platform, hasDisplayMedia) : [];
  const inputs = inputOptions(devices);
  // The input starts on what this browser used last (or the first system-sound one), and follows the list.
  const inputKey = inputs.map((o) => `${o.value}:${o.label}`).join('|');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPcDevice((cur) => (cur && inputs.some((o) => o.value === cur) ? cur : pickInput(inputs, saved)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputKey, saved]);

  const remember = (mode: PcMode, deviceId: string | null) => {
    const label = inputs.find((o) => o.value === deviceId)?.label ?? null;
    const next: SavedPcSource = { mode, deviceId, label };
    try {
      localStorage.setItem(PC_SOURCE_KEY, JSON.stringify(next));
    } catch {
      // Private mode: just not remembered.
    }
  };

  // The mic, on from the start (and whenever its switch is turned back on).
  useEffect(() => {
    if (!micOn) {
      // Turned off: let the mic go (its state is the page's own, set once here).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      removeSource('mic');
      return;
    }
    let gone = false;
    openMic()
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        setMicErr(null);
        void addSource('mic', s);
        // Inputs only have names once the mic is allowed.
        void refreshDevices();
      })
      .catch((e: Error) => {
        if (gone) return;
        setMicErr(e.name === 'NotAllowedError' ? 'The browser was not allowed to use your mic. Allow it in the address bar and turn the mic on again.' : 'No mic was found.');
        setMicOn(false);
      });
    return () => {
      gone = true;
    };
  }, [micOn, addSource, removeSource, refreshDevices]);

  // Recording follows the session the plugin records: a new session gets new tracks.
  const sessionId = state?.storage ? (state.session?.id ?? null) : null;
  useEffect(() => {
    const r = rig.current;
    if (r.session === sessionId) return;
    for (const s of Object.values(r.sources)) s?.setRecording(false);
    r.session = sessionId;
    if (sessionId != null)
      for (const [k, s] of Object.entries(r.sources) as [VoiceTrackKind, VoiceSource | undefined][]) {
        if (!s) continue;
        s.setRecording(true, sessionId);
        void r.uploader?.trackFor(sessionId, k);
      }
    rerender();
  }, [sessionId, rerender]);

  // Meters.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      for (const k of ['mic', 'pc'] as const) {
        const el = document.querySelector<HTMLDivElement>(`[data-voice-meter="${k}"]`);
        const s = rig.current.sources[k];
        if (el) el.style.width = `${Math.round((s && !s.muted ? s.level() : 0) * 100)}%`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const savePrefs = async (patch: Partial<Pick<VoicePrefs, 'pcOn' | 'mutePcPublic'>> & { pcAck?: boolean }) => {
    const res = await fetch('/api/voice/prefs', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => null);
    if (res?.ok) {
      const { prefs } = (await res.json()) as { prefs: VoicePrefs };
      setState((s) => (s ? { ...s, prefs } : s));
    }
  };

  /** Opens PC audio the chosen way; null (with the reason shown) when it didn't work. */
  const openPc = async (mode: PcMode, deviceId: string | null): Promise<MediaStream | null> => {
    setPcErr(null);
    setPcWarn(null);
    if (mode === 'device') {
      if (!deviceId) {
        setPcErr('Choose an input first.');
        return null;
      }
      try {
        const s = await openPcInput(deviceId);
        pcInUse.current = { mode, deviceId, label: inputs.find((o) => o.value === deviceId)?.label ?? null };
        return s;
      } catch (e) {
        const n = (e as Error).name;
        setPcErr(n === 'NotAllowedError' ? 'The browser was not allowed to use that input. Allow the mic in the address bar and try again.' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'That input is gone. Choose another.' : 'That input could not be opened.');
        void refreshDevices();
        return null;
      }
    }
    let s: MediaStream | null = null;
    try {
      s = await openPcAudio(mode);
    } catch (e) {
      setPcErr((e as Error).name === 'NotAllowedError' ? 'Sharing was cancelled.' : 'This browser could not share its sound.');
      return null;
    }
    if (!s) {
      setPcErr(mode === 'screen' ? 'No sound was shared. Share your entire screen and keep "Share system audio" ticked.' : 'No sound was shared. Pick a tab and keep "Share tab audio" ticked.');
      return null;
    }
    if (sharedLiveTab(s)) {
      // The tab playing a stream: its sound is the stream itself, so viewers would hear it echo.
      for (const t of s.getTracks()) t.stop();
      setPcErr('That tab plays your stream, so viewers would hear everything twice. Share the game window, another tab, or your system audio instead.');
      return null;
    }
    pcInUse.current = { mode, deviceId: null, label: null };
    return s;
  };

  /** A new way in or input: remembered, and if PC audio is on through an input, switched at once. */
  const choosePc = async (mode: PcMode, deviceId: string | null) => {
    setPcMode(mode);
    setPcDevice(deviceId);
    remember(mode, deviceId);
    setPcWarn(null);
    if (!pcOn) return;
    const used = pcInUse.current;
    if (used && used.mode === mode && used.deviceId === deviceId) return;
    if (mode !== 'device' || !deviceId) {
      // The share picker needs a press of its own: stop, and let them turn it on again.
      pcInUse.current = null;
      removeSource('pc');
      setPcOn(false);
      return;
    }
    const s = await openPc(mode, deviceId);
    if (s) await addSource('pc', s);
  };

  const turnPc = async (on: boolean) => {
    setPcErr(null);
    if (!on) {
      pcInUse.current = null;
      removeSource('pc');
      setPcOn(false);
      void savePrefs({ pcOn: false });
      return;
    }
    if (!state?.prefs.pcAck) {
      const ok = await confirm({
        title: 'Turn on PC audio?',
        body: PC_WARNING,
        details: <p className="text-sm text-text-muted">You are asked once. After this, PC audio is a switch on this page that remembers how you left it.</p>,
        confirmLabel: 'Turn it on',
        tone: 'gold',
      });
      if (!ok) return;
    }
    const s = await openPc(pcMode, pcDevice);
    if (!s) return;
    await addSource('pc', s);
    setPcOn(true);
    remember(pcMode, pcMode === 'device' ? pcDevice : null);
    void savePrefs(state?.prefs.pcAck ? { pcOn: true } : { pcAck: true, pcOn: true });
  };

  const toggleMute = (kind: VoiceTrackKind) => {
    const r = rig.current;
    const s = r.sources[kind];
    if (!s) return;
    const on = !s.muted;
    s.setMuted(on);
    r.sender?.mute(kind, on);
    setMuted((m) => ({ ...m, [kind]: on }));
  };

  const up = view.up;
  const liveOk = canGoLive();
  const recOk = canRecord();

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8" data-testid="voice-page">
      <div className="mb-2 flex items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
          <span className="h-7 w-1 rounded-full bg-gold" />
          Voice
        </h1>
        <BetaTag />
      </div>
      <p className="mb-6 max-w-[62ch] text-sm text-text-muted">
        Keep this page open while you play. Your mic goes out with your live stream, behind the same delay, and is kept with the session your plugin records. Close the page to
        stop.
      </p>

      {ctxHeld && liveOk && (
        <button type="button" onClick={() => void rig.current.ctx?.resume()} className="mb-4 w-full rounded-lg border border-gold/50 bg-gold/10 px-3 py-2 text-sm font-semibold text-gold">
          Click here to start sending your voice
        </button>
      )}

      <section className="mb-4 grid gap-2 rounded-xl border border-card-border bg-card-bg p-4 text-sm" data-testid="voice-status">
        <p>
          <span className="font-semibold">Live: </span>
          {!state?.push ? (
            <span className="text-text-muted">Live voice isn&rsquo;t available on this site.</span>
          ) : !liveOk ? (
            <span className="text-text-muted">This browser can&rsquo;t send live voice. Chrome, Edge or a recent Firefox can.</span>
          ) : view.sender === 'blocked' ? (
            <span className="text-accent-red">Your live voice has been turned off by Anvil staff.</span>
          ) : state?.live ? (
            <span data-testid="voice-live-on">
              {view.sender === 'on' ? 'your voice goes out with your stream' : 'connecting'}, {delayLabel(Math.round(state.live.delayMs / 1000)).toLowerCase()}.
            </span>
          ) : (
            <span className="text-text-muted">you aren&rsquo;t live. Press Go live in the plugin and your voice joins.</span>
          )}
        </p>
        <p>
          <span className="font-semibold">Recording: </span>
          {!state?.storage ? (
            <span className="text-text-muted">voice isn&rsquo;t kept on this site.</span>
          ) : !recOk ? (
            <span className="text-text-muted">this browser can&rsquo;t record Opus audio.</span>
          ) : state?.session ? (
            <span data-testid="voice-recording-on">
              kept with your{' '}
              <ClanLink href={`/replay/session/${state.session.id}`} className="text-gold hover:underline">
                recorded session
              </ClanLink>
              , saved every two minutes.
            </span>
          ) : (
            <span className="text-text-muted">nothing is recording. Turn on Record session in the plugin and your voice is kept with it.</span>
          )}
        </p>
        {up && (up.pending > 0 || up.sent > 0 || up.failed > 0) && (
          <p className="text-xs text-text-dim" data-testid="voice-uploads">
            {up.sent} saved{up.pending ? `, ${up.pending} saving` : ''}
            {up.failed ? `, ${up.failed} could not be saved` : ''}.
          </p>
        )}
        {err && <p className="text-accent-red">{err}</p>}
      </section>

      <div className="grid gap-4">
        <TrackCard kind="mic" title="Mic" on={micOn} onOn={setMicOn} live={view.sources.includes('mic')} muted={muted.mic} onMute={() => toggleMute('mic')} error={micErr}>
          <p>Echo cancelling, noise suppression and level control are on. Mute silences it for viewers and in the recording.</p>
        </TrackCard>
        <TrackCard kind="pc" title="PC audio" on={pcOn} onOn={(v) => void turnPc(v)} live={view.sources.includes('pc')} muted={muted.pc} onMute={() => toggleMute('pc')} error={pcErr}>
            <p>Music, your Discord call, whatever your computer plays. Off unless you turn it on. Echo cancelling and noise suppression stay off on this track, so they can&rsquo;t eat the sound it&rsquo;s for.</p>
            {!pcOn && state?.prefs.pcOn && <p className="mt-2 text-xs text-gold">PC audio was on last time. Turn it on to use it again{pcMode === 'device' ? '' : ' (the browser asks each time)'}.</p>}
            {platform && (
              <PcSourcePicker
                platform={platform}
                modes={modes}
                mode={pcMode}
                onMode={(m) => void choosePc(m, pcDevice)}
                inputs={inputs}
                deviceId={pcDevice}
                onDevice={(id) => void choosePc('device', id)}
                warning={pcWarn}
              />
            )}
            {state?.prefs.pcAck && (
              <div className="mt-3">
                <Switch checked={state.prefs.mutePcPublic} onChange={(v) => void savePrefs({ mutePcPublic: v })}>
                  Keep PC audio off public streams and replays others watch
                </Switch>
              </div>
            )}
        </TrackCard>
      </div>
    </main>
  );
}

/** One track's card on the voice page: its switch, mute, level meter and notes. */
function TrackCard({ kind, title, on, onOn, live, muted, onMute, error, children }: { kind: VoiceTrackKind; title: string; on: boolean; onOn: (v: boolean) => void; live: boolean; muted: boolean; onMute: () => void; error: string | null; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-4" data-testid={`voice-${kind}`}>
      <div className="flex items-center gap-3">
        <Switch checked={on} onChange={onOn}>
          <span className="font-semibold">{title}</span>
        </Switch>
        {live && (
          <button
            type="button"
            onClick={onMute}
            aria-pressed={muted}
            data-testid={`voice-${kind}-mute`}
            className={`ml-auto rounded border px-2.5 py-1 text-xs font-semibold ${muted ? 'border-accent-red/60 bg-accent-red/15 text-accent-red' : 'border-card-border text-text-muted hover:border-gold/50 hover:text-gold'}`}
          >
            {muted ? 'Muted' : 'Mute'}
          </button>
        )}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div data-voice-meter={kind} className="h-full rounded-full bg-gold transition-[width] duration-75" style={{ width: 0 }} />
      </div>
      <div className="mt-3 text-sm text-text-muted">{children}</div>
      {error && <p className="mt-2 text-sm text-accent-red">{error}</p>}
    </section>
  );
}
