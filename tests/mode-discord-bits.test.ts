// The two Discord posts staff send by hand: battleship's "Remind in Discord" (lib/gameModes/battleshipRemind)
// and "Create and post to Discord" (lib/eventAnnounce). Pure builders, no database.
//
// Run: npx tsx --test tests/mode-discord-bits.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { battleshipReminderPayload, remindWaitMs, REMIND_COOLDOWN_MS, waitWords } from '../src/lib/gameModes/battleshipRemind.ts';
import { eventAnnouncementPayload, joinTarget } from '../src/lib/eventAnnounce.ts';

const CAPTAIN = '123456789012345678';
const ROLE = '223456789012345678';

test('the reminder pings each captain, falls back to the team role, and names a team with neither', () => {
  const p = battleshipReminderPayload({
    eventName: 'Iron Wolves Battleship #4',
    teams: [
      { name: 'Crimson Fleet', captainDiscordId: CAPTAIN, roleId: ROLE },
      { name: 'Tidecallers', captainDiscordId: null, roleId: ROLE },
      { name: 'Ash Vipers', captainDiscordId: null, roleId: null },
    ],
    boardUrl: 'https://anvil.test/events/9',
    startIso: '2026-12-20T12:00:00.000Z',
  });
  assert.deepEqual(p.allowed_mentions, { parse: [], users: [CAPTAIN], roles: [ROLE] });
  assert.equal(p.content, `<@${CAPTAIN}> <@&${ROLE}> your fleet is not placed yet.`);
  const d = p.embeds[0].description ?? '';
  assert.match(d, /These 3 teams have not placed their fleets yet/);
  assert.match(d, new RegExp(`\\*\\*Crimson Fleet\\*\\*: <@${CAPTAIN}>`));
  assert.match(d, /\*\*Ash Vipers\*\*\n/);
  assert.match(d, /<t:\d+:R>/);
  assert.match(d, /\[Place your fleet on the board\]\(https:\/\/anvil\.test\/events\/9\)/);
  assert.equal(p.embeds[0].url, 'https://anvil.test/events/9');
  assert.ok(!d.includes(' · '));
});

test('the reminder never pings anything that is not an id, and has no content with nobody to ping', () => {
  const p = battleshipReminderPayload({
    eventName: 'E',
    teams: [{ name: 'Solo', captainDiscordId: '@everyone', roleId: 'here' }],
    boardUrl: null,
    startIso: null,
  });
  assert.equal(p.content, undefined);
  assert.deepEqual(p.allowed_mentions, { parse: [], users: [], roles: [] });
  assert.match(p.embeds[0].description ?? '', /This team has not placed its fleet yet/);
  assert.equal(p.embeds[0].url, undefined);
});

test('one reminder per 10 minutes', () => {
  const now = 1_000_000_000;
  assert.equal(remindWaitMs(null, now), 0);
  assert.equal(remindWaitMs(now - REMIND_COOLDOWN_MS, now), 0);
  assert.equal(remindWaitMs(now - 60_000, now), 9 * 60_000);
  assert.equal(waitWords(9 * 60_000), '9 minutes');
  assert.equal(waitWords(10), '1 minute');
});

test('Join goes to the sign-up while the start is ahead, the event page after, never a form for a stream', () => {
  const now = Date.parse('2026-12-11T00:00:00Z');
  const page = 'https://anvil.test/events/5';
  assert.deepEqual(joinTarget({ pageUrl: page, startIso: '2026-12-13T12:00:00Z', nowMs: now, streamed: false }), { url: `${page}/signup`, signup: true });
  assert.deepEqual(joinTarget({ pageUrl: page, startIso: '2026-12-10T12:00:00Z', nowMs: now, streamed: false }), { url: page, signup: false });
  assert.deepEqual(joinTarget({ pageUrl: page, startIso: null, nowMs: now, streamed: false }), { url: page, signup: false });
  assert.deepEqual(joinTarget({ pageUrl: page, startIso: '2026-12-13T12:00:00Z', nowMs: now, streamed: true }), { url: page, signup: false });
  assert.deepEqual(joinTarget({ pageUrl: null, startIso: null, nowMs: now, streamed: false }), { url: null, signup: false });
});

test('the announcement carries a Join link button and the times', () => {
  const p = eventAnnouncementPayload({
    eventName: 'Iron Wolves Bingo #2',
    kindLabel: 'Battleship',
    pageUrl: 'https://anvil.test/events/5',
    joinUrl: 'https://anvil.test/events/5/signup',
    startIso: '2026-12-13T12:00:00.000Z',
    endIso: '2026-12-20T12:00:00.000Z',
    signup: true,
  });
  const e = p.embeds[0];
  assert.match(e.title ?? '', /New event: Iron Wolves Bingo #2/);
  assert.equal(e.url, 'https://anvil.test/events/5');
  assert.deepEqual(e.fields?.map((f) => f.name), ['Type', 'Starts', 'Ends']);
  assert.match(e.description ?? '', /sign up/);
  assert.deepEqual(p.components, [{ type: 1, components: [{ type: 2, style: 5, label: 'Join', url: 'https://anvil.test/events/5/signup' }] }]);
});

test('no site address: no button, no link, still a post', () => {
  const p = eventAnnouncementPayload({ eventName: 'E', kindLabel: 'Classic bingo', pageUrl: null, joinUrl: null, startIso: null, endIso: null, signup: false });
  assert.equal(p.components, undefined);
  assert.equal(p.embeds[0].url, undefined);
  assert.equal(p.embeds[0].fields?.find((f) => f.name === 'Starts')?.value, 'Start time to be announced');
});
