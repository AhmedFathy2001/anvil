import assert from 'node:assert/strict';
import { test } from 'node:test';

import { drawnNames } from '../src/lib/replay3d/overlays/drawnNames';

const NOW = 1_800_000_000_000;
const actors = [['me', -1, 0, 0], ['p2', -1, 100, 0], ['p3', -1, 200, 0], ['p4', -1, 300, 0]];
// p2 a clan member, p3 a stranger, p4 drawn but gone by the newest tick; "me" has a name too.
const pi = { w: '0,0', me: '0,0,-1,-1,Dead Person', p2: '4,0,-1,-1,Sam Says', p3: '0,0,-1,-1,Downurthrot', p9: '1,0,-1,-1,Long Gone' };
const tick = (ui: Record<string, unknown> | null) => [NOW, 0, actors, [], [], ui, 100];

test('names only where Player Indicators drew them on screen at the newest tick', () => {
  const rl = { playerindicators: '+' };
  // Defaults: clan members coloured (named), others not (never drawn): only Sam Says.
  assert.deepEqual([...drawnNames([tick({ rl, pi }), tick(null)])], [['p2', 'Sam Says']]);
  // Others highlighted too: Downurthrot is drawn. Never the streamer, never someone not in the scene.
  const all = drawnNames([tick({ rl: { ...rl, 'playerindicators.highlightOthers': 'ENABLED' }, pi })]);
  assert.deepEqual([...all].sort(), [['p2', 'Sam Says'], ['p3', 'Downurthrot']]);
});

test('no names when the screen showed none', () => {
  // The plugin off (no settings group), names drawn nowhere, the settings never filled in, or no pi.
  assert.equal(drawnNames([tick({ rl: { runelite: '+' }, pi })]).size, 0);
  assert.equal(drawnNames([tick({ rl: { playerindicators: '+', 'playerindicators.playerNamePosition': 'DISABLED' }, pi })]).size, 0);
  assert.equal(drawnNames([tick({ rl: { $rl: 'ab'.repeat(32) }, pi })]).size, 0);
  assert.equal(drawnNames([tick({ rl: { playerindicators: '+' } })]).size, 0);
  assert.equal(drawnNames([]).size, 0);
});
