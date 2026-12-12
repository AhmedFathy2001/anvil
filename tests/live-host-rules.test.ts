// The live host view's pure rules (lib/liveHostRules): who is the host or a mod, what the host bar may
// change (only the streamer, only while live, never a visibility the stream can't have), and its words.
//
// Run: npx tsx --test tests/live-host-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLAN_LOCKED_WHY,
  HOST_DELAY_MAX_S,
  PUBLIC_LOCKED_WHY,
  checkHostChange,
  delayChoice,
  hostBadge,
  hostRole,
  readHostDelay,
  selfViewNote,
  visibilityChoices,
  type HostStreamFacts,
} from '../src/lib/liveHostRules.ts';

const facts = (f: Partial<HostStreamFacts> = {}): HostStreamFacts => ({ visibility: 'public', delayS: 60, hasClan: true, defaultPublic: true, live: true, ...f });

test('host role: the streamer is the owner, a space moderator or above is a mod, nobody else is either', () => {
  assert.equal(hostRole(7, 7, null), 'owner');
  assert.equal(hostRole(7, 7, 'member'), 'owner');
  assert.equal(hostRole(8, 7, 'moderator'), 'mod');
  assert.equal(hostRole(8, 7, 'admin'), 'mod');
  assert.equal(hostRole(8, 7, 'member'), null);
  assert.equal(hostRole(8, 7, null), null);
  assert.equal(hostRole(null, 7, 'admin'), null);
});

test('delay: whole seconds from 0 to 5 minutes; presets pick, anything else is custom', () => {
  assert.equal(readHostDelay(0), 0);
  assert.equal(readHostDelay(45), 45);
  assert.equal(readHostDelay(HOST_DELAY_MAX_S), HOST_DELAY_MAX_S);
  for (const bad of [-1, HOST_DELAY_MAX_S + 1, 1.5, '30', null, undefined, NaN]) assert.equal(readHostDelay(bad), null, String(bad));
  assert.equal(delayChoice(0), '0');
  assert.equal(delayChoice(30), '30');
  assert.equal(delayChoice(60), '60');
  assert.equal(delayChoice(45), 'custom');
  assert.equal(delayChoice(120), 'custom');
});

test('visibility choices: public locked unless the streamer’s live default is public; clan needs a clan; the current one always open', () => {
  const v = visibilityChoices(facts({ visibility: 'clan', defaultPublic: false }));
  assert.deepEqual(
    v.map((c) => [c.value, c.disabled]),
    [
      ['public', true],
      ['clan', false],
      ['link', false],
    ],
  );
  assert.equal(v[0].why, PUBLIC_LOCKED_WHY);
  const noClan = visibilityChoices(facts({ visibility: 'link', hasClan: false }));
  assert.equal(noClan.find((c) => c.value === 'clan')!.why, CLAN_LOCKED_WHY);
  assert.equal(noClan.find((c) => c.value === 'public')!.disabled, false);
  // Already public with a non-public default (it opened before the setting moved): still shown as current.
  assert.equal(visibilityChoices(facts({ visibility: 'public', defaultPublic: false }))[0].disabled, false);
});

test('changes: only the streamer; mods, strangers and signed-out are refused', () => {
  assert.equal(checkHostChange('mod', facts(), { delayS: 30 }).ok, false);
  assert.deepEqual(checkHostChange('mod', facts(), { delayS: 30 }), { ok: false, status: 403, error: 'Only the streamer can change this.' });
  assert.equal(checkHostChange(null, facts(), { delayS: 30 }).ok, false);
  assert.deepEqual(checkHostChange('owner', facts(), { delayS: 30 }), { ok: true, change: { delayS: 30 } });
});

test('changes: not once the stream ended; bad values and empty bodies are 400', () => {
  const ended = checkHostChange('owner', facts({ live: false }), { delayS: 30 });
  assert.equal(!ended.ok && ended.status, 409);
  for (const body of [{ delayS: 301 }, { delayS: '30' }, { visibility: 'friends' }, {}, null, 'x']) {
    const r = checkHostChange('owner', facts(), body);
    assert.equal(!r.ok && r.status, 400, JSON.stringify(body));
  }
});

test('changes: a locked visibility is refused with its reason; unchanged fields are left out', () => {
  const pub = checkHostChange('owner', facts({ visibility: 'clan', defaultPublic: false }), { visibility: 'public' });
  assert.deepEqual(pub, { ok: false, status: 409, error: PUBLIC_LOCKED_WHY });
  const clan = checkHostChange('owner', facts({ visibility: 'public', hasClan: false }), { visibility: 'clan' });
  assert.equal(!clan.ok && clan.status, 409);
  assert.deepEqual(checkHostChange('owner', facts(), { visibility: 'link', delayS: 60 }), { ok: true, change: { visibility: 'link' } });
  assert.deepEqual(checkHostChange('owner', facts(), { visibility: 'public' }), { ok: true, change: {} });
  // Narrowing is always allowed, even with a non-public default.
  assert.deepEqual(checkHostChange('owner', facts({ visibility: 'public', defaultPublic: false }), { visibility: 'link' }), { ok: true, change: { visibility: 'link' } });
});

test('words: the self-view note and the badge', () => {
  assert.equal(selfViewNote(0), 'You’re watching your own stream with no delay.');
  assert.match(selfViewNote(30), /with 30 s delay, so it runs behind your game/);
  assert.match(selfViewNote(60), /with 1 min delay/);
  assert.equal(hostBadge('owner', true), 'You’re live');
  assert.equal(hostBadge('owner', false), 'Your stream');
  assert.equal(hostBadge('mod', true), 'Mod');
  for (const s of [selfViewNote(45), PUBLIC_LOCKED_WHY, CLAN_LOCKED_WHY]) assert.ok(!s.includes(' · '));
});
