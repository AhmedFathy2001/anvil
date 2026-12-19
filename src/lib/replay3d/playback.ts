/**
 * Plays a replay in a mounted view: a clock (play, pause, seek, speed; time is ms from the replay's
 * first tick) that, on every animation frame, places every actor where the client would have it
 * (actors.ts), poses it in its animation frame, draws spot animations and projectiles, and paints
 * health bars and hitsplats on a 2D layer over the 3D canvas.
 *
 *   await prefetchScene(cache, replayNeedsAll(replay.frames, replay.looks));   // everything, up front
 *   await prefetchHitsplats(cache, hitTypesOf(replay));
 *   const view = mountReplay3D(canvas, cache, needs, stats.bounds);
 *   const pb = createPlayback(view, replay, { follow: 'me' });
 *   view.renderer.start(); pb.play();
 *
 * API (for the viewer's controls and the Director):
 *   pb.duration                 ms; the last tick ends at duration
 *   pb.time() / pb.playing() / pb.speed()
 *   pb.play() / pb.pause() / pb.seek(ms) / pb.setSpeed(x)
 *   pb.onTick(cb(tick, ms))     fires when the shown tick changes (returns an unsubscribe)
 *   pb.onFrame(cb(ms))          fires every drawn frame, after actors are placed
 *   pb.tickTime(i) / pb.tickAt(ms)
 *   pb.actorPosition(key)       scene position (three.js units) of an actor's feet, or null
 *   pb.follow(key | null)       keep the orbit camera's target on an actor (keeps the user's angle)
 *   pb.overlay                  the 2D canvas (hitsplats, health bars) to composite when exporting
 *   pb.update(ms?)              apply a moment now, without waiting for a frame (export stepping)
 *   pb.extend(dropped?)         the replay's ticks changed (a live stream grew): build again, keep the moment
 *   pb.paintOverlay(ctx, cam, w, h)  the same health bars and hitsplats through another camera and size
 *   pb.setPluginOverlays(on)    draw the player's RuneLite plugin overlays (ground markers, NPC and tile indicators)
 *   pb.setAnimationSmoothing(on)  tween animation frames as RuneLite's Animation Smoothing does (default on)
 *   pb.stats()                  frame time and fps, posed models cached
 *   pb.dispose()
 *
 * Posed frames are cached per (model, seq, frame) as vertex arrays only; each actor keeps one mesh
 * whose positions are rewritten when its frame changes (three/actorMesh.ts), so playing never builds
 * geometry after the first sight of a model.
 */
import { dynamicLocAnim, dynamicLocKey, dynamicLocObject, dynamicLocSlot, goneLocsByTick, groundItemObjects, groundLocSettled, tileObjectHeight, locCycles, locFrameAt, MapLocAnimator, variantOf } from './three/dynamicLocs';
import { applyVars, locVaries, recordedVarKeys, varsByTick } from './vars';
import { locShapes, type LocShape } from './three/locShapes';
import { frameGroundItems, parseDynamicLocs, type DynamicLoc, type GroundItem } from './planner';
import { locAnimAt, olmLocAnims, olmMouthShot } from './olm';
import { recordedLocAnimAt, recordedLocAnims, recordedLocCycles } from './locAnims';
import * as THREE from 'three';

import { actorStateAt, buildTimeline, CYCLE_MS, NO_START, seqDurationCycles, seqFramePos, seqPlayCycles, tickAt, type ActorState, type SeqTiming, type SeqTween, type Timeline } from './actors';
import { npcOverrideKey, overrideDraws, overriddenNpcType, type NpcOverride } from './npcOverrides';
import type { NpcType } from './rs/config/npctype/NpcType';
import { actionStartFromClient, clientPhases, poseFromClient } from './clientPhases';
import { facingVector } from './camera/track';
import type { ActorPoint } from './camera/types';
import { attachShots, buildHits, buildShots, buildTileGfx, drawOverheads, drawHitsplat, HITSPLAT_SLOTS, HitsplatArt, projectileAt, shotEuler, timeShots, type ShotEvent } from './effects';
import { motionTracks, othersTracks, ownAt, pointerAt, viewOnTrack, viewPixelScale, type GameView } from './gameView';
import type { Replay3D, Replay3DView } from './index';
import { animateInterleaved, canInterleave } from './interleave';
import { parseLooks, type PlayerLooks } from './planner';
import { animate } from './playerModel';
import { animateTweened, tweenKey } from './tween';
import type { Model } from './rs/model/Model';
import type { SpotAnimType } from './rs/config/spotanimtype/SpotAnimType';
import { ActorMesh, footprintDistance, poseOf, type Pose } from './three/actorMesh';
import { applyTileTies, keepBehindStandersIn, layerSlabs, orderWithActors, underActors, paintRank, reachOf, sceneryDistance, type DrawSize, type SlabEntry } from './three/drawOrder';
import { barShownSince, chargedRatio, FONT_SMALL, NPC_BARS } from './overlays/health';
import { infoBoxFallback } from './overlays/infoBoxFallback';
import { renderItemIcon } from './hud/itemIcon';
import { Surface } from './hud/surface';
import { clientSize, viewportIn, canvasesByTick } from './clientFrame';
import { groundItemIds, recordedPrices } from './overlays/groundItems';
import { runeLiteNpcHealth } from './overlays/health';
import { classicSnapView } from './overlays/panels';
import { classicChatByTick } from './overlays/hubx/chatArea';
import { fpsTimeline } from './overlays/hubx/fpsControl';
import type { TapeFrame } from './overlays/hubx/types';
import { HUBX_PLUGINS, type HubxPanel, type HubxScene, type PluginEntry } from './overlays';
import { drawInfoBoxes, HealthBars, infoBoxPanelSize, opponentAt, opponentPanelSize, overlayTypes, placeOverlays, pluginOverlays, PRIORITY_DEFAULT, PRIORITY_HIGH, RankIcons, type Opponent, type OverlayActor, type OverlayFrame, type OverlayWorld } from './overlays';
import { cyclesSince, hoveredEntry, interactTimeline, npcEntry, type InteractTimeline } from './overlays/interactHighlight';
import { DEFAULT_LOOK, sceneLooks } from './sceneLook';
import type { LookChoice } from './pluginPrefs';
import { noteProblem } from './problems';
import { tileHiddenActors } from './tileRule';
import { roofsHiddenByTick } from './roofs';
import { entityHiddenByTick, shotHidden } from './entityHider';
import { LEVELLED } from './three/culling';
import { CLIENT_FPS } from './three/ReplayRenderer';

export interface PlaybackOptions {
  /** Element the overlay canvas is put in (default: the 3D canvas's parent, made position:relative). */
  overlayParent?: HTMLElement | null;
  /** Start again at the end instead of stopping. */
  loop?: boolean;
  /** Actor the camera follows from the start (e.g. "me"). */
  follow?: string | null;
  /**
   * Don't draw the first moment now: the page builds it a few actors at a time with `prepare` (a view
   * built behind the one playing, which must never cost the page a long frame).
   */
  deferFirstFrame?: boolean;
}

export interface PlaybackStats {
  /** Average ms spent updating the replay per frame (not counting the WebGL draw). */
  updateMs: number;
  /** Frames per second over the last second. */
  fps: number;
  posesCached: number;
  actors: number;
}

export interface Playback {
  readonly duration: number;
  readonly ticks: number;
  readonly overlay: HTMLCanvasElement;
  time(): number;
  playing(): boolean;
  speed(): number;
  play(): void;
  pause(): void;
  seek(ms: number): void;
  /**
   * Builds the moment `ms` a few actors at a time (their models and first poses), until `until`
   * (performance.now()); true once every actor is built and the moment is drawn. For a playback made
   * with `deferFirstFrame`; call again until it says so.
   */
  prepare(ms: number, until: number): boolean;
  setSpeed(x: number): void;
  onTick(cb: (tick: number, ms: number) => void): () => void;
  onFrame(cb: (ms: number) => void): () => void;
  tickTime(i: number): number;
  tickAt(ms: number): number;
  /** Every actor over the ticks as worked out now (actors.ts), rebuilt by extend: game sound is placed from it. */
  timeline(): Timeline;
  actorPosition(key: string): THREE.Vector3 | null;
  /**
   * Every actor at replay time `ms` as the playback draws it (the client's walk/run steps and turn
   * speed, not a straight line between ticks), in scene units: what camera presets follow. Pure in
   * `ms`, so a preset seeks and exports the same way every time.
   */
  actorsAt(ms: number): ActorPoint[];
  /** Who the recording player was fighting at `ms` (the last NPC they hit, held a while), or null. */
  opponentAt(ms: number): string | null;
  /** One actor at replay time `ms`, as actorsAt has it (null when not in the scene then). */
  actorAt(key: string, ms: number): ActorPoint | null;
  follow(key: string | null): void;
  update(ms?: number): void;
  /**
   * A live stream's replay grew: `replay.frames` (and `looks`) were replaced by the caller, the oldest
   * `dropped` ticks gone from the front. Everything worked out from the ticks is built again; the
   * scene, models and posed frames stay, and the clock keeps its place (the same moment of the game).
   */
  extend(dropped?: number): void;
  /**
   * Draws the health bars and hitsplats of the moment last applied, seen through `camera`, onto a
   * w×h 2D canvas (for exports and previews that use their own camera and size).
   */
  paintOverlay(ctx: CanvasRenderingContext2D, camera: THREE.Camera, w: number, h: number, opts?: { plugins?: boolean; hidden?: ReadonlySet<string> }): void;
  /** The plugins the recording had on, as the Plugins menu lists them (overlays/catalog). */
  readonly pluginsPresent: readonly PluginEntry[];
  /** Plugins the live view draws as though off (a viewer's choice; never shows one the recording had off). */
  setHiddenPlugins(ids: ReadonlySet<string>): void;
  readonly hiddenPlugins: ReadonlySet<string>;
  /**
   * "As recorded": the player's own draw distance, fog, brightness, anti-aliasing, texture filtering
   * and interface scaling (GPU plugin, Stretched Mode). "Standard": the game's own defaults.
   */
  setLook(look: LookChoice): void;
  readonly look: LookChoice;
  /** Whether the replay recorded the player's RuneLite plugin settings (overlays to draw). */
  readonly hasPluginOverlays: boolean;
  /**
   * Animation smoothing (RuneLite's plugin): frames drawn part way to the next each client cycle, not
   * held whole (tween.ts). On by default.
   */
  setAnimationSmoothing(on: boolean): void;
  readonly animationSmoothing: boolean;
  /** Draw those overlays in the live view (default on; an export says per call, paintOverlay). */
  setPluginOverlays(on: boolean): void;
  /** Whether the live view draws them now. */
  readonly pluginOverlaysOn: boolean;
  /** The player's recorded game view at `ms` (default: now), or fixed mode's when not recorded (gameView.ts). */
  gameView(ms?: number): GameView;
  /** The player's mouse and click crosses at `ms` (default: now), in the game window's pixels; null when not recorded. */
  pointer(ms?: number): ReturnType<typeof pointerAt>;
  stats(): PlaybackStats;
  dispose(): void;
}

/** How the scene and the plugins' layer are drawn: as the player's client had them, or the game's defaults. */
export type { LookChoice } from './pluginPrefs';

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** Replay time `ms` as a fractional tick index (e.g. 3.5 halfway through tick 3), for tick-based layers like the HUD. */
export function tickPosition(pb: Pick<Playback, 'ticks' | 'tickAt' | 'tickTime' | 'duration'>, ms: number): number {
  const i = pb.tickAt(ms);
  const t0 = pb.tickTime(i);
  const t1 = i + 1 < pb.ticks ? pb.tickTime(i + 1) : pb.duration;
  return i + (t1 > t0 ? Math.min(1, Math.max(0, (ms - t0) / (t1 - t0))) : 0);
}

/** Hit types a replay uses (for prefetchHitsplats). */
export function hitTypesOf(replay: Replay3D): number[] {
  const out = new Set<number>();
  for (const f of replay.frames) for (const h of (f[3] ?? []) as unknown[]) if (Array.isArray(h) && typeof h[2] === 'number') out.add(h[2]);
  return [...out];
}

const MAX_POSES = 6000;
/** An actor's meshes of other looks kept at once (playback.ts ActorEntry.kept). */
const KEPT_MESHES = 3;
/** Ticks ahead whose looks are built before they are worn. */
const PREBUILD_TICKS = 3;
/** Frames a new look may wait for its first pose before it is shown regardless. */
const MAX_SWAP_WAIT = 30;

interface ActorEntry {
  /** The model key of the mesh shown (the look it was built from; '' none). */
  modelKey: string;
  mesh: ActorMesh | null;
  /** The model and pose last asked of the mesh. */
  poseKey: string;
  /** The mesh shown lacks a part whose file hadn't come (built again once it has). */
  partial: boolean;
  /** Set when a file came late: the model is built again (the one shown stays until then). */
  stale: boolean;
  /**
   * Whole meshes of its other looks, by model key, kept to swap back to (a special attack's weapon and
   * back) and built ahead of a coming change (prebuildLooks). At most KEPT_MESHES.
   */
  kept: Map<string, ActorMesh>;
  /** Frames the new look has waited to be ready. */
  waits: number;
  /** Spot animations on it, by their place in the actor's list. */
  spots: { id: number; mesh: ActorMesh | null; poseKey: string }[];
  root: THREE.Group;
}

interface ShotEntry {
  mesh: ActorMesh | null;
  poseKey: string;
}

/** How much nearer (tiles) our own player is drawn than others on its tile, and pets farther. */
const DRAW_BIAS_ME = 0.15;
/** How far apart (tiles, toward the camera) actors' depth slabs are kept, and the most one is pushed back. */
const ACTOR_LAYER = 0.12;
const ACTOR_LAYER_MAX = 0.6;
/** Animated dynamic locs' built frames kept at once, all of them together (each a small mesh). */
const MAX_LOC_FRAMES = 1500;

/** Tiles around the recording player (each way) within which everyone is drawn, on the built map or not. */
const NEAR_ME_TILES = 24;
/** How far (ms) the client's start of an action may be from where the ticks put it and still be the same play. */
const CLIENT_START_SLACK = 600;

export function createPlayback(view: Replay3DView, replay: Replay3D, opts: PlaybackOptions = {}): Playback {
  const { cache, renderer } = view;
  const res = renderer.modelResources();
  // The map built now (it moves with the player to another area: lib/replay3d followAreas).
  let bounds = view.map.bounds;

  // --- seq timing ----------------------------------------------------------------------------------
  const timings = new Map<number, SeqTiming | undefined>();
  const timing = (seqId: number): SeqTiming | undefined => {
    if (seqId < 0) return undefined;
    if (timings.has(seqId)) return timings.get(seqId);
    let t: SeqTiming | undefined;
    try {
      const seq = cache.seqTypes.load(seqId);
      if (seq.isSkeletalSeq()) {
        const n = Math.max(1, seq.getSkeletalDuration());
        t = { lengths: new Array(n).fill(1), frameStep: seq.frameStep, maxLoops: seq.maxLoops, looping: seq.looping };
      } else if (seq.frameIds?.length) {
        t = { lengths: seq.frameLengths.map((l) => Math.max(1, l)), frameStep: seq.frameStep, maxLoops: seq.maxLoops, looping: seq.looping };
      }
    } catch {
      t = undefined;
    }
    timings.set(seqId, t);
    return t;
  };
  const spotTypes = new Map<number, SpotAnimType | null>();
  const spotType = (id: number): SpotAnimType | null => {
    if (!spotTypes.has(id)) {
      try {
        spotTypes.set(id, cache.spotAnimTypes.load(id));
      } catch {
        spotTypes.set(id, null);
      }
    }
    return spotTypes.get(id) ?? null;
  };
  const spotTiming = (id: number) => {
    const sa = spotType(id);
    return sa && sa.sequenceId >= 0 ? timing(sa.sequenceId) : undefined;
  };
  const durationOf = (t: SeqTiming | undefined) => (t ? seqPlayCycles(t) * CYCLE_MS : undefined);

  const npcType = (id: number) => {
    try {
      return cache.npcTypes.load(id);
    } catch {
      return null;
    }
  };
  const npcTileInfo = (id: number) => {
    const t = npcType(id);
    return t ? { priority: !!t.isVisible, size: t.size } : null;
  };
  // Everything worked out from the ticks is built by a function, so a live stream's growing replay
  // can build it again (pb.extend) while the scene, its models and posed frames stay.
  const timelineOf = () =>
    buildTimeline(replay.frames, (s) => durationOf(timing(s)), (s) => durationOf(spotTiming(s)), {
      timing,
      spotTiming,
      turnSpeed: (id) => npcType(id)?.rotationSpeed ?? 32,
      size: (id) => npcType(id)?.size ?? 1,
    });
  let tl = timelineOf();
  // Locs that came after the map loaded (fires, opened doors), as recorded each tick (newer recordings),
  // each with when it came (its animation starts then).
  const locsOf = () => {
    const out: DynamicLoc[][] = [];
    let cur: DynamicLoc[] = [];
    replay.frames.forEach((f, i) => {
      const ui = f[5] as { dl?: unknown } | null | undefined;
      if (ui && typeof ui === 'object' && 'dl' in ui) {
        const was = new Map(cur.map((l) => [dynamicLocKey(l), l.since]));
        cur = parseDynamicLocs(ui.dl);
        for (const l of cur) {
          const k = dynamicLocKey(l);
          l.since = was.has(k) ? was.get(k) : i > 0 ? tl.times[i] : undefined;
        }
      }
      out[i] = cur;
    });
    return out;
  };
  let locsByTick = locsOf();
  // The map's own locs recorded as gone since it loaded (dr), per tick.
  let goneByTick = goneLocsByTick(cache, replay.frames);
  const shotsOf = () => {
    const out = buildShots(replay.frames as unknown[][], tl.times);
    // The Great Olm's leave from his mouth, a loc: never from whoever stands by it.
    attachShots(out, tl, (sh) => olmMouthShot(sh, locsByTick[tickAt(tl.times, sh.start)] ?? []));
    timeShots(out, tl);
    out.push(
      ...buildTileGfx(replay.frames as unknown[][], tl.times, (id) => {
        const sa = spotType(id);
        const tm = sa && sa.sequenceId >= 0 ? timing(sa.sequenceId) : undefined;
        return tm ? seqDurationCycles(tm) : 1;
      }),
    );
    return out;
  };
  let shots = shotsOf();
  const art = new HitsplatArt(cache);
  // Health bars by their type's sprites (overlays/health.ts).
  const bars = new HealthBars(cache, (id) => art.frame(id, 0));
  // Text in the game's fonts for RuneLite's overlays (RuneScape Small and plain).
  const overlayText: OverlayWorld['text'] = (font, text, rgb, plain) => {
    const f = art.font(font >= 0 ? font : FONT_SMALL);
    const img = f ? art.text(font, text, rgb, plain) : null;
    return f && img ? { img, ascent: f.ascent, width: f.width(text) } : null;
  };
  const hitsOf = () => buildHits(replay.frames as unknown[][], tl.times, (type) => (art.baseType(type)?.displayCycles ?? 70) * CYCLE_MS, (type) => art.baseType(type)?.replace ?? -1);
  let hits = hitsOf();
  // RuneLite's core plugin overlays as the player had them (newer recordings).
  let plugins = pluginOverlays(replay.frames as unknown[][], replay.lead);
  // Ground Items' Grand Exchange prices: the recording's, then the site's for the items it lacks
  // (unnoted ids; untradeable ones have none).
  const groundPrices = recordedPrices(replay.frames as unknown[][]);
  const askPrices = () => {
    if (typeof fetch === 'undefined' || typeof window === 'undefined') return;
    const want = groundItemIds(replay.frames as unknown[][]).flatMap((id) => {
      try {
        const o = cache.objTypes.load(id);
        return [o.noteTemplate >= 0 && o.note >= 0 ? o.note : id];
      } catch {
        return [id];
      }
    });
    const ids = [...new Set(want)].filter((id) => !groundPrices.has(id));
    if (!ids.length) return;
    void fetch(`/api/gear/prices?ids=${ids.join(',')}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { prices?: Record<string, unknown> } | null) => {
        for (const [k, v] of Object.entries(j?.prices ?? {})) if (!groundPrices.has(Number(k)) && typeof v === 'number') groundPrices.set(Number(k), v);
      })
      .catch(() => undefined);
  };
  if (plugins) askPrices();
  // RuneLite's NPC hitpoints for Opponent Information (the cache's stand in until they're read).
  let rlHealth: ReadonlyMap<number, number> | null = null;
  void runeLiteNpcHealth().then((m) => (rlHealth = m), () => undefined);
  let pluginTypes = plugins ? overlayTypes(cache, groundPrices) : null;
  // Ground Items' pile heights (the tallest loc each tile's items lie on), per map built.
  const piles = new Map<string, number>();
  let pilesOf: unknown = null;
  const pileHeight: OverlayWorld['pileHeight'] = (x, y, p) => {
    const built = renderer.builtScene;
    if (!built) return 0;
    if (pilesOf !== built) {
      piles.clear();
      pilesOf = built;
    }
    const k = `${x},${y},${p}`;
    if (!piles.has(k)) piles.set(k, tileObjectHeight(cache, built, x, y, p));
    return piles.get(k)!;
  };
  // The map's locs an overlay outlines (Agility's obstacles), found once per map built and id set.
  const shapes = new Map<ReadonlySet<number>, readonly LocShape[]>();
  let shapesOf: unknown = null;
  const locShapesOf: OverlayWorld['locShapes'] = (ids) => {
    const built = renderer.builtScene;
    if (!built) return [];
    if (shapesOf !== built) {
      shapes.clear();
      shapesOf = built;
    }
    let v = shapes.get(ids);
    if (!v) shapes.set(ids, (v = locShapes(cache, built, ids)));
    return v;
  };
  // A multiloc's variant now, for overlays that go by it (Agility's gated shortcuts): only with its var recorded.
  const locVariant: OverlayWorld['variant'] = (id) => {
    try {
      const t = cache.locTypes.load(id);
      if (!t.transforms) return id;
      if (!locVaries(t, cache.recordedVars)) return null;
      return t.transform(cache.varManager, cache.locTypes, true)?.id ?? -1;
    } catch {
      return null;
    }
  };
  let pluginsOn = true;
  // Player Indicators' friends chat rank and clan title icons (prefetchPlayerIndicators fetched them).
  const ranks = new RankIcons(cache, (id) => art.sprite(id));
  const rankIcon: OverlayWorld['rankIcon'] = (kind, id) => ranks.icon(kind, id);

  // --- models and poses ----------------------------------------------------------------------------
  const looksOf = new Map<string, PlayerLooks | null>();
  const looks = (key: string) => {
    if (!looksOf.has(key)) looksOf.set(key, parseLooks(replay.looks?.[key]));
    return looksOf.get(key) ?? null;
  };
  /** The look an actor is drawn in at this moment (an animation can change what is in its hands). */
  const looksNow = (s: ActorState): PlayerLooks | null => {
    const l = looks(s.look);
    if (!l) return null;
    try {
      return view.players.looksDuringSeq(l, s.seq);
    } catch {
      return l;
    }
  };
  // What each model key draws: an npc's type, or a player's look (the model shown can be an earlier
  // look's while the new one is built, so poses are worked out from the key, not the moment's look).
  const modelOfKey = new Map<string, { npcId: number; ov?: NpcOverride } | { looks: PlayerLooks }>();
  const lookKeyOf = (l: PlayerLooks) => `p${l.gender}:${l.equipment.join(',')}:${l.colours.join(',')}`;
  // An npc the server put other models on (npcOverrides.ts) is its own model key.
  const modelKeyFor = (npcId: number, l: PlayerLooks | null, ov?: NpcOverride): string => {
    const drawn = npcId >= 0 && overrideDraws(ov) ? ov : undefined;
    const key = npcId >= 0 ? `n${npcId}${drawn ? `~${npcOverrideKey(drawn)}` : ''}` : l ? lookKeyOf(l) : '';
    if (key && !modelOfKey.has(key)) modelOfKey.set(key, npcId >= 0 ? { npcId, ov: drawn } : { looks: l! });
    return key;
  };
  const modelKeyOf = (s: ActorState): string => modelKeyFor(s.npcId, s.npcId >= 0 ? null : looksNow(s), s.ov);
  /** The type an npc model key draws: its config's, or with the server's models on it. */
  const npcTypeOfKey = (what: { npcId: number; ov?: NpcOverride }): NpcType | undefined =>
    what.ov ? overriddenNpcType(cache, what.npcId, what.ov) : cache.npcTypes.load(what.npcId);
  const poses = new Map<string, Pose | null>();
  const remember = (k: string, p: Pose | null) => {
    poses.set(k, p);
    if (poses.size > MAX_POSES) poses.delete(poses.keys().next().value as string);
    return p;
  };
  // Animation smoothing (RuneLite's plugin, tween.ts): on unless the viewer turns it off.
  let smoothing = true;
  const actorModel = (modelKey: string, seq: number, frame: number, tw?: SeqTween): Model | undefined => {
    const what = modelOfKey.get(modelKey);
    if (!what) return undefined;
    const tweened = smoothing && seq >= 0 && frame >= 0 && !!tweenKey(tw);
    if ('npcId' in what) {
      const type = npcTypeOfKey(what);
      if (!type) return undefined;
      if (!tweened) return cache.npcModels.getModel(type, seq, frame);
      // Posed by the loader's own hook, so a scaled npc is scaled after (as interleaving does).
      return cache.npcModels.getModel(type, -1, -1, (base) => animateTweened(cache, base, cache.seqTypes.load(seq), frame, tw));
    }
    if (!tweened) return view.players.getModel(what.looks, seq, frame);
    const base = view.players.getModel(what.looks);
    return base ? animateTweened(cache, base, cache.seqTypes.load(seq), frame, tw) : undefined;
  };
  /** Whether this moment mixes the action with the walk/run frame (see interleave.ts). */
  const mixes = (s: ActorState): boolean => {
    if (!s.moving || s.seq < 0 || s.seq === s.pose || s.pose < 0 || s.poseFrame < 0) return false;
    try {
      return canInterleave(cache.seqTypes.load(s.seq), cache.seqTypes.load(s.pose));
    } catch {
      return false;
    }
  };
  const poseKeyOf = (s: ActorState) => {
    const tw = smoothing ? tweenKey(s.tween) : '';
    return mixes(s) ? `${s.seq}|${s.frame}${tw}|${s.pose}|${s.poseFrame}${smoothing ? tweenKey(s.poseTween) : ''}` : `${s.seq}|${s.frame}${tw}`;
  };
  const actorPose = (s: ActorState, modelKey: string, poseKey: string): Pose | null => {
    const k = `${modelKey}|${poseKey}`;
    if (poses.has(k)) return poses.get(k) ?? null;
    let p: Pose | null = null;
    try {
      let m: Model | undefined;
      const what = modelOfKey.get(modelKey);
      if (what && s.seq >= 0 && mixes(s)) {
        // The legs walk under the action (a mystic casting as it moves); a scaled npc is scaled after.
        const mix = (base: Model) =>
          animateInterleaved(
            cache,
            base,
            cache.seqTypes.load(s.seq),
            s.frame,
            cache.seqTypes.load(s.pose),
            s.poseFrame,
            smoothing ? s.tween : undefined,
            smoothing ? s.poseTween : undefined,
          );
        if ('npcId' in what) {
          const type = npcTypeOfKey(what);
          m = type ? cache.npcModels.getModel(type, -1, -1, mix) : undefined;
        }
        else {
          const base = actorModel(modelKey, -1, -1);
          m = base ? mix(base) : undefined;
        }
      } else {
        m = actorModel(modelKey, s.seq, s.frame, s.tween);
      }
      // With its face alphas: some animations fade their actor (the shaman's jump ends unseen).
      p = m ? poseOf(m, true) : null;
    } catch (e) {
      p = null;
      noteProblem('model_failed', `${s.npcId >= 0 ? `npc ${s.npcId}` : 'player'} seq ${s.seq}`, e);
    }
    return remember(k, p);
  };
  const spotModels = new Map<number, Model | null>();
  const spotModel = (id: number): Model | null => {
    if (spotModels.has(id)) return spotModels.get(id) ?? null;
    let m: Model | null = null;
    const sa = spotType(id);
    try {
      const md = sa && sa.modelId != null ? cache.models.getModel(sa.modelId) : undefined;
      if (sa && md) {
        if (sa.recolorFrom) for (let i = 0; i < sa.recolorFrom.length; i++) md.recolor(sa.recolorFrom[i], sa.recolorTo[i]);
        if (sa.retextureFrom) for (let i = 0; i < sa.retextureFrom.length; i++) md.retexture(sa.retextureFrom[i], sa.retextureTo[i]);
        m = md.light(cache.textures, sa.ambient + 64, sa.contrast + 850, -30, -50, -30);
      }
    } catch (e) {
      m = null;
      noteProblem('spotanim_failed', `spot anim ${id}`, e);
    }
    spotModels.set(id, m);
    return m;
  };
  const spotPose = (id: number, frame: number): Pose | null => {
    const k = `s${id}|${frame}`;
    if (poses.has(k)) return poses.get(k) ?? null;
    const base = spotModel(id);
    const sa = spotType(id);
    let p: Pose | null = null;
    try {
      if (base && sa) p = frame >= 0 && sa.sequenceId >= 0 ? poseOf(animate(cache, base, cache.seqTypes.load(sa.sequenceId), frame), true) : poseOf(base, true);
    } catch {
      p = base ? poseOf(base, true) : null;
    }
    return remember(k, p);
  };
  const scaleSpot = (obj: THREE.Object3D, id: number) => {
    const sa = spotType(id);
    if (!sa) return;
    obj.scale.set(sa.widthScale / 128, sa.heightScale / 128, sa.widthScale / 128);
    obj.rotation.y = (-sa.orientation / 360) * Math.PI * 2;
  };

  // --- scene objects -------------------------------------------------------------------------------
  const actors = new Map<string, ActorEntry>();
  const shotEntries = new Map<ShotEvent, ShotEntry>();
  const shotGroup = new THREE.Group();
  renderer.scene.add(shotGroup);

  // Items on the ground, likewise; rebuilt only when the list changes.
  const itemsOf = () => {
    const out: GroundItem[][] = [];
    let cur: GroundItem[] = [];
    replay.frames.forEach((f, i) => {
      const ui = f[5] as { gi?: unknown } | null | undefined;
      if (ui && typeof ui === 'object' && 'gi' in ui) cur = frameGroundItems(ui);
      out[i] = cur;
    });
    return out;
  };
  let itemsByTick = itemsOf();
  // The vars each tick has in force (vars.ts), when the recording carries any.
  const varsOf = () => (cache.recordedVars.size ? varsByTick(replay.frames as unknown[][]) : null);
  let varsAt = varsOf();
  let varsShown: (typeof varsAt & object)[number] | undefined;
  let shownItems: GroundItem[] | null = null;
  let shownItemsKey = '';
  const itemGroup = new THREE.Group();
  itemGroup.userData[LEVELLED] = true;
  renderer.scene.add(itemGroup);
  const showItems = (tick: number) => {
    const want = itemsByTick[tick] ?? [];
    if (want === shownItems) return;
    shownItems = want;
    // The same items after a live stream's replay was built again (pb.extend): nothing to redo.
    const key = JSON.stringify(want);
    if (key === shownItemsKey) return;
    shownItemsKey = key;
    for (const g of [...itemGroup.children]) {
      itemGroup.remove(g);
      disposeGroup(g);
    }
    for (const g of groundItemObjects(cache, renderer, want).values()) itemGroup.add(g);
  };
  const locGroup = new THREE.Group();
  locGroup.userData[LEVELLED] = true;
  renderer.scene.add(locGroup);
  const shownLocs = new Map<string, THREE.Group | null>();
  // The animation and frame each animated one was last built in.
  const locFrames = new Map<string, string>();
  // The Great Olm's head and claws: the animations the server gave them (olm.ts), by loc.
  let olmAnims = olmLocAnims(locsByTick, tl.times, shots);
  // The animations the server played on them, as newer recordings carry them (`la`, locAnims.ts):
  // from a loc's first, these rather than the ones worked out above.
  let recordedAnims = recordedLocAnims(replay.frames as unknown[][], tl.times);
  const disposeGroup = (g: THREE.Object3D) =>
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  // An animated one's frames, once built, are kept while it stands (a loop comes round again: Olm's
  // head and hands are locs, each frame built once, not rebuilt and uploaded every frame), up to a bound.
  const locPosed = new Map<string, Map<string, THREE.Group | null>>();
  let locPosedCount = 0;
  const dropLoc = (k: string) => {
    const g = shownLocs.get(k);
    const kept = locPosed.get(k);
    if (g) {
      locGroup.remove(g);
      if (kept?.get(locFrames.get(k) ?? '') !== g) disposeGroup(g);
    }
    if (kept) {
      for (const p of kept.values()) if (p) disposeGroup(p);
      locPosedCount -= kept.size;
      locPosed.delete(k);
    }
    shownLocs.delete(k);
    locFrames.delete(k);
  };
  const showLocs = (tick: number, ms: number) => {
    const want = new Map((locsByTick[tick] ?? []).map((l) => [dynamicLocKey(l), l]));
    for (const k of [...shownLocs.keys()]) if (!want.has(k)) dropLoc(k);
    for (const [k, l] of want) {
      // Animated ones play their animation from when they came, as the client steps a loc's; Olm's
      // parts the one the server gave them then.
      const rec = recordedAnims.size ? recordedLocAnimAt(recordedAnims, l, ms) : null;
      const given = !rec && olmAnims.size ? olmAnims.get(k) : undefined;
      const seg = given ? locAnimAt(given, ms) : null;
      let seq: number;
      let frame: number;
      if (rec) {
        const tm = rec.seq >= 0 ? timing(rec.seq) : undefined;
        seq = rec.seq;
        frame = tm ? locFrameAt(tm, recordedLocCycles(rec, tm, ms)) : -1;
      } else if (seg) {
        const tm = timing(seg.seq);
        seq = seg.seq;
        frame = tm ? locFrameAt(tm, (ms - seg.start) / CYCLE_MS) : -1;
      } else {
        const anim = dynamicLocAnim(cache, l.id);
        const tm = anim.seq >= 0 ? timing(anim.seq) : undefined;
        seq = anim.seq;
        const c = tm ? locCycles(tm, ms, l.since, anim.random, (l.x << 16) ^ (l.y << 2) ^ l.plane) : 0;
        frame = tm ? (groundLocSettled(l.type, tm, c) ? -1 : locFrameAt(tm, c)) : -1;
      }
      // A multiloc that follows a recorded var: built again when the vars turn it into another (vars.ts).
      const posed = `${varsAt ? variantOf(cache, l.id) : ''}:${seq}:${frame}`;
      if (shownLocs.has(k) && locFrames.get(k) === posed) continue;
      let kept = locPosed.get(k);
      const old = shownLocs.get(k);
      if (old) {
        locGroup.remove(old);
        if (kept?.get(locFrames.get(k) ?? '') !== old) disposeGroup(old);
      }
      let g = kept?.get(posed);
      if (g === undefined) {
        g = dynamicLocObject(cache, renderer, l, frame, seq);
        if (frame >= 0 && locPosedCount < MAX_LOC_FRAMES) {
          if (!kept) locPosed.set(k, (kept = new Map()));
          kept.set(posed, g);
          locPosedCount++;
        }
      }
      // Scenery (shapes 10 and 11) is painted in order with the actors, as the client paints it.
      if (g && (l.type === 10 || l.type === 11)) orderWithActors(g, renderer.modelResources().mats, g.userData.locSize as [number, number]);
      // A floor decoration (shape 22) under whoever stands on it, as the map's own.
      else if (g && l.type === 22) underActors(g, renderer.modelResources().mats);
      if (g) locGroup.add(g);
      shownLocs.set(k, g);
      locFrames.set(k, posed);
    }
  };
  // The map's own animated locs, drawn moving (built again with the map: an instance or area change),
  // and the ones a recorded loc replaces, gone while it stands in their slot.
  let mapLocs: MapLocAnimator | null = null;
  let takenFor: DynamicLoc[] | null = null;
  let taken = new Set<string>();
  const showMapLocs = (ms: number, tick: number) => {
    const now = locsByTick[tick] ?? [];
    if (now !== takenFor) {
      takenFor = now;
      taken = new Set(now.map((l) => dynamicLocSlot(cache, l)));
    }
    const built = renderer.builtScene;
    if (!built) return;
    if (mapLocs?.built !== built) {
      mapLocs?.dispose();
      mapLocs = new MapLocAnimator(cache, renderer, built, timing);
      renderer.scene.add(mapLocs.group);
    }
    mapLocs.update(ms, taken, goneByTick[tick]);
  };
  const states = new Map<string, ActorState>();

  /** Where the recording player stands at the moment being drawn (world tiles), when it is there. */
  let meTile: [number, number] | null = null;
  const meTileAt = (ms: number, tick: number): [number, number] | null => {
    const track = tl.tracks.get('me');
    const s = track ? withOwnMotion(actorStateAt(tl, track, ms, timing, spotTiming, tick), ms) : null;
    return s ? [s.x >> 7, s.y >> 7] : null;
  };
  // Drawn: what stands on the built map, and whatever is near the recording player wherever they are
  // (a raid's next room or its lobby lie outside the map built for a stretch, far off).
  const inBounds = (x: number, y: number) => {
    const tx = x >> 7;
    const ty = y >> 7;
    if (tx >= bounds.baseX && ty >= bounds.baseY && tx < bounds.baseX + bounds.sizeX && ty < bounds.baseY + bounds.sizeY) return true;
    return !!meTile && Math.max(Math.abs(tx - meTile[0]), Math.abs(ty - meTile[1])) <= NEAR_ME_TILES;
  };

  const dropActor = (key: string) => {
    const a = actors.get(key);
    if (!a) return;
    a.mesh?.dispose();
    for (const m of a.kept.values()) m.dispose();
    a.kept.clear();
    for (const sp of a.spots) sp.mesh?.dispose();
    renderer.removeActor(key);
    actors.delete(key);
  };

  // Model keys that could not be built whole (a config or model file not fetched yet), each said once
  // and not tried again until a late file comes.
  const failedModels = new Set<string>();
  // Model keys that draw nothing (no parts, an npc type with no models).
  const emptyModels = new Set<string>();
  const saidNoModel = new Set<string>();
  // A file the plan missed is fetched on demand (flatStore): when it lands, what failed for want of it
  // is tried again (failed poses, models, seq timings and spot anims are forgotten, models rebuilt).
  const stopLate = cache.store.onLate(() => {
    for (const [k, p] of poses) if (!p) poses.delete(k);
    for (const [k, t] of timings) if (!t) timings.delete(k);
    for (const [k, t] of spotTypes) if (!t) spotTypes.delete(k);
    for (const [k, m] of spotModels) if (!m) spotModels.delete(k);
    failedModels.clear();
    emptyModels.clear();
    for (const a of actors.values()) if (!a.mesh || a.partial) a.stale = true;
  });

  /**
   * A mesh of a model key: `whole` when every part's file was there; mesh null and whole when the key
   * draws nothing (a look with no parts, an npc type with no models). Throws when a config isn't there.
   */
  const buildMesh = (modelKey: string): { mesh: ActorMesh | null; whole: boolean } => {
    const what = modelOfKey.get(modelKey);
    if (!what) return { mesh: null, whole: true };
    if ('npcId' in what) {
      const type = npcTypeOfKey(what);
      const m = type ? cache.npcModels.getModel(type, -1, -1) : undefined;
      return { mesh: m ? new ActorMesh(m, res) : null, whole: true };
    }
    const { model, whole } = view.players.litModel(what.looks);
    return { mesh: model ? new ActorMesh(model, res) : null, whole };
  };
  /** Keeps a whole mesh of another look on the actor, dropping the oldest past KEPT_MESHES. */
  const keepMesh = (a: ActorEntry, key: string, mesh: ActorMesh) => {
    const had = a.kept.get(key);
    if (had && had !== mesh) had.dispose();
    a.kept.delete(key);
    a.kept.set(key, mesh);
    while (a.kept.size > KEPT_MESHES) {
      const [k, m] = a.kept.entries().next().value as [string, ActorMesh];
      a.kept.delete(k);
      m.dispose();
    }
  };
  const noModel = (s: ActorState, modelKey: string, error?: unknown) => {
    if (saidNoModel.has(modelKey)) return;
    // Said once per model, so an actor that never shows has a reason in the console.
    saidNoModel.add(modelKey);
    noteProblem('actor_no_model', s.npcId >= 0 ? `npc ${s.npcId}` : modelKey ? `player ${modelKey}` : 'no look recorded', error);
    console.warn(`replay3d: no model for ${s.key} (${modelKey || 'no look recorded'})`, error ?? '');
  };

  /**
   * A new look (gear swapped, an npc changed form): the mesh shown stays until the new one is built
   * whole and its first pose worked out, then they swap in place on the same actor (the same spot,
   * turn and animation frame: everything placed is the actor's root, posed from the moment). Never a
   * frame with no model, the bare body or the unposed model.
   */
  const swapModel = (a: ActorEntry, s: ActorState, modelKey: string) => {
    let next = a.kept.get(modelKey) ?? null;
    let whole = true;
    let empty = false;
    if (!next) {
      if (emptyModels.has(modelKey)) empty = true;
      else if (failedModels.has(modelKey)) whole = false;
      else
        try {
          const b = buildMesh(modelKey);
          next = b.mesh;
          whole = b.whole;
          empty = !b.mesh && b.whole;
          if (empty) emptyModels.add(modelKey);
          else if (!whole) failedModels.add(modelKey);
          if (!next) noModel(s, modelKey);
        } catch (e) {
          whole = false;
          failedModels.add(modelKey);
          noModel(s, modelKey, e);
        }
    }
    const poseKey = poseKeyOf(s);
    const first = next ? actorPose(s, modelKey, poseKey) : null;
    const ready = !!next && !!first && whole;
    // Not ready and something is shown: it stays (posed as before); a whole new mesh waits to be used.
    // A look that never gets ready (a pose that can't be worked out) is shown anyway after a while.
    if (!ready && a.mesh && !empty && ++a.waits < MAX_SWAP_WAIT) {
      if (next && whole) keepMesh(a, modelKey, next);
      else next?.dispose();
      return;
    }
    if (a.mesh) {
      a.root.remove(a.mesh.object);
      if (!a.partial && a.modelKey) keepMesh(a, a.modelKey, a.mesh);
      else a.mesh.dispose();
    }
    a.kept.delete(modelKey);
    a.mesh = next;
    a.modelKey = modelKey;
    a.partial = !!next && !whole;
    a.stale = false;
    a.waits = 0;
    a.poseKey = '';
    if (next) {
      a.root.add(next.object);
      if (first) {
        next.pose(first);
        a.poseKey = `${modelKey}|${poseKey}`;
      }
    }
  };

  /**
   * Builds, ahead of time, the looks actors are about to wear (within PREBUILD_TICKS ticks, the gear
   * and any special attack's hand items), so a swap costs nothing when it comes. At most one a frame.
   */
  const prebuildLooks = (tick: number) => {
    for (const [key, a] of actors) {
      const track = tl.tracks.get(key);
      if (!track || !a.mesh) continue;
      for (let i = tick + 1; i <= tick + PREBUILD_TICKS && i < track.samples.length; i++) {
        const smp = track.samples[i];
        if (!smp) continue;
        let l: PlayerLooks | null = null;
        if (smp.npcId < 0) {
          l = looks(smp.look);
          if (!l) continue;
          try {
            l = view.players.looksDuringSeq(l, smp.anim);
          } catch {
            // its seq config isn't here yet: the look as worn
          }
        }
        const k = modelKeyFor(smp.npcId, l, smp.ov);
        if (!k || k === a.modelKey || a.kept.has(k) || failedModels.has(k) || emptyModels.has(k)) continue;
        try {
          const b = buildMesh(k);
          if (b.mesh && b.whole) keepMesh(a, k, b.mesh);
          else {
            b.mesh?.dispose();
            if (!b.whole) failedModels.add(k);
          }
        } catch {
          failedModels.add(k);
        }
        return;
      }
    }
  };

  const showActor = (s: ActorState) => {
    const modelKey = modelKeyOf(s);
    let a = actors.get(s.key);
    if (!a) {
      const handle = renderer.setActor(s.key, undefined);
      a = { modelKey: '', mesh: null, poseKey: '', partial: false, stale: false, kept: new Map(), waits: 0, spots: [], root: handle.root };
      // Drawn whole at where it stands; on a shared tile we go over everyone, pets under everyone.
      a.root.userData.drawAnchor = true;
      a.root.userData.drawBias = s.key === 'me' ? DRAW_BIAS_ME : s.npcId >= 0 && npcType(s.npcId)?.isFollower ? -DRAW_BIAS_ME : 0;
      actors.set(s.key, a);
    }
    // Its size, for the depth it is drawn at (actorMesh footprintDistance).
    a.root.userData.drawSize = s.npcId >= 0 ? (npcType(s.npcId)?.size ?? 1) : 1;
    // No look recorded this moment: what was shown stays.
    if ((a.modelKey !== modelKey || a.stale) && (modelKey || !a.mesh)) swapModel(a, s, modelKey);
    const poseKey = `${a.modelKey}|${poseKeyOf(s)}`;
    if (a.mesh && poseKey !== a.poseKey) {
      a.poseKey = poseKey;
      const shownKey = a.modelKey;
      const pk = poseKey.slice(shownKey.length + 1);
      // Worked out only if the actor is drawn this frame (three/culling.ts).
      a.mesh.pose(() => actorPose(s, shownKey, pk));
    }
    // Spot animations on the actor, each raised by its height (the client draws it that far up).
    for (let i = 0; i < Math.max(a.spots.length, s.spots.length); i++) {
      const want = s.spots[i];
      let have = a.spots[i];
      if (have && (!want || have.id !== want.id)) {
        if (have.mesh) {
          a.root.remove(have.mesh.object);
          have.mesh.dispose();
        }
        have = a.spots[i] = { id: -1, mesh: null, poseKey: '' };
      }
      if (!want) continue;
      if (!have || have.id !== want.id) {
        const m = spotModel(want.id);
        have = a.spots[i] = { id: want.id, mesh: m ? new ActorMesh(m, res, true) : null, poseKey: '' };
        if (have.mesh) {
          scaleSpot(have.mesh.object, want.id);
          a.root.add(have.mesh.object);
        }
      }
      if (have.mesh) {
        have.mesh.object.position.y = want.height / 128;
        if (have.poseKey !== String(want.frame)) {
          have.poseKey = String(want.frame);
          const p = spotPose(want.id, want.frame);
          if (p) have.mesh.pose(p);
        }
      }
    }
    while (a.spots.length > s.spots.length && a.spots[a.spots.length - 1].id < 0) a.spots.pop();
    renderer.placeActor(s.key, s.x, s.y, s.orientation, s.plane);
  };

  const groundAt = (x: number, y: number, plane: number) => (inBounds(x, y) ? renderer.worldToScene(x, y, plane).y * 128 : 0);

  const showShots = (ms: number, plane: number) => {
    const live = new Set<ShotEvent>();
    const hidden = entityHiddenAt?.[tickAt(tl.times, ms)];
    for (const sh of shots) {
      if (ms < sh.start || ms >= sh.end || shotHidden(hidden, sh)) continue;
      live.add(sh);
      let e = shotEntries.get(sh);
      if (!e) {
        const m = spotModel(sh.id);
        e = { mesh: m ? new ActorMesh(m, res, true) : null, poseKey: '' };
        if (e.mesh) {
          e.mesh.object.rotation.order = 'YXZ';
          shotGroup.add(e.mesh.object);
        }
        shotEntries.set(sh, e);
      }
      if (!e.mesh) continue;
      const from = sh.fromKey ? states.get(sh.fromKey) : undefined;
      const to = sh.toKey ? states.get(sh.toKey) : undefined;
      const fx = sh.launchX ?? from?.x ?? sh.fromX;
      const fy = sh.launchY ?? from?.y ?? sh.fromY;
      const tx = to?.x ?? sh.toX;
      const ty = to?.y ?? sh.toY;
      if (!inBounds(fx, fy) || !inBounds(tx, ty)) {
        e.mesh.object.visible = false;
        continue;
      }
      const c = (ms - sh.start) / CYCLE_MS;
      if (sh.still) {
        const o = e.mesh.object;
        o.visible = true;
        // At the height the client drew it (a splash on a raised floor, a puff in the air).
        o.position.copy(sh.z !== undefined ? renderer.clientToScene(sh.fromX, sh.fromY, sh.z) : renderer.worldToScene(sh.fromX, sh.fromY, plane));
        const sa = spotType(sh.id);
        const sw = sa ? sa.widthScale / 128 : 1;
        o.scale.set(sw, sa ? sa.heightScale / 128 : 1, sw);
        const tm = sa && sa.sequenceId >= 0 ? timing(sa.sequenceId) : undefined;
        const frame = tm ? tickFrame(tm, Math.min(c, seqDurationCycles(tm) - 1)) : -1;
        if (String(frame) !== e.poseKey) {
          e.poseKey = String(frame);
          const p = spotPose(sh.id, frame);
          if (p) e.mesh.pose(p);
        }
        continue;
      }
      const pt = projectileAt(fx, fy, tx, ty, groundAt(fx, fy, plane), groundAt(tx, ty, plane), sh.cycles, c, sh.arc);
      const pos = renderer.worldToScene(pt.x, pt.y, plane);
      pos.y = pt.h / 128;
      const o = e.mesh.object;
      o.visible = true;
      o.position.copy(pos);
      const sa = spotType(sh.id);
      const sw = sa ? sa.widthScale / 128 : 1;
      const shh = sa ? sa.heightScale / 128 : 1;
      o.scale.set(sw, shh, sw);
      const turn = shotEuler(pt);
      o.rotation.y = turn.y;
      o.rotation.x = turn.x;
      const tm = sa && sa.sequenceId >= 0 ? timing(sa.sequenceId) : undefined;
      let frame = -1;
      if (tm) {
        const total = seqDurationCycles(tm);
        frame = total > 0 ? tickFrame(tm, c % total) : -1;
      }
      const key = String(frame);
      if (key !== e.poseKey) {
        e.poseKey = key;
        const p = spotPose(sh.id, frame);
        if (p) e.mesh.pose(p);
      }
    }
    for (const [sh, e] of shotEntries) {
      if (live.has(sh)) continue;
      if (e.mesh) {
        shotGroup.remove(e.mesh.object);
        e.mesh.dispose();
      }
      shotEntries.delete(sh);
    }
  };

  // --- overlay -------------------------------------------------------------------------------------
  const glCanvas = renderer.canvas;
  const parent = opts.overlayParent ?? glCanvas.parentElement;
  const overlay = document.createElement('canvas');
  overlay.className = 'replay3d-overlay';
  Object.assign(overlay.style, { position: 'absolute', pointerEvents: 'none', left: '0px', top: '0px' });
  if (parent) {
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    parent.appendChild(overlay);
  }
  const ctx = overlay.getContext('2d');
  const v = new THREE.Vector3();
  const toScreen = (cam: THREE.Camera, p: THREE.Vector3, w: number, h: number): [number, number] | null => {
    v.copy(p).project(cam);
    if (v.z > 1 || v.z < -1) return null;
    return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
  };
  /**
   * Health bars and hitsplats at `ms`, seen through `cam`, onto a w×h area of `c` (its current
   * transform). As the client does: actor by actor, its health bar (above its model's height) and
   * then its hitsplats (around half its height, in their slots), farthest actor first, so a nearer
   * actor's bar is never cut up by a farther actor's splats and vice versa.
   */
  // The camera turns smoothly in the client: through every recorded client frame's view (gameView.ts
  // motionTracks), else between two ticks' views, never a jump at each.
  let motion = motionTracks(replay.frames as unknown[][], tl.times);
  // Everyone else as the client drew them between ticks (newer recordings), else the simulation.
  let others = othersTracks(replay.frames as unknown[][], tl.times);
  // Where the client was in everyone else's animations (clientPhases.ts): stepped on from there.
  let phases = clientPhases(replay.frames as unknown[][], tl.times);
  const frameCount = (seq: number) => timing(seq)?.lengths.length ?? 0;
  /**
   * The action an actor shows at `ms` by the client's samples (its start where they place it), or
   * undefined when they say nothing of it; null when it isn't showing (not started yet: the
   * server's delay, when the client shows the pose; or over).
   */
  const clientAction = (key: string, ms: number): { seq: number; frame: number; tween?: SeqTween } | null | undefined => {
    const list = phases.get(key);
    const track = tl.tracks.get(key);
    if (!list || !track) return undefined;
    const tick = tickAt(tl.times, ms);
    // This tick's action, else the last tick's (a play the client started late runs past its tick).
    for (const i of [tick, tick - 1]) {
      const sm = track.samples[i];
      if (!sm || sm.anim < 0 || sm.animStart <= NO_START) continue;
      const tm = timing(sm.anim);
      if (!tm) continue;
      const play = seqPlayCycles(tm) * CYCLE_MS;
      const start = actionStartFromClient(list, sm.animStart - CLIENT_START_SLACK, sm.animStart + play, tm);
      if (start == null || Math.abs(start - sm.animStart) > CLIENT_START_SLACK) continue;
      if (ms < start) return i === tick ? null : undefined;
      const p = seqFramePos(tm, (ms - start) / CYCLE_MS, false);
      if (p.frame < 0) {
        if (i === tick) return null;
        continue;
      }
      return { seq: sm.anim, frame: p.frame, tween: p.next >= 0 && p.length > 0 ? { next: p.next, interval: p.interval, length: p.length } : undefined };
    }
    return undefined;
  };
  // The player as the client drew them on each frame (newer recordings): their movement exactly.
  // Everyone else where the client drew them, and in their animations where the client had them.
  const withOwnMotion = (s: ActorState | null, ms: number): ActorState | null => {
    if (!s) return s;
    const track = s.key === 'me' ? motion.own : others.get(s.key);
    const o = track ? ownAt(track, ms) : null;
    if (s.key !== 'me') return withClientPhases(o ? { ...s, x: o.x, y: o.y, orientation: o.orientation } : s, o?.pose, ms);
    if (!o) return s;
    const moved = { ...s, x: o.x, y: o.y, orientation: o.orientation };
    // The pose exactly as drawn (newer clips): no running on the spot before setting off or after stopping.
    if (o.pose === undefined || o.poseFrame === undefined || o.pose < 0 || o.poseFrame >= frameCount(o.pose)) return moved;
    const noAction = s.seq === s.pose && s.frame === s.poseFrame;
    // An action's frame as drawn, while the action the simulation plays is still on (and has that frame).
    // A tween is kept only where the frame drawn is the one worked out (its counter is that one's).
    const action =
      !noAction && s.seq >= 0 && o.animFrame !== undefined && o.animFrame < frameCount(s.seq) ? { frame: o.animFrame, tween: o.animFrame === s.frame ? s.tween : undefined } : {};
    const poseTween = o.pose === s.pose && o.poseFrame === s.poseFrame ? s.poseTween : undefined;
    return {
      ...moved,
      pose: o.pose,
      poseFrame: o.poseFrame,
      poseTween,
      ...(noAction || s.seq < 0 ? { seq: o.pose, frame: o.poseFrame, tween: poseTween } : action),
    };
  };
  /**
   * Someone else's pose and action at `ms` as the client stepped them (clientPhases.ts): the pose
   * the client last drew (`drawnPose`, else the simulation's) stepped on from its last sample, and
   * the action from where the samples start it. What they say nothing of stays as worked out.
   */
  const withClientPhases = (s: ActorState, drawnPose: number | undefined, ms: number): ActorState => {
    const list = phases.get(s.key);
    if (!list) return s;
    const hadAction = s.seq >= 0 && !(s.seq === s.pose && s.frame === s.poseFrame);
    let pose = s.pose;
    let poseFrame = s.poseFrame;
    let poseTween = s.poseTween;
    const want = drawnPose !== undefined && drawnPose >= 0 ? drawnPose : s.pose;
    const tm = want >= 0 ? timing(want) : undefined;
    const p = tm ? poseFromClient(list, want, ms, tm) : null;
    if (p && p.frame >= 0) {
      pose = want;
      poseFrame = p.frame;
      poseTween = p.next >= 0 && p.length > 0 ? { next: p.next, interval: p.interval, length: p.length } : undefined;
    }
    const act = clientAction(s.key, ms);
    const action = act === undefined ? (hadAction ? { seq: s.seq, frame: s.frame, tween: s.tween } : null) : act;
    const shown = action ?? (pose >= 0 && poseFrame >= 0 ? { seq: pose, frame: poseFrame, tween: poseTween } : { seq: -1, frame: -1, tween: undefined });
    return { ...s, pose: poseFrame >= 0 ? pose : -1, poseFrame, poseTween: poseFrame >= 0 ? poseTween : undefined, ...shown };
  };
  const viewAt = (ms: number) => viewOnTrack(motion.views, ms);
  // Interact Highlight's state over the recording (built on first draw, again when the replay grows).
  let interactHl: InteractTimeline | null = null;
  /** Interact Highlight at `ms` for this layer (scale `s`), when the recording has clicks and the menu. */
  const interactNow = (tick: number, ms: number, s: number): OverlayFrame['interactHl'] => {
    if (!plugins || !pluginTypes || !plugins.at(tick).settings.interact || !motion.clicks.length) return null;
    if (!interactHl) {
      const types = pluginTypes;
      const pl = plugins;
      // The destination is known only when the tile indicators' tiles (`tl`) are recorded.
      const tiles = (replay.frames as unknown[][]).some((f) => !!f[5] && typeof f[5] === 'object' && 'tl' in (f[5] as object));
      interactHl = interactTimeline(
        replay.frames as unknown[][],
        tl.times,
        motion.clicks,
        (k) => (tiles ? pl.at(k).destination !== null : null),
        (id) => types.npc(id),
      );
    }
    const now = interactHl.at(ms);
    const ix = interactHl.menuAt(ms);
    const p = pointerAt(motion.pointer, [], ms);
    if (!clientMemo || clientMemo.frames !== replay.frames || clientMemo.n !== replay.frames.length) clientMemo = { frames: replay.frames, n: replay.frames.length, sizes: canvasesByTick(replay.frames as unknown[][]) };
    const client = clientMemo.sizes[tick] ?? clientSize(replay.frames as unknown[][]);
    const vp = viewportIn(client, viewAt(ms));
    const mouse = p && p.x >= 0 ? ([(p.x - vp.x) * s, (p.y - vp.y) * s] as const) : null;
    return { target: now.target, attacked: now.attacked, cycles: cyclesSince(now, ms), hover: npcEntry(hoveredEntry(ix, p && p.x >= 0 ? p : null)), mouse };
  };
  const paintPlugins = (c: CanvasRenderingContext2D, cam: THREE.Camera, w: number, h: number, ms: number, s: number) => {
    if (!plugins || !pluginTypes) return;
    const tick = tickAt(tl.times, ms);
    const trueTiles = plugins.trueTiles(tick);
    const list: OverlayActor[] = [];
    for (const [key, st] of states) {
      const a = actors.get(key);
      const drawn = a?.mesh && a.root.visible ? a : null;
      list.push({
        key,
        npcId: st.npcId,
        x: st.x,
        y: st.y,
        plane: st.plane,
        trueTile: trueTiles.get(key) ?? null,
        hpRatio: st.hpRatio,
        hpScale: st.hpScale,
        // The whole actor (its spot animations too, as the client's NPC model carries them) for hulls and outlines.
        model: () => (drawn ? { height: drawn.mesh!.height, object: drawn.root, feet: drawn.root.position } : null),
      });
    }
    plugins.paint(
      c,
      cam,
      w,
      h,
      s,
      plugins.at(tick),
      tl.planes[tick] ?? view.plane,
      list,
      { worldToScene: (x, y, p) => renderer.worldToScene(x, y, p), inBounds, ...pluginTypes, text: overlayText, rankIcon, pileHeight, locShapes: locShapesOf, variant: locVariant },
      { ...plugins.frame(tick), ms, interactHl: interactNow(tick, ms, s) },
    );
    const at = plugins.at(tick);
    let x: HubxScene | null = null;
    for (const p of HUBX_PLUGINS) {
      const cfg = at.settings.hubx[p.id];
      if (cfg == null || !p.scene) continue;
      x ??= hubxScene(c, cam, w, h, s, ms, tick, list);
      c.save();
      try {
        p.scene(x, cfg, plugins.hubxState(p.id, tick));
      } finally {
        c.restore();
      }
    }
  };
  /** What a redrawn hub plugin's drawing half is given (overlays/hubx/types). */
  const hubxScene = (c: CanvasRenderingContext2D, cam: THREE.Camera, w: number, h: number, s: number, ms: number, tick: number, actorsNow: readonly OverlayActor[]): HubxScene => ({
    c,
    cam,
    w,
    h,
    scale: s,
    tick,
    ms,
    cycle: Math.floor(ms / CYCLE_MS),
    plane: tl.planes[tick] ?? view.plane,
    actors: actorsNow,
    world: { worldToScene: (x, y, p) => renderer.worldToScene(x, y, p), inBounds, ...pluginTypes!, text: overlayText, rankIcon, pileHeight, sprite: (id) => art.sprite(id), locShapes: locShapesOf, variant: locVariant },
    frame: plugins!.frame(tick),
    look: plugins!.at(tick).settings.look,
    frames: replay.frames as unknown[][],
  });
  /**
   * RuneLite's panels at the view's corners, over the health bars (RuneLite draws its panels above the
   * scene's 2D): Opponent Information and the info boxes, stacked at top left under the game's own
   * raid huds as OverlayRenderer stacks them (overlays/panels.ts).
   */
  let clientMemo: { frames: unknown; n: number; sizes: (readonly [number, number])[] } | null = null;
  // The resizable classic layout's chatbox each tick (RuneLite snaps above it, and lower when it's closed).
  let chatMemo: { frames: unknown; n: number; chat: ReturnType<typeof classicChatByTick> } | null = null;
  // Info box images the recording never carried: the timer's item or sprite (overlays/infoBoxFallback), kept once made.
  const boxImages = new Map<string, HTMLCanvasElement | null>();
  const boxImage = (key: string, name: string): HTMLCanvasElement | HTMLImageElement | null => {
    if (!plugins) return null;
    if (plugins.recorded(key)) return plugins.image(key);
    if (boxImages.has(name)) return boxImages.get(name) ?? null;
    const fb = infoBoxFallback(name);
    let out: HTMLCanvasElement | null = null;
    try {
      if (fb?.[0] === 1) out = art.frame(fb[1], 0);
      else if (fb) {
        const icon = renderItemIcon(cache, fb[1], 1);
        if (icon) {
          const sf = new Surface(icon.width, icon.height);
          sf.pixels(icon, 0, 0);
          out = document.createElement('canvas');
          out.width = sf.width;
          out.height = sf.height;
          out.getContext('2d')?.putImageData(new ImageData(sf.data as Uint8ClampedArray<ArrayBuffer>, sf.width, sf.height), 0, 0);
        }
      }
    } catch {
      // Its files not here yet (the interface's prefetch brings them): tried again next frame.
      return null;
    }
    boxImages.set(name, out);
    return out;
  };
  // Whom Opponent Information follows on each tick, for these overlays and hits (its box keeps per function).
  let oppKeys: { p: NonNullable<typeof plugins>; h: typeof hits; at: (i: number) => string | null } | null = null;
  const paintPanels = (c: CanvasRenderingContext2D, ms: number, s: number) => {
    if (!plugins || !pluginTypes) return;
    const tick = tickAt(tl.times, ms);
    const pt = plugins.at(tick);
    const look = pt.settings.look;
    const world = { worldToScene: (x: number, y: number, p: number) => renderer.worldToScene(x, y, p), inBounds, ...pluginTypes, text: overlayText, rankIcon };
    // Opponent Information's box, unless the game's boss hud shows its opponent.
    const cfg = pt.settings.opponent;
    let opponent: Opponent | null = null;
    // Whom the plugin follows: the recorded interacting target; older recordings: who our hits last landed on.
    if (cfg && (!oppKeys || oppKeys.p !== plugins || oppKeys.h !== hits)) {
      const p = plugins, h = hits;
      oppKeys = {
        p,
        h,
        at: (i) => {
          const t = p.opponent(i);
          return t !== undefined ? t : opponentAt(h, tl.times[i] ?? 0);
        },
      };
    }
    // What the box read off its opponent while that showed a bar (health.ts opponentBoxes): a kill's 0.0%, kept.
    const box = cfg && oppKeys ? plugins.opponentBox(tick, oppKeys.at) : null;
    const info = box ? pluginTypes.npc(box.npcId) : null;
    if (box && info) {
      const strip = (n: string) => n.replace(/<[^>]*>/g, '');
      const name = info.hpName ?? strip(info.name);
      // OpponentInfoOverlay.hasHpHud, of the opponent followed now: the game's health hud (varp HPBAR_HUD_NPC)
      // names its NPC id; older tapes: the hud's name is its. Theatre of Blood's own bar (no name) isn't that hud.
      const st = states.get(box.key);
      const cur = st && st.npcId >= 0 ? pluginTypes.npc(st.npcId) : null;
      const hud = plugins.frame(tick).hud;
      const named = !!(hud && hud.name !== '' && cur && (hud.name === (cur.hpName ?? strip(cur.name)) || hud.name === strip(cur.name)));
      if (!((st && st.npcId >= 0 ? plugins.hudShows(tick, st.npcId) : undefined) ?? named))
        // NpcManager.getHealth: RuneLite's own list (none: the percentage alone), not the game's stats.
        opponent = { name, ratio: box.ratio, scale: box.scale, max: rlHealth ? (rlHealth.get(box.npcId) ?? null) : info.hitpoints };
    }
    const boxes = pt.boxes;
    // The redrawn hub plugins' panels, placed with RuneLite's own.
    const extra: HubxPanel[] = [];
    let hx: HubxScene | null = null;
    for (const p of HUBX_PLUGINS) {
      const set = pt.settings.hubx[p.id];
      if (set == null || !p.panels) continue;
      hx ??= hubxScene(c, renderer.camera, 0, 0, s, ms, tick, []);
      extra.push(...p.panels(hx, set, plugins.hubxState(p.id, tick)));
    }
    if (!(opponent && cfg?.overlay) && !boxes.length && !extra.length) return;
    // The client's canvas and where its game view is on it (client pixels); this layer is the game view.
    const v = viewAt(ms);
    // The canvas at this tick (a window resized mid-recording lays its panels out again).
    if (!clientMemo || clientMemo.frames !== replay.frames || clientMemo.n !== replay.frames.length) clientMemo = { frames: replay.frames, n: replay.frames.length, sizes: canvasesByTick(replay.frames as unknown[][]) };
    const client = clientMemo.sizes[tick] ?? clientSize(replay.frames as unknown[][]);
    const vp = viewportIn(client, v);
    const resized = vp.w === client[0] && vp.h === client[1];
    if (!chatMemo || chatMemo.frames !== replay.frames || chatMemo.n !== replay.frames.length) chatMemo = { frames: replay.frames, n: replay.frames.length, chat: classicChatByTick(replay.frames as unknown[][]) };
    const classic = resized ? chatMemo.chat[tick] : null;
    const snap = classic ? classicSnapView(client, classic.closed) : null;
    const opp = opponent && cfg?.overlay ? opponentPanelSize(opponent, world) : { w: 0, h: 0 };
    const panel = infoBoxPanelSize(boxes.length, look, look.places.get('InfoBoxOverlay'));
    const [oppAt, boxAt, ...extraAt] = placeOverlays(snap?.vp ?? vp, client, resized, [...pt.widgets.values()], [
      { name: 'OpponentInfoOverlay', position: 'TOP_LEFT', priority: PRIORITY_HIGH, w: opp.w, h: opp.h },
      { name: 'InfoBoxOverlay', position: 'TOP_LEFT', priority: PRIORITY_DEFAULT, w: panel.w, h: panel.h },
      ...extra,
    ], look.places, snap?.chat);
    extra.forEach((p, i) => {
      const at = extraAt[i];
      if (!at) return;
      c.save();
      c.scale(s, s);
      c.imageSmoothingEnabled = false;
      try {
        p.draw(c, at[0] - vp.x, at[1] - vp.y);
      } finally {
        c.restore();
      }
    });
    if (boxAt) {
      c.save();
      c.scale(s, s);
      drawInfoBoxes(c, boxes, panel.at, boxAt[0] - vp.x, boxAt[1] - vp.y, look, boxImage, (f, t, rgb) => overlayText(f, t, rgb), FONT_SMALL);
      c.restore();
    }
    if (oppAt) plugins.paintOpponent(c, s, cfg, opponent, world, [oppAt[0] - vp.x, oppAt[1] - vp.y], look.background);
  };
  const paint = (c: CanvasRenderingContext2D, cam: THREE.Camera, w: number, h: number, ms: number, withPlugins = pluginsOn) => {
    // Drawn at the game's own pixel size for the recorded viewport (gameView.ts).
    const s = viewPixelScale(viewAt(ms), h, w);
    // Under the health bars and hitsplats, as the plugins' overlays sit under the client's own.
    if (withPlugins) paintPlugins(c, cam, w, h, ms, s);
    const p = new THREE.Vector3();
    const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const byKey = new Map<string, typeof hits>();
    for (const hit of hits) {
      if (hit.start > ms || ms >= hit.end) continue;
      const list = byKey.get(hit.key);
      if (list) list.push(hit);
      else byKey.set(hit.key, [hit]);
    }
    const shown: { a: NonNullable<ReturnType<typeof actors.get>>; st: ActorState; d: number; key: string }[] = [];
    // Entity Hider's 2D switches: overheads, bar and hitsplats go together.
    const hidden2D = entityHiddenAt?.[tickAt(tl.times, ms)]?.ui;
    for (const [key, st] of states) {
      const a = actors.get(key);
      if (!a?.mesh || !a.root.visible || hidden2D?.has(key)) continue;
      const hasBar = st.hpRatio >= 0 && st.hpScale > 0;
      const hasHead = st.skull >= 0 || st.prayer >= 0 || !!st.text;
      if (!hasBar && !hasHead && !byKey.has(key)) continue;
      shown.push({ a, st, d: a.root.position.distanceToSquared(camPos), key });
    }
    // The client's order: actor by actor in its lists (the player first, then other players, then NPCs,
    // each by index), never by depth; for each, its overhead icons, health bar, then hitsplats, so a
    // later actor's splats lie over an earlier one's bar. Overhead text goes last, over everyone.
    const rank = (k: string) => (k === 'me' ? -1 : (k[0] === 'p' ? 0 : 1 << 20) + (Number(k.slice(1)) || 0));
    shown.sort((x, y) => rank(x.key) - rank(y.key));
    const texts: (() => void)[] = [];
    for (const { a, st, key } of shown) {
      // Well out of view: nothing of it shows (and its frame need not be posed for its height).
      const feet = toScreen(cam, a.root.position, w, h);
      if (!feet || feet[0] < -w / 2 || feet[0] > w * 1.5 || feet[1] < -h / 2 || feet[1] > h * 1.5) continue;
      // The model as posed now: icons and bar sink with a player who kneels or falls dead. An npc whose
      // type sets its height (opcode 124: greater demons, black demons) hangs them off that instead,
      // as the client's Actor height does (its bar at the height + 15, its hitsplats at half of it).
      const set = st.npcId >= 0 ? (npcType(st.npcId)?.overheadHeight ?? -1) : -1;
      const height = set > 0 ? set / 128 : a.mesh!.height;
      p.copy(a.root.position);
      p.y += height + 15 / 128;
      const head = toScreen(cam, p, w, h);
      if (head && (st.skull >= 0 || st.prayer >= 0)) drawOverheads(c, art, { skull: st.skull, prayer: st.prayer, text: null }, head[0], head[1], head[1], s);
      if (head && st.hpRatio >= 0 && st.hpScale > 0) {
        // Cycles since the bar's update: its latest hit (the bar fades out at the end of its type's time).
        let last = -Infinity;
        for (const hit of byKey.get(key) ?? []) if (hit.start <= ms && hit.start > last) last = hit.start;
        // A bar the server sends charging (NPC_BARS): its fill from empty to the ratio since it first showed.
        const charge = st.npcId >= 0 ? NPC_BARS[st.npcId]?.chargeMs : undefined;
        const since = charge ? barShownSince(replay.frames as unknown[][], tl.times, key, tickAt(tl.times, ms)) : null;
        const ratio = chargedRatio(st.hpRatio, charge, since == null ? null : ms - since);
        bars.draw(c, ratio, st.hpScale, head[0], head[1], s, 0, Number.isFinite(last) ? (ms - last) / CYCLE_MS : null, st.npcId);
      }
      if (st.text && head) {
        p.copy(a.root.position);
        p.y += height;
        const tc = toScreen(cam, p, w, h);
        const text = st.text;
        if (tc) texts.push(() => drawOverheads(c, art, { skull: -1, prayer: -1, text }, head[0], head[1], tc[1], s));
      }
      const list = byKey.get(key);
      if (!list) continue;
      p.copy(a.root.position);
      p.y += height / 2;
      const sc = toScreen(cam, p, w, h);
      if (!sc) continue;
      for (const hit of list) {
        const [ox, oy] = HITSPLAT_SLOTS[hit.slot] ?? [0, 0];
        drawHitsplat(c, art, hit, sc[0] + ox * s, sc[1] + oy * s, (ms - hit.start) / CYCLE_MS, s);
      }
    }
    for (const t of texts) t();
    if (withPlugins) paintPanels(c, ms, s);
  };
  /**
   * The game's own pixels for this layer when the player's client scaled its interface up smoothly
   * (GPU plugin, LINEAR): the client draws hitsplats, bars and RuneLite's overlays at its canvas size
   * and stretches them bilinearly. The size to draw at then (null: draw at the shown size).
   */
  const linearSize = (w: number, h: number, ms: number): [number, number] | null => {
    if (lookChoice === 'standard' || plugins?.at(tickAt(tl.times, ms)).settings.gpu?.uiScaling !== 'LINEAR') return null;
    const s = viewPixelScale(viewAt(ms), h, w);
    return s > 1 ? [Math.max(1, Math.round(w / s)), Math.max(1, Math.round(h / s))] : null;
  };
  let linearScratch: HTMLCanvasElement | null = null;
  const drawOverlay = (ms: number) => {
    if (!ctx) return;
    const w = glCanvas.clientWidth;
    const h = glCanvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Drawn small and stretched by the page (bilinear), as the client does in LINEAR mode; else sharp at the screen's density.
    const small = w && h ? linearSize(w, h, ms) : null;
    const bw = small ? small[0] : Math.round(w * dpr);
    const bh = small ? small[1] : Math.round(h * dpr);
    if (overlay.width !== bw || overlay.height !== bh) {
      overlay.width = bw;
      overlay.height = bh;
    }
    overlay.style.left = `${glCanvas.offsetLeft}px`;
    overlay.style.top = `${glCanvas.offsetTop}px`;
    overlay.style.width = `${w}px`;
    overlay.style.height = `${h}px`;
    if (small) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, bw, bh);
      paint(ctx, renderer.camera, bw, bh, ms);
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (w && h) paint(ctx, renderer.camera, w, h, ms);
  };

  const paintOverlayNow = (c: CanvasRenderingContext2D, camera: THREE.Camera, w: number, h: number, withPlugins: boolean | undefined) => {
    camera.updateMatrixWorld();
    const small = linearSize(w, h, appliedMs);
    if (!small) {
      paint(c, camera, w, h, appliedMs, withPlugins ?? pluginsOn);
      return;
    }
    // At the game's pixels, then stretched bilinearly (as drawOverlay).
    linearScratch ??= document.createElement('canvas');
    const sc = linearScratch.getContext('2d');
    if (!sc) return;
    if (linearScratch.width !== small[0] || linearScratch.height !== small[1]) {
      linearScratch.width = small[0];
      linearScratch.height = small[1];
    } else sc.clearRect(0, 0, small[0], small[1]);
    paint(sc, camera, small[0], small[1], appliedMs, withPlugins ?? pluginsOn);
    const smoothing = c.imageSmoothingEnabled;
    const quality = c.imageSmoothingQuality;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'low';
    c.drawImage(linearScratch, 0, 0, small[0], small[1], 0, 0, w, h);
    c.imageSmoothingEnabled = smoothing;
    c.imageSmoothingQuality = quality;
  };

  // --- the clock -----------------------------------------------------------------------------------
  let time = 0;
  let isPlaying = false;
  let rate = 1;
  let lastNow = -1;
  let shownTick = -1;
  let followKey: string | null = opts.follow ?? null;
  let followAt: THREE.Vector3 | null = null;
  const tickCbs = new Set<(tick: number, ms: number) => void>();
  const frameCbs = new Set<(ms: number) => void>();
  let updateMs = 0;
  let frames = 0;
  let fps = 0;
  let fpsWindow = performance.now();

  let appliedMs = 0;
  // Draw distance, fog and brightness as the player's client had them (newer recordings).
  let sceneLookAt = sceneLooks(replay.frames as unknown[][]);
  let lookChoice: LookChoice = 'recorded';
  // The game's "Hide roofs" setting, tick by tick (roofs.ts).
  let roofsHiddenAt = roofsHiddenByTick(replay.frames as unknown[][]);
  // The client's frame rate tick by tick, where the recording has it (FPS Control's indicator on).
  let clientFpsAt = fpsTimeline(replay.frames as unknown as TapeFrame[]);
  // What the streamer's Entity Hider hid, tick by tick (null: never on).
  let entityHiddenAt = entityHiddenByTick(replay.frames as unknown[][]);
  const apply = (ms: number) => {
    const t0 = performance.now();
    appliedMs = ms;
    const tick = tickAt(tl.times, ms);
    const look = lookChoice === 'standard' ? DEFAULT_LOOK : (sceneLookAt[tick] ?? DEFAULT_LOOK);
    Object.assign(renderer.culling, { distance: look.distance, fog: look.fog, brightness: look.brightness, anisotropic: look.anisotropic, msaa: look.msaa, cycle: ms / CYCLE_MS });
    // The client's view size now, for a picture drawn at the game's own pixels (ReplayRenderer setNativeView),
    // and its frame rate, which the picture is drawn at no faster than (the recording's when it says).
    renderer.gameView = viewAt(ms);
    renderer.clientFps = clientFpsAt[tick] ?? CLIENT_FPS;
    const plane = tl.planes[tick] ?? view.plane;
    if (view.map.bounds !== bounds) {
      // The map was built somewhere else: what was placed on the old one goes up again on this one.
      bounds = view.map.bounds;
      for (const k of [...shownLocs.keys()]) dropLoc(k);
      shownItems = null;
    }
    meTile = meTileAt(ms, tick);
    states.clear();
    for (const track of tl.tracks.values()) {
      const s = withOwnMotion(actorStateAt(tl, track, ms, timing, spotTiming, tick), ms);
      if (!s || !inBounds(s.x, s.y)) continue;
      states.set(track.key, s);
    }
    // Roofs and upper floors as the client draws them over the player (roofs.ts, culling.ts).
    const me = states.get('me');
    renderer.culling.roofs = me
      ? { plane: me.plane, tile: [(me.x >> 7) - bounds.baseX, (me.y >> 7) - bounds.baseY], hidden: roofsHiddenAt[tick] ?? true }
      : { plane, tile: [-1, -1], hidden: true };
    for (const key of [...actors.keys()]) if (!states.has(key)) dropActor(key);
    for (const s of states.values()) showActor(s);
    prebuildLooks(tick);
    // One model a tile where several stand still on it, as the client adds them (tileRule.ts); their
    // bars, splats and overheads still draw (the overlay goes by the actor, not its model).
    const tileHidden = tileHiddenActors(states.values(), npcTileInfo);
    // Entity Hider: the model goes (spot animations on it too); its 2D elements follow their own switch (paint).
    const eh = entityHiddenAt?.[tick]?.model;
    for (const [key, a] of actors) {
      const show = !tileHidden.has(key) && !eh?.has(key);
      for (const c of a.root.children) c.visible = show;
    }
    showShots(ms, plane);
    // The recorded vars in force at this tick, for the multilocs they pick (vars.ts), before the locs.
    if (varsAt && varsAt[tick] !== varsShown) {
      varsShown = varsAt[tick];
      applyVars(cache.varManager, varsShown ?? null);
    }
    showLocs(tick, ms);
    showMapLocs(ms, tick);
    showItems(tick);
    if (followKey) {
      const a = actors.get(followKey);
      if (a) {
        const at = a.root.position.clone();
        // Moved since the last frame: the camera moves as much. Just come into the scene (the stretch
        // began where it isn't drawn, or it came back from far off): the camera goes to it.
        const d = followAt ? at.clone().sub(followAt) : at.clone().setY(at.y + 1).sub(renderer.controls.target);
        renderer.controls.target.add(d);
        renderer.camera.position.add(d);
        followAt = at;
      } else followAt = null;
    }
    if (tick !== shownTick) {
      shownTick = tick;
      for (const cb of tickCbs) cb(tick, ms);
    }
    for (const cb of frameCbs) cb(ms);
    updateMs = updateMs * 0.9 + (performance.now() - t0) * 0.1;
  };

  const onRender = (now: number) => {
    frames++;
    if (now - fpsWindow >= 1000) {
      fps = (frames * 1000) / (now - fpsWindow);
      frames = 0;
      fpsWindow = now;
    }
    if (isPlaying && lastNow >= 0) {
      time += Math.min(250, now - lastNow) * rate;
      if (time >= tl.duration) {
        if (opts.loop) time %= tl.duration;
        else {
          time = tl.duration - 1;
          isPlaying = false;
        }
      }
    }
    lastNow = now;
    apply(time);
  };
  renderer.beforeRender.add(onRender);
  // The overlay is drawn after the camera has moved for this frame (follow, damping), with the same
  // matrices the 3D frame is drawn with, so bars and splats never trail a moving camera.
  // The client draws each actor whole, one after another: where several stand together (a crowd on a
  // tile, a pet under its owner) one is entirely over the next, never parts of each through the other.
  // Each actor's depth is a thin slab (materials.ts); farthest first, each one is brought forward far
  // enough not to share a slab with one it overlaps on the ground (at most ACTOR_LAYER_MAX); our own
  // player goes over, and pets under, only the actors on their own tile (drawOrder.ts applyTileTies,
  // layerSlabs). Actors are never pushed back (that sank feet into the ground); a big NPC or scenery
  // is, behind whoever stands inside its footprint (drawOrder.ts). Worked out for whichever camera
  // draws (live view, studio, export).
  const camAt = new THREE.Vector3();
  const rootAt = new THREE.Vector3();
  const layerActors = (camera: THREE.Camera) => {
    camAt.setFromMatrixPosition(camera.matrixWorld);
    const list: (SlabEntry & { root: THREE.Object3D })[] = [];
    const add = (root: THREE.Object3D, distance: number, scenery: boolean) => {
      const bias = (root.userData.drawBias as number) ?? 0;
      const key = scenery ? distance - bias : distance;
      const size = (root.userData.drawSize as DrawSize | undefined) ?? 1;
      const pos = ((root.userData.drawPos as THREE.Vector3 | undefined) ??= new THREE.Vector3()).copy(rootAt);
      list.push({ root, key, own: distance, tie: scenery ? 0 : bias, scenery, pos, size, reach: reachOf(pos, size, camAt) });
    };
    for (const a of actors.values()) {
      if (!a.root.visible) continue;
      rootAt.setFromMatrixPosition(a.root.matrixWorld);
      add(a.root, footprintDistance(rootAt, (a.root.userData.drawSize as number | undefined) ?? 1, camAt), false);
    }
    // Recorded scenery, ranked with the actors (drawOrder.ts orderWithActors), under whoever stands in it.
    if (locGroup.visible)
      for (const g of locGroup.children) {
        if (!g.visible || !g.userData.drawScenery) continue;
        rootAt.setFromMatrixPosition(g.matrixWorld);
        add(g, sceneryDistance(rootAt, g.userData.drawSize as DrawSize, camAt), true);
      }
    applyTileTies(list);
    keepBehindStandersIn(list, ACTOR_LAYER);
    list.sort((p, q) => q.key - p.key);
    layerSlabs(list, ACTOR_LAYER, ACTOR_LAYER_MAX);
    list.forEach((e, i) => {
      e.root.userData.drawRank = paintRank(i, list.length);
      if (!e.scenery) e.root.userData.drawLayer = (e.at ?? e.key) - e.own;
    });
  };
  const onCamera = () => drawOverlay(appliedMs);
  renderer.afterCamera.add(onCamera);
  renderer.beforeDraw.add(layerActors);

  const pointsCache = new Map<number, ActorPoint[]>();
  /** Actors `prepare` has built already. */
  const prepared = new Set<string>();
  const pb: Playback = {
    get duration() {
      return tl.duration;
    },
    get ticks() {
      return tl.times.length;
    },
    overlay,
    time: () => time,
    playing: () => isPlaying,
    speed: () => rate,
    play() {
      if (time >= tl.duration - 1) time = 0;
      isPlaying = true;
      lastNow = -1;
    },
    pause() {
      isPlaying = false;
    },
    seek(ms) {
      time = Math.min(Math.max(0, ms), Math.max(0, tl.duration - 1));
      lastNow = -1;
    },
    prepare(ms, until) {
      const at = Math.min(Math.max(0, ms), Math.max(0, tl.duration - 1));
      const tick = tickAt(tl.times, at);
      const shown = meTile;
      meTile = meTileAt(at, tick);
      try {
        for (const track of tl.tracks.values()) {
          if (prepared.has(track.key)) continue;
          prepared.add(track.key);
          const st = withOwnMotion(actorStateAt(tl, track, at, timing, spotTiming, tick), at);
          if (st && inBounds(st.x, st.y)) {
            showActor(st);
            // Its first pose worked out now, not on the first draw (all of them at once then).
            const a = actors.get(st.key);
            a?.mesh?.flushPose();
            for (const sp of a?.spots ?? []) sp.mesh?.flushPose();
          }
          if (performance.now() >= until) return false;
        }
      } finally {
        meTile = shown;
      }
      // Every actor built: the moment itself (cheap now).
      time = at;
      apply(at);
      return true;
    },
    setSpeed(x) {
      rate = Math.max(0.05, Math.min(8, x));
    },
    onTick(cb) {
      tickCbs.add(cb);
      return () => tickCbs.delete(cb);
    },
    onFrame(cb) {
      frameCbs.add(cb);
      return () => frameCbs.delete(cb);
    },
    gameView: (ms) => viewAt(ms ?? appliedMs),
    pointer: (ms) => pointerAt(motion.pointer, motion.clicks, ms ?? appliedMs),
    tickTime: (i) => tl.times[Math.max(0, Math.min(tl.times.length - 1, i))] ?? 0,
    tickAt: (ms) => tickAt(tl.times, ms),
    opponentAt: (ms) => {
      const tracked = plugins?.opponent(tickAt(tl.times, ms));
      return tracked !== undefined ? tracked : opponentAt(hits, ms);
    },
    actorAt(key, ms) {
      const track = tl.tracks.get(key);
      if (!track) return null;
      const tick = tickAt(tl.times, ms);
      const shown = meTile;
      meTile = meTileAt(ms, tick);
      const st = withOwnMotion(actorStateAt(tl, track, ms, timing, spotTiming, tick), ms);
      const ok = !!st && inBounds(st.x, st.y);
      meTile = shown;
      if (!st || !ok) return null;
      const p = renderer.worldToScene(st.x, st.y, st.plane);
      return { key: st.key, pos: { x: p.x, y: p.y, z: p.z }, facing: facingVector(st.orientation) };
    },
    actorsAt(ms) {
      // Presets ask for the same few moments many times a frame (smoothing samples, blends).
      const hit = pointsCache.get(ms);
      if (hit) return hit;
      const tick = tickAt(tl.times, ms);
      const out: ActorPoint[] = [];
      const shown = meTile;
      meTile = meTileAt(ms, tick);
      for (const track of tl.tracks.values()) {
        const st = withOwnMotion(actorStateAt(tl, track, ms, timing, spotTiming, tick), ms);
        if (!st || !inBounds(st.x, st.y)) continue;
        const p = renderer.worldToScene(st.x, st.y, st.plane);
        out.push({ key: st.key, pos: { x: p.x, y: p.y, z: p.z }, facing: facingVector(st.orientation) });
      }
      meTile = shown;
      if (pointsCache.size >= 256) pointsCache.clear();
      pointsCache.set(ms, out);
      return out;
    },
    actorPosition(key) {
      const a = actors.get(key);
      return a ? a.root.position.clone() : null;
    },
    timeline() {
      return tl;
    },
    follow(key) {
      followKey = key;
      followAt = null;
    },
    update(ms) {
      if (ms !== undefined) pb.seek(ms);
      apply(time);
    },
    extend(dropped = 0) {
      // Where the clock stands, as a tick and the time into it, to find the same moment again.
      const at = tickAt(tl.times, time);
      const into = time - (tl.times[at] ?? 0);
      tl = timelineOf();
      locsByTick = locsOf();
      goneByTick = goneLocsByTick(cache, replay.frames);
      shots = shotsOf();
      hits = hitsOf();
      const hiddenWas = plugins?.hidden;
      plugins = pluginOverlays(replay.frames as unknown[][], replay.lead);
      if (hiddenWas?.size) plugins?.setHidden(hiddenWas);
      pluginTypes = plugins ? (pluginTypes ?? overlayTypes(cache, groundPrices)) : null;
      olmAnims = olmLocAnims(locsByTick, tl.times, shots);
      recordedAnims = recordedLocAnims(replay.frames as unknown[][], tl.times);
      itemsByTick = itemsOf();
      cache.recordedVars = new Set([...cache.recordedVars, ...recordedVarKeys(replay.frames as unknown[][])]);
      varsAt = varsOf();
      varsShown = undefined;
      motion = motionTracks(replay.frames as unknown[][], tl.times);
      interactHl = null;
      others = othersTracks(replay.frames as unknown[][], tl.times);
      phases = clientPhases(replay.frames as unknown[][], tl.times);
      sceneLookAt = sceneLooks(replay.frames as unknown[][]);
      roofsHiddenAt = roofsHiddenByTick(replay.frames as unknown[][]);
      clientFpsAt = fpsTimeline(replay.frames as unknown as TapeFrame[]);
      entityHiddenAt = entityHiddenByTick(replay.frames as unknown[][]);
      looksOf.clear();
      pointsCache.clear();
      const keep = at - dropped;
      time = keep >= 0 ? Math.min((tl.times[keep] ?? 0) + into, Math.max(0, tl.duration - 1)) : 0;
      shownTick = -1;
    },
    paintOverlay(c, camera, w, h, o) {
      // An export's own hidden list for this call only (the live view's is put back after).
      const was = plugins?.hidden;
      if (plugins && was && o?.hidden && !sameSet(o.hidden, was)) {
        plugins.setHidden(o.hidden);
        try {
          paintOverlayNow(c, camera, w, h, o.plugins);
        } finally {
          plugins.setHidden(was);
        }
        return;
      }
      paintOverlayNow(c, camera, w, h, o?.plugins);
    },
    setAnimationSmoothing(on) {
      if (smoothing === on) return;
      smoothing = on;
      // Every actor posed again at the moment (keys with and without tweens differ).
      for (const a of actors.values()) a.poseKey = '';
      apply(appliedMs);
    },
    get animationSmoothing() {
      return smoothing;
    },
    hasPluginOverlays: !!plugins,
    get pluginsPresent() {
      return plugins?.present ?? [];
    },
    setHiddenPlugins(ids) {
      plugins?.setHidden(ids);
    },
    get hiddenPlugins() {
      return plugins?.hidden ?? new Set<string>();
    },
    setLook(l) {
      lookChoice = l;
      apply(appliedMs);
    },
    get look() {
      return lookChoice;
    },
    setPluginOverlays(on) {
      pluginsOn = on;
    },
    get pluginOverlaysOn() {
      return pluginsOn;
    },
    stats: () => ({ updateMs, fps, posesCached: poses.size, actors: actors.size }),
    dispose() {
      stopLate();
      renderer.beforeRender.delete(onRender);
      renderer.afterCamera.delete(onCamera);
      renderer.beforeDraw.delete(layerActors);
      for (const key of [...actors.keys()]) dropActor(key);
      for (const e of shotEntries.values()) e.mesh?.dispose();
      shotEntries.clear();
      renderer.scene.remove(shotGroup);
      for (const k of [...shownLocs.keys()]) dropLoc(k);
      renderer.scene.remove(locGroup);
      mapLocs?.dispose();
      mapLocs = null;
      itemGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      renderer.scene.remove(itemGroup);
      overlay.remove();
      tickCbs.clear();
      frameCbs.clear();
    },
  };
  if (!opts.deferFirstFrame) apply(0);
  return pb;
}

/** The frame of a timing `c` cycles in (within one pass). */
function tickFrame(t: SeqTiming, c: number): number {
  let r = c;
  for (let i = 0; i < t.lengths.length; i++) {
    if (r < t.lengths[i]) return i;
    r -= t.lengths[i];
  }
  return t.lengths.length - 1;
}
