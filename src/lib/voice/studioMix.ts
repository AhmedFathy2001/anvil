/**
 * Voice in a studio export (lib/studio/compose mixAudio): every track gets its own bus, set by the
 * studio's per-track settings (volume, mute, silenced stretches with their fades, on the video's own
 * timeline), and the recorded voice tracks of each replay are laid on the output through each
 * segment's time map. Nothing was mixed before this: each source is still its own track here.
 */
import { buildTimeMap } from '@/lib/studio/effects';

import { epochOfScene, levelOf, planVoice, rangeEnvelope, type SegmentSpan, type TrackKind, type TrackSetting, type VoiceTrackKind } from './voiceRules';

export interface RecordedTrack {
  id: number;
  kind: VoiceTrackKind;
  segments: (SegmentSpan & { seq: number })[];
}

/** One replay's recorded voice and the clock that places it (its ticks' stamps at their playback times). */
export interface RecordedVoiceSource {
  tracks: RecordedTrack[];
  stamps: ArrayLike<number>;
  times: ArrayLike<number>;
  /** Where a segment's bytes come from. */
  url: (trackId: number, seq: number) => string;
}

/**
 * A bus for one track over an output of `outputMs`: its level, ramped down and up over its silenced
 * stretches (output ms). Connected to the context's output.
 */
export function trackBus(ctx: BaseAudioContext, setting: TrackSetting, outputMs: number): GainNode {
  const g = ctx.createGain();
  const level = levelOf(setting);
  if (!setting.ranges.length || level <= 0) g.gain.value = level;
  else {
    const pts = rangeEnvelope(setting.ranges, 0, outputMs);
    g.gain.setValueAtTime(pts[0][1] * level, 0);
    for (const [t, v] of pts.slice(1)) g.gain.linearRampToValueAtTime(v * level, t / 1000);
  }
  g.connect(ctx.destination);
  return g;
}

type SegmentTiming = Parameters<typeof buildTimeMap>[0] & { replayId: number };

/** Lays each replay's recorded voice into its kind's bus. Resolves to whether anything was added. */
export async function mixRecordedVoiceInto(ctx: BaseAudioContext, segments: readonly SegmentTiming[], sources: ReadonlyMap<number, RecordedVoiceSource>, dest: Partial<Record<TrackKind, AudioNode>>, outputMs: number): Promise<boolean> {
  const decoded = new Map<string, Promise<AudioBuffer | null>>();
  const load = (src: RecordedVoiceSource, trackId: number, seq: number) => {
    const k = `${trackId}:${seq}`;
    let p = decoded.get(k);
    if (!p) {
      p = fetch(src.url(trackId, seq), { cache: 'no-store' })
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => (b ? ctx.decodeAudioData(b) : null))
        .catch(() => null);
      decoded.set(k, p);
    }
    return p;
  };
  let any = false;
  let start = 0;
  for (const seg of segments) {
    const map = buildTimeMap(seg);
    const segStart = start;
    start += map.length;
    const src = sources.get(seg.replayId);
    if (!src || segStart >= outputMs) continue;
    const epochOf = (sceneMs: number) => epochOfScene(src.stamps, src.times, sceneMs);
    for (const t of src.tracks) {
      const out = dest[t.kind];
      if (!out) continue;
      for (const play of planVoice(map.pieces, segStart, t.segments, epochOf)) {
        const stop = Math.min(play.when + play.duration, (segStart + map.length) / 1000, outputMs / 1000);
        if (stop <= play.when) continue;
        const buf = await load(src, t.id, play.segment.seq);
        if (!buf || play.offset >= buf.duration) continue;
        const node = ctx.createBufferSource();
        node.buffer = buf;
        node.connect(out);
        node.start(play.when, play.offset, stop - play.when);
        any = true;
      }
    }
  }
  return any;
}
