// The live viewer redesign's pure rules: following and the go-live alert (lib/liveFollowRules), the
// public replay's audience (lib/liveReplayRules), and how a chat name looks (lib/liveChatLook).
//
// Run: npx tsx --test tests/live-viewer-redesign.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ALERT_COOLDOWN_MS, FOLLOW_MAX, alertText, followersLabel, mayFollow, shouldAlert, type AlertFacts } from '../src/lib/liveFollowRules.ts';
import { checkPublicReplay, publicReplayNote, replayCodeFor, replayMatchesStream, replayShareFor, unshareOnOff } from '../src/lib/liveReplayRules.ts';
import { NAME_COLOURS, chatLook, contrast, mentionsName, nameColour, rankIconFile, splitMentions } from '../src/lib/liveChatLook.ts';

const NOW = 1_800_000_000_000;
const base: AlertFacts = { visibility: 'public', followAlertsOff: false, userAlertsOff: false, lastAlertMs: null, insider: false, followerBanned: false };

test('a public stream alerts every follower who wants it', () => {
  assert.equal(shouldAlert(base, NOW), true);
  assert.equal(shouldAlert({ ...base, followAlertsOff: true }, NOW), false, 'the bell on this streamer off');
  assert.equal(shouldAlert({ ...base, userAlertsOff: true }, NOW), false, 'live alerts off in settings');
  assert.equal(shouldAlert({ ...base, followerBanned: true }, NOW), false, 'a barred follower');
});

test('a clan stream alerts only followers inside the clan; a link stream nobody', () => {
  assert.equal(shouldAlert({ ...base, visibility: 'clan' }, NOW), false);
  assert.equal(shouldAlert({ ...base, visibility: 'clan', insider: true }, NOW), true);
  assert.equal(shouldAlert({ ...base, visibility: 'link', insider: true }, NOW), false);
});

test('one alert per streamer per follower inside the cooldown', () => {
  assert.equal(shouldAlert({ ...base, lastAlertMs: NOW - 60_000 }, NOW), false, 'a restart a minute later');
  assert.equal(shouldAlert({ ...base, lastAlertMs: NOW - ALERT_COOLDOWN_MS + 1 }, NOW), false);
  assert.equal(shouldAlert({ ...base, lastAlertMs: NOW - ALERT_COOLDOWN_MS }, NOW), true);
});

test('follow: never yourself, never past the cap', () => {
  assert.deepEqual(mayFollow(1, 2, 0), { ok: true });
  assert.equal(mayFollow(3, 3, 0).ok, false);
  assert.equal(mayFollow(1, 2, FOLLOW_MAX).ok, false);
  assert.equal(mayFollow(1, 2, FOLLOW_MAX - 1).ok, true);
});

test('the alert names who and where, and says nothing about what they are doing', () => {
  const t = alertText('Iron Tavi', 'https://anvilosrs.com/live/iron-tavi').content;
  assert.match(t, /Iron Tavi\*\* is live on Anvil/);
  assert.match(t, /https:\/\/anvilosrs\.com\/live\/iron-tavi/);
  assert.doesNotMatch(t, /Vorkath|raid|playing/i);
  assert.equal(followersLabel(1), '1 follower');
  assert.equal(followersLabel(0), '0 followers');
});

test('the replay goes to exactly the stream’s audience', () => {
  assert.deepEqual(replayShareFor({ visibility: 'public', clanId: 7 }), { visibility: 'public', clanId: null });
  assert.deepEqual(replayShareFor({ visibility: 'clan', clanId: 7 }), { visibility: 'clan', clanId: 7 });
  assert.equal(replayShareFor({ visibility: 'clan', clanId: null }), null, 'a clan stream with no clan shares with nobody');
  assert.deepEqual(replayShareFor({ visibility: 'link', clanId: 7 }), { visibility: 'link', clanId: null });
});

test('switching the replay off takes back only the share the switch made', () => {
  const made = { visibility: 'clan' as const, clanId: 7 };
  assert.equal(unshareOnOff({ visibility: 'clan', clanId: 7 }, made), true);
  assert.equal(unshareOnOff({ visibility: 'clan', clanId: 8 }, made), false, 'moved to another clan by hand');
  assert.equal(unshareOnOff({ visibility: 'public', clanId: null }, made), false, 'made public by hand');
  assert.equal(unshareOnOff({ visibility: 'public', clanId: null }, { visibility: 'public', clanId: null }), true);
});

test('only the streamer turns the replay on; while live it needs nothing saved yet, after the end a recording', () => {
  const share = { visibility: 'public' as const, clanId: null };
  assert.deepEqual(checkPublicReplay({ actorIsOwner: true, live: false, hasRecording: true, share }), { ok: true });
  assert.deepEqual(checkPublicReplay({ actorIsOwner: true, live: true, hasRecording: false, share }), { ok: true }, 'live: it saves itself from now');
  assert.deepEqual(checkPublicReplay({ actorIsOwner: false, live: true, hasRecording: true, share }), { ok: false, status: 403, error: 'Only the streamer can change this.' });
  const none = checkPublicReplay({ actorIsOwner: true, live: false, hasRecording: false, share });
  assert.equal(none.ok, false);
  assert.doesNotMatch(none.ok ? '' : none.error, /Record session/, 'no second switch to find');
  assert.equal(checkPublicReplay({ actorIsOwner: true, live: true, hasRecording: true, share: null }).ok, false);
  assert.match(publicReplayNote('clan'), /^Saves this stream as a replay your clan can watch after it ends\.$/);
  assert.match(publicReplayNote('public'), /^Saves this stream/);
  for (const v of ['public', 'clan', 'link'] as const) assert.doesNotMatch(publicReplayNote(v), / · /);
});

test('a name keeps one colour, spread over the warm set, never red or the host gold', () => {
  assert.equal(nameColour(42), nameColour(42));
  const seen = new Set<string>();
  for (let id = 1; id <= 200; id++) seen.add(nameColour(id));
  assert.equal(seen.size, NAME_COLOURS.length, 'every colour gets used');
  for (const c of NAME_COLOURS) {
    assert.notEqual(c.toLowerCase(), '#e0aa1e');
    assert.notEqual(c.toLowerCase(), '#cf4a3e');
  }
  assert.equal(nameColour(null), '#f0e7d6');
});

test('every name colour reads at 4.5:1 on the rail and on a card', () => {
  for (const c of NAME_COLOURS) {
    assert.ok(contrast(c, '#100d0c') >= 4.5, `${c} on the rail`);
    assert.ok(contrast(c, '#1c1714') >= 4.5, `${c} on a card`);
  }
});

test('rank icons only for the game’s own titles', () => {
  assert.equal(rankIconFile('Deputy owner'), 'Clan_icon_-_Deputy_owner.png');
  assert.equal(rankIconFile(' captain '), 'Clan_icon_-_Captain.png');
  for (const r of ['Helper', 'Imp', 'Pawn', 'Novice', 'Deputy_Owner']) assert.ok(rankIconFile(r), `${r} is one of the game’s own titles`);
  assert.equal(rankIconFile('Bank stander'), null, 'not a title the game has');
  assert.equal(rankIconFile(null), null);
  assert.deepEqual(chatLook(5, 'Recruit', 'patron'), { colour: nameColour(5), rankIcon: 'Clan_icon_-_Recruit.png', rankTitle: 'Recruit', tier: 'patron' });
});

test('mentions', () => {
  assert.equal(mentionsName('@Moys you coming?', 'Moys'), true);
  assert.equal(mentionsName('@moys', 'Moys'), true);
  assert.equal(mentionsName('@Iron Tavi gz', 'Iron Tavi'), true);
  assert.equal(mentionsName('@Moysa hi', 'Moys'), false);
  assert.equal(mentionsName('Moys hi', 'Moys'), false);
  assert.deepEqual(splitMentions('ty @Gim gz'), [
    { text: 'ty ', mention: false },
    { text: '@Gim', mention: true },
    { text: ' gz', mention: false },
  ]);
});

test('the stream page offers the replay only while it is shared exactly with the stream’s current audience', () => {
  assert.equal(replayMatchesStream({ visibility: 'public', clanId: null }, { visibility: 'public', clanId: null }), true);
  assert.equal(replayMatchesStream({ visibility: 'public', clanId: null }, { visibility: 'clan', clanId: 7 }), false, 'stream narrowed to the clan');
  assert.equal(replayMatchesStream({ visibility: 'public', clanId: null }, { visibility: 'link', clanId: null }), false, 'stream narrowed to link');
  assert.equal(replayMatchesStream({ visibility: 'clan', clanId: 8 }, { visibility: 'clan', clanId: 7 }), false, 'another clan');
  assert.equal(replayMatchesStream({ visibility: 'clan', clanId: 7 }, null), false);
});

test('a link replay’s code goes only to someone who came by the stream’s key, and only for the switch’s link share', () => {
  const link = { replayShare: 'link', visibility: 'link' as const };
  assert.equal(replayCodeFor(link, true, 'abc'), 'abc');
  assert.equal(replayCodeFor(link, false, 'abc'), null, 'by name or from a list');
  assert.equal(replayCodeFor({ replayShare: 'public', visibility: 'public' }, true, 'abc'), null, 'a public share needs no code');
  assert.equal(replayCodeFor({ replayShare: 'link', visibility: 'public' }, true, 'abc'), null, 'stream widened since: no code');
  assert.equal(replayCodeFor({ replayShare: null, visibility: 'link' }, true, 'abc'), null, 'a share the switch didn’t make');
});
