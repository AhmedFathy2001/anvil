/**
 * The studio's compositor: draws one finished frame of a clip or a stitched sequence onto a 2D
 * canvas, for the export and for the "see the video" preview alike. Per frame: find the segment and
 * its scene moment (time map), seek that replay's playback, place the camera, draw the 3D scene and
 * its layers (hitsplats, the interface) onto a stage, then lay the stage onto the frame through the
 * punch-in and the colour grade, then captions, letterbox, vignette, the transition's veil and the
 * Anvil branding on top. The renderer itself is untouched: everything here is a 2D post-process over
 * what lib/replay3d draws.
 *
 * Client only (three.js, canvas). Load it with import() from the studio.
 */
import * as THREE from 'three';

import { applyPose, poseAtTime, type CameraPose, type PresetId } from '@/lib/replay3d/camera';
import { encodeFrames, EXPORT_FPS, type EncodeAudio, holdLiveLoop, outputSize, recordedSize, renderScene, type Aspect, type ClipLayer, type EncodedClip, type Quality } from '@/lib/replay3d/export';
import { drawOverlay, hasEndCard, outputLength, type Branding, type MarkBox, type MarkCorner, type OverlayFonts } from '@/lib/replay3d/overlay';
import type { Playback } from '@/lib/replay3d';
import type { ClientFrame } from '@/lib/replay3d/clientFrame';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

import { actorAim, segmentPathPose } from './campath';
import { mixGameInto, type GameMix } from './gameAudio';
import { markCorner, markViewBox, reelFills } from './reel';
import { shotContext } from './shotContext';
import { applyCrop, clearCrop, type ReelCamera } from './reelCamera';
import { drawCaptions, drawFlash, drawFocusBlur, drawFx, drawGraded, drawLook, drawOutgoing, drawVeil, slidingBar } from './draw2d';
import { buildTimeMap, captionsAt, focusAt, frameAt, sceneAt, type TimeMap } from './effects';
import { segmentLengths, sequenceAt, sequenceLength, type Segment, type SegmentCamera } from './sequence';
import { mixPlan, type VoiceClip } from './voice';
import { mixRecordedVoiceInto, trackBus, type RecordedVoiceSource } from '@/lib/voice/studioMix';
import type { TrackKind, TrackSettings } from '@/lib/voice/voiceRules';

type Stage = { canvas: HTMLCanvasElement | null; blur?: HTMLCanvasElement };

/** A scratch canvas of w×h (made once, resized when asked for another size). */
function scratch(st: Stage, w: number, h: number): CanvasRenderingContext2D | null {
  st.canvas ??= document.createElement('canvas');
  if (st.canvas.width !== w || st.canvas.height !== h) {
    st.canvas.width = w;
    st.canvas.height = h;
  }
  return st.canvas.getContext('2d');
}

/**
 * One segment's finished picture at scene ms `sceneMs` onto ctx (w×h): the scene through its camera,
 * its layers, then the punch-in, grade, captions and look. No veil, no branding.
 */
/** A segment's hidden plugins as a set, made once per list. */
const hiddenSets = new WeakMap<readonly string[], ReadonlySet<string>>();
function hiddenOf(seg: Segment): ReadonlySet<string> | undefined {
  const l = seg.hiddenPlugins;
  if (!l?.length) return undefined;
  let s = hiddenSets.get(l);
  if (!s) hiddenSets.set(l, (s = new Set(l)));
  return s;
}

export function paintSegment(
  ctx: Ctx2D,
  w: number,
  h: number,
  seg: Segment,
  src: StudioSource,
  sceneMs: number,
  fonts: OverlayFonts,
  camera: THREE.PerspectiveCamera,
  stage: Stage,
  opts?: { mouse?: boolean },
): void {
  const sctx = scratch(stage, w, h);
  if (!sctx || !stage.canvas) return;
  // The segment's Look (the player's client as recorded, or the game's standard) before the scene is drawn.
  if (src.playback.look !== (seg.clientLook ?? 'recorded')) src.playback.setLook(seg.clientLook ?? 'recorded');
  src.playback.seek(sceneMs);
  src.playback.update();
  // A tall or square video is a crop of the player's own view (reel.ts); otherwise the client at its
  // recorded size, fitted whole into the frame with black round it (clientFrame.ts): no bars at all
  // when the video has the recording's own shape.
  const fill = reelFills(seg, w / h, recordedAspect(src));
  const view = fill ? { x: 0, y: 0, w, h } : src.frameOf(w, h).view;
  sctx.fillStyle = '#000';
  sctx.fillRect(0, 0, w, h);
  clearCrop(camera);
  const cropped = seg.camera === 'game' && fill ? src.reel.crop(seg.inMs, sceneMs, w / h, seg, seg.subject) : null;
  const pose = cropped ? null : presetPose(src, seg.camera, seg, sceneMs, view.w / view.h);
  if (cropped) applyCrop(camera, cropped.look, cropped.crop, w / h);
  else if (pose) applyPose(camera, pose);
  else {
    const vc = src.viewportCamera();
    camera.position.copy(vc.position);
    camera.quaternion.copy(vc.quaternion);
    camera.fov = vc.fov;
    camera.updateProjectionMatrix();
  }
  const gl = renderScene(src.renderer, camera, view.w, view.h);
  sctx.drawImage(gl, 0, 0, view.w, view.h, view.x, view.y, view.w, view.h);
  // The interface and the mouse belong to the player's own view of their whole window: under a studio
  // camera (or a filled reel) they are left out, the click crosses drawn where they landed in the world
  // instead and, when asked, the compact interface. Hitsplats, health bars and the plugins' marks stand
  // on the world and are drawn through whichever camera this is. Under a punch-in the mouse is hidden
  // (studio/pointer.ts), as the preview hides it.
  const own = seg.camera === 'game' && !fill;
  const mouse = !!opts?.mouse && frameAt(seg.effects, sceneMs, w / h).scale <= 1.001;
  for (const layer of src.layers(seg.hud && own, { plugins: seg.plugins !== false, hidden: hiddenOf(seg), mouse, fill, own, compact: !own && !!seg.compact })) layer(sctx, camera, w, h, sceneMs);
  paintOver(ctx, w, h, seg, sceneMs, fonts, stage.canvas, stage);
}

/** The recording's own shape (its client's width / height). */
export const recordedAspect = (src: Pick<StudioSource, 'frameOf'>): number => {
  const f = src.frameOf(1000, 1000).frame;
  return f.w / Math.max(1, f.h);
};

/**
 * Where the "Made with Anvil" mark goes over a segment (studio/reel markCorner): beside the player's
 * whole interface, in the game view's bottom right corner, or left to the end card when the game view
 * is the whole window (else bottom right after all, small as it is). The preview places it the same.
 */
export function markPlace(seg: Segment, src: Pick<StudioSource, 'frameOf' | 'hasUi'>, w: number, h: number, endCard: boolean): { markCorner: MarkCorner; markBox?: MarkBox | null } {
  const corner = markCorner(seg, w / h, recordedAspect(src));
  if (corner !== 'view') return { markCorner: corner };
  if (!src.hasUi) return { markCorner: 'br' };
  const fr = src.frameOf(w, h);
  const box = markViewBox(fr.view, fr.frame, { w, h });
  if (box === 'corner') return { markCorner: 'br' };
  return box || endCard ? { markCorner: 'br', markBox: box } : { markCorner: 'br' };
}

/**
 * The 2D half of a segment's picture: the rendered scene (`frame`, w×h) laid on through the frame
 * move and grade, then focus blur, captions, the look, flashes and sliding bars. The live viewport
 * draws the same pieces (the move as a CSS transform, the blur as a backdrop filter, the rest on its
 * overlay canvas through these very functions).
 */
export function paintOver(ctx: Ctx2D, w: number, h: number, seg: Segment, sceneMs: number, fonts: OverlayFonts, frame: CanvasImageSource, stage: Stage): void {
  drawGraded(ctx, frame, w, h, frameAt(seg.effects, sceneMs, w / h), seg.look);
  const focus = focusAt(seg.effects, sceneMs);
  if (focus) drawFocusBlur(ctx, w, h, focus, (stage.blur ??= document.createElement('canvas')));
  drawFlash(ctx, w, h, seg.effects, sceneMs);
  drawCaptions(ctx, w, h, captionsAt(seg.effects, sceneMs), fonts, seg.look.letterbox, slidingBar(w, h, seg.effects, sceneMs));
  drawLook(ctx, w, h, seg.look);
  drawFx(ctx, w, h, seg.effects, sceneMs);
}

type Ctx2D = CanvasRenderingContext2D;

// ── Sources: one loaded replay scene the compositor can draw ──────────────────────────────────

export interface StudioSource {
  renderer: ReplayRenderer;
  playback: Playback;
  /** The recorded client fitted whole into a w x h frame, and its game view there (the scene is drawn into that). */
  frameOf: (w: number, h: number) => ClientFrame;
  /** The vertical crop of the player's own view (reel.ts, reelCamera.ts). */
  reel: ReelCamera;
  /** Whether the replay recorded the game interface. */
  hasUi?: boolean;
  /** NPC sizes in tiles by key (big ones are kept from hiding the subject). */
  bulkOf?: (key: string) => number;
  /**
   * Plugin overlays (unless `plugins` is false), hitsplats and health bars, then the interface when
   * `hud`, and over it the recorded mouse when `mouse` too (built by the studio).
   */
  layers: (hud: boolean, o?: { plugins?: boolean; hidden?: ReadonlySet<string>; mouse?: boolean; fill?: boolean; own?: boolean; compact?: boolean }) => readonly ClipLayer[];
  /**
   * Runs the viewer's own camera for the moment last applied (its before-render hooks) and returns
   * that camera: the "viewport camera" choice.
   */
  viewportCamera: () => THREE.PerspectiveCamera;
}

/** The camera pose for a segment at scene ms `s`, or null for the viewport camera. */
function presetPose(src: StudioSource, cam: SegmentCamera, seg: Pick<Segment, 'inMs' | 'path' | 'pathStyle' | 'subject'>, s: number, aspect: number): CameraPose | null {
  if (cam === 'game') return null;
  if (cam === 'path') return segmentPathPose(seg, s, actorAim(src.playback, (ms) => src.playback.actorsAt(ms), seg.subject ?? 'me'));
  return poseAtTime([{ id: 'seg', at: seg.inMs, preset: cam as PresetId }], shotContext(src.playback, src.renderer, seg.subject ?? 'me', aspect, src.bulkOf), s, cam as PresetId);
}

export interface ComposeJob {
  segments: readonly Segment[];
  sources: ReadonlyMap<number, StudioSource>;
  branding: Branding;
  fonts: OverlayFonts;
  /** Draw the recorded mouse and clicks (where they line up: the player's own camera, no punch-in). */
  mouse?: boolean;
}

export interface Composer {
  /** Output length, ms: segments plus the end card. */
  readonly length: number;
  /** Length of the segments alone. */
  readonly body: number;
  /** Draws output ms `t` onto ctx (w×h). */
  draw(ctx: Ctx2D, w: number, h: number, t: number): void;
  /** The segment and scene moment at output ms `t` (for progress readouts). */
  where(t: number): { index: number; sceneMs: number };
}

/** A composer for a job: precomputes every segment's time map once. */
export function makeComposer(job: ComposeJob): Composer {
  const maps: TimeMap[] = job.segments.map((s) => buildTimeMap(s));
  const lengths = segmentLengths(job.segments);
  const body = sequenceLength(lengths);
  const length = outputLength(body, job.branding);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
  const stage: Stage = { canvas: null };
  const held: Stage = { canvas: null };

  const where = (t: number) => {
    const at = sequenceAt(lengths, job.segments, Math.min(t, Math.max(0, body - 1)));
    const map = maps[at.index];
    return { index: at.index, sceneMs: map ? sceneAt(map, at.local).sceneMs : 0, veil: at };
  };
  /** The scene ms of segment i's last frame (a blend holds it). */
  const lastScene = (i: number) => (maps[i] ? sceneAt(maps[i], Math.max(0, lengths[i] - 1)).sceneMs : 0);

  return {
    length,
    body,
    where: (t) => {
      const w = where(t);
      return { index: w.index, sceneMs: w.sceneMs };
    },
    draw(ctx, w, h, t) {
      const { index, sceneMs, veil } = where(t);
      const seg = job.segments[index];
      const src = seg && job.sources.get(seg.replayId);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      if (!seg || !src) return;
      // A blend: the outgoing segment's last frame first (it may share this replay's playback), then the live one under it.
      const blend = t < body ? veil.blend : null;
      const fromSeg = blend ? job.segments[blend.from] : null;
      const fromSrc = fromSeg ? job.sources.get(fromSeg.replayId) : null;
      let fromFrame: HTMLCanvasElement | null = null;
      if (blend && fromSeg && fromSrc) {
        const hctx = scratch(held, w, h);
        if (hctx) {
          hctx.fillStyle = '#000';
          hctx.fillRect(0, 0, w, h);
          paintSegment(hctx, w, h, fromSeg, fromSrc, lastScene(blend.from), job.fonts, camera, stage, { mouse: job.mouse });
          fromFrame = held.canvas;
        }
      }
      paintSegment(ctx, w, h, seg, src, sceneMs, job.fonts, camera, stage, { mouse: job.mouse });
      if (blend && fromFrame) drawOutgoing(ctx, w, h, blend.kind, blend.p, fromFrame);
      if (t < body) drawVeil(ctx, w, h, veil.black, veil.white);
      // The branding runs on the whole output: title over the opening, the end card after the body.
      drawOverlay(ctx, w, h, { t, clipMs: body, inMs: 0, branding: job.branding, fonts: job.fonts, ...markPlace(seg, src, w, h, hasEndCard(job.branding)) });
    },
  };
}

/**
 * A still of segment `seg` at scene ms `sceneMs`, w×h, drawn the way the export draws it (no
 * branding). Drives the scene's renderer for a moment: holds its live loop, renders, puts its time and
 * size back and redraws it, all before the browser paints, so an on-page view never shows it. Only
 * while its playback is paused (null otherwise).
 */
export function stillOf(src: StudioSource, seg: Segment, sceneMs: number, w: number, h: number, fonts: OverlayFonts): HTMLCanvasElement | null {
  const pb = src.playback;
  if (pb.playing()) return null;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  const keep = pb.time();
  const undo = holdLiveLoop(src.renderer);
  try {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    paintSegment(ctx, w, h, seg, src, sceneMs, fonts, new THREE.PerspectiveCamera(45, w / h, 0.1, 500), { canvas: null });
  } finally {
    pb.seek(keep);
    pb.update();
    undo();
    src.renderer.renderOnce(performance.now());
  }
  return out;
}

/** Voice clips for an export: their placing and their recordings. */
export interface VoiceTrack {
  clips: readonly VoiceClip[];
  blobs: ReadonlyMap<string, Blob>;
}

const MIX_RATE = 48_000;

/** The voice clips mixed down to stereo PCM over `outputMs` (null when there's nothing to hear). */
export async function mixVoice(v: VoiceTrack, outputMs: number): Promise<EncodeAudio | null> {
  return mixAudio({ voice: v }, outputMs);
}

/** Lays the voice clips into `ctx`. Resolves to whether any was added. */
async function mixVoiceInto(ctx: BaseAudioContext, v: VoiceTrack, outputMs: number): Promise<boolean> {
  const plan = mixPlan(v.clips, outputMs);
  if (!plan.length) return false;
  const decoded = new Map<string, AudioBuffer>();
  for (const p of plan) {
    const blob = v.blobs.get(p.id);
    if (!blob || decoded.has(p.id)) continue;
    try {
      decoded.set(p.id, await ctx.decodeAudioData(await blob.arrayBuffer()));
    } catch {
      // Unreadable: left out of the mix.
    }
  }
  let any = false;
  for (const p of plan) {
    const buf = decoded.get(p.id);
    if (!buf) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = p.gain;
    src.connect(gain).connect(ctx.destination);
    src.start(p.when, p.offset, p.duration);
    any = true;
  }
  return any;
}

/**
 * The export's soundtrack over `outputMs`, as stereo PCM: the voice clips, the game's sound (effects,
 * area sounds and music, gameAudio.ts) and the recorded voice tracks (mic, PC audio, lib/voice/studioMix),
 * mixed only here. `tracks`: the studio's per-track settings; each track then has its own bus (volume,
 * mute, silenced stretches). Null when there's nothing to hear.
 */
export async function mixAudio(parts: { voice?: VoiceTrack; game?: GameMix; recorded?: ReadonlyMap<number, RecordedVoiceSource>; tracks?: TrackSettings }, outputMs: number): Promise<EncodeAudio | null> {
  if (typeof OfflineAudioContext === 'undefined' || (!parts.voice && !parts.game && !parts.recorded?.size)) return null;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((outputMs / 1000) * MIX_RATE)), MIX_RATE);
  let any = false;
  if (parts.voice && (await mixVoiceInto(ctx, parts.voice, outputMs))) any = true;
  // Per-track buses when the studio set any, or when recorded voice comes in (it always has its own).
  const busOf = (k: TrackKind, fallback: number) => trackBus(ctx, parts.tracks?.[k] ?? { volume: fallback, muted: false, ranges: [] }, outputMs);
  const lanes = parts.game?.lanes;
  const perTrack = !!parts.tracks || !!parts.recorded?.size;
  const gameDest = perTrack
    ? { effects: busOf('effects', lanes?.effects ?? 1), area: busOf('area', lanes?.area ?? lanes?.effects ?? 1), music: busOf('music', lanes?.music ?? 0.6) }
    : undefined;
  if (parts.game && (await mixGameInto(ctx, parts.game, outputMs, gameDest))) any = true;
  if (parts.recorded?.size) {
    const dest = { mic: busOf('mic', 1), pc: busOf('pc', 1) };
    const segments = parts.game?.segments ?? [];
    if (segments.length && (await mixRecordedVoiceInto(ctx, segments, parts.recorded, dest, outputMs))) any = true;
  }
  if (!any) return null;
  const out = await ctx.startRendering();
  return { sampleRate: out.sampleRate, channels: [out.getChannelData(0), out.getChannelData(1)] };
}

export interface StudioExport {
  job: ComposeJob;
  voice?: VoiceTrack;
  /** The game's sound effects and music, per replay (segments are the job's). */
  game?: Omit<GameMix, 'segments'>;
  /** Each replay's recorded voice tracks (lib/voice/studioMix). */
  recorded?: ReadonlyMap<number, RecordedVoiceSource>;
  /** The studio's per-track settings (saved with the sequence). */
  tracks?: TrackSettings;
  /** A fixed shape, or 'source': the recording's own (`canvas`, the first clip's client). */
  aspect: Aspect | 'source';
  quality: Quality;
  /** The recording's client canvas, for 'source' (absent: 16:9). */
  canvas?: readonly [number, number];
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** An export's pixel size: a fixed shape at its quality, or the recording's own shape with the quality's short side. */
export function studioOutputSize(aspect: Aspect | 'source', quality: Quality, canvas?: readonly [number, number]): { width: number; height: number } {
  if (aspect !== 'source') return outputSize(aspect, quality);
  return canvas ? recordedSize(canvas, { shortSide: quality === '1080p' ? 1080 : 720 }) : outputSize('16:9', quality);
}

/** Renders and encodes a whole job into a video. Hold every source's live loop around this. */
export async function exportStudio(o: StudioExport): Promise<EncodedClip> {
  const { width, height } = studioOutputSize(o.aspect, o.quality, o.canvas);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('No 2D canvas');
  const composer = makeComposer(o.job);
  const fps = EXPORT_FPS;
  // Exactly the timeline's length: enough frames to cover it, the last one shown only for what is left,
  // and the sound mixed to the same length.
  const frames = Math.max(1, Math.ceil((composer.length * fps) / 1000 - 1e-6));
  const audio = await mixAudio(
    { voice: o.voice, game: o.game ? { ...o.game, segments: o.job.segments } : { sources: new Map(), lanes: { effects: 1, music: 0.6, musicOn: false }, segments: o.job.segments }, recorded: o.recorded, tracks: o.tracks },
    composer.length,
  );
  return encodeFrames({
    audio: audio ?? undefined,
    canvas,
    frames,
    lengthMs: composer.length,
    fps,
    signal: o.signal,
    onProgress: o.onProgress,
    draw: (_i, ms) => composer.draw(ctx as CanvasRenderingContext2D, width, height, ms),
  });
}
