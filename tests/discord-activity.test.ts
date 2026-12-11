// The Discord Activity's launch buttons (lib/discordActivity): the screen a button names survives
// the trip through its custom_id, and nothing else parses as one.
//
// Run: npm run test:activity

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';

test('launch button ids round-trip, and junk is refused', async () => {
  const { launchButtonId, parseScreen, isLaunchButton, screenPath } = await import('../src/lib/discordActivity.ts');
  for (const s of [{ kind: 'home' }, { kind: 'event', id: 42 }, { kind: 'weekly', id: 7 }, { kind: 'live', key: 'abcDEF123_-x' }] as const) {
    const id = launchButtonId(s);
    assert.ok(isLaunchButton(id));
    assert.ok(id.length <= 100);
    assert.deepEqual(parseScreen(id), s);
  }
  for (const bad of ['act:e:0', 'act:e:-1', 'act:x:1', 'act:l:../../etc', 'act:', 'rp:1:2', 'act:e:1:2']) assert.equal(parseScreen(bad), null, bad);
  assert.equal(isLaunchButton('sp:1'), false);
  const home = { clan: { name: 'C', home: '/c/afk' }, boards: [{ id: 5, name: 'B', path: '/c/afk/events/5' }], weeklies: [], streams: [] };
  assert.equal(screenPath({ kind: 'event', id: 5 }, home), '/c/afk/events/5');
  assert.equal(screenPath({ kind: 'weekly', id: 9 }, home), '/c/afk/weekly/9');
  assert.equal(screenPath({ kind: 'live', key: 'k1' }, home), '/live/k1');
  assert.equal(screenPath({ kind: 'home' }, home), null);
});
