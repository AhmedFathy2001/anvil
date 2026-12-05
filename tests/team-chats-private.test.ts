// "Staff can read every team's chat", the host's per-event switch (events.rules teamChatsPrivate).
// Off: the host clan's staff who play on a team (a seat) read and post only in their own team's
// channel; staff who aren't playing (no seat) still read every team's; Anvil platform staff are not
// narrowed; All teams and Announcements are unchanged.
// Pure: the rules (lib/eventChatRules), the stored rule (lib/eventRules), the web ticket
// (lib/liveTicket) and the plugin chat pane (lib/pluginUi/feedUi). No database.
//
// Run: npx tsx --test tests/team-chats-private.test.ts

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canChooseOwnTeamChat,
  canPostChannel,
  canReadChannel,
  PLATFORM_CHAT_RANK,
  readsEveryTeam,
  TEAM_CHATS_PRIVATE_HOST_NOTE,
  TEAM_CHATS_PRIVATE_NOTE,
  TEAM_CHATS_PRIVATE_STAFF_NOTE,
  teamChatsPrivateNote,
} from '../src/lib/eventChatRules.ts';
import { mergeEventRulesPatch, parseEventRules, validateEventRules } from '../src/lib/eventRules.ts';
import { liveTicketScope } from '../src/lib/liveTicket.ts';
import { feedTabUi } from '../src/lib/pluginUi/feedUi.ts';

const seatedMod = { member: true, staff: true, rank: 1, teamId: 4, teamChatsPrivate: true };
const unseatedAdmin = { member: true, staff: true, rank: 2, teamId: null, teamChatsPrivate: true };
const platform = { member: true, staff: true, rank: PLATFORM_CHAT_RANK, teamId: null, teamChatsPrivate: true };
const player = { member: true, staff: false, rank: 0, teamId: 4, teamChatsPrivate: true };
const seatedOwner = { member: true, staff: true, rank: 3, teamId: 7, teamChatsPrivate: true };

test('switch off: seated staff read and post in their own team’s channel only', () => {
  assert.equal(canReadChannel(seatedMod, 'team:4'), true);
  assert.equal(canReadChannel(seatedMod, 'team:7'), false);
  assert.equal(canPostChannel(seatedMod, 'team:4'), true);
  assert.equal(canPostChannel(seatedMod, 'team:7'), false);
  assert.equal(readsEveryTeam(seatedMod), false);
});

test('switch off: the owner playing on a team is narrowed too', () => {
  assert.equal(canReadChannel(seatedOwner, 'team:7'), true);
  assert.equal(canReadChannel(seatedOwner, 'team:4'), false);
  assert.equal(canPostChannel(seatedOwner, 'team:4'), false);
  assert.equal(readsEveryTeam(seatedOwner), false);
});

test('switch off: staff without a seat (not playing) read and post in every team’s channel', () => {
  assert.equal(canReadChannel(unseatedAdmin, 'team:4'), true);
  assert.equal(canReadChannel(unseatedAdmin, 'team:7'), true);
  assert.equal(canPostChannel(unseatedAdmin, 'team:7'), true);
  assert.equal(readsEveryTeam(unseatedAdmin), true);
  assert.equal(readsEveryTeam({ ...unseatedAdmin, rank: 1 }), true, 'a moderator too');
  // Players without a team are still players.
  assert.equal(canReadChannel({ ...player, teamId: null }, 'team:4'), false);
});

test('switch off: Anvil platform staff are not narrowed', () => {
  assert.equal(canReadChannel(platform, 'team:4'), true);
  assert.equal(canReadChannel(platform, 'team:7'), true);
  assert.equal(canPostChannel(platform, 'team:7'), true);
  assert.equal(readsEveryTeam(platform), true);
  // Anvil staff who also hold a job in the host clan are still Anvil staff.
  assert.equal(readsEveryTeam({ ...seatedMod, rank: PLATFORM_CHAT_RANK }), true);
});

test('switch off: All teams and Announcements are unchanged; staff keep announcing', () => {
  for (const v of [seatedMod, unseatedAdmin, platform]) {
    assert.equal(canReadChannel(v, 'all'), true);
    assert.equal(canReadChannel(v, 'announce'), true);
    assert.equal(canPostChannel(v, 'all'), true);
    assert.equal(canPostChannel(v, 'announce'), true);
  }
  assert.equal(canPostChannel(player, 'announce'), false);
  assert.equal(canReadChannel(player, 'team:4'), true);
  assert.equal(canReadChannel(player, 'team:7'), false);
});

test('switch on (the default) is today’s behaviour', () => {
  for (const flag of [false, undefined]) {
    const mod = { ...seatedMod, teamChatsPrivate: flag };
    const admin = { ...unseatedAdmin, teamChatsPrivate: flag };
    assert.equal(canReadChannel(mod, 'team:7'), true);
    assert.equal(canPostChannel(mod, 'team:7'), true);
    assert.equal(canReadChannel(admin, 'team:7'), true);
    assert.equal(readsEveryTeam(admin), true);
    // "Only my team's chat" still narrows them by their own choice.
    assert.equal(canReadChannel({ ...mod, ownTeamOnly: true }, 'team:7'), false);
    assert.equal(canReadChannel({ ...player, teamChatsPrivate: flag }, 'team:7'), false);
  }
});

test('"Only my team’s chat" is not offered on a board whose team chats are private', () => {
  assert.equal(canChooseOwnTeamChat({ staffKind: 'event', teamId: 4 }), true);
  assert.equal(canChooseOwnTeamChat({ staffKind: 'event', teamId: 4, teamChatsPrivate: true }), false);
});

test('stored in events.rules only when off; the default stores nothing', () => {
  assert.equal(parseEventRules(null).teamChatsPrivate, false);
  const off = validateEventRules(mergeEventRulesPatch(null, { teamChatsPrivate: true }));
  assert.ok('rules' in off && off.rules);
  assert.equal(parseEventRules(off.rules).teamChatsPrivate, true);
  const back = validateEventRules(mergeEventRulesPatch(off.rules, { teamChatsPrivate: null }));
  assert.deepEqual(back, { rules: null }, 'switching it back on leaves a default board NULL');
  assert.equal(parseEventRules('{"teamChatsPrivate":"yes"}').teamChatsPrivate, false, 'only true counts');
});

test('web ticket: narrowed staff get no other teams’ rooms; platform staff and switch-on staff do', () => {
  const board = { teamIds: [4, 7, 9], hidden: false };
  const base = { eventId: 1, member: true, staff: true, ownTeamOnly: false, solo: false, teamId: 4 };
  assert.equal(liveTicketScope({ ...base, rank: 1, teamChatsPrivate: true }, 5, board)?.teamIds, undefined);
  assert.deepEqual(liveTicketScope({ ...base, rank: 1, teamChatsPrivate: false }, 5, board)?.teamIds, [7, 9]);
  assert.deepEqual(liveTicketScope({ ...base, rank: PLATFORM_CHAT_RANK, teamChatsPrivate: true }, 5, board)?.teamIds, [7, 9]);
  assert.deepEqual(liveTicketScope({ ...base, teamId: null, rank: 2, teamChatsPrivate: true }, 5, board)?.teamIds, [4, 7, 9], 'staff not playing hear every team');
});

test('the private-board note fits the viewer', () => {
  assert.equal(teamChatsPrivateNote(player), TEAM_CHATS_PRIVATE_NOTE);
  assert.equal(teamChatsPrivateNote(seatedMod), TEAM_CHATS_PRIVATE_NOTE);
  assert.equal(teamChatsPrivateNote(seatedOwner), TEAM_CHATS_PRIVATE_NOTE);
  assert.equal(teamChatsPrivateNote(unseatedAdmin), TEAM_CHATS_PRIVATE_HOST_NOTE);
  assert.equal(teamChatsPrivateNote(platform), TEAM_CHATS_PRIVATE_STAFF_NOTE);
  assert.equal(teamChatsPrivateNote({ ...seatedMod, rank: PLATFORM_CHAT_RANK }), TEAM_CHATS_PRIVATE_STAFF_NOTE);
  assert.equal(teamChatsPrivateNote({ ...unseatedAdmin, teamChatsPrivate: false }), null);
  assert.equal(teamChatsPrivateNote({ ...unseatedAdmin, solo: true }), null, 'solo boards have no team channels');
  for (const n of [TEAM_CHATS_PRIVATE_NOTE, TEAM_CHATS_PRIVATE_HOST_NOTE, TEAM_CHATS_PRIVATE_STAFF_NOTE]) assert.ok(!n.includes('·'), 'no middle dots');
});

test('plugin chat pane shows players the note when team chats are private', () => {
  const ev = { kind: 'event' as const, id: 9, name: 'Winter Bingo' };
  const pane = {
    scopes: [ev],
    current: ev,
    pane: 'chat' as const,
    chatAvailable: true,
    filter: 'team:4',
    teamId: 4,
    rows: [],
    chans: [{ label: 'My team', on: true, act: { a: 'load' as const, v: 'feed' }, feed: 'chat:9:team:4' }],
  };
  assert.ok(JSON.stringify(feedTabUi({ ...pane, privateNote: TEAM_CHATS_PRIVATE_NOTE })).includes(TEAM_CHATS_PRIVATE_NOTE));
  assert.ok(!JSON.stringify(feedTabUi({ ...pane })).includes(TEAM_CHATS_PRIVATE_NOTE));
  assert.ok(!TEAM_CHATS_PRIVATE_NOTE.includes('·'), 'no middle dots');
});

test('playing is per person: asking from an unseated character doesn’t widen a host who plays', () => {
  const host = { member: true, staff: true, rank: 3, teamChatsPrivate: true, teamId: null, seatedOnBoard: true };
  assert.equal(readsEveryTeam(host), false, 'another character holds a team seat');
  assert.equal(canReadChannel(host, 'team:7'), false);
  assert.equal(readsEveryTeam({ ...host, seatedOnBoard: false }), true, 'no team seat on any character');
});
