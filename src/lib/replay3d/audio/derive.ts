/**
 * Game sound rebuilt from the game data, for tapes that recorded none. The client only fires sound
 * events while its volumes are up: a player with the game muted (master volume 0, a common choice)
 * records no `snd` at all, so their replays and streams would be silent. Most of what the client
 * plays comes from animations anyway: a seq's frames carry sound effects (seq frameSounds), played
 * as the frame is reached. The animations are on the tape, so the sounds can be placed the same way.
 *
 *   - The recording player's own animations play as plain sound effects (heard at full volume).
 *   - Anyone else's play as area sounds at their position, heard within the effect's range (its
 *     `location`, tiles); an effect with no range is the player's own kind and is left out for others,
 *     as the client does.
 *   - Each play's frames are reached from its start (actors.ts animStart) at the seq's frame lengths;
 *     a frame reached after the play was cut off (a new animation, the actor gone) sounds nothing.
 *
 * Pure: the timeline (actors.ts buildTimeline) and a seq lookup in, cues out (sorted by time).
 */
import { CYCLE_MS, NO_START, type SeqTiming, type Timeline } from '../actors';

import { SOUND_ID_MAX, SOUND_LOOPS_MAX, SOUND_RANGE_MAX, SOUNDS_PER_TICK_MAX, type SoundCue } from './cues';

/** A seq's sounds by frame index: what the cache's frameSounds says (id, loops, range in tiles). */
export interface SeqSounds {
  timing: SeqTiming;
  sounds: ReadonlyMap<number, readonly { id: number; loops: number; location: number }[]>;
}

/** One action animation as played: whose, which seq, when it began and when it was cut off. */
export interface ActionPlay {
  key: string;
  seq: number;
  /** Tick index it started on. */
  tick: number;
  start: number;
  /** When something else took over (ms); Infinity when it ran on to the end of the tape. */
  end: number;
  x: number;
  y: number;
}

/** Every action animation play in a timeline, oldest first per actor. */
export function actionPlays(tl: Timeline): ActionPlay[] {
  const out: ActionPlay[] = [];
  for (const tr of tl.tracks.values()) {
    let cur: ActionPlay | null = null;
    for (let i = tr.first; i <= tr.last + 1; i++) {
      const s = i <= tr.last ? tr.samples[i] : undefined;
      const t = tl.times[i] ?? (tl.times.length ? tl.times[tl.times.length - 1] + 600 : 0);
      const same = cur && s && s.anim === cur.seq && s.animStart === cur.start;
      if (cur && !same) {
        cur.end = Math.max(cur.start, t);
        cur = null;
      }
      if (!cur && s && !s.filled && s.anim >= 0 && s.animStart > NO_START) {
        cur = {
          key: tr.key,
          seq: s.anim,
          tick: i,
          start: s.animStart,
          end: Infinity,
          x: s.x,
          y: s.y,
        };
        out.push(cur);
      }
    }
  }
  return out;
}

/** Cycles from a seq's start to the start of frame `f` (the client's stepping: the first frame shows one cycle longer). */
function cyclesToFrame(t: SeqTiming, f: number): number {
  if (f <= 0) return 0;
  let c = 1;
  for (let k = 0; k < f && k < t.lengths.length; k++) c += t.lengths[k];
  return c;
}

/**
 * The sound cues a timeline's animations make. `seqSounds(id)`: the seq's timing and sounds, null
 * when unknown or silent. `me`: the recording player's actor key.
 */
export function deriveSoundCues(tl: Timeline, seqSounds: (seqId: number) => SeqSounds | null, me = 'me'): SoundCue[] {
  const cues: SoundCue[] = [];
  const perTick = new Map<number, number>();
  for (const p of actionPlays(tl)) {
    const ss = seqSounds(p.seq);
    if (!ss || !ss.sounds.size) continue;
    const mine = p.key === me;
    for (const [frame, list] of ss.sounds) {
      if (frame < 0 || frame >= ss.timing.lengths.length) continue;
      const at = p.start + cyclesToFrame(ss.timing, frame) * CYCLE_MS;
      if (at >= p.end) continue;
      for (const e of list) {
        if (!(e.id > 0 && e.id <= SOUND_ID_MAX)) continue;
        if (!mine && !(e.location > 0)) continue;
        const n = perTick.get(p.tick) ?? 0;
        if (n >= SOUNDS_PER_TICK_MAX) continue;
        perTick.set(p.tick, n + 1);
        cues.push({
          tick: p.tick,
          at,
          id: e.id,
          loops: Math.max(1, Math.min(e.loops || 1, SOUND_LOOPS_MAX)),
          area: mine ? null : { x: p.x, y: p.y, range: Math.min(e.location, SOUND_RANGE_MAX) },
        });
      }
    }
  }
  return cues.sort((a, b) => a.at - b.at);
}

/** Whether the tape recorded any sound events at all (then they are used, never rebuilt). */
export function recordedAnySound(frames: readonly (readonly unknown[])[]): boolean {
  for (const f of frames) {
    const ui = f?.[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && Array.isArray((ui as Record<string, unknown>).snd)) return true;
  }
  return false;
}

/**
 * Whether the player had the game's sound off (the last volume settings recorded: master at 0, or
 * effects, area sounds and music all at 0). Then "as the player heard it" would be silence: the sound
 * plays at full volume instead, and the panel says it was rebuilt.
 */
export function gameSoundOff(
  music: readonly {
    sound: number;
    areaSound: number;
    music: number;
    master: number;
  }[],
): boolean {
  const last = music[music.length - 1];
  if (!last) return false;
  return last.master <= 0 || (last.sound <= 0 && last.areaSound <= 0 && last.music <= 0);
}
