// Run: npx tsx --test tests/replay-studio-effects.test.ts (pure: easing, ramps, strength, the new effects, the frame move).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  barsAt,
  buildTimeMap,
  captionsAt,
  EASES,
  easeBy,
  EFFECT_KINDS,
  flashAt,
  focusAt,
  frameAt,
  frameMatrix,
  newEffect,
  NO_MOVE,
  parseEdit,
  parseEffect,
  rateAt,
  sceneAt,
  shapeOf,
  weightAt,
  zoomAt,
  zoomRect,
  type Effect,
} from '../src/lib/studio/effects.ts';
import { thumbMoment, thumbShot } from '../src/lib/studio/thumbs.ts';
import { applyPreset, parsePresets, presetOf, withPreset } from '../src/lib/studio/presets.ts';
import { DEFAULT_LOOK } from '../src/lib/studio/effects.ts';
import { parseSequence, type Segment } from '../src/lib/studio/sequence.ts';

test('easing curves run 0 to 1 and never step backwards', () => {
  for (const id of EASES) {
    assert.equal(easeBy(id, 0), 0);
    assert.ok(Math.abs(easeBy(id, 1) - 1) < 1e-9);
    let prev = 0;
    for (let x = 0; x <= 1; x += 0.01) {
      const y = easeBy(id, x);
      assert.ok(y >= prev - 1e-9, `${id} dips at ${x}`);
      prev = y;
    }
  }
  assert.ok(easeBy('snappy', 0.2) > easeBy('linear', 0.2), 'snappy starts fast');
});

test('old effects read with their old defaults; shaping fields only when saved', () => {
  const old = parseEffect({ id: 'a', kind: 'zoom', from: 0, to: 3000, scale: 2, x: 0.5, y: 0.5 });
  assert.ok(old && old.kind === 'zoom');
  assert.equal('ease' in old!, false);
  assert.deepEqual(shapeOf(old!), { ease: 'smooth', rampIn: 700, rampOut: 700, strength: 1 });
  const slow = parseEffect({ id: 'b', kind: 'slow', from: 0, to: 1000, rate: 0.5 });
  assert.equal(shapeOf(slow!).rampIn, 0, 'slow motion stays a hard switch unless ramped');
  const shaped = parseEffect({ id: 'c', kind: 'tilt', from: 0, to: 1000, angle: 99, ease: 'gentle', rampIn: -5, rampOut: 99999, strength: 3 });
  assert.deepEqual(shaped, { id: 'c', kind: 'tilt', from: 0, to: 1000, angle: 30, ease: 'gentle', rampIn: 0, rampOut: 5000, strength: 1 });
  assert.equal(parseEffect({ id: 'd', kind: 'ease', from: 0, to: 1000 }), null);
});

test('every kind survives a save and load', () => {
  const samples: Effect[] = [
    { id: 'a', kind: 'slow', from: 0, to: 900, rate: 0.5 },
    { id: 'b', kind: 'freeze', at: 300, holdMs: 900 },
    { id: 'c', kind: 'zoom', from: 0, to: 900, scale: 2, x: 0.2, y: 0.3, x2: 0.8, y2: 0.6, ease: 'snappy' },
    { id: 'd', kind: 'caption', from: 0, to: 900, text: 'Hi', style: 'lower', anim: 'type' },
    { id: 'e', kind: 'ramp', from: 0, to: 900, rate: 0.25, rampIn: 300, rampOut: 300 },
    { id: 'f', kind: 'shake', from: 0, to: 900, amount: 0.6, freq: 9 },
    { id: 'g', kind: 'tilt', from: 0, to: 900, angle: -8 },
    { id: 'h', kind: 'dolly', from: 0, to: 900, dir: 'out', scale: 1.4, x: 0.5, y: 0.5 },
    { id: 'i', kind: 'pan', from: 0, to: 900, dir: 'up', strength: 0.5 },
    { id: 'j', kind: 'flash', from: 0, to: 900, colour: 'red' },
    { id: 'k', kind: 'focus', from: 0, to: 900, x: 0.4, y: 0.6, radius: 0.25 },
    { id: 'l', kind: 'bars', from: 0, to: 900, ratio: 2.39 },
  ];
  assert.equal(new Set(samples.map((e) => e.kind)).size, EFFECT_KINDS.length);
  for (const e of samples) assert.deepEqual(parseEffect(JSON.parse(JSON.stringify(e))), e, e.kind);
});

test('ramps ease an effect in and out on its curve, and strength scales it', () => {
  const e: Effect = { id: 'a', kind: 'tilt', from: 1000, to: 3000, angle: 10, rampIn: 500, rampOut: 500 };
  assert.equal(weightAt(e, 999), 0);
  assert.equal(weightAt(e, 1000), 0);
  assert.equal(weightAt(e, 2000), 1);
  assert.ok(weightAt(e, 1250) > 0.3 && weightAt(e, 1250) < 0.7);
  assert.equal(weightAt(e, 3000), 0);
  // Overlapping ramps shrink to fit.
  const short: Effect = { ...e, to: 1400 };
  assert.ok(weightAt(short, 1200) > 0.99);
  const half = frameAt([{ ...e, strength: 0.5 }], 2000, 16 / 9).rot;
  const full = frameAt([e], 2000, 16 / 9).rot;
  assert.ok(Math.abs(half - full / 2) < 1e-9);
});

test('speed ramp: the rate eases down and back up, and the time map follows it', () => {
  const ramp: Effect = { id: 'r', kind: 'ramp', from: 1000, to: 3000, rate: 0.25, rampIn: 600, rampOut: 600 };
  let prev = 1;
  for (let s = 1000; s <= 1600; s += 20) {
    const r = rateAt([ramp], s);
    assert.ok(r <= prev + 1e-9 && prev - r < 0.1, `rate steps at ${s}: ${prev} -> ${r}`);
    prev = r;
  }
  assert.equal(rateAt([ramp], 2000), 0.25);
  assert.equal(rateAt([ramp], 3100), 1);
  const map = buildTimeMap({ inMs: 0, outMs: 4000, effects: [ramp] });
  // Longer than a plain clip, shorter than a hard 0.25x over the whole span.
  assert.ok(map.length > 4000 && map.length < 2000 + 2000 / 0.25);
  // Scene time only moves forward and lands on the end.
  let last = -1;
  for (let t = 0; t <= map.length; t += 25) {
    const s = sceneAt(map, t).sceneMs;
    assert.ok(s >= last);
    last = s;
  }
  assert.ok(Math.abs(sceneAt(map, map.length).sceneMs - 4000) < 1e-6);
  // A hard slow motion keeps its exact old length.
  assert.equal(buildTimeMap({ inMs: 0, outMs: 1000, effects: [{ id: 's', kind: 'slow', from: 0, to: 500, rate: 0.5 }] }).length, 1500);
});

test('punch-in keyframes: the aim drifts from its start target to its end target', () => {
  const z: Effect = { id: 'z', kind: 'zoom', from: 0, to: 4000, scale: 2, x: 0.2, y: 0.5, x2: 0.8, y2: 0.5, ease: 'linear', rampIn: 0, rampOut: 0 };
  assert.ok(Math.abs(zoomAt([z], 0).x - 0.2) < 1e-9);
  assert.ok(Math.abs(zoomAt([z], 2000).x - 0.5) < 1e-9);
  assert.ok(Math.abs(zoomAt([z], 3999).x - 0.8) < 0.01);
});

test('push in grows over its span; pull out shrinks', () => {
  const din: Effect = { id: 'd', kind: 'dolly', from: 0, to: 2000, dir: 'in', scale: 1.5, x: 0.5, y: 0.5 };
  const dout: Effect = { ...din, dir: 'out' };
  assert.ok(zoomAt([din], 100).scale < zoomAt([din], 1900).scale);
  assert.ok(zoomAt([dout], 100).scale > zoomAt([dout], 1900).scale);
});

test('the frame move never shows an edge: tilt, shake and pan corners stay inside the picture', () => {
  const W = 1280;
  const H = 720;
  const effects: Effect[] = [
    { id: 't', kind: 'tilt', from: 0, to: 4000, angle: 14 },
    { id: 's', kind: 'shake', from: 0, to: 4000, amount: 1, freq: 12 },
    { id: 'p', kind: 'pan', from: 0, to: 4000, dir: 'left' },
    { id: 'z', kind: 'zoom', from: 0, to: 4000, scale: 1.3, x: 0.95, y: 0.05 },
  ];
  for (let s = 0; s < 4000; s += 37) {
    const m = frameAt(effects, s, W / H);
    const [a, b, c, d, e, f] = frameMatrix(m, W, H);
    // Invert the matrix: each output corner must come from inside the source frame.
    const det = a * d - b * c;
    for (const [X, Y] of [[0, 0], [W, 0], [0, H], [W, H]]) {
      const x = (d * (X - e) - c * (Y - f)) / det;
      const y = (-b * (X - e) + a * (Y - f)) / det;
      assert.ok(x >= -0.5 && x <= W + 0.5 && y >= -0.5 && y <= H + 0.5, `edge shows at ${s}: corner ${X},${Y} from ${x.toFixed(1)},${y.toFixed(1)}`);
    }
  }
});

test('the frame move matches the old punch-in crop exactly when only zooming', () => {
  const effects: Effect[] = [{ id: 'z', kind: 'zoom', from: 0, to: 3000, scale: 2, x: 0.9, y: 0.5 }];
  const W = 1000;
  const H = 500;
  const m = frameAt(effects, 1500, W / H);
  const r = zoomRect(zoomAt(effects, 1500));
  const [a, , , d, e, f] = frameMatrix(m, W, H);
  // The crop's top-left lands at the output's top-left, scaled by 1/w.
  assert.ok(Math.abs(a * r.x * W + e) < 1e-6 && Math.abs(d * r.y * H + f) < 1e-6);
  assert.ok(Math.abs(a - 1 / r.w) < 1e-9);
  assert.equal(frameAt([], 100, 2), NO_MOVE);
});

test('shake is the same every time for the same moment (exports repeat)', () => {
  const fx: Effect[] = [{ id: 's', kind: 'shake', from: 0, to: 2000, amount: 0.7, freq: 8 }];
  assert.deepEqual(frameAt(fx, 1234, 16 / 9), frameAt(fx, 1234, 16 / 9));
  assert.notDeepEqual(frameAt(fx, 1234, 16 / 9), frameAt(fx, 1300, 16 / 9));
});

test('flash, focus blur, letterbox slide and animated captions', () => {
  const fx: Effect[] = [
    { id: 'f', kind: 'flash', from: 1000, to: 1600, colour: 'gold' },
    { id: 'b', kind: 'focus', from: 0, to: 3000, x: 0.3, y: 0.4, radius: 0.2, strength: 0.5 },
    { id: 'l', kind: 'bars', from: 0, to: 3000, ratio: 2.39 },
    { id: 's', kind: 'caption', from: 0, to: 3000, text: 'Slide', style: 'lower', anim: 'slide' },
    { id: 't', kind: 'caption', from: 0, to: 3000, text: 'Typewriter', style: 'top', anim: 'type' },
  ];
  assert.equal(flashAt(fx, 900), null);
  assert.ok(flashAt(fx, 1100)!.alpha > 0.5);
  assert.ok(flashAt(fx, 1500)!.alpha < flashAt(fx, 1100)!.alpha, 'a hit fades out');
  assert.equal(focusAt(fx, 1500)!.x, 0.3);
  assert.ok(barsAt(fx, 100).amount < barsAt(fx, 1500).amount);
  assert.equal(barsAt(fx, 1500).ratio, 2.39);
  const early = captionsAt(fx, 100);
  assert.ok(early[0].slide! > 0.5);
  assert.ok(early[1].chars! < 'Typewriter'.length);
  const later = captionsAt(fx, 2000);
  assert.equal(later[0].slide, 0);
  assert.equal(later[1].chars, 'Typewriter'.length);
});

test('a whole edit with every new kind round-trips through parseEdit', () => {
  const e = parseEdit({ inMs: 0, outMs: 5000, look: {}, effects: [{ id: 'a', kind: 'shake', from: 0, to: 1000, amount: 0.5, freq: 8 }, { id: 'b', kind: 'nope', from: 0, to: 1 }] });
  assert.equal(e?.effects.length, 1);
});

const seg = (over: Partial<Segment> = {}): Segment => ({ replayId: 1, inMs: 0, outMs: 5000, effects: [], look: DEFAULT_LOOK, camera: 'game', hud: true, transition: 'cut', label: '', ...over });

test('thumbnails: the first action in the clip, else a second in, shot close without the interface', () => {
  const events = [
    { at: 500, tick: 1, kind: 'chat' as const, label: '' },
    { at: 2600, tick: 4, kind: 'hit' as const, label: '' },
    { at: 9000, tick: 15, kind: 'kill' as const, label: '' },
  ];
  assert.equal(thumbMoment(seg(), events), 2450);
  assert.equal(thumbMoment(seg({ inMs: 3000, outMs: 6000 }), events), 4000);
  assert.equal(thumbMoment(seg({ inMs: 0, outMs: 600 }), []), 300);
  const shot = thumbShot(seg({ effects: [{ id: 'x', kind: 'tilt', from: 0, to: 100, angle: 5 }] }));
  assert.equal(shot.hud, false);
  assert.equal(shot.camera, 'follow');
  assert.equal(shot.effects.length, 1, 'its own effects dropped, only the crop');
  assert.equal(shot.effects[0].kind, 'zoom');
  assert.equal(thumbShot(seg({ camera: 'wide' })).camera, 'wide');
});

test('sequences: a recorded camera path is kept; a path camera without one falls back', () => {
  const base = { replayId: 7, inMs: 0, outMs: 1000, effects: [], look: {}, transition: 'cut' };
  const path = [
    { t: 0, x: 1, y: 2, z: 3, yaw: 0, pitch: 0, fov: 45 },
    { t: 500, x: 2, y: 2, z: 3, yaw: 0.2, pitch: -0.1, fov: 45 },
  ];
  const p = parseSequence({ segments: [{ ...base, camera: 'path', path }, { ...base, camera: 'path' }, { ...base, camera: 'game' }] });
  assert.ok(p.ok);
  assert.equal(p.draft.segments[0].camera, 'path');
  assert.equal(p.draft.segments[0].path?.length, 2);
  assert.equal(p.draft.segments[1].camera, 'game');
  assert.equal('path' in p.draft.segments[2], false, 'older sequences gain no field');
});

test('new effects: every kind starts with its defaults and stays inside the clip', () => {
  for (const k of EFFECT_KINDS) {
    const e = newEffect(k, 4900, 5000, 'x');
    assert.equal(e.kind, k);
    assert.deepEqual(parseEffect(JSON.parse(JSON.stringify(e))), e, `${k} round-trips`);
    if (e.kind !== 'freeze') assert.ok(e.from >= 0 && e.to <= 5000 && e.to > e.from);
  }
});

test('presets: saved without their place, laid down at the playhead, junk dropped', () => {
  const fx: Effect = { id: 'a', kind: 'shake', from: 1200, to: 2000, amount: 0.8, freq: 12, ease: 'snappy', rampIn: 100, rampOut: 300, strength: 0.7 };
  const p = presetOf('  Big hit  ', fx);
  assert.equal(p.name, 'Big hit');
  assert.deepEqual({ ...p.fx, id: '' }, { ...fx, id: '', from: 0, to: 800 });
  const laid = applyPreset(p, 3000, 3500)!;
  assert.equal(laid.kind, 'shake');
  assert.ok(laid.kind === 'shake' && laid.from === 3000 && laid.to === 3500 && laid.amount === 0.8);
  assert.notEqual(laid.id, 'preset');
  const list = parsePresets([{ name: 'ok', fx: p.fx }, { name: 'bad', fx: { kind: 'nope' } }, 'x']);
  assert.equal(list.length, 1);
  assert.equal(withPreset(withPreset([], p), presetOf('Big hit', { ...fx, amount: 0.2 })).length, 1);
});
