import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OBS_STATES, OBS_STATUS_TTL_MS, isObsState, obsView } from '../src/lib/reelObs.ts';
import { isPlatformPath } from '../src/lib/clanScopedPaths.ts';

const at = (status: string, ago = 0, bufferSec: number | null = 30) => ({ status, bufferSec, updatedAt: new Date(1_000_000 - ago) });

test('each state ticks the steps before it, points at its own, and leaves the rest', () => {
  const v = obsView(at('badPassword'), 1_000_000);
  assert.deepEqual(v.steps.map((s) => s.state), ['done', 'now', 'todo', 'todo']);
  assert.match(v.steps[1].fix!, /Show Connect Info/);
  assert.equal(v.steps.filter((s) => s.fix).length, 1, 'only the step to do now says what to fix');
  assert.equal(v.line, v.steps[1].fix);
});

test('every state maps: the first is all to do, ready is all done with the buffer length', () => {
  for (const s of OBS_STATES) assert.ok(isObsState(s));
  assert.deepEqual(obsView(at('unreachable'), 1_000_000).steps.map((s) => s.state), ['now', 'todo', 'todo', 'todo']);
  assert.equal(obsView(at('unreachable'), 1_000_000).line, 'Open OBS, then let Reel talk to it: in OBS click Tools, WebSocket Server Settings, and tick Enable WebSocket server.');
  assert.equal(isObsState('notRunning'), false, 'the old split states are gone');
  assert.match(obsView(at('noBuffer'), 1_000_000).line, /^Press Let Reel set it up/);
  assert.match(obsView(at('badFolder'), 1_000_000).line, /^Pick a folder just for clips/);
  const ready = obsView(at('ready'), 1_000_000);
  assert.ok(ready.steps.every((s) => s.state === 'done'));
  assert.equal(ready.line, 'OBS is ready: clips keep the last 30 s');
  assert.equal(obsView(at('ready', 0, null), 1_000_000).line, 'OBS is ready');
});

test('nothing lately, or a state Reel made up: unknown, waiting for Reel', () => {
  for (const v of [obsView(null), obsView(at('ready', OBS_STATUS_TTL_MS + 1), 1_000_000), obsView(at('hacked'), 1_000_000)]) {
    assert.equal(v.state, null);
    assert.ok(v.steps.every((s) => s.state === 'unknown' && s.fix == null));
    assert.match(v.line, /Waiting for Anvil Reel/);
  }
  assert.equal(isObsState('READY'), false);
});

test('the setup page is the platform’s, never under a clan', () => {
  assert.ok(isPlatformPath('/reel/obs'));
});
