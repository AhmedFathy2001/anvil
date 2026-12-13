'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import ReplayProblemButton from '@/components/replay3d/ReplayProblemButton';
import { applyPose, blendPose, ease, poseAtTime, poseOf, type CameraPose, type PresetId } from '@/lib/replay3d/camera';
import { drawMark, outputLength, pageFonts, type Branding } from '@/lib/replay3d/overlay';
import type * as ComposeMod from '@/lib/studio/compose';
import type { StudioSource } from '@/lib/studio/compose';
import { actorAim, addKey, anglesOf, deleteKey, mergeRecording, moveKey, RAW_STYLE, segmentPathPose, type CamKey, type PathStyle, type RigState } from '@/lib/studio/campath';
import { drawCaptions, drawFlash, drawFx, drawLook, drawOutgoing, drawVeil, FOCUS_FEATHER, slidingBar } from '@/lib/studio/draw2d';
import { buildTimeMap, captionsAt, DEFAULT_LOOK, EFFECT_LABELS, MAX_EFFECTS, focusAt, frameAt, frameMatrix, freezeCrossed, GRADE_PRESETS, newEffect, newEffectId, outAt, rateAt, sceneAt, sortEffects, type Effect, type EffectKind } from '@/lib/studio/effects';
import { applyPreset, parsePresets, presetOf, PRESETS_KEY, withPreset, type EffectPreset } from '@/lib/studio/presets';
import { thumbKey, thumbMoment, thumbShot, THUMB_H, THUMB_W } from '@/lib/studio/thumbs';
import { EVENT_KINDS, eventCounts, nearestEvent, replayEvents, suggestHighlight, type ReplayEvent, type ReplayEventKind } from '@/lib/studio/events';
import { pointerShown } from '@/lib/studio/pointer';
import { markCorner, markViewBox, reelFills, type Reframe } from '@/lib/studio/reel';
import { defaultSubject, subjectChoices } from '@/lib/studio/subjects';
import { clientSize } from '@/lib/replay3d/clientFrame';
import { applyCrop, clearCrop, reelCamera, replayFraming, type ReelCamera } from '@/lib/studio/reelCamera';
import type { SceneMarks } from '@/lib/studio/sources';
import { npcSizes, shotContext } from '@/lib/studio/shotContext';
import { getSoundPrefs } from '@/lib/replay3d/audio/prefs';
import { VOICE_CLIP_MAX_MS, voicesAt } from '@/lib/studio/voice';
import { parseSubtitles, placeCues, sequenceCues, SUBTITLE_FILE_MAX, toSrt } from '@/lib/studio/subtitles';
import {
  activeAfterMove,
  canSplit,
  clampTransitionMs,
  duplicateSegment,
  fitSegments,
  isBlend,
  MAX_SEGMENTS,
  MAX_SOURCES,
  moveSegment,
  aspectRatioOf,
  DEFAULT_ASPECT,
  segmentLengths,
  sequenceAt,
  sourcesOf,
  splitSegment,
  TRANSITION_LABELS,
  TRANSITIONS,
  transitionMsOf,
  type AspectId,
  type Segment,
  type SegmentCamera,
  type Transition,
} from '@/lib/studio/sequence';

import { formatClock, makeClock } from './clock';
import ContextMenu, { menuPoint, type MenuItem, type MenuState } from './ContextMenu';
import Inspector from './Inspector';
import MediaPanel, { dragged, type SaveState } from './MediaPanel';
import { ASPECT_SHORT, cameraChoices, type ShareInfo } from './panels';
import RenderDialog, { type RenderJob } from './RenderDialog';
import Shortcuts from './Shortcuts';
import StudioTimeline from './StudioTimeline';
import TopBar, { type Mode } from './TopBar';
import Transport from './Transport';
import { useEditHistory } from './useEditHistory';
import { useSequenceDraft, type DraftState } from './useSequenceDraft';
import { useVoiceClips } from './useVoiceClips';
import StudioTracks from '@/components/voice/StudioTracks';
import { withoutRanges } from '@/lib/voice/voiceRules';
import { useStudioVoice } from '@/components/voice/useStudioVoice';
import { useCinematicCamera } from './useCinematicCamera';
import { voiceOn } from '@/lib/voice/voiceDropped';

const TICK = 600;
const SPEEDS = [0.25, 0.5, 1, 2] as const;
/** A camera picked by hand glides to its new shot over this long (the video itself cuts per clip). */
const CAMERA_BLEND_MS = 500;
const NO_EVENTS: readonly ReplayEvent[] = [];
/** Quick picks for a transition's length in its menu, ms. */
const TRANSITION_PICKS = [300, 500, 700, 1000, 1500];
/** What a clip's held last frame (a blend out of it) depends on. */
const heldKey = (s: Segment, aspect: AspectId, ratio: number) => JSON.stringify([s.replayId, s.inMs, s.outMs, s.camera, s.hud, s.plugins, s.hiddenPlugins, s.clientLook, s.look, s.effects, aspect, ratio.toFixed(4)]);
const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

type NarrowTab = 'media' | Mode;
type RecRate = '0.25' | '0.5' | '1';
type RecRange = 'clip' | 'here';
type Snapshot = Pick<DraftState, 'title' | 'aspect' | 'segments'>;

const newSegment = (replayId: number, outMs: number, label: string, transition: Segment['transition']): Segment => ({
  replayId,
  inMs: 0,
  outMs,
  effects: [],
  look: DEFAULT_LOOK,
  camera: 'game',
  hud: true,
  transition,
  label,
});

/**
 * The replay studio: a video editor over scene replays. The video is a sequence of clips (each a
 * trimmed, edited stretch of one of your replays) laid end to end on the timeline; opening a replay
 * starts a video with it as the first clip, and your other replays join from the media panel. Every
 * replay in the video is loaded as its own 3D scene (components/Replay3DViewer, bare); the selected
 * clip's scene fills the viewport and plays through into the next. Effects are a 2D post-process
 * over what the viewer draws, the same code the export uses (lib/studio/compose via RenderDialog).
 */
export default function ReplayStudio({ id, fixture, share, signedIn }: { id: number; fixture: boolean; share: ShareInfo | null; signedIn: boolean }) {
  const [draft, setDraft] = useSequenceDraft();
  const [active, setActive] = useState(0);
  const [scenes, setScenes] = useState<ReadonlyMap<number, ViewerScene>>(() => new Map());
  const [clock] = useState(makeClock);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [mouse, setMouse] = useState(true);
  const [freeCam, setFreeCam] = useState(false);
  const [selectedFx, setSelectedFx] = useState<string | null>(null);
  const [hiddenKinds, setHiddenKinds] = useState<Set<ReplayEventKind>>(() => new Set(['xp']));
  const [quality, setQuality] = useState<'720p' | '1080p'>('720p');
  const [titleOn, setTitleOn] = useState(false);
  const [endOn, setEndOn] = useState(true);
  const [mode, setMode] = useState<Mode>('edit');
  const [narrow, setNarrow] = useState<NarrowTab>('edit');
  const [job, setJob] = useState<RenderJob | null>(null);
  const [help, setHelp] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [badge, setBadge] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('empty');
  const [setAside, setSetAside] = useState<DraftState | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [selectedTr, setSelectedTr] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [stillTick, setStillTick] = useState(0);
  const [srcTick, setSrcTick] = useState(0);
  const voice = useVoiceClips();
  const [selectedVoice, setSelectedVoice] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  // The cinematic free camera, and a camera path being recorded with it.
  const [cineOn, setCineOn] = useState(false);
  const [smoothing, setSmoothing] = useState(0.55);
  const [recPath, setRecPath] = useState(false);
  // Record at a slowed rate (the path keeps clip time, so it plays back at full speed), over the
  // whole clip or from the playhead on.
  const [recRate, setRecRate] = useState<RecRate>('0.5');
  const [recRange, setRecRange] = useState<RecRange>('clip');
  const pathSamples = useRef<CamKey[]>([]);
  const [selectedKey, setSelectedKey] = useState<{ i: number; k: number } | null>(null);
  // Effect presets, kept in this browser.
  const [presets, setPresets] = useState<EffectPreset[]>(() => {
    // Read once on the client (the inspector only shows them once a replay has loaded).
    if (typeof window === 'undefined') return [];
    try {
      return parsePresets(JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '[]'));
    } catch {
      return [];
    }
  });
  const storePresets = (list: EffectPreset[]) => {
    setPresets(list);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(list));
    } catch {
      // Storage full or off: kept for this visit only.
    }
  };

  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const crop = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const focusEl = useRef<HTMLDivElement>(null);
  // Per replay: its reel camera, and the marks drawn under the studio's own cameras (studio/sources marksOf).
  const reels = useRef(new WeakMap<object, ReelCamera>());
  const marks = useRef(new WeakMap<object, SceneMarks | null | 'loading'>());
  const reelOf = useCallback((sc: ViewerScene) => {
    let reel = reels.current.get(sc.playback);
    if (!reel) reels.current.set(sc.playback, (reel = reelCamera(sc.playback, sc.view.renderer)));
    return reel;
  }, []);
  const marksFor = useCallback(
    (sc: ViewerScene): SceneMarks | null => {
      const m = marks.current.get(sc.playback);
      if (m === undefined) {
        marks.current.set(sc.playback, 'loading');
        void import('@/lib/studio/sources').then((so) => so.marksOf(sc, reelOf(sc))).then(
          (v) => marks.current.set(sc.playback, v),
          () => marks.current.set(sc.playback, null),
        );
        return null;
      }
      return m === 'loading' ? null : m;
    },
    [reelOf],
  );

  const segs = draft.segments;
  const ai = Math.min(active, Math.max(0, segs.length - 1));
  const seg: Segment | undefined = segs[ai];
  const scene = seg ? (scenes.get(seg.replayId) ?? null) : null;
  const pb = scene?.playback ?? null;
  const ready = !!(seg && scene);
  const aspect = draft.aspect;
  // The recording's own shape (its client's width / height): the first clip's replay, else this one's.
  const first = segs[0] ? scenes.get(segs[0].replayId) : undefined;
  const ownScene = first ?? scene;
  const ownCanvas = useMemo(() => (ownScene ? clientSize(ownScene.replay.frames) : null), [ownScene]);
  const own = ownCanvas ? ownCanvas[0] / Math.max(1, ownCanvas[1]) : null;
  const ratio = aspectRatioOf(aspect, own);
  const lengths = useMemo(() => segmentLengths(segs), [segs]);
  const maps = useMemo(() => segs.map((s) => buildTimeMap(s)), [segs]);
  const starts = useMemo(() => lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0)), [lengths]);
  const total = lengths.reduce((a, b) => a + b, 0);
  const transitions = useMemo(() => segs.map((s) => s.transition), [segs]);
  // Every replay the video uses, and this page's own, each loaded as a scene.
  const sourceIds = useMemo(() => [...new Set([id, ...sourcesOf(segs)])], [id, segs]);
  const hasUi = !!scene?.replay.frames.some((f) => f[5] != null);
  const hasRecorded = !!scene?.cam.recorded;
  const hasPath = !!seg?.path;
  const choices = useMemo(() => cameraChoices(hasRecorded, hasPath), [hasRecorded, hasPath]);
  const durationOf = useCallback((rid: number) => scenes.get(rid)?.playback.duration, [scenes]);
  const replayTitle = share?.title ?? `Replay ${id}`;

  const eventsBy = useMemo(() => {
    const m = new Map<number, ReplayEvent[]>();
    for (const [rid, s] of scenes) {
      const times = s.replay.frames.map((_, i) => s.playback.tickTime(i));
      // NPC names from the scene's own cache (already holding every NPC it draws).
      const npcName = (npc: number) => {
        try {
          return s.cache.npcTypes.load(npc).name;
        } catch {
          return null;
        }
      };
      m.set(rid, replayEvents(s.replay.frames, { times, npcName }));
    }
    return m;
  }, [scenes]);
  const eventsOf = useCallback((rid: number) => eventsBy.get(rid) ?? NO_EVENTS, [eventsBy]);
  const events = seg ? eventsOf(seg.replayId) : NO_EVENTS;
  // Who each segment's shots follow: the one picked, else the one the clip is about (studio/subjects).
  const withSubject = useCallback((s: Segment): Segment => (s.subject ? s : { ...s, subject: defaultSubject(eventsOf(s.replayId), s.inMs, s.outMs) }), [eventsOf]);
  const counts = useMemo(() => eventCounts(segs.flatMap((s) => (eventsBy.get(s.replayId) ?? []).filter((e) => e.at >= s.inMs && e.at <= s.outMs))), [segs, eventsBy]);

  const flash = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 1800);
  }, []);

  // ── Undo ─────────────────────────────────────────────────────────────────────────────────────
  const snapshot = useMemo<Snapshot>(() => ({ title: draft.title, aspect: draft.aspect, segments: draft.segments }), [draft]);
  const history = useEditHistory(snapshot, (v) => setDraft((d) => ({ ...d, ...v })));

  // Everything the per-frame code reads, without re-subscribing it on each change.
  const live = useRef({
    seg: seg as Segment | undefined,
    ai,
    n: segs.length,
    start: 0,
    len: 0,
    map: buildTimeMap({ inMs: 0, outMs: 0, effects: [] }),
    loop,
    speed,
    aspect,
    ratio,
    own: own as number | null,
    mouse,
    busy: false,
    prev: 0,
    frozenUntil: 0,
    badge: null as string | null,
    free: false,
    wasPlaying: false,
    scene: scene as ViewerScene | null,
    segs: segs as readonly Segment[],
    lengths: lengths as readonly number[],
    stilling: false,
    endOn: true,
    cine: false,
  });
  useEffect(() => {
    Object.assign(live.current, { endOn, seg: seg && withSubject(seg), ai, n: segs.length, start: starts[ai] ?? 0, len: lengths[ai] ?? 0, map: maps[ai] ?? live.current.map, loop, speed, aspect, ratio, own, mouse, busy: !!job, scene, segs, lengths, cine: cineOn && !job });
  });

  // ── Stills: clip thumbnails, and each clip's last frame for a blend out of it ─────────────────
  // Drawn by the export's own code (compose.stillOf) from the loaded scenes, while they're paused.
  const held = useRef(new Map<string, HTMLCanvasElement>());
  const srcs = useRef(new Map<number, StudioSource>());
  const composeMod = useRef<typeof ComposeMod | null>(null);
  useEffect(() => {
    let gone = false;
    void Promise.all([import('@/lib/studio/compose'), import('@/lib/studio/sources')]).then(async ([c, so]) => {
      composeMod.current = c;
      for (const [rid, sc] of scenes) {
        if (srcs.current.get(rid)?.playback === sc.playback) continue;
        const src = await so.sourceOf(sc);
        if (gone) return;
        srcs.current.set(rid, src);
      }
      for (const rid of [...srcs.current.keys()]) if (!scenes.has(rid)) srcs.current.delete(rid);
      if (!gone) setSrcTick((n) => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [scenes]);
  const heldSize = () => {
    const r = ratio;
    return r >= 1 ? { w: 960, h: Math.round(960 / r) } : { w: Math.round(720 * r), h: 720 };
  };
  /** Clip i's held last frame, made now if missing (its playback must be paused). */
  const makeHeld = (i: number): boolean => {
    const s = segs[i];
    const c = composeMod.current;
    const src = s && srcs.current.get(s.replayId);
    if (!s || !c || !src || !maps[i]) return false;
    const k = heldKey(s, aspect, ratio);
    if (held.current.has(k)) return true;
    const { w, h } = heldSize();
    live.current.stilling = true;
    try {
      const still = c.stillOf(src, s, sceneAt(maps[i], Math.max(0, lengths[i] - 1)).sceneMs, w, h, pageFonts());
      if (!still) return false;
      held.current.set(k, still);
      return true;
    } finally {
      live.current.stilling = false;
    }
  };
  // While paused, a few stills at a time until every clip has its thumbnail and every blend its held frame.
  useEffect(() => {
    if (playing || job) return;
    const timer = window.setTimeout(() => {
      const c = composeMod.current;
      if (!c) return;
      const fonts = pageFonts();
      let budget = 3;
      let made = false;
      const nextThumbs = new Map<string, string>();
      const wantHeld = new Set<string>();
      live.current.stilling = true;
      try {
        segs.forEach((s, i) => {
          const at = thumbMoment(s, eventsOf(s.replayId));
          const tk = thumbKey(s, at);
          const have = thumbs.get(tk);
          if (have) nextThumbs.set(tk, have);
          const src = srcs.current.get(s.replayId);
          if (!have && src && budget > 0) {
            // Shot close on you without the interface, at the clip's first moment of action (see thumbs.ts).
            const still = c.stillOf(src, thumbShot(s), at, THUMB_W, THUMB_H, fonts);
            budget--;
            if (still) {
              nextThumbs.set(tk, still.toDataURL('image/jpeg', 0.82));
              made = true;
            }
          }
          if (i + 1 < segs.length && isBlend(segs[i + 1].transition)) {
            const hk = heldKey(s, aspect, ratio);
            wantHeld.add(hk);
            if (!held.current.has(hk) && src && budget > 0) {
              budget--;
              if (makeHeld(i)) made = true;
            }
          }
        });
      } finally {
        live.current.stilling = false;
      }
      for (const k of [...held.current.keys()]) if (!wantHeld.has(k)) held.current.delete(k);
      if (made || nextThumbs.size !== thumbs.size) {
        setThumbs(nextThumbs);
        setStillTick((n) => n + 1);
      }
    }, 250);
    return () => window.clearTimeout(timer);
    // makeHeld reads segs, maps, lengths, aspect and ratio, all listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, job, segs, maps, lengths, aspect, ratio, srcTick, stillTick, eventsOf]);
  const thumbOf = useCallback((s: Segment) => thumbs.get(thumbKey(s, thumbMoment(s, eventsOf(s.replayId)))), [thumbs, eventsOf]);

  // ── Editing the selected clip ────────────────────────────────────────────────────────────────
  const patchSeg = useCallback((patch: Partial<Segment> | ((s: Segment) => Partial<Segment>), index?: number) => {
    setDraft((d) => {
      const i = index ?? Math.min(live.current.ai, d.segments.length - 1);
      if (i < 0 || !d.segments[i]) return d;
      return { ...d, segments: d.segments.map((s, j) => (j === i ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s)) };
    });
  }, [setDraft]);

  // ── Scenes ───────────────────────────────────────────────────────────────────────────────────
  const booted = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const pendingPlay = useRef(false);

  // Opening a replay: carry on with the video that has it, else start a new one from it (the one
  // there before is set aside, and can be brought back).
  const boot = useCallback(
    (s: ViewerScene) => {
      let index = 0;
      let aside: DraftState | null = null;
      let next: DraftState | null = null;
      setDraft((d) => {
        const i = d.segments.findIndex((x) => x.replayId === id);
        if (i >= 0) {
          index = i;
          next = d;
          return d;
        }
        if (d.segments.length) aside = d;
        next = { title: share?.title ?? '', aspect: DEFAULT_ASPECT, segments: [newSegment(id, s.playback.duration, replayTitle, 'cut')], savedId: null };
        return next;
      });
      setActive(index);
      setSetAside(aside);
      if (next) history.reset({ title: (next as DraftState).title, aspect: (next as DraftState).aspect, segments: (next as DraftState).segments });
      const t = Number(new URLSearchParams(window.location.search).get('t'));
      if (Number.isFinite(t) && t > 0) pendingSeek.current = Math.min(s.playback.duration, t * 1000);
    },
    [id, setDraft, share, replayTitle, history],
  );

  const bootRef = useRef(boot);
  useEffect(() => {
    bootRef.current = boot;
  });
  const onSceneFor = useCallback(
    (rid: number, s: ViewerScene | null) => {
      setScenes((m) => {
        const n = new Map(m);
        if (s) n.set(rid, s);
        else n.delete(rid);
        return n;
      });
      if (!s) return;
      // A clip added before its replay loaded guessed its length: keep it inside the replay.
      setDraft((d) => {
        const fitted = fitSegments(d.segments, (x) => (x === rid ? s.playback.duration : undefined));
        return fitted.some((x, i) => x !== d.segments[i]) ? { ...d, segments: fitted } : d;
      });
      if (rid === id && !booted.current) {
        booted.current = true;
        bootRef.current(s);
      }
    },
    [id, setDraft],
  );

  // The selected clip's scene takes over: the others pause; it goes where it was asked to.
  const scenesRef = useRef(scenes);
  useEffect(() => {
    scenesRef.current = scenes;
  });
  const segIn = seg?.inMs ?? 0;
  useEffect(() => {
    if (!pb) return;
    for (const s of scenesRef.current.values()) if (s.playback !== pb) s.playback.pause();
    const want = pendingSeek.current;
    pendingSeek.current = null;
    if (want != null) pb.seek(want);
    else {
      const t = pb.time();
      const s = live.current.seg;
      if (s && (t < s.inMs || t >= s.outMs)) pb.seek(s.inMs);
    }
    live.current.prev = pb.time();
    if (pendingPlay.current) {
      pendingPlay.current = false;
      pb.play();
    }
    // segIn: a new clip on the same replay is a new place to start.
  }, [pb, ai, segIn]);

  // ── Per frame: the clock, slow motion, freezes, playing through clips, the punch-in, the overlay ─
  const advance = useRef<() => void>(() => {});
  useEffect(() => {
    if (!pb) return;
    const fonts = pageFonts();
    const off = pb.onFrame((ms) => {
      const L = live.current;
      const sg = L.seg;
      if (!sg || L.scene?.playback !== pb || L.stilling) return;
      clock.set(L.start + Math.min(L.len, outAt(L.map, Math.max(sg.inMs, ms))));
      const isPlaying = pb.playing();
      setPlaying((p) => (p === isPlaying ? p : isPlaying || !!L.frozenUntil));
      if (L.scene && L.scene.cam.free !== L.free) {
        L.free = L.scene.cam.free;
        setFreeCam(L.free);
      }
      if (L.busy) return;
      // The replay itself stops at its last frame: a clip running to the replay's end plays on from there.
      const ranOut = !isPlaying && L.wasPlaying && !L.frozenUntil && ms >= sg.outMs - 2;
      L.wasPlaying = isPlaying;
      if (ranOut) {
        if (L.loop) {
          pb.seek(sg.inMs);
          pb.play();
        } else advance.current();
      }
      let nextBadge: string | null = null;
      if (L.frozenUntil) nextBadge = 'Freeze frame';
      else if (isPlaying) {
        const fx = freezeCrossed(sg.effects, L.prev, ms);
        if (fx) {
          pb.pause();
          pb.seek(fx.at);
          L.frozenUntil = performance.now() + fx.holdMs;
          L.prev = fx.at;
          nextBadge = 'Freeze frame';
          window.setTimeout(() => {
            if (!live.current.frozenUntil) return;
            live.current.frozenUntil = 0;
            pb.play();
          }, fx.holdMs);
        } else if (ms >= sg.outMs - 1) {
          if (L.loop) pb.seek(sg.inMs);
          else advance.current();
        } else {
          if (ms < sg.inMs - 1) pb.seek(sg.inMs);
          const r = rateAt(sg.effects, ms);
          const want = L.speed * r;
          if (Math.abs(pb.speed() - want) > 1e-6) pb.setSpeed(want);
          if (r < 0.999) nextBadge = `Slow motion ${Math.round(r * 100) / 100}x`;
        }
      }
      if (!L.frozenUntil) L.prev = ms;
      if (nextBadge !== L.badge) {
        L.badge = nextBadge;
        setBadge(nextBadge);
      }

      // The frame move (punch-in, push, pan, tilt, shake): a CSS transform on the stage, the very
      // matrix the export lays the frame through, in the crop's own pixels.
      const st = stage.current;
      const vp = viewport.current;
      const cr = crop.current;
      if (st && vp && cr) {
        const v = vp.getBoundingClientRect();
        const c = cr.getBoundingClientRect();
        const move = frameAt(sg.effects, ms, c.width / Math.max(1, c.height));
        if (move.scale > 1.0005 || move.rot || move.dx || move.dy) {
          const [a, b, cc, d, e, f] = frameMatrix(move, c.width, c.height);
          const ox = c.left - v.left;
          const oy = c.top - v.top;
          st.style.transform = `matrix(${a},${b},${cc},${d},${e + ox - (a * ox + cc * oy)},${f + oy - (b * ox + d * oy)})`;
        } else if (st.style.transform) st.style.transform = '';
        // Focus blur: a backdrop blur over the frame with the sharp spot cut out (the export blurs a copy the same way).
        const fb = focusEl.current;
        if (fb) {
          const fo = focusAt(sg.effects, ms);
          if (fo) {
            const r = fo.radius * Math.min(c.width, c.height);
            const mask = `radial-gradient(circle at ${fo.x * 100}% ${fo.y * 100}%, transparent ${r}px, black ${r * FOCUS_FEATHER}px)`;
            fb.style.display = '';
            fb.style.opacity = String(Math.min(1, fo.alpha));
            fb.style.backdropFilter = `blur(${Math.max(1, fo.blur * c.width).toFixed(1)}px)`;
            fb.style.setProperty('-webkit-backdrop-filter', fb.style.backdropFilter);
            fb.style.maskImage = mask;
            fb.style.setProperty('-webkit-mask-image', mask);
          } else if (fb.style.display !== 'none') fb.style.display = 'none';
        }
      }
      // Captions, letterbox and vignette: drawn by the export's own code onto a canvas over the frame.
      const oc = overlay.current;
      if (oc) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.round(oc.clientWidth * dpr));
        const h = Math.max(1, Math.round(oc.clientHeight * dpr));
        if (oc.width !== w || oc.height !== h) {
          oc.width = w;
          oc.height = h;
        }
        const ctx = oc.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          // Under the studio's own cameras: the clicks where they landed in the world, and the compact
          // interface, as the export draws them (studio/compose). The player's own view has the recorded ones.
          const sc = L.scene;
          const fill = reelFills(sg, L.ratio, L.own ?? undefined);
          if (sc && (sg.camera !== 'game' || fill)) {
            const mk = marksFor(sc);
            const at = sc.playback.time();
            const cam = sc.view.renderer.camera;
            if (mk && L.mouse && frameAt(sg.effects, at, L.ratio).scale <= 1.001) mk.crosses(fill)(ctx, cam, w, h, at);
            if (mk && sg.compact) mk.compact(ctx, cam, w, h, at);
          }
          drawFlash(ctx, w, h, sg.effects, ms);
          drawCaptions(ctx, w, h, captionsAt(sg.effects, ms), fonts, sg.look.letterbox, slidingBar(w, h, sg.effects, ms));
          drawLook(ctx, w, h, sg.look);
          drawFx(ctx, w, h, sg.effects, ms);
          // The transition, as the export draws it: a dip's veil, or the clip before's held last frame giving way.
          const m = sequenceAt(L.lengths, L.segs, L.start + Math.min(L.len, outAt(L.map, Math.max(sg.inMs, ms))));
          if (m.blend && m.index === L.ai) {
            const from = L.segs[m.blend.from];
            const still = from ? held.current.get(heldKey(from, L.aspect, L.ratio)) : undefined;
            if (still) drawOutgoing(ctx, w, h, m.blend.kind, m.blend.p, still);
            else drawVeil(ctx, w, h, 1 - m.blend.p, 0);
          }
          drawVeil(ctx, w, h, m.black, m.white);
          // The corner mark, where the video puts it (studio/reel markCorner).
          if (sc) {
            const c = markCorner(sg, L.ratio, L.own ?? undefined);
            const fr = replayFraming(sc.replay);
            // As the video does (studio/compose markPlace): beside the whole interface, in the game view's corner (or on the end card only).
            const cf = c === 'view' && fr.hasUi ? fr.frameOf(w, h) : null;
            const spot = cf ? markViewBox(cf.view, cf.frame, { w, h }) : undefined;
            const box = spot === 'corner' || (spot === null && !L.endOn) ? undefined : spot;
            drawMark(ctx, w, h, c === 'view' ? 'br' : c, fonts, box);
          }
        }
      }
    });
    return off;
  }, [pb, clock, marksFor]);

  // Camera presets drive the scene's camera after the viewer's own (the viewer's comes back on "game").
  // Picking a shot by hand glides into it; moving to another clip cuts, as the video does.
  const segCamera = seg?.camera ?? 'game';
  const lastAi = useRef(ai);
  useEffect(() => {
    const moved = lastAi.current !== ai;
    lastAi.current = ai;
    if (!scene || segCamera === 'game' || cineOn) return;
    const { renderer } = scene.view;
    const preset = segCamera as PresetId;
    const from: CameraPose | null = moved ? null : poseOf(renderer.camera, renderer.controls.target);
    const t0 = performance.now();
    scene.playback.follow(null);
    const hook = () => {
      const L = live.current;
      if (L.busy || !L.seg) return;
      const el = renderer.canvas;
      const ms = scene.playback.time();
      // A recorded camera path plays through its keys; a preset is worked out from the actors.
      let pose: CameraPose | null =
        segCamera === 'path'
          ? segmentPathPose(L.seg, ms, actorAim(scene.playback, (t) => scene.playback.actorsAt(t), L.seg.subject ?? 'me'))
          : poseAtTime([{ id: 'live', at: L.seg.inMs, preset }], shotContext(scene.playback, renderer, L.seg.subject ?? 'me', el.clientWidth / Math.max(1, el.clientHeight) || L.ratio, npcSizes(scene.replay, scene.cache)), ms, preset);
      if (!pose) return;
      if (from) {
        const f = (performance.now() - t0) / CAMERA_BLEND_MS;
        if (f < 1) pose = blendPose(from, pose, ease(f));
      }
      applyPose(renderer.camera, pose);
      renderer.controls.target.set(pose.target.x, pose.target.y, pose.target.z);
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      scene.follow(scene.me);
      if (scene.cam.recorded) scene.cam.useRecorded();
    };
  }, [scene, segCamera, ai, cineOn]);

  // A vertical or square video on the player's own camera: their recorded camera exactly, cropped to
  // the frame round their character and what they fight (studio/reel.ts), as the export draws it.
  // Steering by hand takes over (the whole picture) until "Player's camera".
  const fills = !!seg && reelFills(seg, ratio, own ?? undefined);
  useEffect(() => {
    if (!scene || segCamera !== 'game' || !fills || cineOn) return;
    const { renderer } = scene.view;
    const r = reelOf(scene);
    const hook = () => {
      const L = live.current;
      if (L.busy || !L.seg || scene.cam.free) {
        clearCrop(renderer.camera);
        return;
      }
      const el = renderer.canvas;
      const a = el.clientWidth / Math.max(1, el.clientHeight) || L.ratio;
      const c = r.crop(L.seg.inMs, scene.playback.time(), a, L.seg, L.seg.subject);
      if (!c) return clearCrop(renderer.camera);
      applyCrop(renderer.camera, c.look, c.crop, a);
      const f = c.look.forward;
      renderer.controls.target.set(c.look.position.x + f.x * 8, c.look.position.y + f.y * 8, c.look.position.z + f.z * 8);
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      clearCrop(renderer.camera);
    };
  }, [scene, segCamera, fills, cineOn, reelOf]);

  // Fullscreen follows the browser's own state (Escape leaves it too).
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === viewport.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void viewport.current?.requestFullscreen?.().catch(() => {});
  }, []);

  // ── Moving about the video ───────────────────────────────────────────────────────────────────

  /** Selects clip `i`, its scene at scene ms `at` (its start by default), playing on if asked. */
  const goTo = useCallback(
    (i: number, at?: number, play = false) => {
      const s = segs[i];
      if (!s) return;
      live.current.frozenUntil = 0;
      if (i === ai && pb) {
        pb.seek(at ?? s.inMs);
        live.current.prev = pb.time();
        if (play) pb.play();
        return;
      }
      pb?.pause();
      pendingSeek.current = at ?? s.inMs;
      pendingPlay.current = play;
      setActive(i);
      setSelectedFx(null);
      clock.set((starts[i] ?? 0) + (at != null ? Math.min(lengths[i], outAt(maps[i], at)) : 0));
    },
    [segs, ai, pb, starts, lengths, maps, clock],
  );
  useEffect(() => {
    advance.current = () => {
      if (!pb) return;
      if (ai + 1 < segs.length) {
        // Into a blend: hold this clip's last frame for it (made now if the idle pass hasn't yet).
        if (isBlend(segs[ai + 1].transition)) {
          pb.pause();
          makeHeld(ai);
        }
        goTo(ai + 1, undefined, true);
      } else {
        pb.pause();
        pb.seek(Math.max(segs[ai].inMs, segs[ai].outMs - 1));
      }
    };
  });

  /** Seeks to output ms `t` of the whole video. */
  const seek = useCallback(
    (t: number) => {
      if (!segs.length) return;
      const at = sequenceAt(lengths, transitions, Math.min(Math.max(0, t), Math.max(0, total - 1)));
      const s = sceneAt(maps[at.index], at.local).sceneMs;
      goTo(at.index, s, at.index !== ai && !!pb?.playing());
      clock.set(t);
    },
    [segs.length, lengths, transitions, total, maps, goTo, ai, pb, clock],
  );
  const seekScene = useCallback(
    (ms: number) => {
      if (!pb || !seg) return;
      live.current.frozenUntil = 0;
      pb.seek(Math.min(seg.outMs, Math.max(seg.inMs, ms)));
      live.current.prev = pb.time();
    },
    [pb, seg],
  );
  const togglePlay = useCallback(() => {
    if (!pb || !seg) return;
    const L = live.current;
    if (L.frozenUntil) {
      L.frozenUntil = 0;
      pb.pause();
    } else if (pb.playing()) pb.pause();
    else {
      const t = pb.time();
      if (t >= seg.outMs - 1) {
        if (ai + 1 < segs.length && !L.loop) return goTo(ai + 1, undefined, true);
        if (!L.loop && segs.length > 1) return goTo(0, undefined, true);
        pb.seek(seg.inMs);
      } else if (t < seg.inMs) pb.seek(seg.inMs);
      L.prev = pb.time();
      pb.play();
    }
    setPlaying(pb.playing());
  }, [pb, seg, ai, segs.length, goTo]);
  const step = useCallback(
    (dir: 1 | -1, big = false) => {
      if (!pb) return;
      pb.pause();
      if (big) seekScene(pb.time() + dir * 1000);
      else seekScene(pb.tickTime(pb.tickAt(pb.time() + 1) + dir));
    },
    [pb, seekScene],
  );
  const jumpEvent = useCallback(
    (dir: 1 | -1) => {
      if (!pb || !seg) return;
      const shown = new Set(EVENT_KINDS.filter((k) => !hiddenKinds.has(k)));
      const e = nearestEvent(
        events.filter((x) => x.at >= seg.inMs && x.at <= seg.outMs),
        pb.time(),
        dir,
        shown,
      );
      if (e) {
        // A moment is easier to read from a beat before it.
        seekScene(Math.max(seg.inMs, e.at - 300));
        flash(e.label);
      }
    },
    [pb, seg, events, hiddenKinds, seekScene, flash],
  );
  const setInHere = useCallback(() => {
    if (!pb || !seg) return;
    patchSeg({ inMs: Math.min(Math.round(pb.time()), seg.outMs - TICK) });
  }, [pb, seg, patchSeg]);
  const setOutHere = useCallback(() => {
    if (!pb || !seg) return;
    patchSeg({ outMs: Math.max(Math.round(pb.time()), seg.inMs + TICK) });
  }, [pb, seg, patchSeg]);
  const changeSpeed = useCallback(
    (s: number) => {
      setSpeed(s);
      if (pb && seg) pb.setSpeed(s * rateAt(seg.effects, pb.time()));
    },
    [pb, seg],
  );

  // ── Clips in the video ───────────────────────────────────────────────────────────────────────

  const addReplay = (r: { id: number; title: string; ticks: number | null }, index = segs.length) => {
    if (segs.length >= MAX_SEGMENTS) return flash(`A video holds ${MAX_SEGMENTS} clips`);
    const srcs = sourcesOf(segs);
    if (!srcs.includes(r.id) && srcs.length >= MAX_SOURCES) return flash(`Up to ${MAX_SOURCES} replays in one video`);
    // Its real length once loaded; until then a guess from its ticks (trimmed to fit when it loads).
    const len = durationOf(r.id) ?? Math.max(1200, Math.min(60_000, (r.ticks ?? 20) * 600));
    const at = Math.min(Math.max(0, index), segs.length);
    setDraft((d) => {
      const list = [...d.segments];
      list.splice(at, 0, newSegment(r.id, len, r.title, at ? 'fade' : 'cut'));
      if (at === 0 && list[1]) list[1] = { ...list[1], transition: list[1].transition === 'cut' ? 'fade' : list[1].transition };
      return { ...d, segments: list };
    });
    pb?.pause();
    pendingSeek.current = 0;
    setActive(at);
    setSelectedFx(null);
    flash(`Added ${r.title}`);
  };
  const moveClip = (from: number, to: number) => {
    setDraft((d) => ({ ...d, segments: moveSegment(d.segments, from, to) }));
    setActive(activeAfterMove(ai, from, to));
  };
  const removeClip = (i: number) => {
    if (segs.length <= 1) return flash('A video needs at least one clip');
    setDraft((d) => ({ ...d, segments: d.segments.filter((_, j) => j !== i) }));
    if (i < ai || (i === ai && ai === segs.length - 1)) setActive(Math.max(0, ai - 1));
    setSelectedFx(null);
    setSelectedTr(null);
  };
  const duplicateClip = (i: number) => {
    const next = duplicateSegment(segs, i);
    if (!next) return flash(`A video holds ${MAX_SEGMENTS} clips`);
    setDraft((d) => ({ ...d, segments: duplicateSegment(d.segments, i) ?? d.segments }));
    if (i < ai) setActive(ai + 1);
    flash('Duplicated');
  };
  /** Scene ms of the playhead inside clip i, or null when the playhead isn't in it or a split there is too close to an end. */
  const splitPoint = (i: number): number | null => {
    const s = segs[i];
    if (!s) return null;
    let at: number;
    if (i === ai && pb) at = pb.time();
    else {
      const m = sequenceAt(lengths, segs, clock.get());
      if (m.index !== i || !maps[i]) return null;
      at = sceneAt(maps[i], m.local).sceneMs;
    }
    return canSplit(s, at, segs.length) ? Math.round(at) : null;
  };
  const splitClip = (i: number) => {
    const at = splitPoint(i);
    if (at == null) return flash('Put the playhead inside the clip to split it');
    setDraft((d) => ({ ...d, segments: splitSegment(d.segments, i, at) ?? d.segments }));
    if (i < ai) setActive(ai + 1);
    flash('Split');
  };
  const setTransition = (i: number, patch: { transition?: Transition; transitionMs?: number }) => patchSeg(patch, i);
  const openReplay = (rid: number) => window.open(`/replay/${rid}`, '_blank', 'noopener');

  // ── Voice clips: recorded or added at the playhead, played with the video, mixed into the export ──
  const voiceFile = useRef<HTMLInputElement>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const addVoice = async (blob: Blob, name: string, at: number) => {
    const err = await voice.add(blob, name, at);
    flash(err ?? `Added ${name}`);
  };
  const toggleRecord = async () => {
    if (rec.current) {
      if (rec.current.state === 'recording') rec.current.stop();
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return flash('This browser can’t record sound');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return flash('No microphone, or it wasn’t allowed');
    }
    const r = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const at = Math.round(clock.get());
    const n = voice.clips.length + 1;
    const limit = window.setTimeout(() => r.state === 'recording' && r.stop(), VOICE_CLIP_MAX_MS);
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    r.onstop = () => {
      window.clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      rec.current = null;
      setRecording(false);
      if (chunks.length) void addVoice(new Blob(chunks, { type: r.mimeType || 'audio/webm' }), `Voice ${n}`, at);
    };
    rec.current = r;
    r.start();
    setRecording(true);
    // Talk over the video as it plays.
    if (pb && !pb.playing()) togglePlay();
  };
  useEffect(() => () => rec.current?.stop(), []);
  // Played in step with the video's clock; each one re-seeks when it drifts.
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  useEffect(() => {
    const m = audioEls.current;
    for (const [vid, blob] of voice.blobs) {
      if (m.has(vid)) continue;
      const el = new Audio(URL.createObjectURL(blob));
      el.preload = 'auto';
      m.set(vid, el);
    }
    for (const [vid, el] of [...m]) {
      if (voice.blobs.has(vid)) continue;
      el.pause();
      URL.revokeObjectURL(el.src);
      m.delete(vid);
    }
  }, [voice.blobs]);
  useEffect(
    () => () => {
      for (const el of audioEls.current.values()) {
        el.pause();
        URL.revokeObjectURL(el.src);
      }
      audioEls.current.clear();
    },
    [],
  );
  useEffect(() => {
    const on = playing && !job;
    const sync = () => {
      const sounding = new Map(voicesAt(voice.clips, clock.get()).map((v) => [v.clip.id, v]));
      for (const [vid, el] of audioEls.current) {
        const v = sounding.get(vid);
        if (!on || !v) {
          if (!el.paused) el.pause();
          continue;
        }
        el.volume = Math.min(1, v.clip.volume);
        if (el.playbackRate !== speed) el.playbackRate = speed;
        const want = v.pos / 1000;
        if (el.paused || Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
        if (el.paused) void el.play().catch(() => {});
      }
    };
    sync();
    return clock.subscribe(sync);
  }, [clock, playing, job, speed, voice.clips]);
  const voiceMenu = (vid: string, e: Pt) => {
    const c = voice.clips.find((x) => x.id === vid);
    if (!c) return;
    openMenu(e, c.name, [
      { label: 'Edit', onSelect: () => setSelectedVoice(vid) },
      { label: 'Move to playhead', onSelect: () => voice.update(vid, { at: Math.round(clock.get()) }) },
      { label: 'Remove', danger: true, onSelect: () => removeVoice(vid) },
    ]);
  };
  const removeVoice = (vid: string) => {
    voice.remove(vid);
    if (selectedVoice === vid) setSelectedVoice(null);
  };
  const selVoice = voice.clips.find((c) => c.id === selectedVoice) ?? null;

  // ── Caption files ────────────────────────────────────────────────────────────────────────────
  const captionFile = useRef<HTMLInputElement>(null);
  const importCaptions = async (f: File) => {
    if (f.size > SUBTITLE_FILE_MAX) return flash(`Caption files up to ${Math.round(SUBTITLE_FILE_MAX / 1024)} KB`);
    const r = parseSubtitles(await f.text());
    if (!r.ok) return flash(r.error);
    const placed = placeCues(r.cues, segs);
    let added = 0;
    let left = 0;
    const next = segs.map((s, i) => {
      const room = Math.max(0, MAX_EFFECTS - s.effects.length);
      const take = (placed[i] ?? []).slice(0, room);
      added += take.length;
      left += (placed[i]?.length ?? 0) - take.length;
      return take.length ? { ...s, effects: sortEffects([...s.effects, ...take]) } : s;
    });
    if (!added) return flash('None of those captions fall inside the video');
    setDraft((d) => ({ ...d, segments: next }));
    setMode('edit');
    flash(`Added ${added} caption${added === 1 ? '' : 's'}${left + r.dropped ? `, ${left + r.dropped} left out` : ''}`);
  };
  const hasCaptions = segs.some((s) => s.effects.some((e) => e.kind === 'caption'));
  const exportCaptions = () => {
    const cues = sequenceCues(segs);
    if (!cues.length) return flash('No captions to save');
    const url = URL.createObjectURL(new Blob([toSrt(cues)], { type: 'application/x-subrip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName(projectTitle || replayTitle)}.srt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  // ── Right-click menus ────────────────────────────────────────────────────────────────────────
  type Pt = { clientX: number; clientY: number; currentTarget: EventTarget; preventDefault: () => void };
  const openMenu = (e: Pt, label: string, items: MenuItem[]) => {
    e.preventDefault();
    setMenu({ ...menuPoint(e), label, items });
  };
  const transitionItems = (i: number): MenuItem[] => {
    const s = segs[i];
    if (!s) return [];
    const ms = transitionMsOf(s);
    return [
      ...TRANSITIONS.map((t): MenuItem => ({ label: TRANSITION_LABELS[t], checked: s.transition === t, onSelect: () => setTransition(i, { transition: t }) })),
      'separator',
      { heading: 'Length' },
      ...TRANSITION_PICKS.map((v): MenuItem => ({ label: `${(v / 1000).toFixed(1)} s`, checked: s.transition !== 'cut' && ms === v, disabled: s.transition === 'cut', onSelect: () => setTransition(i, { transitionMs: v }) })),
    ];
  };
  const clipMenu = (i: number, e: Pt) => {
    const s = segs[i];
    if (!s) return;
    const at = splitPoint(i);
    openMenu(e, `Clip ${i + 1}`, [
      { label: 'Jump to start', onSelect: () => goTo(i) },
      { label: 'Split at playhead', hint: at != null ? formatClock(at) : undefined, disabled: at == null, onSelect: () => splitClip(i) },
      { label: 'Duplicate', disabled: segs.length >= MAX_SEGMENTS, onSelect: () => duplicateClip(i) },
      { label: 'Move left', disabled: i === 0, onSelect: () => moveClip(i, i - 1) },
      { label: 'Move right', disabled: i === segs.length - 1, onSelect: () => moveClip(i, i + 1) },
      ...(i > 0 ? (['separator', { heading: 'Transition before' }, ...transitionItems(i)] as MenuItem[]) : []),
      'separator',
      { label: 'Open source replay', onSelect: () => openReplay(s.replayId) },
      { label: 'Remove', danger: true, disabled: segs.length <= 1, onSelect: () => removeClip(i) },
    ]);
  };
  const transitionMenu = (i: number, e: Pt) =>
    openMenu(e, `Transition into clip ${i + 1}`, [{ heading: `Into clip ${i + 1}` }, ...transitionItems(i), 'separator', { label: 'Edit in the inspector', onSelect: () => setSelectedTr(i) }]);
  const effectMenu = (i: number, fxId: string, e: Pt) => {
    const fx = segs[i]?.effects.find((x) => x.id === fxId);
    if (!fx) return;
    openMenu(e, 'Effect', [
      {
        label: 'Edit',
        onSelect: () => {
          if (i !== ai) goTo(i);
          setSelectedFx(fxId);
          pickMode('edit');
        },
      },
      { label: 'Duplicate', onSelect: () => duplicateEffect(i, fxId) },
      { label: 'Remove', danger: true, onSelect: () => removeEffectAt(i, fxId) },
    ]);
  };
  const replayMenu = (r: { id: number; title: string; ticks: number | null }, e: Pt) =>
    openMenu(e, r.title, [
      { label: 'Add to end', disabled: segs.length >= MAX_SEGMENTS, onSelect: () => addReplay(r) },
      { label: 'Add after selected', disabled: segs.length >= MAX_SEGMENTS, onSelect: () => addReplay(r, ai + 1) },
      { label: 'Open', onSelect: () => openReplay(r.id) },
    ]);

  const newProject = () => {
    const s = scenes.get(id);
    if (!s) return;
    if (segs.length) setSetAside(draft);
    const next: DraftState = { title: replayTitle, aspect: DEFAULT_ASPECT, segments: [newSegment(id, s.playback.duration, replayTitle, 'cut')], savedId: null };
    setDraft(next);
    setActive(0);
    flash('New video');
  };

  // ── Effects ──────────────────────────────────────────────────────────────────────────────────

  const addEffect = (k: EffectKind) => {
    if (!pb || !seg) return;
    const fx = newEffect(k, Math.max(seg.inMs, pb.time()), seg.outMs);
    patchSeg((s) => ({ effects: sortEffects([...s.effects, fx]) }));
    setSelectedFx(fx.id);
    setMode('edit');
  };
  const savePreset = (fx: Effect) => {
    const n = presets.filter((x) => x.fx.kind === fx.kind).length + 1;
    const p = presetOf(`${EFFECT_LABELS[fx.kind]} ${n}`, fx);
    storePresets(withPreset(presets, p));
    flash(`Saved preset “${p.name}”`);
  };
  const addPreset = (name: string) => {
    const p = presets.find((x) => x.name === name);
    if (!p || !pb || !seg) return;
    const fx = applyPreset(p, Math.max(seg.inMs, pb.time()), seg.outMs);
    if (!fx) return flash('No room for it here');
    patchSeg((s) => ({ effects: sortEffects([...s.effects, fx]) }));
    setSelectedFx(fx.id);
  };
  const deletePreset = (name: string) => storePresets(presets.filter((x) => x.name !== name));

  // ── Cinematic camera and recorded camera paths ──────────────────────────────────────────────
  const recAi = useRef(0);
  const finishPathRef = useRef<() => void>(() => {});
  /** The speed the transport had before a recording slowed it (restored after). */
  const speedBeforeRec = useRef<number | null>(null);
  const startPose = useRef<RigState | null>(null);
  const lastSample = useRef(-Infinity);
  const subjectAimOf = (s: Segment) => (scene ? actorAim(scene.playback, (t) => scene.playback.actorsAt(t), withSubject(s).subject ?? 'me') : null);
  const stopFlying = () => {
    if (recPath) {
      pb?.pause();
      finishPath();
    } else setCineOn(false);
  };
  const cine = useCinematicCamera(scene, {
    on: cineOn && !job,
    smoothing,
    area: viewport,
    recording: recPath,
    rate: Number(recRate),
    startPose,
    onSample: (k) => {
      // A recording belongs to the clip it started on: playing on into the next one (or looping back) ends it.
      if (live.current.ai !== recAi.current || k.t < lastSample.current - 50) {
        window.setTimeout(() => finishPathRef.current(), 0);
        return;
      }
      lastSample.current = k.t;
      pathSamples.current.push(k);
    },
    onEscape: () => stopFlying(),
    onKeyframe: () => addKeyframe(),
  });
  const finishPath = useCallback(() => {
    const samples = pathSamples.current;
    pathSamples.current = [];
    setRecPath(false);
    if (speedBeforeRec.current != null) {
      changeSpeed(speedBeforeRec.current);
      speedBeforeRec.current = null;
    }
    // Off with the hands: the recorded move plays straight back.
    setCineOn(false);
    if (samples.length < 2) return flash('Nothing recorded: play the clip while you fly');
    patchSeg(
      (s) => ({
        path: mergeRecording(s.path, samples),
        camera: 'path',
        // A hand-flown move always gets some smoothing (keyframes alone may have had none).
        pathStyle: { ...RAW_STYLE, ease: true, ...s.pathStyle, smooth: s.pathStyle?.smooth || smoothing || 0.55 },
      }),
      recAi.current,
    );
    flash('Camera path recorded: smoothed and played back at full speed');
  }, [patchSeg, flash, changeSpeed, smoothing]);
  useEffect(() => {
    finishPathRef.current = () => {
      if (recPath) finishPath();
    };
  });
  /** The camera now, as a rig pose. */
  const cameraNow = (): RigState | null => {
    if (!scene) return null;
    const cam = scene.view.renderer.camera;
    const a = anglesOf(cam.getWorldDirection(cam.position.clone()));
    return { x: cam.position.x, y: cam.position.y, z: cam.position.z, yaw: a.yaw, pitch: a.pitch, fov: cam.fov };
  };
  /** The clip's path pose at scene ms t (where flying picks up from, so a re-flown stretch starts on the old path). */
  const pathRigAt = (s: Segment, t: number): RigState | null => {
    if (s.camera !== 'path' || !s.path?.length) return null;
    const p = segmentPathPose(s, t, subjectAimOf(s));
    if (!p) return null;
    const a = anglesOf({ x: p.target.x - p.position.x, y: p.target.y - p.position.y, z: p.target.z - p.position.z });
    return { ...p.position, yaw: a.yaw, pitch: a.pitch, fov: p.fov };
  };
  const toggleRecordPath = () => {
    if (!pb || !seg) return;
    if (recPath) {
      pb.pause();
      return finishPath();
    }
    let from = pb.time();
    if (recRange === 'clip' || from >= seg.outMs - 300 || from < seg.inMs) {
      from = seg.inMs;
      seekScene(from);
    }
    pathSamples.current = [];
    lastSample.current = -Infinity;
    recAi.current = ai;
    startPose.current = pathRigAt(seg, from);
    if (speedBeforeRec.current == null) speedBeforeRec.current = speed;
    changeSpeed(Number(recRate));
    setCineOn(true);
    setRecPath(true);
    if (!pb.playing()) togglePlay();
  };
  const toggleFly = (v: boolean) => {
    if (!v) return stopFlying();
    startPose.current = seg && pb ? pathRigAt(seg, pb.time()) : null;
    setCineOn(true);
  };
  // The clip stopping (its end, a pause, another clip) ends the recording.
  const recRolling = useRef(false);
  useEffect(() => {
    if (!recPath) recRolling.current = false;
    else if (playing) recRolling.current = true;
    else if (recRolling.current) finishPath();
  }, [recPath, playing, finishPath]);
  /** A keyframe at the playhead where the camera is now (flying or not): the clip then plays its path. */
  const addKeyframe = () => {
    if (!pb || !seg || recPath) return;
    const c = cameraNow();
    if (!c) return;
    const t = Math.round(Math.min(seg.outMs, Math.max(seg.inMs, pb.time())));
    const had = seg.path?.length ?? 0;
    const path = addKey(seg.path, { t, ...c });
    patchSeg((s) => ({ path, camera: 'path', pathStyle: s.pathStyle ?? { ...RAW_STYLE, ease: true } }));
    setSelectedKey({ i: ai, k: path.findIndex((k) => k.t === t) });
    flash(path.length > had ? `Keyframe ${path.length} added at ${formatClock(t)}` : `Keyframe at ${formatClock(t)} updated`);
  };
  const changePathStyle = (patch: Partial<PathStyle>) => patchSeg((s) => ({ pathStyle: { ...(s.pathStyle ?? RAW_STYLE), ...patch } }));
  const changeSmoothing = (v: number) => {
    setSmoothing(v);
    if (seg?.path?.length) changePathStyle({ smooth: v });
  };
  const moveCamKey = (i: number, k: number, t: number) => {
    const s = segs[i];
    if (!s?.path) return;
    patchSeg({ path: moveKey(s.path, k, t) }, i);
  };
  const deleteCamKey = () => {
    if (!selectedKey) return;
    const s = segs[selectedKey.i];
    if (!s?.path) return;
    const next = deleteKey(s.path, selectedKey.k);
    if (!next) return clearPath();
    patchSeg({ path: next }, selectedKey.i);
    setSelectedKey(null);
  };
  const clearPath = () => {
    patchSeg((s) => ({ path: undefined, pathStyle: undefined, camera: s.camera === 'path' ? 'game' : s.camera }));
    setSelectedKey(null);
  };
  const changeEffect = (e: Effect, index = ai) => patchSeg((s) => ({ effects: sortEffects(s.effects.map((x) => (x.id === e.id ? e : x))) }), index);
  const removeEffect = (fxId: string) => removeEffectAt(ai, fxId);
  const removeEffectAt = (i: number, fxId: string) => {
    patchSeg((s) => ({ effects: s.effects.filter((x) => x.id !== fxId) }), i);
    if (selectedFx === fxId) setSelectedFx(null);
  };
  /** A copy of an effect right after the original when it fits in the clip, else on top of it. */
  const duplicateEffect = (i: number, fxId: string) => {
    const s = segs[i];
    const fx = s?.effects.find((x) => x.id === fxId);
    if (!s || !fx) return;
    const id = newEffectId();
    let copy: Effect;
    if (fx.kind === 'freeze') copy = { ...fx, id, at: fx.at + 600 <= s.outMs ? fx.at + 600 : fx.at };
    else {
      const len = fx.to - fx.from;
      copy = fx.to + len <= s.outMs ? { ...fx, id, from: fx.to, to: fx.to + len } : { ...fx, id };
    }
    patchSeg((x) => ({ effects: sortEffects([...x.effects, copy]) }), i);
    if (i !== ai) goTo(i);
    setSelectedFx(id);
  };
  const youOnScreen = () => {
    if (!scene || !crop.current || !viewport.current) return null;
    const p = scene.playback.actorPosition(scene.me ?? 'me');
    if (!p) return null;
    p.y += 0.9;
    p.project(scene.view.renderer.camera);
    const v = viewport.current.getBoundingClientRect();
    const c = crop.current.getBoundingClientRect();
    const px = ((p.x + 1) / 2) * v.width + v.left;
    const py = ((1 - p.y) / 2) * v.height + v.top;
    return { x: Math.min(1, Math.max(0, (px - c.left) / c.width)), y: Math.min(1, Math.max(0, (py - c.top) / c.height)) };
  };

  // The recorded mouse only lines up with the player's own, unsteered, un-zoomed view.
  const pointerGate = useCallback((rid: number) => {
    const L = live.current;
    const s = L.seg;
    if (!s || s.replayId !== rid || !L.scene) return false;
    if (reelFills(s, L.ratio, L.own ?? undefined)) return false;
    return pointerShown({ mouse: L.mouse, camera: s.camera, recorded: !!L.scene.cam.recorded, free: L.scene.cam.free, zoom: frameAt(s.effects, L.scene.playback.time(), L.ratio).scale });
  }, []);
  const mouseHiddenBy = !seg ? null : fills || seg.camera !== 'game' || freeCam ? `${fills ? 'In a cropped video' : seg.camera !== 'game' ? 'Under this shot' : 'With the camera turned by hand'} the cursor is left out and clicks show where they landed in the world (not while the picture is pushed in).` : null;

  // ── Output ───────────────────────────────────────────────────────────────────────────────────

  const projectTitle = draft.title.trim();
  const branding: Branding = { title: projectTitle || undefined, titleCard: titleOn, endCard: endOn, clanName: share?.clanName ?? undefined };
  const outLen = outputLength(total, branding);
  const clipOutLen = outputLength(lengths[ai] ?? 0, branding);
  const fileName = (stem: string) => `anvil-${(stem || 'video').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'video'}`;
  /** The game sound's lanes for an export, from the sound mix (components/replay3d/SoundControls). */
  const gameLanes = () => {
    const p = getSoundPrefs();
    return { effects: p.effectsMuted ? 0 : p.effects, area: p.areaMuted ? 0 : p.area, music: p.musicMuted ? 0 : p.music, musicOn: p.musicInExport };
  };
  const openJob = (what: 'video' | 'clip', mode: 'preview' | 'export') => {
    if (!ready || !seg) return;
    pb?.pause();
    setJob({ mode, segments: (what === 'video' ? segs : [{ ...seg, transition: 'cut' as const }]).map(withSubject), aspect, canvas: ownCanvas ?? undefined, quality, branding, name: fileName(projectTitle || replayTitle), voice: what === 'video' && voice.clips.length ? { clips: voice.clips, blobs: voice.blobs } : undefined, mouse: mouse && !freeCam, game: gameLanes(), audio: what === 'video' ? draft.audio : withoutRanges(draft.audio) });
  };

  // ── Keyboard ─────────────────────────────────────────────────────────────────────────────────

  const keyActions = useRef<(e: KeyboardEvent) => void>(() => {});
  const onKey = (e: KeyboardEvent) => {
    if (job) return;
    const t = e.target as HTMLElement | null;
    if (typingIn(t) || menu) return;
    const k = e.key;
    // Flying the camera takes the keyboard: no studio shortcut but undo (and that not mid-recording).
    if (cineOn && (recPath || !(e.ctrlKey || e.metaKey))) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'Z' || k === 'y')) {
      e.preventDefault();
      if (k === 'y' || e.shiftKey) history.redo();
      else history.undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !pb || !seg) return;
    const onCanvas = t?.tagName === 'CANVAS';
    const handled = () => e.preventDefault();
    if (k === ' ' || k === 'k' || k === 'K') {
      handled();
      togglePlay();
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !onCanvas && !t?.closest('[role="slider"],[role="radiogroup"],[role="tablist"]')) {
      handled();
      step(k === 'ArrowRight' ? 1 : -1, e.shiftKey);
    } else if (k === ',' || k === '.') {
      handled();
      step(k === '.' ? 1 : -1);
    } else if (k === '[' || k === ']') {
      handled();
      jumpEvent(k === ']' ? 1 : -1);
    } else if (k === 'i' || k === 'I') {
      handled();
      setInHere();
    } else if (k === 'o' || k === 'O') {
      handled();
      setOutHere();
    } else if (k === 'Home') {
      handled();
      seekScene(seg.inMs);
    } else if (k === 'End') {
      handled();
      seekScene(seg.outMs);
    } else if (k === 'l' || k === 'L') {
      handled();
      setLoop((v) => !v);
    } else if (k === 'h' || k === 'H') {
      handled();
      patchSeg((s) => ({ hud: !s.hud }));
    } else if (k === 'm' || k === 'M') {
      handled();
      setMouse((v) => !v);
    } else if (k === 'f' || k === 'F') {
      handled();
      toggleFullscreen();
    } else if ((k === 'Delete' || k === 'Backspace') && selectedKey && !selectedFx) {
      handled();
      deleteCamKey();
    } else if ((k === 'Delete' || k === 'Backspace') && selectedFx) {
      handled();
      removeEffect(selectedFx);
    } else if ((k === 'Delete' || k === 'Backspace') && selectedVoice) {
      handled();
      removeVoice(selectedVoice);
    } else if (k === 'c' || k === 'C') {
      handled();
      const i = choices.findIndex((c) => c.value === seg.camera);
      const next = choices[(i + 1) % choices.length];
      patchSeg({ camera: next.value });
      flash(next.label);
    } else if (/^[1-9]$/.test(k)) {
      const c = choices[Number(k) - 1];
      if (c) {
        handled();
        patchSeg({ camera: c.value });
        flash(c.label);
      }
    } else if (k === '-' || k === '=' || k === '+') {
      handled();
      const i = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
      const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? 2 : i) + (k === '-' ? -1 : 1)))];
      changeSpeed(next);
      flash(`${next}x`);
    } else if (k === '?') {
      handled();
      setHelp((v) => !v);
    } else if (k === 'Escape' && help) setHelp(false);
  };
  useEffect(() => {
    keyActions.current = onKey;
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyActions.current(e);
    // Space is play and pause wherever focus is. Caught before anything else sees it: a button left
    // focused by a click (Add, a clip in the list) would otherwise take Space as another click, adding
    // the replay again or jumping to that clip instead of playing on from the playhead.
    const spaceGuard = (e: KeyboardEvent) => e.key === ' ' && !live.current.cine && !e.ctrlKey && !e.metaKey && !e.altKey && !typingIn(e.target) && !live.current.busy && !(e.target as HTMLElement | null)?.closest?.('[data-studio-menu],[role="dialog"]');
    const onSpaceDown = (e: KeyboardEvent) => {
      if (!spaceGuard(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) keyActions.current(e);
    };
    const onSpaceUp = (e: KeyboardEvent) => {
      if (spaceGuard(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onSpaceDown, true);
    window.addEventListener('keyup', onSpaceUp, true);
    window.addEventListener('keydown', on);
    return () => {
      window.removeEventListener('keydown', onSpaceDown, true);
      window.removeEventListener('keyup', onSpaceUp, true);
      window.removeEventListener('keydown', on);
    };
  }, []);

  // ── Layout ───────────────────────────────────────────────────────────────────────────────────

  const look = seg?.look ?? DEFAULT_LOOK;
  const grade = GRADE_PRESETS[look.grade];
  // The video's frame inside the 16:9 viewport: the whole of it, or a box of the video's shape with the rest dimmed.
  const fullFrame = Math.abs(ratio - 16 / 9) < 0.01;
  const cropStyle: React.CSSProperties = fullFrame
    ? { inset: 0 }
    : ratio > 16 / 9
      ? { left: 0, right: 0, top: '50%', transform: 'translateY(-50%)', aspectRatio: String(ratio), maxHeight: '100%' }
      : { top: 0, bottom: 0, left: '50%', transform: 'translateX(-50%)', aspectRatio: String(ratio), maxWidth: '100%' };
  const camLabel = choices.find((c) => c.value === seg?.camera)?.label ?? '';
  const playhead = () => pb?.time() ?? 0;
  const modeNow: Mode = narrow === 'media' ? mode : narrow;
  const pickMode = (m: Mode) => {
    setMode(m);
    setNarrow(m);
  };
  const exportMenu = {
    aspect,
    onAspect: (a: AspectId) => setDraft((d) => ({ ...d, aspect: a })),
    quality,
    onQuality: setQuality,
    outLength: clipOutLen,
    sequenceCount: segs.length,
    sequenceLength: outLen,
    disabled: !ready,
    onExport: () => openJob('video', 'export'),
    onPreview: () => openJob('clip', 'preview'),
    onExportClip: () => openJob('clip', 'export'),
    onPreviewSequence: () => openJob('video', 'preview'),
  };

  // Each track on its own (lib/voice): the replays' recorded voice in the preview, every track at the studio's settings.
  const voiceKinds = useStudioVoice({ segs, lengths, scenes, clock, playing: playing && !job, speed, settings: draft.audio, enabled: !fixture && voiceOn() });

  const transport = (overlayed: boolean) => (
    <Transport
      clock={clock}
      heardDefault={[...scenes.values()].some((s) => s.audio?.ownerHeard)}
      total={total}
      ready={ready}
      playing={playing}
      onPlay={togglePlay}
      onStep={(d) => step(d)}
      onJump={jumpEvent}
      clipIndex={ai}
      clipCount={segs.length}
      cameraLabel={camLabel}
      badge={badge}
      speed={speed}
      onSpeed={changeSpeed}
      loop={loop}
      onLoop={() => setLoop((v) => !v)}
      fullscreen={fullscreen}
      onFullscreen={toggleFullscreen}
      aspect={ASPECT_SHORT[aspect]}
      overlay={overlayed}
      tracks={<StudioTracks clock={clock} total={total} settings={draft.audio} onChange={(a) => setDraft((d) => ({ ...d, audio: a }))} voiceKinds={voiceOn() ? voiceKinds : []} />}
    />
  );

  const media = (
    <MediaPanel
      replayId={id}
      replayTitle={replayTitle}
      active={ai}
      onSelect={(i) => goTo(i)}
      onAddReplay={(r) => addReplay(r)}
      durationOf={durationOf}
      draft={draft}
      setDraft={setDraft}
      lengths={lengths}
      signedIn={signedIn}
      ready={!!scenes.get(id)}
      onSaved={setSaveState}
      onNew={newProject}
      thumbOf={thumbOf}
      onClipMenu={clipMenu}
      onReplayMenu={replayMenu}
    />
  );

  const inspector = seg ? (
    <Inspector
      mode={modeNow}
      ready={ready}
      inMs={seg.inMs}
      outMs={seg.outMs}
      duration={pb?.duration ?? seg.outMs}
      clipLength={lengths[ai] ?? 0}
      onSetIn={setInHere}
      onSetOut={setOutHere}
      onGo={seekScene}
      onWhole={() => patchSeg({ inMs: 0, outMs: pb?.duration ?? seg.outMs })}
      onSuggest={
        events.length && pb
          ? () => {
              const h = suggestHighlight(events, pb.duration);
              if (!h) return;
              patchSeg({ inMs: h.inMs, outMs: h.outMs });
              pendingSeek.current = h.inMs;
              seekScene(h.inMs);
              flash('Trimmed to the busiest stretch');
            }
          : null
      }
      loop={loop}
      onLoop={setLoop}
      camera={seg.camera}
      onCamera={(c: SegmentCamera) => patchSeg({ camera: c })}
      cameraChoices={choices}
      freeCamera={freeCam}
      onOwnView={
        scene?.cam.recorded
          ? () => {
              scene.cam.useRecorded();
              scene.follow(scene.me);
            }
          : null
      }
      effects={seg.effects}
      selectedFx={selectedFx}
      onSelectFx={setSelectedFx}
      onAddFx={addEffect}
      onChangeFx={(e) => changeEffect(e)}
      onRemoveFx={removeEffect}
      playhead={playhead}
      onCentreOnYou={scene?.me ? youOnScreen : null}
      presets={presets.map((x) => ({ name: x.name, kind: x.fx.kind }))}
      onApplyPreset={addPreset}
      onSavePreset={savePreset}
      onDeletePreset={deletePreset}
      cine={
        ready
          ? {
              on: cineOn,
              onToggle: toggleFly,
              smoothing: seg.path?.length ? (seg.pathStyle?.smooth ?? 0) : smoothing,
              onSmoothing: changeSmoothing,
              recording: recPath,
              onRecord: toggleRecordPath,
              rate: recRate,
              onRate: setRecRate,
              range: recRange,
              onRange: setRecRange,
              onAddKey: addKeyframe,
              keys: seg.path?.length ?? 0,
              usingPath: seg.camera === 'path',
              onUsePath: () => patchSeg({ camera: 'path' }),
              onClearPath: clearPath,
              selectedKey: selectedKey && selectedKey.i === ai ? selectedKey.k : null,
              onDeleteKey: deleteCamKey,
              style: seg.pathStyle ?? RAW_STYLE,
              onStyle: changePathStyle,
              subjectLabel: subjectChoices(events).find((x) => x.value === (withSubject(seg).subject ?? 'me'))?.label ?? 'You',
            }
          : null
      }
      look={seg.look}
      onLook={(l) => patchSeg({ look: l })}
      hasUi={hasUi}
      hud={seg.hud}
      onHud={(v) => patchSeg({ hud: v })}
      compact={!!seg.compact}
      onCompact={(v: boolean) => patchSeg({ compact: v })}
      hudHiddenBy={fills ? 'Off in a cropped video' : seg.camera !== 'game' ? 'Off under this camera (it shows with the player\'s own)' : null}
      subject={withSubject(seg).subject ?? 'me'}
      subjects={subjectChoices(events)}
      onSubject={(v: string) => patchSeg({ subject: v })}
      reel={reelFills({}, ratio, own ?? undefined) ? { fit: !!seg.fit, zoom: seg.zoom, focusX: seg.focusX, focusY: seg.focusY } : null}
      onReel={(r: Reframe) => patchSeg(r)}
      hasPlugins={!!scene?.playback.hasPluginOverlays}
      plugins={seg.plugins !== false}
      onPlugins={(v) => patchSeg({ plugins: v })}
      pluginsPresent={scene?.playback.pluginsPresent ?? []}
      hiddenPlugins={seg.hiddenPlugins ?? []}
      clientLook={seg.clientLook ?? 'recorded'}
      onPluginChoice={(c) => patchSeg({ plugins: c.on ? undefined : false, hiddenPlugins: c.hidden.length ? c.hidden : undefined, clientLook: c.look === 'standard' ? 'standard' : undefined })}
      mouse={mouse}
      onMouse={setMouse}
      hasPointer={hasRecorded}
      mouseHiddenBy={mouseHiddenBy}
      aspect={aspect}
      onAspect={exportMenu.onAspect}
      quality={quality}
      onQuality={setQuality}
      outLength={outLen}
      titleOn={titleOn}
      onTitleOn={setTitleOn}
      title={draft.title}
      onTitle={(v) => setDraft((d) => ({ ...d, title: v }))}
      endOn={endOn}
      onEndOn={setEndOn}
      replayId={seg.replayId}
      share={fixture || seg.replayId !== id ? null : share}
      voice={
        selVoice
          ? {
              name: selVoice.name,
              at: selVoice.at,
              length: selVoice.length,
              volume: selVoice.volume,
              onVolume: (v) => voice.update(selVoice.id, { volume: v }),
              onToPlayhead: () => voice.update(selVoice.id, { at: Math.round(clock.get()) }),
              onRemove: () => removeVoice(selVoice.id),
              onClose: () => setSelectedVoice(null),
            }
          : null
      }
      transition={
        selectedTr != null && segs[selectedTr] && selectedTr > 0
          ? {
              index: selectedTr,
              kind: segs[selectedTr].transition,
              ms: transitionMsOf(segs[selectedTr]),
              onKind: (t) => setTransition(selectedTr, { transition: t }),
              onMs: (v) => setTransition(selectedTr, { transitionMs: clampTransitionMs(v) }),
              onClose: () => setSelectedTr(null),
            }
          : null
      }
    />
  ) : (
    <p className="p-3 text-xs text-text-muted">The settings open once the replay has loaded.</p>
  );

  const panelBox = 'min-h-0 overflow-hidden bg-card-bg';
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="studio">
      <TopBar
        title={draft.title}
        titlePlaceholder={replayTitle}
        onTitle={(v) => setDraft((d) => ({ ...d, title: v }))}
        mode={mode}
        onMode={pickMode}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={history.undo}
        onRedo={history.redo}
        onHelp={() => setHelp((v) => !v)}
        helpOn={help}
        exportMenu={exportMenu}
        report={signedIn && !fixture && seg ? <ReplayProblemButton scene={() => scenes.get(seg.replayId) ?? null} replayId={seg.replayId} surface="studio" className="max-md:hidden" /> : null}
      />

      <div className="flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:grid lg:grid-cols-[17rem_minmax(0,1fr)_19rem] lg:grid-rows-[minmax(0,1fr)_minmax(12rem,15rem)]">
        {/* Media (left) */}
        <aside className={`${panelBox} order-4 border-card-border lg:order-none lg:col-start-1 lg:row-start-1 lg:border-r ${narrow === 'media' ? 'max-lg:min-h-[28rem]' : 'max-lg:hidden'}`}>{media}</aside>

        {/* Viewport and transport (centre) */}
        <section className="order-1 flex min-h-0 flex-col bg-[#0b0a0a] lg:order-none lg:col-start-2 lg:row-start-1">
          <div className="relative flex w-full items-center justify-center p-2 [container-type:size] max-lg:aspect-video lg:min-h-0 lg:flex-1 lg:p-4">
            <div
              ref={viewport}
              className={`group relative overflow-hidden bg-black ${fullscreen ? 'h-screen w-screen' : 'outline outline-1 outline-white/10'}`}
              style={fullscreen ? undefined : { width: 'min(100cqw, calc(100cqh * 16 / 9))', aspectRatio: '16 / 9' }}
              data-testid="studio-viewport"
            >
              <div ref={stage} className="absolute inset-0 origin-top-left" style={{ filter: grade.filter === 'none' ? undefined : grade.filter }}>
                {sourceIds.map((rid) => {
                  const on = seg ? seg.replayId === rid : rid === id;
                  return (
                    <div key={rid} aria-hidden={!on} className={on ? 'absolute inset-0' : 'pointer-events-none absolute left-[-10000px] top-0 h-[180px] w-[320px]'}>
                      <Replay3DViewer id={rid} fixture={fixture} bare hud={on && !!seg?.hud && !fills && seg?.camera === 'game'} plugins={!on || seg?.plugins !== false} hiddenPlugins={on ? seg?.hiddenPlugins : undefined} look={on ? seg?.clientLook : undefined} autoplay={false} onScene={(s) => onSceneFor(rid, s)} pointer={() => pointerGate(rid)} frameAspect={ratio} fillFrame={on && fills} />
                    </div>
                  );
                })}
              </div>
              {grade.wash && <div aria-hidden className="pointer-events-none absolute inset-0 z-[5]" style={{ background: grade.wash.colour, opacity: grade.wash.alpha, mixBlendMode: grade.wash.mode as React.CSSProperties['mixBlendMode'] }} />}
              <div ref={crop} aria-hidden className="pointer-events-none absolute z-10" style={cropStyle}>
                <div ref={focusEl} className="absolute inset-0" style={{ display: 'none' }} />
                <canvas ref={overlay} className="absolute inset-0 h-full w-full" />
                {!fullFrame && <div className="absolute inset-0 shadow-[0_0_0_9999px_rgba(0,0,0,0.72)] outline outline-1 outline-gold/50" />}
              </div>
              {seg && !scene && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black text-xs text-text-muted">Loading {seg.label || `replay ${seg.replayId}`}…</div>}
              {cineOn && !job && <FlyingHud recording={recPath} rate={recRate} speed={cine.speed} />}
              {toast && (
                <div role="status" className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-sm bg-black/75 px-3 py-1.5 text-xs text-white">
                  {toast}
                </div>
              )}
              {fullscreen && <div className="absolute inset-x-0 bottom-0 z-20 bg-black/80 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">{transport(true)}</div>}
            </div>
          </div>
          {!fullscreen && transport(false)}
        </section>

        {/* Inspector (right) */}
        <aside className={`${panelBox} order-4 border-card-border lg:order-none lg:col-start-3 lg:row-start-1 lg:border-l ${narrow === 'media' ? 'max-lg:hidden' : 'max-lg:min-h-[28rem]'}`}>{inspector}</aside>

        {/* Narrow screens: one panel at a time under the timeline */}
        <div role="tablist" aria-label="Panels" className="order-3 flex h-9 shrink-0 border-y border-card-border bg-brown-dark lg:hidden">
          {(['media', 'edit', 'camera', 'export'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={narrow === t}
              onClick={() => (t === 'media' ? setNarrow('media') : pickMode(t))}
              className={`relative flex-1 text-xs capitalize ${narrow === t ? 'text-foreground' : 'text-text-muted'}`}
            >
              {t}
              {narrow === t && <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 bg-gold" />}
            </button>
          ))}
        </div>

        {/* Timeline (bottom, full width) */}
        <section className="order-2 min-h-0 border-t border-card-border bg-card-bg max-lg:h-72 lg:order-none lg:col-span-3 lg:row-start-2">
          <StudioTimeline
            segments={segs}
            lengths={lengths}
            maps={maps}
            active={ai}
            durationOf={durationOf}
            eventsOf={eventsOf}
            hiddenKinds={hiddenKinds}
            kindCounts={counts}
            onToggleKind={(k) =>
              setHiddenKinds((s) => {
                const n = new Set(s);
                if (n.has(k)) n.delete(k);
                else n.add(k);
                return n;
              })
            }
            cameraLabel={(s) => (s.replayId === seg?.replayId ? choices : cameraChoices(!!scenes.get(s.replayId)?.cam.recorded, !!s.path)).find((c) => c.value === s.camera)?.label ?? s.camera}
            selectedFx={selectedFx}
            clock={clock}
            onSeek={seek}
            onSelect={(i) => {
              setSelectedTr(null);
              if (i !== ai) goTo(i);
            }}
            onTrim={(i, a, b) => {
              patchSeg({ inMs: a, outMs: b }, i);
              if (i === ai) seekScene(a !== segs[i].inMs ? a : b - 1);
            }}
            onMove={moveClip}
            onRemove={removeClip}
            selectedTransition={selectedTr}
            onSelectTransition={(i) => {
              setSelectedTr(i);
              if (i != null) setSelectedFx(null);
            }}
            onClipMenu={clipMenu}
            onTransitionMenu={transitionMenu}
            onEffectMenu={effectMenu}
            thumbOf={thumbOf}
            onImportCaptions={() => captionFile.current?.click()}
            onExportCaptions={exportCaptions}
            hasCaptions={hasCaptions}
            voice={voice.clips}
            selectedVoice={selectedVoice}
            onSelectVoice={(vid) => {
              setSelectedVoice(vid);
              if (vid) {
                setSelectedTr(null);
                setSelectedFx(null);
              }
            }}
            onVoiceChange={voice.update}
            onVoiceMenu={voiceMenu}
            recording={recording}
            onRecord={() => void toggleRecord()}
            onUploadVoice={() => voiceFile.current?.click()}
            onSelectEffect={(i, fxId) => {
              setSelectedTr(null);
              if (i !== ai) goTo(i);
              setSelectedFx(fxId);
              if (fxId) pickMode('edit');
            }}
            onEffectChange={(i, fx) => changeEffect(fx, i)}
            selectedKey={selectedKey}
            onSelectKey={(k) => {
              setSelectedKey(k);
              if (!k) return;
              setSelectedFx(null);
              // To the key's moment: fly there and press Enter to set it again.
              const t = segs[k.i]?.path?.[k.k]?.t;
              if (t != null && k.i === ai && !recPath) seekScene(t);
            }}
            onKeyMove={moveCamKey}
            onDropReplay={(rid, index) => {
              const r = rid === id ? { id, title: replayTitle, ticks: null } : dragged.get(rid);
              if (r) addReplay(r, index);
            }}
          />
        </section>
      </div>

      {/* Status bar */}
      <footer className="flex h-6 shrink-0 items-center gap-3 border-t border-card-border bg-brown-dark px-3 text-[11px] text-text-dim">
        <span className={saveState === 'saved' ? 'text-accent-green-light' : ''}>{saveState === 'saved' ? 'Saved' : signedIn ? 'Not saved, kept in this browser' : 'Kept in this browser'}</span>
        {setAside && (
          <span className="flex items-center gap-1.5 text-text-muted">
            Your earlier video ({setAside.segments.length} clip{setAside.segments.length === 1 ? '' : 's'}) was set aside.
            <button
              type="button"
              className="text-gold hover:text-gold-light"
              onClick={() => {
                setDraft(setAside);
                setSetAside(null);
                setActive(0);
              }}
            >
              Bring it back
            </button>
          </span>
        )}
        <span className="ml-auto hidden tabular-nums md:inline">{seg ? `${seg.label || `Replay ${seg.replayId}`}, ${formatClock(seg.inMs)} to ${formatClock(seg.outMs)}` : ''}</span>
        <span className="hidden lg:inline">Space plays, I and O trim, ? for every key</span>
      </footer>

      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      <input
        ref={voiceFile}
        type="file"
        accept="audio/*"
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void addVoice(f, f.name.replace(/\.[^.]+$/, ''), Math.round(clock.get()));
        }}
      />
      <input
        ref={captionFile}
        type="file"
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importCaptions(f);
        }}
      />
      {job && scenes.size > 0 && <RenderDialog job={job} loaded={scenes} fixture={fixture} onClose={() => setJob(null)} />}
    </div>
  );
}

/** Over the viewport while flying the camera: what is going on, how to stop, and the keys. */
function FlyingHud({ recording, rate, speed }: { recording: boolean; rate: RecRate; speed: number }) {
  return (
    <>
      <div aria-hidden className={`pointer-events-none absolute inset-0 z-20 outline outline-2 -outline-offset-2 ${recording ? 'outline-accent-red/80' : 'outline-gold/60'}`} />
      <div role="status" data-testid="flying-hud" className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2 rounded-sm bg-black/80 px-2.5 py-1.5 text-xs text-white">
        {recording ? <span className="h-2 w-2 animate-pulse rounded-full bg-accent-red" /> : <span className="h-2 w-2 rounded-full bg-gold" />}
        <span className="font-semibold">{recording ? `Recording camera${rate === '1' ? '' : ` at ${rate}x`}` : 'Flying the camera'}</span>
        <span className="text-white/60">{recording ? 'Esc to stop' : 'Enter adds a keyframe, Esc to stop'}</span>
      </div>
      <div aria-hidden className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm bg-black/70 px-2.5 py-1.5 text-[11px] text-white/75">
        <span>
          <b className="font-semibold text-white">W A S D</b> move
        </span>
        <span>
          <b className="font-semibold text-white">Q E</b> down, up
        </span>
        <span>
          <b className="font-semibold text-white">Drag</b> look
        </span>
        <span>
          <b className="font-semibold text-white">Shift</b> fast
        </span>
        <span>
          <b className="font-semibold text-white">Alt</b> slow
        </span>
        <span>
          <b className="font-semibold text-white">Wheel</b> speed {speed}x
        </span>
      </div>
    </>
  );
}
