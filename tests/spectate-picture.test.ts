// Picture settings (lib/spectate/pictureRules): per viewer, stored locally, never past what the
// player's client had loaded.
//
// Run: npx tsx --test tests/spectate-picture.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  autoStart,
  autoStep,
  brightnessFor,
  CLIENT_LOADED_TILES,
  colourMatrix,
  DEFAULT_PICTURE,
  drawTiles,
  hudHiddenGroups,
  isDefaultPicture,
  loadedTiles,
  MAX_DRAW_TILES,
  parsePicture,
  pictureSummary,
  qualityBadge,
  qualityLevel,
  QUALITY_LEVELS,
} from '../src/lib/spectate/pictureRules.ts';

test('parsing keeps only known choices, field by field', () => {
  assert.deepEqual(parsePicture(null), DEFAULT_PICTURE);
  assert.deepEqual(parsePicture('not json'), DEFAULT_PICTURE);
  assert.deepEqual(parsePicture('[1,2]'), DEFAULT_PICTURE);
  const p = parsePicture(JSON.stringify({ draw: 'far', bright: 'nuclear', quality: 'plain', colour: 'red-green', size: 125, hud: 'pack', extra: 1 }));
  assert.deepEqual(p, { draw: 'far', bright: 'normal', quality: 'plain', colour: 'red-green', size: 125, hud: 'pack' });
  assert.equal(parsePicture({ size: 300 }).size, 100);
  assert.ok(isDefaultPicture(parsePicture({})));
  assert.ok(!isDefaultPicture(p));
});

test('Normal is how the player drew it; nothing is ever drawn past what their client loaded', () => {
  assert.equal(drawTiles('normal', 25), 25);
  assert.equal(drawTiles('near', 25), 15);
  assert.equal(drawTiles('near', 10), 10, 'Near never further than theirs');
  // A 25-tile client had its scene loaded to about 32 tiles: Far and Max stop there.
  assert.equal(loadedTiles(25), CLIENT_LOADED_TILES);
  assert.equal(drawTiles('far', 25), CLIENT_LOADED_TILES);
  assert.equal(drawTiles('max', 25), CLIENT_LOADED_TILES);
  // An extended scene (GPU plugin at 70 tiles): Far is 50, Max everything they drew.
  assert.equal(drawTiles('far', 70), 50);
  assert.equal(drawTiles('max', 70), 70);
  // Never past the renderer's own ceiling, whatever the tape says.
  assert.equal(drawTiles('max', 5000), MAX_DRAW_TILES);
  for (const theirs of [0, -1, NaN, 1, 25, 60, 100, 1e9]) {
    for (const c of ['near', 'normal', 'far', 'max'] as const) {
      const t = drawTiles(c, theirs);
      assert.ok(t >= 1 && t <= loadedTiles(Number.isFinite(theirs) && theirs > 0 ? Math.min(theirs, MAX_DRAW_TILES) : 25), `${c} at ${theirs}: ${t}`);
    }
  }
});

test('brightness moves from the player\'s own within the client\'s range', () => {
  assert.equal(brightnessFor('normal', 0.8), 0.8);
  assert.equal(brightnessFor('brighter', 0.8), 0.7);
  assert.equal(brightnessFor('brightest', 0.8), 0.6);
  assert.equal(brightnessFor('darker', 0.8), 0.9);
  assert.equal(brightnessFor('darker', 0.9), 0.9, 'never darker than the darkest step');
  assert.equal(brightnessFor('brightest', 0.6), 0.6);
});

test('Auto starts light on a phone and steps down when frames drop, never up mid-fight', () => {
  assert.equal(autoStart({ phone: true }).level, 'light');
  assert.equal(autoStart({ phone: false }).level, 'full');
  assert.equal(autoStart({ phone: false, memoryGb: 4 }).level, 'light');
  let s = autoStart({ phone: false });
  s = autoStep(s, 45, false);
  assert.equal(s.level, 'light');
  assert.equal(s.reason, 'slow');
  s = autoStep(s, 45, false);
  assert.equal(s.level, 'plain');
  assert.equal(autoStep(s, 45, false).level, 'plain', 'nothing below Plain');
  // Smooth for a while, but in a fight: stays.
  let f = s;
  for (let i = 0; i < 10; i++) f = autoStep(f, 8, true);
  assert.equal(f.level, 'plain');
  // Out of the fight (and past the hold on the level it left): up one after four smooth checks.
  let g = s;
  for (let i = 0; i < 3; i++) g = autoStep(g, 8, false, 60_000);
  assert.equal(g.level, 'plain');
  g = autoStep(g, 8, false, 60_000);
  assert.equal(g.level, 'light');
  // A middling frame resets the count.
  assert.equal(autoStep({ level: 'light', fast: 3, reason: 'smooth' }, 20, false).fast, 0);
});

test('Auto on a computer: few cores start Light; very slow drawing goes straight to Plain', () => {
  assert.equal(autoStart({ phone: false, cores: 4 }).level, 'light');
  assert.equal(autoStart({ phone: false, cores: 8 }).level, 'full');
  // Ten frames a second, the drawing the cost: Plain at once.
  assert.equal(autoStep(autoStart({ phone: false }), 100, false, 0, 60).level, 'plain');
  // As slow, but the drawing quick (something else held the page, a new place being built): one step.
  assert.equal(autoStep(autoStart({ phone: false }), 100, false, 0, 4).level, 'light');
});

test('Auto steps back up on a 60 Hz screen when the drawing has room, but not to a level it just left', () => {
  // Light at the screen's pace (16.7 ms, never under 14 on 60 Hz) with little work a frame: fast.
  let s: ReturnType<typeof autoStart> = { level: 'light', fast: 0, reason: 'start' };
  for (let i = 0; i < 4; i++) s = autoStep(s, 16.7, false, i * 1000, 3);
  assert.equal(s.level, 'full');
  // Slow at Full: down, and Full is held for a while.
  s = autoStep(s, 40, false, 10_000, 12);
  assert.equal(s.level, 'light');
  for (let i = 1; i <= 8; i++) s = autoStep(s, 16.7, false, 10_000 + i * 1000, 3);
  assert.equal(s.level, 'light', 'held');
  for (let i = 0; i < 4; i++) s = autoStep(s, 16.7, false, 41_000 + i * 1000, 3);
  assert.equal(s.level, 'full', 'tried again after the hold');
  // Left again: held twice as long.
  s = autoStep(s, 40, false, 50_000, 12);
  assert.equal(s.hold?.ms, 60_000);
  // At the screen's pace but the drawing busy: not fast.
  assert.equal(autoStep({ level: 'light', fast: 3, reason: 'start' }, 16.7, false, 0, 12).fast, 0);
});

test('quality levels: Full as a computer, Plain lightest; the badge says the drawn height', () => {
  assert.equal(qualityLevel('full', autoStart({ phone: true })).id, 'full');
  assert.equal(qualityLevel('auto', autoStart({ phone: true })).id, 'light');
  assert.equal(qualityLevel('plain', autoStart({ phone: false })).scale, 0.5);
  assert.ok(QUALITY_LEVELS.plain.reach < QUALITY_LEVELS.light.reach);
  assert.equal(qualityBadge(QUALITY_LEVELS.light, 450, 2), 'Light, 540p');
  assert.equal(qualityBadge(QUALITY_LEVELS.full, 1080, 1), 'Full, 1080p');
});

test('colour matrices keep white white; Standard has none', () => {
  assert.equal(colourMatrix('standard'), null);
  for (const c of ['red-green', 'blue-yellow'] as const) {
    const m = colourMatrix(c)!;
    assert.equal(m.length, 20);
    for (let row = 0; row < 3; row++) assert.ok(Math.abs(m[row * 5] + m[row * 5 + 1] + m[row * 5 + 2] - 1) < 1e-9, `${c} row ${row}`);
  }
});

test('Game interface: Pack and orbs hides the chat box and lists; Show and Hide add nothing here', () => {
  assert.ok(hudHiddenGroups('pack').includes(162));
  assert.deepEqual(hudHiddenGroups('show'), []);
  assert.deepEqual(hudHiddenGroups('hide'), []);
  assert.equal(pictureSummary(DEFAULT_PICTURE), 'As the player sees it');
  assert.equal(pictureSummary({ ...DEFAULT_PICTURE, quality: 'plain', draw: 'near' }), 'Plain, draw near');
});
