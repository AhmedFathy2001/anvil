// The "Recording and live (beta)" switch's pure rules (lib/recordingSwitchRules): the default per
// environment, the stored value, the testers list, and what counts as the module's tips and pages.
//
// Run: npx tsx --test tests/recording-switch.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatRecordingAllow,
  isRecordingPath,
  isRecordingTip,
  parseRecordingAllow,
  readRecordingSetting,
  recordingDefault,
} from '../src/lib/recordingSwitchRules.ts';

const PROD = { NODE_ENV: 'production', ANVIL_APEX_DOMAIN: 'anvilosrs.com' };
const BETA = { NODE_ENV: 'production', ANVIL_APEX_DOMAIN: 'beta.anvilosrs.com' };

test('the default: off on production, on on beta, on outside a production build', () => {
  assert.equal(recordingDefault(PROD), false);
  assert.equal(recordingDefault(BETA), true);
  assert.equal(recordingDefault({ NODE_ENV: 'production', ANVIL_APEX_DOMAIN: 'anvilosrs.com', ANVIL_RELEASES_PUBLISH: 'off' }), true, 'a preview that says so');
  assert.equal(recordingDefault({ NODE_ENV: 'development' }), true);
  assert.equal(recordingDefault({}), true);
  assert.equal(recordingDefault({ ...PROD, ANVIL_RECORDING_DEFAULT: 'on' }), true, 'forced on');
  assert.equal(recordingDefault({ ...BETA, ANVIL_RECORDING_DEFAULT: 'off' }), false, 'forced off');
});

test('a stored value wins over the default; anything else is the default', () => {
  assert.equal(readRecordingSetting('true', PROD), true);
  assert.equal(readRecordingSetting('false', BETA), false);
  assert.equal(readRecordingSetting(null, PROD), false);
  assert.equal(readRecordingSetting(null, BETA), true);
  assert.equal(readRecordingSetting('maybe', PROD), false);
});

test('the testers list keeps positive ids once each', () => {
  assert.deepEqual(parseRecordingAllow('12, 345 12,,x,-3,0'), [12, 345]);
  assert.deepEqual(parseRecordingAllow(null), []);
  assert.equal(formatRecordingAllow([5, 5, 9]), '5,9');
  assert.equal(formatRecordingAllow([]), null);
});

test('Reel, live and voice tips are the module\'s; others are not', () => {
  for (const k of ['reel-get', 'reel-live', 'reel-clips', 'reel-voice', 'reel-nudge', 'live', 'reel-anything']) assert.ok(isRecordingTip(k), k);
  for (const k of ['profile', 'hiscores', 'goals', 'events', 'guides']) assert.ok(!isRecordingTip(k), k);
});

test('the module\'s pages', () => {
  for (const p of ['/live', '/live/abc', '/live/voice', '/replays', '/replays/plugins', '/replay/5', '/replay/session/9', '/reel/obs', '/clip/x', '/live?x=1']) assert.ok(isRecordingPath(p), p);
  for (const p of ['/', '/lives', '/events/1/live', '/leaderboard', '/clips']) assert.ok(!isRecordingPath(p), p);
});
