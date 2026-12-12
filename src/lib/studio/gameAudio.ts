/**
 * Game sound in a studio export: each segment's sound effects and music laid on the output's
 * timeline through the segment's time map, mixed (with the voice clips, compose.ts) into the file.
 *
 *   - Effects start where their moment lands in the output. In slowed or sped-up stretches they play
 *     at that stretch's rate, pitch and all, between 0.25x and 4x; frozen or faster/slower stretches
 *     skip them. Sounds already ringing at a segment's in point start part-way through. Each is cut at
 *     its segment's end.
 *   - Music (when switched on) plays at its own pace over each segment, from where the segment's
 *     first moment puts it in the track, changing track where the replay did. It never slows down
 *     with the picture.
 *   - Per-lane volumes (effects, area sounds, music) scale it, or each lane's own bus when the studio
 *     set per-track settings; the recorded volume settings still apply under them.
 *
 * planGameAudio is pure (tests); mixGameInto renders a plan into an OfflineAudioContext (client).
 */
import { cueGain, loopEffect, musicAt, trackStartAt, type ReplaySound, type SoundBank, type SoundCue } from '@/lib/replay3d/audio';

import { buildTimeMap, outAt, sceneAt } from './effects';
import type { Segment } from './sequence';

export const RATE_MIN = 0.25;
export const RATE_MAX = 4;
/** Effects that started up to this long before a segment's in point may still be ringing there. */
const RING_BACK_MS = 30_000;
/** Music fades in and out over this at its pieces' edges (seconds). */
const MUSIC_EDGE_S = 0.25;

export interface GameLanes {
  /** 0..1.5 */
  effects: number;
  /** Area (ambient) sounds' own lane; absent: as the effects. */
  area?: number;
  music: number;
  /** Put the music in the video at all. */
  musicOn: boolean;
}

export const DEFAULT_LANES: GameLanes = { effects: 1, music: 0.6, musicOn: true };

export interface EffectPlay {
  replayId: number;
  cue: SoundCue;
  /** Output seconds it starts at. */
  when: number;
  /** Seconds into the sound (buffer time) it starts from. */
  offset: number;
  rate: number;
  gain: number;
  /** Output seconds it's cut at. */
  stop: number;
}

export interface MusicPlay {
  replayId: number;
  track: number;
  when: number;
  /** Seconds into the track (looped past its end). */
  offset: number;
  duration: number;
  gain: number;
}

type SegmentTiming = Pick<Segment, 'replayId' | 'inMs' | 'outMs' | 'effects'>;

/**
 * What plays where over an output of `outputMs`. `durationOf(replayId, cue)`: the cue's sound length
 * in seconds (null when it can't be played), used for sounds ringing over an in point.
 */
export function planGameAudio(
  segments: readonly SegmentTiming[],
  sounds: ReadonlyMap<number, ReplaySound>,
  outputMs: number,
  lanes: Pick<GameLanes, 'musicOn'>,
  durationOf: (replayId: number, cue: SoundCue) => number | null,
): { effects: EffectPlay[]; music: MusicPlay[] } {
  const effects: EffectPlay[] = [];
  const music: MusicPlay[] = [];
  let start = 0;
  for (const seg of segments) {
    const map = buildTimeMap(seg);
    const segStart = start;
    start += map.length;
    const sound = sounds.get(seg.replayId);
    if (!sound || segStart >= outputMs) continue;
    const segEnd = Math.min(outputMs, segStart + map.length);
    const cues = sound.cues;
    for (const p of map.pieces) {
      if (p.rate < RATE_MIN || p.rate > RATE_MAX) continue;
      const from = p.scene;
      const to = p.scene + p.len * p.rate;
      const first = p.out === 0;
      for (const cue of cues) {
        let offset = 0;
        let at = cue.at;
        if (at < from) {
          // Ringing over the segment's in point: start it part-way.
          if (!first || at < from - RING_BACK_MS) continue;
          const len = durationOf(seg.replayId, cue);
          offset = (from - at) / 1000;
          if (len == null || offset >= len) continue;
          at = from;
        } else if (at >= to) continue;
        const when = (segStart + p.out + (at - from) / p.rate) / 1000;
        if (when * 1000 >= segEnd) continue;
        const gain = cueGain(sound, cue, cue.at);
        if (gain <= 0) continue;
        effects.push({ replayId: seg.replayId, cue, when, offset, rate: p.rate, gain, stop: segEnd / 1000 });
      }
    }
    if (!lanes.musicOn || !sound.music.length) continue;
    // Music runs: cut where the replay changed setting inside this segment.
    const cuts = new Set<number>([0, segEnd - segStart]);
    const s0 = sceneAt(map, 0).sceneMs;
    const s1 = sceneAt(map, map.length).sceneMs;
    for (const m of sound.music) if (m.at > s0 && m.at < s1) cuts.add(Math.min(segEnd - segStart, outAt(map, m.at)));
    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (b - a < 1) continue;
      const scene = sceneAt(map, a).sceneMs;
      const set = musicAt(sound, scene);
      if (set.track < 0 || set.music <= 0) continue;
      const prev = music[music.length - 1];
      const when = (segStart + a) / 1000;
      const offset = (scene - trackStartAt(sound, scene)) / 1000;
      // Same track carrying straight on from the piece before: one longer piece.
      if (prev && prev.replayId === seg.replayId && prev.track === set.track && Math.abs(prev.when + prev.duration - when) < 0.002 && Math.abs(prev.offset + prev.duration - offset) < 0.05) {
        prev.duration += (b - a) / 1000;
        continue;
      }
      music.push({ replayId: seg.replayId, track: set.track, when, offset, duration: (b - a) / 1000, gain: set.music });
    }
  }
  return { effects, music };
}

export interface GameAudioSource {
  sound: ReplaySound;
  bank: SoundBank;
}

export interface GameMix {
  segments: readonly SegmentTiming[];
  sources: ReadonlyMap<number, GameAudioSource>;
  lanes: GameLanes;
}

/**
 * Lays a job's game sound into `ctx` (an OfflineAudioContext). Resolves to whether anything was added.
 * `dest`: each lane's own bus (the studio's per-track settings, lib/voice/studioMix trackBus); the
 * lanes then carry no level of their own. Without it, the lane volumes apply and all goes to the output.
 */
export async function mixGameInto(ctx: BaseAudioContext, game: GameMix, outputMs: number, dest?: { effects: AudioNode; area: AudioNode; music: AudioNode }): Promise<boolean> {
  const sounds = new Map([...game.sources].map(([id, s]) => [id, s.sound] as const));
  const plan = planGameAudio(game.segments, sounds, outputMs, game.lanes, (rid, cue) => {
    const pcm = game.sources.get(rid)?.bank.effect(cue.id);
    return pcm ? loopEffect(pcm, cue.loops).length / pcm.rate : null;
  });
  const fx = ctx.createGain();
  fx.gain.value = dest ? 1 : game.lanes.effects;
  fx.connect(dest?.effects ?? ctx.destination);
  const area = ctx.createGain();
  area.gain.value = dest ? 1 : (game.lanes.area ?? game.lanes.effects);
  area.connect(dest?.area ?? ctx.destination);
  const mus = ctx.createGain();
  mus.gain.value = dest ? 1 : game.lanes.music;
  mus.connect(dest?.music ?? ctx.destination);
  let any = false;
  const buffers = new Map<string, AudioBuffer | null>();
  if (dest || game.lanes.effects > 0 || (game.lanes.area ?? 0) > 0)
    for (const e of plan.effects) {
      const key = `${e.replayId}:${e.cue.id}:${e.cue.loops}`;
      if (!buffers.has(key)) {
        const pcm = game.sources.get(e.replayId)?.bank.effect(e.cue.id);
        let buf: AudioBuffer | null = null;
        if (pcm) {
          const s = loopEffect(pcm, e.cue.loops);
          buf = ctx.createBuffer(1, Math.max(1, s.length), pcm.rate);
          buf.copyToChannel(s as Float32Array<ArrayBuffer>, 0);
        }
        buffers.set(key, buf);
      }
      const buf = buffers.get(key);
      if (!buf || e.offset >= buf.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = e.rate;
      const g = ctx.createGain();
      g.gain.value = e.gain;
      src.connect(g).connect(e.cue.area ? area : fx);
      src.start(e.when, e.offset);
      if (e.stop > e.when) src.stop(e.stop);
      any = true;
    }
  if (game.lanes.musicOn && (dest || game.lanes.music > 0)) {
    const tracks = new Map<string, AudioBuffer | null>();
    for (const m of plan.music) {
      const key = `${m.replayId}:${m.track}`;
      if (!tracks.has(key)) {
        const pcm = await (game.sources.get(m.replayId)?.bank.musicLater(m.track) ?? Promise.resolve(null));
        let buf: AudioBuffer | null = null;
        if (pcm) {
          buf = ctx.createBuffer(2, pcm.left.length, pcm.rate);
          buf.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
          buf.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
        }
        tracks.set(key, buf);
      }
      const buf = tracks.get(key);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = ctx.createGain();
      const edge = Math.min(MUSIC_EDGE_S, m.duration / 4);
      g.gain.setValueAtTime(0, m.when);
      g.gain.linearRampToValueAtTime(m.gain, m.when + edge);
      g.gain.setValueAtTime(m.gain, m.when + m.duration - edge);
      g.gain.linearRampToValueAtTime(0, m.when + m.duration);
      src.connect(g).connect(mus);
      src.start(m.when, m.offset % buf.duration);
      src.stop(m.when + m.duration);
      any = true;
    }
  }
  return any;
}
