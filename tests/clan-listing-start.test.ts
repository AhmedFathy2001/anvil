// "Just list my clan" (lib/clanListingStart) and what assistants are told about it (lib/agentListingGuide).
//
// Run: npm run test:clanlisting

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LISTING_TAGLINE_MAX, parseClanListing } from '../src/lib/clanListingStart.ts';
import { agentListingGuide, TELL_YOUR_OWNER } from '../src/lib/agentListingGuide.ts';
import { parseLoginTarget } from '../src/lib/loginTarget.ts';
import { firstLoginDestination } from '../src/lib/firstLogin.ts';
import { reasonFor, isChaseable, type LeadRow } from '../src/lib/leadsDigest.ts';
import { nudgeReasonFor } from '../src/lib/onboardingNudgeText.ts';

test('one line is enough; the rest is optional', () => {
  const r = parseClanListing({ tagline: '  Learners welcome.  ' });
  assert.ok(r.ok);
  assert.deepEqual(r.listing, { tagline: 'Learners welcome.', description: null, focus: [], welcomeTypes: [], requirements: {}, inviteUrl: null });
});

test('no line, or an invite that is not Discord, is refused', () => {
  for (const raw of [null, 'x', {}, { tagline: '   ' }, { tagline: 5 }]) assert.equal(parseClanListing(raw).ok, false);
  assert.equal(parseClanListing({ tagline: 'Hi', inviteUrl: 'https://evil.example/x' }).ok, false);
  assert.equal(parseClanListing({ tagline: 'Hi', inviteUrl: 'javascript:alert(1)' }).ok, false);
});

test('unknown tags are dropped and long text is cut', () => {
  const r = parseClanListing({
    tagline: 'x'.repeat(500),
    focus: ['raids', 'raids', 'nope'],
    welcomeTypes: ['ironman', 'nope'],
    requirements: { minTotal: 1500, region: ' Europe ', junk: 1 },
    inviteUrl: 'https://discord.gg/abc',
  });
  assert.ok(r.ok);
  assert.equal(r.listing.tagline.length, LISTING_TAGLINE_MAX);
  assert.deepEqual(r.listing.focus, ['raids']);
  assert.deepEqual(r.listing.welcomeTypes, ['ironman']);
  assert.deepEqual(r.listing.requirements, { minTotal: 1500, region: 'Europe' });
  assert.equal(r.listing.inviteUrl, 'https://discord.gg/abc');
});

test('a listed clan is not stalled until it makes an event', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  const row: LeadRow = {
    id: 1, slug: 'a', name: 'A', inGameName: 'A', createdAt: '2026-12-20T12:00:00Z', verified: false, members: 0, events: 0,
    ownerName: 'O', ownerDiscordId: '123456789012345678', ownerEmail: null, listingOnly: true,
  };
  assert.equal(isChaseable(row, now), false);
  assert.equal(nudgeReasonFor(row, now, false), null);
  assert.equal(reasonFor({ ...row, events: 1 }), 'unverified');
  assert.equal(nudgeReasonFor({ ...row, listingOnly: false }, now, false), 'unverified');
});

test('signing in from the form says why and comes straight back', () => {
  assert.deepEqual(parseLoginTarget('/clans/list'), { kind: 'list-clan' });
  assert.deepEqual(parseLoginTarget('/clans/listing'), { kind: 'other' });
  assert.equal(firstLoginDestination('/clans/list', false), '/clans/list');
});

test('the assistant guide names the form, the owner’s part and the in-game step, and ends on the handoff', () => {
  const lines = agentListingGuide((p) => `https://x.test${p}`);
  const text = lines.join('\n');
  assert.equal(lines[0], '## Listing your clan');
  for (const s of ['https://x.test/clans/list', 'Discord sign-in', 'exactly as it appears', 'recruiting blurb', 'Sync the roster']) assert.ok(text.includes(s), s);
  assert.ok(text.trimEnd().endsWith(`"${TELL_YOUR_OWNER}"`));
});
