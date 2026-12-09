// Run: npx tsx --test tests/replay-studio-playthrough.test.ts
// Regression for "the scene transitions don't work": walks a sequence frame by frame, the way the
// live viewport and the export both read it (sequenceAt per frame), and checks every transition
// actually shows across its cut for about its length.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_LOOK } from '../src/lib/studio/effects.ts';
import { segmentLengths, sequenceAt, TRANSITIONS, transitionMsOf, type Segment, type Transition } from '../src/lib/studio/sequence.ts';

const seg = (over: Partial<Segment> = {}): Segment => ({ replayId: 27, inMs: 0, outMs: 2500, effects: [], look: DEFAULT_LOOK, camera: 'game', hud: true, transition: 'cut', label: '', ...over });

/** Ms of output (at ~60 fps) around each cut where something of the transition is on screen. */
function shownAround(segments: Segment[]): { cut: number; ms: number; first: number; last: number }[] {
  const lengths = segmentLengths(segments);
  const total = lengths.reduce((a, b) => a + b, 0);
  const cuts = lengths.slice(0, -1).map((_, i) => lengths.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const out = cuts.map((cut) => ({ cut, ms: 0, first: Infinity, last: -Infinity }));
  const dt = 1000 / 60;
  for (let t = 0; t < total; t += dt) {
    const m = sequenceAt(lengths, segments, t);
    const on = m.black > 0.01 || m.white > 0.01 || (m.blend != null && m.blend.p < 0.99);
    if (!on) continue;
    let k = 0;
    for (let i = 1; i < cuts.length; i++) if (Math.abs(cuts[i] - t) < Math.abs(cuts[k] - t)) k = i;
    out[k].ms += dt;
    out[k].first = Math.min(out[k].first, t);
    out[k].last = Math.max(out[k].last, t);
  }
  return out;
}

test('playthrough: every transition kind shows across its cut for about its length', () => {
  for (const kind of TRANSITIONS) {
    if (kind === 'cut') continue;
    for (const ms of [300, 700, 1500]) {
      const segments = [seg(), seg({ transition: kind, transitionMs: ms, inMs: 2500, outMs: 5000 })];
      const [r] = shownAround(segments);
      assert.ok(Math.abs(r.ms - ms) < 60, `${kind} ${ms} ms shows for ${Math.round(r.ms)} ms`);
      if (kind === 'fade' || kind === 'flash') {
        // A dip straddles the cut: half before, half after.
        assert.ok(r.first < r.cut && r.last > r.cut, `${kind} straddles the cut`);
      } else {
        // A blend plays over the start of the incoming clip only.
        assert.ok(r.first >= r.cut - 1, `${kind} starts at the cut`);
      }
    }
  }
});

test('playthrough: same replay back to back, other replays, and slowed clips all transition', () => {
  const kinds: Transition[] = ['fade', 'crossfade', 'flash', 'wipeLeft', 'slide', 'zoom'];
  const segments: Segment[] = [seg({ effects: [{ id: 's', kind: 'slow', from: 1800, to: 2500, rate: 0.5 }] })];
  kinds.forEach((k, i) => segments.push(seg({ transition: k, replayId: i % 2 ? 28 : 27, inMs: i % 2 ? 0 : 2500, outMs: i % 2 ? 2500 : 5000 })));
  const shown = shownAround(segments);
  shown.forEach((r, i) => assert.ok(r.ms > transitionMsOf(segments[i + 1]) - 60, `cut ${i + 1} (${kinds[i]}) shows for ${Math.round(r.ms)} ms`));
});

test('playthrough: a transition on the first clip has nothing to come from, and never blanks it', () => {
  const segments = [seg({ transition: 'crossfade' }), seg({ transition: 'cut' })];
  const lengths = segmentLengths(segments);
  for (let t = 0; t < 400; t += 16) {
    const m = sequenceAt(lengths, segments, t);
    assert.equal(m.blend, null);
    assert.equal(m.black, 0);
  }
});

test('playthrough: a dip never runs past a short neighbour', () => {
  const segments = [seg({ outMs: 400 }), seg({ transition: 'fade', transitionMs: 1500 })];
  const [r] = shownAround(segments);
  assert.ok(r.ms <= 420, `dip limited to the short clip, got ${Math.round(r.ms)} ms`);
});
