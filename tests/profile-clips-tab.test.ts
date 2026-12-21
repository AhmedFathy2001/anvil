// The profile Clips tab's pure rules (lib/clipFeedRules): query parsing, the LIKE pattern, the
// caption search, the poster URL, and that a search never surfaces what the viewer can't see.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clipCaptionMatches,
  clipLikePattern,
  clipPosterUrl,
  clipShown,
  parseProfileClipQuery,
  publicClipCaption,
} from '../src/lib/clipFeedRules.ts';
import type { ClipMoment } from '../src/lib/clipRules.ts';

const params = (o: Record<string, string>) => new URLSearchParams(o);

test('query: short or unknown parts are dropped', () => {
  assert.deepEqual(parseProfileClipQuery(params({ q: ' a ', kind: 'nope', before: 'x' })), { q: null, kind: null, before: null, sort: 'latest' });
  const p = parseProfileClipQuery(params({ q: '  Zulrah   pet ', kind: 'death', before: '2026-11-29T10:00:00.000Z' }));
  assert.equal(p.q, 'Zulrah pet');
  assert.equal(p.kind, 'death');
  assert.equal(p.before?.toISOString(), '2026-11-29T10:00:00.000Z');
  assert.equal(parseProfileClipQuery(params({ q: 'x'.repeat(200) })).q?.length, 60);
});

test('query: sort is popular only when asked', () => {
  assert.equal(parseProfileClipQuery(params({})).sort, 'latest');
  assert.equal(parseProfileClipQuery(params({ sort: 'weird' })).sort, 'latest');
  assert.equal(parseProfileClipQuery(params({ sort: 'popular' })).sort, 'popular');
});

test('LIKE pattern takes %, _ and \\ literally', () => {
  assert.equal(clipLikePattern('50%_off\\'), '%50\\%\\_off\\\\%');
});

test('caption search is any-line, any-case; no query matches all', () => {
  assert.equal(clipCaptionMatches(['💀 Zezima died to Zulrah'], 'zulrah'), true);
  assert.equal(clipCaptionMatches(['💀 Zezima died to Zulrah'], 'vorkath'), false);
  assert.equal(clipCaptionMatches([], null), true);
});

test('poster: only Discord media proxy links, asked for a JPEG frame', () => {
  const u = clipPosterUrl('https://media.discordapp.net/attachments/1/2/clip.mp4?ex=a&is=b&hm=c');
  assert.ok(u);
  const parsed = new URL(u!);
  assert.equal(parsed.searchParams.get('format'), 'jpeg');
  assert.equal(parsed.searchParams.get('width'), '480');
  assert.equal(parsed.searchParams.get('hm'), 'c', 'the signature stays');
  assert.equal(clipPosterUrl('https://cdn.discordapp.com/attachments/1/2/clip.mp4'), null);
  assert.equal(clipPosterUrl('https://evil.example/x.mp4'), null);
  assert.equal(clipPosterUrl('not a url'), null);
  assert.equal(clipPosterUrl(null), null);
});

test("a search never finds a clip by what the viewer can't see", () => {
  const moments: ClipMoment[] = [
    { key: 'a', kind: 'death', text: 'died to Zulrah', at: 1, eventId: null, who: 'Main' },
    { key: 'b', kind: 'drop', text: 'got Twisted bow', at: 2, eventId: null, who: 'SecretAlt' },
  ];
  // An outsider sees only the filed character's moment: the alt's name and its line are not searchable.
  const outsider = publicClipCaption(moments, 'Main', false);
  assert.equal(clipCaptionMatches(outsider, 'SecretAlt'), false);
  assert.equal(clipCaptionMatches(outsider, 'Twisted bow'), false);
  assert.equal(clipCaptionMatches(outsider, 'Zulrah'), true);
  // An insider sees both.
  assert.equal(clipCaptionMatches(publicClipCaption(moments, 'Main', true), 'SecretAlt'), true);
  // A clip the gates hide is dropped before any search is asked (clipFeed toFeedClips → clipShown).
  const clip = { status: 'posted', destKind: 'clan', clanId: 1, messageId: 'm' };
  assert.equal(clipShown({ clip, clanViewable: false, ownerHidden: false, clanBanned: false, hiddenBoard: false }), false);
  assert.equal(clipShown({ clip, clanViewable: true, ownerHidden: true, clanBanned: false, hiddenBoard: false }), false);
  assert.equal(clipShown({ clip: { ...clip, destKind: 'personal' }, clanViewable: true, ownerHidden: false, clanBanned: false, hiddenBoard: false }), false);
});
