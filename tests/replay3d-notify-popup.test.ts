import { test } from 'node:test';
import assert from 'node:assert/strict';

import fixture from './fixtures/notify-popup-ca.json';
import { hudTimeline, subStates, type HudState, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { hudFrame } from '../src/lib/replay3d/hud/draw.ts';
import { NOTIFICATION_DISPLAY, POPUP_STEP_PX, popupBetween, popupProgress } from '../src/lib/replay3d/hud/notifyPopup.ts';

// A "Combat Task Completed!" popup as Anvil Reel recorded it on a live stream (beta, 2026-12-14): interface 660
// only, each tick's list and its `wf` changes between ticks ([ms from the first tick, ui]).
const frames = (fixture as [number, Record<string, unknown>][]).map(([ms, ui]) => [ms, 0, [], [], [], ui, 0]);
const BANNER = 897;
const FPS_STEPS = 36; // 60 fps over a 600 ms tick

type Sprite = Extract<SideItem, { k: 'sprite' }>;
const bannerOf = (st: HudState): Sprite | null => {
  const b = st.side.get(NOTIFICATION_DISPLAY)?.[0];
  return b && b.k === 'sprite' && b.sprite === BANNER ? b : null;
};

/** The banner on every 60 fps frame of the clip: [t, banner or null]. */
function frameSequence(pick: (tl: HudState[], t: number) => HudState): [number, Sprite | null][] {
  const tl = hudTimeline(frames);
  const out: [number, Sprite | null][] = [];
  for (let k = 0; k < (tl.length - 1) * FPS_STEPS; k++) out.push([k / FPS_STEPS, bannerOf(pick(tl, k / FPS_STEPS))]);
  return out;
}

/** What was drawn before: the last recorded sample at or before the frame, held. */
const sampleHeld = (tl: HudState[], t: number) => {
  const i = Math.floor(t);
  let st = tl[i];
  for (const s of subStates(tl[i])) if (s.at <= t - i) st = s.state;
  return st;
};

const biggestStep = (seq: [number, Sprite | null][]) => {
  let most = 0;
  for (let k = 1; k < seq.length; k++) {
    const [a, b] = [seq[k - 1][1], seq[k][1]];
    if (a && b) most = Math.max(most, Math.abs(b.w - a.w) + Math.abs(b.h - a.h), Math.abs(b.x - a.x) + Math.abs(b.y - a.y));
  }
  return most;
};

test('the notification popup moves a client step at a time between samples (it jumped 10-40 px held from sample to sample)', () => {
  const held = frameSequence(sampleHeld);
  const drawn = frameSequence((tl, t) => hudFrame(tl, t).state);
  assert.ok(biggestStep(held) >= 3 * POPUP_STEP_PX, `the recording alone steps ${biggestStep(held)} px`);
  // A 60 fps frame is shorter than a client cycle: at most one step, two where a sample came early.
  assert.ok(biggestStep(drawn) <= 2 * POPUP_STEP_PX, `drawn steps ${biggestStep(drawn)} px`);
  // It shows on the same frames as before (opened, held, closed), only smoother.
  assert.deepEqual(
    drawn.map(([, b]) => !!b),
    held.map(([, b]) => !!b),
  );
});

test('it opens across then down, and closes up then in, never going back', () => {
  const drawn = frameSequence((tl, t) => hudFrame(tl, t).state).filter(([, b]) => b) as [number, Sprite][];
  const full = drawn.findIndex(([, b]) => b.h === 100);
  const closing = drawn.findIndex(([, b], k) => k > full && b.h < 100);
  assert.ok(full > 0 && closing > full);
  for (let k = 1; k < drawn.length; k++) {
    const [a, b] = [drawn[k - 1][1], drawn[k][1]];
    if (k <= full) {
      assert.ok(b.w >= a.w && b.h >= a.h, `opening at ${drawn[k][0]}`);
      // Down only once fully across.
      if (b.h > 2) assert.equal(b.w, 178);
    } else if (k >= closing) {
      assert.ok(b.w <= a.w && b.h <= a.h, `closing at ${drawn[k][0]}`);
      if (b.w < 178) assert.ok(b.h <= 4, 'in only once fully up');
    }
  }
});

test('every recorded sample is drawn exactly as recorded at its time', () => {
  const tl = hudTimeline(frames);
  let checked = 0;
  tl.forEach((tick, i) => {
    for (const s of subStates(tick)) {
      const want = s.state.side.get(NOTIFICATION_DISPLAY);
      if (!want) continue;
      assert.deepEqual(hudFrame(tl, i + s.at + 1e-9).state.side.get(NOTIFICATION_DISPLAY), want);
      checked++;
    }
  });
  assert.ok(checked > 40, `${checked} samples`);
});

test('text is cut to the banner while it opens and closes (never drawn outside the box)', () => {
  const tl = hudTimeline(frames);
  let texts = 0;
  for (let k = 0; k < (tl.length - 1) * FPS_STEPS; k++) {
    const items = hudFrame(tl, k / FPS_STEPS).state.side.get(NOTIFICATION_DISPLAY);
    const b = items?.[0];
    if (!b || b.k !== 'sprite' || b.sprite !== BANNER) continue;
    for (const it of items!) {
      if (it.k !== 'text' || !it.rows) continue;
      texts++;
      assert.ok(it.rows[0] >= b.y - 1 && it.rows[1] <= b.y + b.h + 1, `text rows ${it.rows} in banner ${b.y}..${b.y + b.h}`);
    }
  }
  assert.ok(texts > 0);
});

test('a walk that came late: the popup holds, then moves at the game pace up to the sample', () => {
  const sprite = (x: number, y: number, w: number, h: number): Sprite => ({ k: 'sprite', x, y, w, h, sprite: BANNER, opacity: 0 });
  const a = [sprite(368, 10, 178, 100)];
  const b = [sprite(368, 14, 178, 92)];
  // 8 px: two cycles (40 ms) before the sample 200 ms on.
  assert.equal(popupProgress(a, b, 200, 100)?.done, 0);
  assert.equal(popupProgress(a, b, 200, 170)?.done, 0);
  assert.equal(popupProgress(a, b, 200, 185)?.done, 4);
  assert.equal(popupProgress(a, b, 200, 199)?.done, 4);
  assert.deepEqual(popupBetween(a, b, 4)[0], sprite(368, 12, 178, 96));
  // Opening across a corner: the width leg first, then the height.
  const c = [sprite(400, 59, 112, 2)];
  const d = [sprite(368, 55, 178, 10)];
  assert.deepEqual(popupBetween(c, d, 66)[0], sprite(368, 59, 178, 2));
  assert.deepEqual(popupBetween(c, d, 70)[0], sprite(368, 57, 178, 6));
  // Closing: up first, then in.
  assert.deepEqual(popupBetween(d, c, 8)[0], sprite(368, 59, 178, 2));
  // Nothing to tween: another interface's first piece, or the banner standing still.
  assert.equal(popupProgress(a, [{ ...a[0], sprite: 825 }], 50, 25), null);
  assert.equal(popupProgress(a, a, 50, 25), null);
});
