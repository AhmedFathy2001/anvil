// An event's settings tabs and their search (lib/eventSettingsTabs). Pure.
//
// Run: npx tsx --test tests/event-settings-tabs.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BOARD_RULES_ANCHORS, boardRulesParts, SETTINGS_INDEX, searchSettings, settingHref, staffTab, tabHref, tabsFor } from '../src/lib/eventSettingsTabs.ts';

const space = { creator: true, streams: true };
const clan = { creator: false, streams: false };
const streamingClan = { creator: false, streams: true };

test('a space and a clan get their own tab sets', () => {
  // How the board plays, its rules and who runs it are in the Board & rules drawer, not Settings.
  assert.deepEqual(tabsFor(space).map((t) => t.label), ['Event', 'Viewers', 'Sign-ups and prizes', 'Teams', 'Chat', 'Stream', 'More']);
  assert.deepEqual(tabsFor(clan).map((t) => t.label), ['Event', 'Entry & co-hosts', 'Sign-ups and prizes', 'Teams', 'Chat', 'More']);
  // A weekly competition has no sign-ups, teams or prizes to set here.
  assert.deepEqual(tabsFor({ ...clan, weekly: true }).map((t) => t.label), ['Event', 'Entry & co-hosts', 'Chat', 'More']);
  assert.deepEqual(tabsFor(clan, { withBoardRules: true }).map((t) => t.label), ['Event', 'Board & play', 'Entry & co-hosts', 'Sign-ups and prizes', 'Teams', 'Rules', 'Chat', 'Staff', 'More']);
  // A goals board keeps them.
  assert.ok(tabsFor({ ...clan, goals: true }).some((t) => t.key === 'rules'));
  assert.ok(tabsFor(streamingClan).some((t) => t.key === 'stream'), 'a streaming clan gets the Stream tab');
});

test('a solo board has no Teams section; what was in it is under Sign-ups', () => {
  const solo = { ...clan, solo: true };
  assert.ok(!tabsFor(solo).some((t) => t.key === 'joining'));
  for (const id of ['accounts', 'placement', 'shared-accounts']) {
    const label = SETTINGS_INDEX.find((e) => e.id === id)!.label;
    const hit = searchSettings(label, 7, solo).find((h) => h.id === id);
    assert.equal(hit?.where, 'Sign-ups and prizes', id);
    assert.equal(hit?.href, `/admin/events/7/settings#${id}`);
  }
  assert.equal(searchSettings('alts', 7, clan)[0].where, 'Teams', 'a team board keeps it on Teams');
});

test('search leaves out what this board has nothing to set for', () => {
  const ids = (q: string, k: object) => searchSettings(q, 7, { ...clan, ...k }).map((h) => h.id);
  assert.ok(ids('how tiles open', {}).includes('opening'));
  assert.ok(!ids('how tiles open', { opens: false }).includes('opening'));
  assert.ok(!ids('first finisher', { extraScoring: false }).includes('extra-scoring'));
  assert.ok(!ids('tier', { tierBonus: false }).includes('tier-bonus'));
  assert.equal(settingHref(7, 'opening'), '/admin/events/7/tiles#opening', 'on the Board, beside its plan');
  assert.equal(settingHref(7, 'extra-scoring'), '/admin/events/7/tiles?rules=1#extra-scoring');
  assert.equal(searchSettings('lottery', 7, clan)[0].id, 'lucky-tile');
});

test('every tab says in one line what is in it', () => {
  for (const kind of [space, clan, streamingClan, { ...clan, solo: true }]) {
    for (const t of tabsFor(kind)) {
      assert.ok(t.blurb.length > 20 && t.blurb.length < 140, `${t.label}: ${t.blurb}`);
      assert.ok(t.blurb.endsWith('.'));
    }
  }
});

test('sign-ups and prizes, and teams, each have a section named for what people look for', () => {
  for (const q of ['entry fee', 'approve', 'keep adding', 'sign-up dates', 'signup deadline', 'sign-up form']) {
    const [top] = searchSettings(q, 7, clan);
    assert.equal(top.where, 'Sign-ups and prizes', q);
  }
  for (const q of ['draft', 'alts']) assert.equal(searchSettings(q, 7, clan)[0].where, 'Teams', q);
  for (const kind of [clan, space]) {
    const [prizes] = searchSettings('prizes', 7, kind);
    assert.equal(prizes.href, '/admin/events/7/settings#prizes');
    assert.equal(prizes.where, 'Sign-ups and prizes');
  }
  assert.ok(!searchSettings('entry fee', 7, { ...clan, weekly: true }).some((h) => h.id === 'fee'), 'a weekly has no fee section');
  assert.equal(searchSettings('sign-up dates', 7, clan)[0].href, '/admin/events/7/settings#signup-dates');
});

test('tab links', () => {
  assert.equal(tabHref(7, 'event'), '/admin/events/7/settings');
  assert.equal(tabHref(7, 'board'), '/admin/events/7/tiles?rules=1#tab-board', 'moved to the Board & rules drawer');
  assert.equal(tabHref(7, 'board', { goals: true }), '/admin/events/7/settings#tab-board');
  assert.equal(settingHref(7, 'reveal'), '/admin/events/7/tiles?rules=1#reveal');
  assert.equal(settingHref(7, 'look'), '/admin/events/7/settings#look');
  assert.equal(settingHref(7, 'staff', { creator: true }), '/admin/events/7/settings#staff', "a space's staff stay on Stream");
  assert.equal(staffTab(space), 'stream');
  assert.equal(staffTab(clan), 'staff');
});

test('search finds a setting by its words, on the right tab, with its anchor', () => {
  const [top] = searchSettings('reveal', 7, clan);
  assert.equal(top.id, 'reveal');
  assert.equal(top.href, '/admin/events/7/tiles?rules=1#reveal');
  assert.equal(top.where, 'Board & rules');
  assert.equal(searchSettings('leaderboard', 7, clan)[0].id, 'standings', 'by keyword');
  assert.equal(searchSettings('DATES', 7, clan)[0].id, 'schedule', 'case-insensitive');
});

test('search follows the host: staff lives on Stream in a space, co-hosts only in a clan', () => {
  assert.equal(searchSettings('mods', 7, space)[0].href, '/admin/events/7/settings#staff');
  assert.equal(searchSettings('mods', 7, clan)[0].href, '/admin/events/7/tiles?rules=1#staff');
  assert.ok(!searchSettings('co-host', 7, space).some((h) => h.id === 'cohosts'));
  assert.ok(searchSettings('co-host', 7, clan).some((h) => h.id === 'cohosts'));
  assert.ok(!searchSettings('overlay', 7, clan).some((h) => h.id === 'overlay'), 'no Stream tab, no overlay result');
  assert.ok(searchSettings('overlay', 7, streamingClan).some((h) => h.id === 'overlay'));
});

test('things that live elsewhere in the event are found too, after settings', () => {
  const hits = searchSettings('discord', 7, clan);
  const elsewhere = hits.find((h) => h.id === 'discord');
  assert.ok(elsewhere && elsewhere.elsewhere && elsewhere.href === '/admin/events/7/discord');
  assert.equal(searchSettings('', 7, clan).length, 0);
  assert.equal(searchSettings('zzzz', 7, clan).length, 0);
  assert.equal(searchSettings('rules discord', 7, clan)[0].id, 'rulebook', 'every word must match');
  assert.equal(searchSettings('house rules', 7, space)[0].href, '/admin/events/7/tiles?rules=1#rulebook', 'the rules are in Board & rules');
});

test('everything chat is on the Chat tab, for a clan and a space alike', () => {
  for (const kind of [clan, space]) {
    const chat = searchSettings('chat', 7, kind).map((h) => h.id);
    for (const id of ['event-chat', 'team-chats', 'chat-feed', 'chat-moderation']) assert.ok(chat.includes(id), `chat finds ${id}`);
    assert.equal(searchSettings('team chat', 7, kind)[0].href, '/admin/events/7/settings#team-chats');
    assert.equal(searchSettings('pause', 7, kind)[0].href, '/admin/events/7/settings#chat-moderation');
    assert.ok(searchSettings('feed', 7, kind).some((h) => h.href === '/admin/events/7/settings#chat-feed'));
    assert.equal(searchSettings('chat', 7, kind).filter((h) => h.elsewhere && h.where === 'Discord tab').length, 0, 'not on the Discord page any more');
  }
  assert.equal(tabHref(7, 'chat'), '/admin/events/7/settings#tab-chat');
});

test('every index entry has a unique id', () => {
  const ids = SETTINGS_INDEX.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('Settings lists the Board & rules parts this board has, each one an anchor in the drawer', () => {
  const plain = { race: false, practice: false };
  assert.deepEqual(boardRulesParts(clan, plain).map((p) => p.label), ['How it plays', 'Rules', 'People']);
  assert.deepEqual(boardRulesParts({ ...clan, mode: 'battleship' }, plain).map((p) => p.label), ['Battleship', 'How it plays', 'Rules', 'People']);
  assert.deepEqual(boardRulesParts(space, { race: true, practice: true }).map((p) => p.label), ['Race rules', 'How it plays', 'Rules']);
  assert.deepEqual(boardRulesParts({ ...clan, goals: true }, plain), []);
  for (const p of boardRulesParts({ ...clan, mode: 'snakes' }, { race: true, practice: false })) assert.ok(BOARD_RULES_ANCHORS.has(p.anchor), p.anchor);
});
