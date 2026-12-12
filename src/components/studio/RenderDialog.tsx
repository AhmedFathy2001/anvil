'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { useModalA11y } from '@/hooks/useModalA11y';
import type { EncodedClip } from '@/lib/replay3d/export';
import type { Branding } from '@/lib/replay3d/overlay';
import type { VoiceTrack } from '@/lib/studio/compose';
import type { GameAudioSource, GameLanes } from '@/lib/studio/gameAudio';
import { aspectRatioOf, fitSegments, sourcesOf, type AspectId, type Segment } from '@/lib/studio/sequence';
import { loadRecordedVoice } from '@/lib/voice/studioVoice';
import type { TrackSettings } from '@/lib/voice/voiceRules';

import { formatClock } from './clock';
import { Icon } from './icons';

export interface RenderJob {
  mode: 'preview' | 'export';
  segments: Segment[];
  aspect: AspectId;
  /** The recording's client canvas (the first clip's), for the 'source' shape. */
  canvas?: readonly [number, number];
  quality: '720p' | '1080p';
  branding: Branding;
  /** File name stem and share title. */
  name: string;
  /** Voice clips to mix under it (the export only). */
  voice?: VoiceTrack;
  /** Draw the recorded mouse and clicks (the studio's "Mouse and clicks" switch). */
  mouse?: boolean;
  /** The game's sound effects and music, at these lane volumes (the export only). */
  game?: GameLanes;
  /** Per-track settings (volume, mute, silenced stretches), saved with the sequence; absent: the lanes as set. */
  audio?: TrackSettings;
}

type Phase =
  | { kind: 'loading'; ready: number; total: number }
  | { kind: 'preview' }
  | { kind: 'encoding'; done: number; total: number }
  | { kind: 'done'; url: string; clip: EncodedClip; file: string }
  | { kind: 'error'; text: string };

const PREVIEW_LONG = 960;

/** Saves a made-here file (a blob: URL, not a page on the site). */
function saveFile(url: string, name: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/**
 * Renders a job (one clip, or a stitched sequence) through the studio's compositor: plays it in a
 * preview, or encodes it to a video file made in this browser. Replays the studio hasn't loaded are
 * loaded here in hidden viewers, one 3D scene each, and let go when the dialog closes. While open,
 * every renderer's live loop is held so the compositor can drive it frame by frame.
 */
export default function RenderDialog({ job, loaded, fixture, onClose }: { job: RenderJob; loaded: ReadonlyMap<number, ViewerScene>; fixture: boolean; onClose: () => void }) {
  const onCloseRef = useRef(onClose);
  const ratio = aspectRatioOf(job.aspect, job.canvas ? job.canvas[0] / job.canvas[1] : null);
  const ref = useModalA11y<HTMLDivElement>({ onClose: () => onCloseRef.current() });
  // The studio's own scenes are used as they are; any replay it hasn't loaded is loaded here.
  const [initial] = useState(() => new Map([...loaded].filter(([id]) => job.segments.some((s) => s.replayId === id))));
  const others = useMemo(() => sourcesOf(job.segments).filter((id) => !initial.has(id)), [job.segments, initial]);
  const [scenes, setScenes] = useState<Map<number, ViewerScene>>(initial);
  const total = others.length + initial.size;
  const [ran, setPhase] = useState<Phase | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    onCloseRef.current = () => {
      abort.current?.abort();
      onClose();
    };
  });

  const allReady = scenes.size >= total;
  const phase: Phase = allReady && ran ? ran : { kind: 'loading', ready: scenes.size, total };

  useEffect(() => {
    if (!allReady) return;
    let gone = false;
    let release: (() => void) | null = null;
    let raf = 0;
    const ac = new AbortController();
    abort.current = ac;
    (async () => {
      const [{ makeComposer, exportStudio }, { sourceOf, holdAll }, { pageFonts }] = await Promise.all([
        import('@/lib/studio/compose'),
        import('@/lib/studio/sources'),
        import('@/lib/replay3d/overlay'),
      ]);
      if (gone) return;
      const list = [...scenes.values()];
      const sources = new Map(await Promise.all([...scenes.entries()].map(async ([id, s]) => [id, await sourceOf(s)] as const)));
      if (gone) return;
      release = holdAll(list);
      // Each segment kept inside its replay: past the real end it would sit on a held last frame.
      const segments = fitSegments(job.segments, (id) => scenes.get(id)?.playback.duration);
      // One run of branding over the whole job: the title over its opening, one end card after its last segment.
      const composeJob = { segments, sources, branding: job.branding, fonts: pageFonts(), mouse: job.mouse };
      if (job.mode === 'preview') {
        setPhase({ kind: 'preview' });
        const composer = makeComposer(composeJob);
        const t0 = performance.now();
        const loop = (now: number) => {
          raf = requestAnimationFrame(loop);
          const el = preview.current;
          const ctx = el?.getContext('2d');
          if (!el || !ctx) return;
          const ar = aspectRatioOf(job.aspect, job.canvas ? job.canvas[0] / job.canvas[1] : null);
          const w = ar >= 1 ? PREVIEW_LONG : Math.round(PREVIEW_LONG * ar);
          const h = Math.round(w / ar);
          if (el.width !== w || el.height !== h) {
            el.width = w;
            el.height = h;
          }
          const t = (now - t0) % Math.max(1, composer.length);
          composer.draw(ctx, w, h, t);
          el.dataset.t = String(Math.round(t));
          el.dataset.length = String(Math.round(composer.length));
        };
        raf = requestAnimationFrame(loop);
        return;
      }
      setPhase({ kind: 'encoding', done: 0, total: 1 });
      try {
        // The game's sound: every replay's effects and tracks fetched first (they load behind the picture).
        const game = new Map<number, GameAudioSource>();
        if (job.game && (job.audio || job.game.effects > 0 || (job.game.area ?? 0) > 0 || (job.game.musicOn && job.game.music > 0))) {
          await Promise.all(list.map((s) => s.audio?.ready));
          for (const [rid, s] of scenes) if (s.audio) game.set(rid, { sound: s.audio.sound, bank: s.audio.bank });
        }
        // Each replay's recorded voice (mic, PC audio), when it was cut from a session with its audio.
        const recorded = await loadRecordedVoice(scenes);
        if (gone) return;
        const clip = await exportStudio({ job: composeJob, voice: job.voice, game: job.game && game.size ? { sources: game, lanes: job.game } : undefined, recorded, tracks: job.audio, aspect: job.aspect, canvas: job.canvas, quality: job.quality, signal: ac.signal, onProgress: (done, n) => !gone && setPhase({ kind: 'encoding', done, total: n }) });
        if (gone) return;
        const url = URL.createObjectURL(clip.blob);
        const file = `${job.name}.${clip.container}`;
        setPhase({ kind: 'done', url, clip, file });
        (window as unknown as { __studioExport?: unknown }).__studioExport = { bytes: clip.blob.size, mime: clip.mime, codec: clip.codec, frames: clip.frames, ms: clip.ms, audio: clip.audioCodec ?? null };
      } catch (e) {
        if (gone || ac.signal.aborted) return;
        console.error('[studio] export', e);
        setPhase({ kind: 'error', text: e instanceof Error ? e.message : 'The export failed.' });
      }
    })();
    return () => {
      gone = true;
      ac.abort();
      cancelAnimationFrame(raf);
      release?.();
    };
  }, [allReady, scenes, total, job]);

  // Free the file when it's replaced or the dialog closes.
  const doneUrl = phase.kind === 'done' ? phase.url : null;
  useEffect(
    () => () => {
      if (doneUrl) URL.revokeObjectURL(doneUrl);
    },
    [doneUrl],
  );

  const share = async () => {
    if (phase.kind !== 'done') return;
    const file = new File([phase.clip.blob], phase.file, { type: phase.clip.mime });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: job.name });
        return;
      } catch {
        // Cancelled or refused: fall through to saving.
      }
    }
    saveFile(phase.url, phase.file);
  };
  const canShareFiles = typeof navigator !== 'undefined' && 'canShare' in navigator;

  const tall = ratio < 0.75;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm" onClick={() => onCloseRef.current()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={job.mode === 'preview' ? 'Video preview' : 'Export video'}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="max-h-full w-full max-w-3xl overflow-y-auto rounded-xl border border-card-border bg-card-bg p-4 focus:outline-none"
      >
        <header className="mb-3 flex items-center gap-3">
          <span aria-hidden className="h-5 w-1 bg-gold" />
          <h2 className="text-base font-semibold">{job.mode === 'preview' ? 'How the video will look' : 'Your video'}</h2>
          <span className="text-xs text-text-muted">
            {job.segments.length > 1 ? `${job.segments.length} segments, ` : ''}
            {job.aspect === 'source' ? 'As recorded' : job.aspect}
          </span>
          <button type="button" onClick={() => onCloseRef.current()} aria-label="Close" className="ml-auto rounded-md p-1.5 text-text-muted hover:bg-white/5 hover:text-foreground">
            <Icon name="cross" />
          </button>
        </header>

        <div className={`mx-auto overflow-hidden rounded-lg bg-black ${tall ? 'max-w-[min(100%,20rem)]' : ratio < 1.3 ? 'max-w-[min(100%,28rem)]' : ''}`} style={{ aspectRatio: String(ratio) }}>
          {phase.kind === 'done' ? (
            <video src={phase.url} controls autoPlay loop playsInline className="block h-full w-full" data-testid="studio-video" />
          ) : (
            <div className="relative h-full w-full">
              <canvas ref={preview} data-testid="studio-preview" className={`block h-full w-full ${phase.kind === 'preview' ? '' : 'opacity-0'}`} />
              {phase.kind !== 'preview' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                  {phase.kind === 'loading' && <p className="text-sm text-white/80">Loading the replays for this video ({phase.ready} of {phase.total})…</p>}
                  {phase.kind === 'encoding' && (
                    <>
                      <p className="text-sm font-semibold text-white/85">Making your video</p>
                      <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((phase.done / phase.total) * 100)}>
                        <div className="h-full bg-gold transition-[width]" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
                      </div>
                      <p className="text-xs tabular-nums text-white/60">
                        Frame {phase.done} of {phase.total}
                      </p>
                    </>
                  )}
                  {phase.kind === 'error' && <p className="text-sm text-white/85">{phase.text}</p>}
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="mt-4 flex flex-wrap items-center gap-3">
          {phase.kind === 'done' ? (
            <>
              <button type="button" onClick={() => saveFile(phase.url, phase.file)} data-testid="studio-download" className="inline-flex items-center gap-2 rounded-md bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light">
                <Icon name="download" size={16} />
                Download {phase.clip.container.toUpperCase()}
              </button>
              {canShareFiles && (
                <button type="button" onClick={share} className="inline-flex items-center gap-2 rounded-md border border-gold/60 px-3 py-2 text-sm text-gold hover:bg-gold/10">
                  <Icon name="share" size={16} />
                  Share
                </button>
              )}
              <span className="text-xs text-text-muted">
                {formatClock(phase.clip.ms)} long, {(phase.clip.blob.size / 1048576).toFixed(1)} MB. Made in your browser, nothing was uploaded.
                {phase.clip.audioCodec ? ' It has sound.' : job.voice?.clips.length ? ' This browser couldn’t add sound, so the voice clips aren’t in it.' : ''}
              </span>
            </>
          ) : phase.kind === 'encoding' ? (
            <button type="button" onClick={() => onCloseRef.current()} className="rounded-md border border-card-border px-3 py-1.5 text-sm text-text-muted hover:text-foreground">
              Cancel
            </button>
          ) : (
            <span className="text-xs text-text-muted">{phase.kind === 'preview' ? 'This is drawn by the same code that makes the file: what you see here is what you get.' : ''}</span>
          )}
        </footer>
      </div>

      {/* The other replays, each in a hidden 3D view of its own while the dialog is open. */}
      <div aria-hidden className="pointer-events-none fixed -left-[10000px] top-0 h-[360px] w-[640px]">
        {others.map((id) => (
          <div key={id} className="h-[360px] w-[640px]">
            <Replay3DViewer
              id={id}
              fixture={fixture}
              bare
              hud={false}
              autoplay={false}
              onScene={(s) =>
                setScenes((m) => {
                  const next = new Map(m);
                  if (s) next.set(id, s);
                  else next.delete(id);
                  return next;
                })
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}
