'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import Input from '@/components/Input';
import Switch from '@/components/Switch';
import { PillGroup } from '@/components/tile-editor/parts';
import { clientFrame, clientSize, gameViews, showFrame, tickPosition, viewportIn, type Playback, type Replay3D, type Replay3DView, type ReplayCache } from '@/lib/replay3d';
import {
  actorTrack,
  applyPose,
  blendPose,
  clipDuration,
  ease,
  poseAtTime,
  poseOf,
  PRESET_LABELS,
  PRESETS,
  sortShots,
  TRANSITION_MS,
  type CameraPose,
  type PresetId,
  type Shot,
} from '@/lib/replay3d/camera';
import {
  ASPECT_LABELS,
  aspectRatio,
  ASPECTS,
  clipOutputMs,
  exportClip,
  fromPlayback,
  holdLiveLoop,
  outputSize,
  QUALITIES,
  drawSceneIn,
  inView,
  stubPlayback,
  type Aspect,
  type ClipLayer,
  type EncodedClip,
  type Quality,
} from '@/lib/replay3d/export';
import type { HudAssets, HudExtras, HudState } from '@/lib/replay3d/hud';
import { drawOverlay, END_CARD_MS, pageFonts, type Branding, type MomentCard } from '@/lib/replay3d/overlay';

import { reelCamera } from '@/lib/studio/reelCamera';

import Timeline, { formatClock } from './Timeline';

export interface DirectorProps {
  view: Replay3DView;
  replay: Replay3D;
  /** The viewer's playback (animated, with hitsplats); without it, a tick-stepped stand-in. */
  playback?: Playback;
  /** The prefetched cache, for drawing the player's interface (when the replay has one). */
  cache?: ReplayCache;
  /** The actor the camera follows. */
  subject?: string;
  /** Event / clan names for the end card, default title. */
  branding?: Branding;
  /** Lower-thirds at clip times (fed from event data by the page). */
  moments?: MomentCard[];
  onClose: () => void;
}

type ExportState =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'done'; url: string; clip: EncodedClip; name: string }
  | { kind: 'error'; text: string };

/** Longest side of the preview's drawing buffer (the export renders at full size separately). */
const PREVIEW_LONG = 960;
/** Your view (the player's own camera) first: the rest are styles to pick. */
const DIRECTOR_PRESETS: readonly PresetId[] = ['yourView', ...PRESETS.filter((p) => p !== 'yourView')];

let shotSeq = 0;

/** Saves a made-here file (a blob: URL, not a page on the site). */
function saveFile(url: string, name: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

function Icon({ d, label }: { d: string; label?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="currentColor" aria-hidden={!label} aria-label={label}>
      <path d={d} />
    </svg>
  );
}
const PLAY = 'M7 4.5v15l12.5-7.5z';
const PAUSE = 'M6 4.5h4v15H6zM14 4.5h4v15h-4z';
const CROSS = 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z';

/**
 * The Director: frames a replay into a shareable clip. Pick a camera (or save shots along the
 * timeline), trim, choose a shape, and export an MP4 made in this browser with Anvil's branding on it.
 * It takes over the viewer's WebGL canvas while open (the viewer's own loop is held) and draws into
 * its own preview, so the preview is the export at a smaller size.
 */
export default function Director({ view, replay, playback: given, cache, subject = 'me', branding = {}, moments = [], onClose }: DirectorProps) {
  const frames = replay.frames;
  const duration = given?.duration ?? clipDuration(frames);
  const playback = useMemo(() => (given ? fromPlayback(given) : stubPlayback(frames, duration, (i) => showFrame(view, replay, i))), [given, frames, duration, view, replay]);
  const hasUi = !!cache && !!given && frames.some((f) => f[5] != null);
  const [hud, setHud] = useState<{ lib: typeof import('@/lib/replay3d/hud'); assets: HudAssets; timeline: HudState[]; extras: HudExtras[] | null } | null>(null);
  useEffect(() => {
    if (!hasUi || !cache) return;
    let gone = false;
    void import('@/lib/replay3d/hud').then((lib) => {
      if (!gone) setHud({ lib, assets: new lib.HudAssets(cache, replay.looks), timeline: lib.hudTimeline(frames), extras: lib.hudExtrasTimeline(frames) });
    });
    return () => {
      gone = true;
    };
  }, [hasUi, cache, frames, replay.looks]);
  // The positions the playback draws (client walk steps and turning), so the camera moves with the
  // actors on screen rather than a straight line between ticks; the tick-stepped stand-in has only ticks.
  const actorsAt = useMemo(
    () => (given ? (ms: number) => given.actorsAt(ms) : actorTrack(frames, (x, y, p) => view.renderer.worldToScene(x, y, p))),
    [given, frames, view],
  );

  const preview = useRef<HTMLCanvasElement>(null);
  const camera = useMemo(() => new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500), []);
  const controls = useRef<OrbitControls | null>(null);

  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inMs, setIn] = useState(0);
  const [outMs, setOut] = useState(duration);
  // The player's own camera by default (exactly as recorded); the other shots are there to pick.
  const eyeAt = useMemo(() => {
    if (!given) return undefined;
    const reel = reelCamera(given, view.renderer);
    return (ms: number): CameraPose | null => {
      const e = reel.eyeAt(ms);
      return e ? { position: { x: e.position.x, y: e.position.y, z: e.position.z }, target: { x: e.position.x + e.forward.x * 10, y: e.position.y + e.forward.y * 10, z: e.position.z + e.forward.z * 10 }, fov: e.fov } : null;
    };
  }, [given, view]);
  const [preset, setPreset] = useState<PresetId>('yourView');
  const [shots, setShots] = useState<Shot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [aspect, setAspect] = useState<Aspect>('16:9');
  const [quality, setQuality] = useState<Quality>('720p');
  const [titleOn, setTitleOn] = useState(!!branding.title);
  const [title, setTitle] = useState(branding.title ?? '');
  const [endOn, setEndOn] = useState(branding.endCard !== false);
  const [uiOn, setUiOn] = useState(true);
  const [showEnd, setShowEnd] = useState(false);
  const [exp, setExp] = useState<ExportState>({ kind: 'idle' });

  const fonts = useMemo(() => pageFonts(), []);
  // Drawn between the scene and the branding, in the preview and the export alike: the playback's
  // health bars and hitsplats through the Director's camera, then the interface at the same moment.
  // The client at its recorded size, fitted whole into the clip's frame (clientFrame.ts): the scene in its game view.
  const frameOf = useMemo(() => {
    const client = clientSize(frames);
    const viewport = viewportIn(client, gameViews(frames)[0]);
    return (w: number, h: number) => clientFrame(w, h, client, viewport);
  }, [frames]);
  const layers = useMemo(() => {
    const out: ClipLayer[] = [];
    if (given) out.push((ctx, cam, w, h) => inView(ctx, frameOf(w, h).view, (vw, vh) => given.paintOverlay(ctx, cam, vw, vh)));
    if (given && hud && uiOn) {
      out.push((ctx, _cam, w, h, ms) => {
        const t = tickPosition(given, ms);
        // Scaled to the frame's shorter reach so a tall clip keeps the side panel to about a third of its width.
        // RuneLite's plugin extras on the interface, as the playback's own plugin overlays are drawn (its switch).
        const extras = given.pluginOverlaysOn ? hud.lib.maskExtras(hud.extras?.[Math.max(0, Math.min(hud.extras.length - 1, Math.floor(t)))] ?? null, given.hiddenPlugins) : null;
        const frame = hud.lib.hudFrame(hud.timeline, t);
        const layout = { ...hud.lib.fitHud(w, h, frame.state.ui?.canvas ?? clientSize(frames)), tab: 'inventory' as const, assets: hud.assets, extras };
        hud.lib.drawHud(ctx, frame, layout, t);
      });
    }
    return out;
  }, [given, hud, uiOn, frameOf, frames]);
  const brand: Branding = useMemo(
    () => ({ ...branding, title: title.trim() || undefined, titleCard: titleOn, endCard: endOn }),
    [branding, title, titleOn, endOn],
  );

  // Everything the draw loop reads, without re-subscribing it on each change.
  const live = useRef({ time: 0, preset, shots, aspect, inMs, outMs, brand, showEnd, layers, ui: false, endAt: 0, exporting: false, blend: null as null | { from: CameraPose; wall: number }, last: null as CameraPose | null });
  useEffect(() => {
    Object.assign(live.current, { preset, shots, aspect, inMs, outMs, brand, showEnd, layers, ui: !!hud && uiOn });
  });

  // Hold the viewer's loop; give it back on close.
  useEffect(() => holdLiveLoop(view.renderer), [view]);

  // Orbit controls for free shots, on the preview.
  useEffect(() => {
    const el = preview.current;
    if (!el) return;
    const c = new OrbitControls(camera, el);
    c.enableDamping = true;
    c.maxPolarAngle = Math.PI * 0.49;
    c.minDistance = 2;
    c.maxDistance = 80;
    controls.current = c;
    return () => c.dispose();
  }, [camera]);
  useEffect(() => {
    if (controls.current) controls.current.enabled = preset === 'free';
  }, [preset]);

  // Clip time from playback; stop at the out-point and run the end card, then loop.
  useEffect(() => {
    const off = playback.onTick((ms) => {
      live.current.time = ms;
      setTime(ms);
      if (ms >= live.current.outMs && live.current.endAt === 0 && !live.current.exporting) {
        playback.pause();
        if (live.current.brand.endCard !== false) live.current.endAt = performance.now();
        else {
          void playback.seek(live.current.inMs);
          setPlaying(false);
        }
      }
    });
    void playback.seek(0);
    return () => {
      off();
      playback.pause();
    };
  }, [playback]);

  // The draw loop: camera for the current time, scene into the preview, branding on top.
  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const L = live.current;
      const el = preview.current;
      const ctx = el?.getContext('2d');
      if (!el || !ctx || L.exporting) return;
      const ar = aspectRatio(L.aspect);
      const w = ar >= 1 ? PREVIEW_LONG : Math.round(PREVIEW_LONG * ar);
      const h = Math.round(w / ar);
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const t = L.time;
      const sceneView = frameOf(w, h).view;
      const base = { actorsAt, subject, aspect: sceneView.w / sceneView.h, eyeAt };
      let pose: CameraPose;
      if (L.preset === 'free') {
        controls.current?.update();
        pose = poseOf(camera, controls.current?.target ?? new THREE.Vector3());
      } else {
        // No saved shots: the picked preset runs from the in-point, as the export will.
        pose = poseAtTime(L.shots.length ? L.shots : [{ id: 'live', at: L.inMs, preset: L.preset }], base, t, L.preset);
        if (L.blend) {
          const f = (now - L.blend.wall) / TRANSITION_MS;
          if (f >= 1) L.blend = null;
          else pose = blendPose(L.blend.from, pose, ease(f));
        }
        applyPose(camera, pose);
        controls.current?.target.set(pose.target.x, pose.target.y, pose.target.z);
      }
      L.last = pose;
      drawSceneIn(ctx, view.renderer, camera, w, h, sceneView);
      for (const layer of L.layers) layer(ctx, camera, w, h, t);
      const clipMs = Math.max(0, L.outMs - L.inMs);
      let outT = t - L.inMs;
      if (L.endAt) {
        const e = now - L.endAt;
        outT = clipMs + e;
        if (e >= END_CARD_MS) {
          L.endAt = 0;
          void playback.seek(L.inMs);
          playback.play();
        }
      } else if (L.showEnd) outT = clipMs + END_CARD_MS * 0.6;
      drawOverlay(ctx, w, h, { t: outT, clipMs, inMs: L.inMs, branding: L.brand, moments, fonts, interfaceShown: L.ui });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [actorsAt, camera, fonts, moments, playback, subject, view, frameOf, eyeAt]);

  const seek = useCallback(
    (ms: number) => {
      live.current.endAt = 0;
      setShowEnd(false);
      void playback.seek(ms);
    },
    [playback],
  );

  const togglePlay = () => {
    if (playing) {
      playback.pause();
      live.current.endAt = 0;
      setPlaying(false);
      return;
    }
    setShowEnd(false);
    if (live.current.time < inMs || live.current.time >= outMs) void playback.seek(inMs);
    playback.play();
    setPlaying(true);
  };

  const pickPreset = (p: PresetId) => {
    // Glide from wherever the camera is now.
    if (live.current.last) live.current.blend = { from: live.current.last, wall: performance.now() };
    setPreset(p);
    if (selected) setShots((list) => list.map((s) => (s.id === selected ? { ...s, preset: p, pose: p === 'free' ? live.current.last ?? undefined : undefined } : s)));
  };

  const addShot = () => {
    const at = Math.round(live.current.time);
    const shot: Shot = { id: `s${++shotSeq}`, at, preset, pose: preset === 'free' && live.current.last ? live.current.last : undefined };
    setShots((list) => sortShots([...list.filter((s) => s.at !== at), shot]));
  };

  const removeShot = (id: string) => {
    setShots((list) => list.filter((s) => s.id !== id));
    if (selected === id) setSelected(null);
  };

  const abort = useRef<AbortController | null>(null);
  const runExport = async () => {
    playback.pause();
    setPlaying(false);
    const ac = new AbortController();
    abort.current = ac;
    const L = live.current;
    L.endAt = 0;
    L.exporting = true;
    // A free camera with no shots exports as one free shot at the current pose.
    const exportShots = shots.length ? shots : preset === 'free' && L.last ? [{ id: 'free', at: inMs, preset, pose: L.last }] : [];
    setExp({ kind: 'running', done: 0, total: 1 });
    try {
      const clip = await exportClip(
        { renderer: view.renderer, playback, actorsAt, subject, shots: exportShots, preset, inMs, outMs, aspect, quality, branding: brand, moments, fonts, layers, interfaceShown: !!hud && uiOn, frame: frameOf, eyeAt },
        { signal: ac.signal, onProgress: (done, total) => setExp({ kind: 'running', done, total }) },
      );
      const url = URL.createObjectURL(clip.blob);
      const { width, height } = outputSize(aspect, quality);
      const name = `anvil-clip-${width}x${height}.${clip.container}`;
      setExp({ kind: 'done', url, clip, name });
      (window as unknown as { __director?: unknown }).__director = { url, name, bytes: clip.blob.size, mime: clip.mime, codec: clip.codec, frames: clip.frames, ms: clip.ms };
    } catch (e) {
      if (ac.signal.aborted) setExp({ kind: 'idle' });
      else {
        console.error('[replay3d] export', e);
        setExp({ kind: 'error', text: e instanceof Error ? e.message : 'The export failed.' });
      }
    } finally {
      L.exporting = false;
      abort.current = null;
      void playback.seek(L.time);
    }
  };

  // Free the file when it's replaced or the Director closes.
  const doneUrl = exp.kind === 'done' ? exp.url : null;
  useEffect(() => () => {
    if (doneUrl) URL.revokeObjectURL(doneUrl);
  }, [doneUrl]);
  useEffect(() => () => abort.current?.abort(), []);

  const busy = exp.kind === 'running';
  const { width: outW, height: outH } = outputSize(aspect, quality);
  const outLen = clipOutputMs({ inMs, outMs, branding: brand });
  const tall = aspect === '9:16';

  return (
    <section aria-label="Make a clip" className="rounded-xl border border-card-border bg-card-bg p-4">
      <header className="mb-3 flex items-center gap-3">
        <span aria-hidden className="h-5 w-1 rounded-full bg-gold" />
        <h2 className="text-base font-semibold text-foreground">Make a clip</h2>
        <button type="button" onClick={onClose} disabled={busy} className="ml-auto rounded-md border border-card-border px-3 py-1.5 text-sm text-text-muted hover:border-gold/50 hover:text-foreground disabled:opacity-50">
          Back to the replay
        </button>
      </header>

      <div className={`mx-auto overflow-hidden rounded-lg bg-black ${tall ? 'max-w-[min(100%,24rem)]' : aspect === '1:1' ? 'max-w-[min(100%,34rem)]' : ''}`}>
        <canvas
          ref={preview}
          data-testid="director-preview"
          className={`block w-full ${preset === 'free' ? 'cursor-grab active:cursor-grabbing' : ''}`}
          style={{ aspectRatio: aspect.replace(':', ' / ') }}
        />
      </div>
      {preset === 'free' && <p className="mt-2 text-center text-xs text-text-muted">Drag to turn the camera, scroll to zoom. Add a shot to keep this view.</p>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={busy}
          aria-label={playing ? 'Pause' : 'Play'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-gold text-brown-dark hover:bg-gold-light disabled:opacity-50"
        >
          <Icon d={playing ? PAUSE : PLAY} />
        </button>
        <span className="text-sm tabular-nums text-foreground/85">
          {formatClock(time)} <span className="text-text-muted">of {formatClock(duration)}</span>
        </span>
        <button type="button" onClick={addShot} disabled={busy} className="ml-auto rounded-md border border-gold/60 bg-gold/10 px-3 py-1.5 text-sm text-gold hover:bg-gold/20 disabled:opacity-50">
          Add shot here
        </button>
        <button
          type="button"
          aria-pressed={showEnd}
          onClick={() => setShowEnd((v) => !v)}
          disabled={busy || !endOn}
          className="rounded-md border border-card-border px-3 py-1.5 text-sm text-text-muted hover:border-gold/50 hover:text-foreground disabled:opacity-50 aria-pressed:border-gold aria-pressed:text-gold"
        >
          See end card
        </button>
      </div>

      <div className="mt-3">
        <Timeline
          duration={duration}
          time={time}
          inMs={inMs}
          outMs={outMs}
          shots={shots}
          selectedShot={selected}
          moments={moments}
          onSeek={seek}
          onTrim={(a, b) => {
            setIn(a);
            setOut(b);
          }}
          onSelectShot={(id) => {
            setSelected(id);
            const s = shots.find((x) => x.id === id);
            if (s) setPreset(s.preset);
          }}
        />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{selected ? 'Camera for this shot' : 'Camera'}</h3>
          <PillGroup size="sm" label="Camera" value={preset} onChange={pickPreset} options={DIRECTOR_PRESETS.map((p) => ({ value: p, label: PRESET_LABELS[p], disabled: busy }))} />
          {preset === 'yourView' && !eyeAt && <p className="mt-2 text-xs text-text-muted">This replay has no camera of its own, so Your view follows you.</p>}
          {shots.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Saved shots">
              {shots.map((s) => (
                <li key={s.id} className={`inline-flex items-center gap-1 rounded-full border pl-3 text-xs ${selected === s.id ? 'border-gold text-gold' : 'border-card-border text-foreground/85'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(s.id);
                      setPreset(s.preset);
                      seek(s.at);
                    }}
                    className="py-1"
                  >
                    {formatClock(s.at)} {PRESET_LABELS[s.preset]}
                  </button>
                  <button type="button" aria-label={`Remove the shot at ${formatClock(s.at)}`} onClick={() => removeShot(s.id)} className="px-2 py-1 text-text-muted hover:text-foreground">
                    <Icon d={CROSS} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Shape</h3>
            <PillGroup size="sm" label="Shape" value={aspect} onChange={setAspect} options={ASPECTS.map((a) => ({ value: a, label: ASPECT_LABELS[a], disabled: busy }))} />
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Size</h3>
            <PillGroup size="sm" label="Size" value={quality} onChange={setQuality} options={QUALITIES.map((q) => ({ value: q, label: q, disabled: busy }))} />
          </div>
        </div>

        <div className="space-y-2 md:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Branding</h3>
          <div className="flex flex-wrap items-center gap-4">
            <Switch checked={titleOn} onChange={setTitleOn} disabled={busy}>
              Title card
            </Switch>
            <Switch checked={endOn} onChange={setEndOn} disabled={busy}>
              End card
            </Switch>
            {hasUi && (
              <Switch checked={uiOn} onChange={setUiOn} disabled={busy}>
                Interface
              </Switch>
            )}
          </div>
          {titleOn && <Input aria-label="Clip title" placeholder="Title for the opening card" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} disabled={busy} className="max-w-md" />}
        </div>
      </div>

      <div className="mt-5 border-t border-card-border pt-4">
        {exp.kind === 'running' ? (
          <div className="flex items-center gap-3" role="status">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-brown-dark" aria-hidden>
              <div className="h-full bg-gold transition-[width]" style={{ width: `${(exp.done / exp.total) * 100}%` }} />
            </div>
            <span className="text-sm tabular-nums text-foreground/85">{Math.round((exp.done / exp.total) * 100)}%</span>
            <button type="button" onClick={() => abort.current?.abort()} className="rounded-md border border-card-border px-3 py-1.5 text-sm text-text-muted hover:text-foreground">
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={runExport} data-testid="director-export" className="rounded-md bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light">
              Export video
            </button>
            <span className="text-xs text-text-muted">
              {outW}×{outH}, {formatClock(outLen)} long. Made here in your browser.
            </span>
            {exp.kind === 'done' && (
              <button
                type="button"
                onClick={() => saveFile(exp.url, exp.name)}
                data-testid="director-download"
                className="ml-auto rounded-md border border-gold/60 px-3 py-1.5 text-sm text-gold hover:bg-gold/10"
              >
                Download {exp.clip.container.toUpperCase()} ({(exp.clip.blob.size / 1048576).toFixed(1)} MB)
              </button>
            )}
            {exp.kind === 'error' && <span className="text-sm text-white/80">{exp.text}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
