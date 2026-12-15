import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { entityHiddenByTick, parseVerdicts, shotHidden, verdictOf } from '../src/lib/replay3d/entityHider.ts';
import { decodeTape } from '../src/lib/reelTape.ts';
import { sanitizeLive, scrubPrivate } from '../src/lib/replay3d/privacy.ts';

/**
 * A recorded tape: Entity Hider on (others hidden by default, NPCs' 2D, attackers, projectiles) with Reel's verdicts
 * (`ehv`), a stray raw `eh` (an unreleased Reel build's friend and pet flags), a crowd gap, then the plugin off.
 */
const tape = () => decodeTape(2, JSON.parse(readFileSync(new URL('./fixtures/entity-hider-tape.json', import.meta.url), 'utf8')))!;
const hud = (f: readonly unknown[]) => f[5] as Record<string, unknown>;

test('verdicts: an actor listed goes by its own, the rest by their kind', () => {
  const h = parseVerdicts([0, 3, 2, 1, { p12: 0, n8: 0, bad: 3 }])!;
  assert.equal(verdictOf(h, 'me'), 0);
  assert.equal(verdictOf(h, 'p13'), 3);
  assert.equal(verdictOf(h, 'p12'), 0);
  assert.equal(verdictOf(h, 'n7'), 2);
  assert.equal(verdictOf(h, 'n8'), 0);
  assert.equal(h.only.has('bad'), false);
  assert.equal(parseVerdicts(0), null);
  assert.equal(parseVerdicts({ p12: 1 }), undefined);
});

test('projectiles, and the Nylocas death graphics with dead NPCs', () => {
  const h = { model: new Set<string>(), ui: new Set<string>(), projectiles: true, deathGfx: true };
  assert.equal(shotHidden(h, { id: 1 }), true);
  assert.equal(shotHidden(h, { id: 1562, still: true }), true);
  assert.equal(shotHidden(h, { id: 99, still: true }), false);
  assert.equal(shotHidden({ ...h, projectiles: false, deathGfx: false }, { id: 1562, still: true }), false);
  assert.equal(shotHidden(null, { id: 1 }), false);
});

test('a tape with hidden others: hidden tick by tick from its verdicts', () => {
  const h = entityHiddenByTick(tape().frames)!;
  assert.ok(h);
  // Others hidden (p13) and the attacking player (p14), the friend drawn (p12); NPCs lose their 2D (n7) but the
  // thrall (n8) and the pet (n9) are drawn whole.
  assert.deepEqual([...h[0]!.model].sort(), ['p13', 'p14']);
  assert.deepEqual([...h[0]!.ui].sort(), ['n7', 'p13', 'p14']);
  assert.equal(h[0]!.projectiles, true);
  assert.equal(h[0]!.deathGfx, false);
  // p13 left out of tick 1 (a crowd's gap): still hidden while actors.ts bridges it.
  assert.ok(h[1]!.model.has('p13'));
  // Switched off: nothing hidden.
  assert.equal(h[2], null);
});

test('old tapes without verdicts: nothing hidden, nothing worked out', () => {
  const frames = tape().frames.map((f) => [...f.slice(0, 5), null, ...f.slice(6)]);
  assert.equal(entityHiddenByTick(frames), null);
  // Raw facts alone (no verdicts) hide nothing either.
  const raw = tape().frames.map((f, i) => [...f.slice(0, 5), i === 0 ? { eh: { p12: 1 } } : null, ...f.slice(6)]);
  assert.equal(entityHiddenByTick(raw), null);
});

/** Any friend, clan, party or ignore flag left anywhere in a frame's HUD. */
const rawFacts = (frames: readonly (readonly unknown[])[]) => frames.some((f) => f[5] && typeof f[5] === 'object' && 'eh' in (f[5] as object));

test('live viewers get only the verdicts, never the raw facts', () => {
  const live = tape().frames;
  assert.ok(rawFacts(live), 'the fixture carries raw facts');
  sanitizeLive(live, new Set(), false);
  assert.equal(rawFacts(live), false);
  assert.deepEqual(hud(live[0]).ehv, [0, 3, 2, 1, { n8: 0, n9: 0, p12: 0 }]);
  assert.ok(entityHiddenByTick(live)![0]!.model.has('p13'));
});

test('stored recordings keep the verdicts and drop the raw facts', () => {
  const rec = tape().frames;
  const s = scrubPrivate(rec, false);
  assert.equal(s.changed, true);
  assert.equal(rawFacts(rec), false);
  assert.deepEqual(hud(rec[0]).ehv, [0, 3, 2, 1, { n8: 0, n9: 0, p12: 0 }]);
  assert.equal(hud(rec[2]).ehv, 0);
});
