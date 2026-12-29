// Which admin pages a grant reaches.
//
// This table used to be ninety lines of nested conditionals inside middleware, decided from the role
// baked into the session cookie — untestable, and wrong the moment one deployment served more than
// one clan. Pulling it into a pure function is what makes it checkable at all.
//
// Run: npm run test:adminaccess

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { redirectFor, adminLanding } from '../src/lib/adminAccess.ts';

const admin = { role: 'admin', canEditTiles: true, editorScope: 'all' };
const owner = { role: 'owner', canEditTiles: true, editorScope: 'all' };
const moderator = { role: 'moderator', canEditTiles: false, editorScope: 'all' };
const treasurer = { role: 'treasurer', canEditTiles: false, editorScope: 'all' };
const modWhoAuthors = { role: 'moderator', canEditTiles: true, editorScope: 'all' };
// The shape a board grant actually produces (lib/eventEditors writes role 'editor'). This fixture
// once said 'member', a shape no grant writes — so it passed while every real board editor was
// turned away, because their row never carried canEditTiles. tests/cohost.test.ts drives the grant.
const boardEditor = { role: 'editor', canEditTiles: true, editorScope: 'assigned' };
const plainMember = { role: 'member', canEditTiles: false, editorScope: 'all' };

/** Allowed reads better than `null` at a glance. */
const allowed = null;

test('no grant in this clan means no admin area in this clan', () => {
  // The case the whole change exists for: an admin of somewhere else arrives with no grant here.
  assert.equal(redirectFor('/admin/dashboard', null), '/');
  assert.equal(redirectFor('/admin/events', null), '/');
});

test('a plain member is not staff, however plain', () => {
  assert.equal(redirectFor('/admin/dashboard', plainMember), '/');
});

test('admins and owners reach everything', () => {
  for (const who of [admin, owner]) {
    assert.equal(redirectFor('/admin/dashboard', who), allowed);
    assert.equal(redirectFor('/admin/events/new', who), allowed);
    assert.equal(redirectFor('/admin/integrations', who), allowed);
    assert.equal(redirectFor('/admin/events/12/teams', who), allowed);
  }
});

test('moderators get the moderator surfaces and are turned away from the rest', () => {
  assert.equal(redirectFor('/admin/dashboard', moderator), allowed);
  assert.equal(redirectFor('/admin/clan', moderator), allowed);
  assert.equal(redirectFor('/admin/verifications', moderator), allowed);
  // Checking flagged proofs is moderation — the cross-board queue, since event pages are not theirs.
  assert.equal(redirectFor('/admin/proofs', moderator), allowed);
  assert.equal(redirectFor('/admin/integrations', moderator), '/admin/dashboard');
  // Running events is administration, not moderation.
  assert.equal(redirectFor('/admin/events', moderator), '/admin/dashboard');
  assert.equal(redirectFor('/admin/events/new', moderator), '/admin/dashboard');
});

test('a treasurer is the same tier as a moderator', () => {
  assert.equal(redirectFor('/admin/fees', treasurer), allowed);
  assert.equal(redirectFor('/admin/dashboard', treasurer), allowed);
  assert.equal(redirectFor('/admin/people', treasurer), allowed);
  assert.equal(redirectFor('/admin/schedule', treasurer), allowed);
  assert.equal(redirectFor('/admin/integrations', treasurer), '/admin/dashboard');
  // …but money is the treasurer's: the same tier without it does not reach the ledger.
  assert.equal(redirectFor('/admin/fees', moderator), '/admin/dashboard');
  assert.equal(redirectFor('/admin/coffer', moderator), '/admin/dashboard');
});

test('a board-only treasurer is confined to their boards, not the moderator tier', () => {
  const boardTreasurer = { ...treasurer, treasurerScope: 'assigned' };
  assert.equal(redirectFor('/admin/events', boardTreasurer), allowed);
  assert.equal(redirectFor('/admin/events/3/payouts', boardTreasurer), allowed);
  assert.equal(redirectFor('/admin/dashboard', boardTreasurer), '/admin/events');
  assert.equal(redirectFor('/admin/people', boardTreasurer), '/admin/events');
  assert.equal(redirectFor('/admin/clan/audit', boardTreasurer), '/admin/events');
  assert.equal(adminLanding(boardTreasurer), '/admin/events');
});

test('authoring is a capability, so a moderator can build boards without being promoted', () => {
  assert.equal(redirectFor('/admin/events/12/tiles', modWhoAuthors), allowed);
  assert.equal(redirectFor('/admin/tile-library', modWhoAuthors), allowed);
  // Opening a board to author on is not permission to run it.
  assert.equal(redirectFor('/admin/events/12/teams', modWhoAuthors), '/admin/events/12/tiles');
  assert.equal(redirectFor('/admin/events/12', modWhoAuthors), '/admin/events/12/tiles');
  // And they keep their moderator surfaces.
  assert.equal(redirectFor('/admin/clan', modWhoAuthors), allowed);
});

test('a board editor sees their boards and nothing else', () => {
  assert.equal(redirectFor('/admin/events', boardEditor), allowed);
  assert.equal(redirectFor('/admin/events/12/tiles', boardEditor), allowed);
  assert.equal(redirectFor('/admin/tile-library', boardEditor), allowed);

  // None of the moderator surfaces.
  assert.equal(redirectFor('/admin/dashboard', boardEditor), '/admin/events');
  assert.equal(redirectFor('/admin/clan', boardEditor), '/admin/events');
  assert.equal(redirectFor('/admin/verifications', boardEditor), '/admin/events');
  // Nor creating events, which is administration.
  assert.equal(redirectFor('/admin/events/new', boardEditor), '/admin/events');
  // Inside a board: the Tiles tab only.
  assert.equal(redirectFor('/admin/events/12/teams', boardEditor), '/admin/events/12/tiles');
});

test('the tiles tab and everything under it counts as authoring', () => {
  assert.equal(redirectFor('/admin/events/12/tiles', boardEditor), allowed);
  assert.equal(redirectFor('/admin/events/12/tiles/5', boardEditor), allowed);
});

test('everyone lands somewhere they are allowed to be', () => {
  assert.equal(adminLanding(admin), '/admin/dashboard');
  assert.equal(adminLanding(moderator), '/admin/dashboard');
  assert.equal(adminLanding(boardEditor), '/admin/events');
  // A landing page that redirects is a loop, so each one has to pass its own gate.
  for (const who of [admin, moderator, treasurer, boardEditor, modWhoAuthors]) {
    assert.equal(redirectFor(adminLanding(who), who), allowed, `${who.role} lands somewhere it may be`);
  }
});

// ── Guide writers ──────────────────────────────────────────────────────────────────────────
const guideWriter = { role: 'member', canEditTiles: false, editorScope: 'all', canEditGuides: true };
const boardAndGuides = { role: 'editor', canEditTiles: true, editorScope: 'assigned', canEditGuides: true };

test('a member who writes guides reaches the guides and nothing else', () => {
  assert.equal(redirectFor('/admin/guides', guideWriter), allowed);
  assert.equal(redirectFor('/admin/guides/12', guideWriter), allowed);
  assert.equal(redirectFor('/admin/dashboard', guideWriter), '/admin/guides');
  assert.equal(redirectFor('/admin/people', guideWriter), '/admin/guides');
  assert.equal(redirectFor('/admin/events', guideWriter), '/admin/guides');
  assert.equal(adminLanding(guideWriter), '/admin/guides');
  // Without the flag the same member has no admin area at all.
  assert.equal(redirectFor('/admin/guides', plainMember), '/');
});

test('guides sit beside board authoring rather than replacing it', () => {
  assert.equal(redirectFor('/admin/guides', boardAndGuides), allowed);
  assert.equal(redirectFor('/admin/events/4/tiles', boardAndGuides), allowed);
  assert.equal(adminLanding(boardAndGuides), '/admin/events');
  // Every staff tier may read the guides page; writing is checked by the page itself.
  assert.equal(redirectFor('/admin/guides', moderator), allowed);
});

// ── Both board jobs, and competitions ──────────────────────────────────────────────────────
test('someone given a board to edit AND its money reaches both, and nothing more', () => {
  const both = { ...boardEditor, boardMoney: true };
  assert.equal(redirectFor('/admin/events/12/tiles', both), allowed);
  assert.equal(redirectFor('/admin/events/12/signups', both), allowed);
  assert.equal(redirectFor('/admin/events/12/payouts', both), allowed);
  assert.equal(redirectFor('/admin/events/12/settings', both), '/admin/events/12/tiles');
  assert.equal(redirectFor('/admin/coffer', both), '/admin/events');
  // Editing alone still buys no money tab.
  assert.equal(redirectFor('/admin/events/12/payouts', boardEditor), '/admin/events/12/tiles');
});

test('a moderator who is a board treasurer reaches that money, not the clan ledger', () => {
  const mod = { ...moderator, boardMoney: true };
  assert.equal(redirectFor('/admin/events/12/payouts', mod), allowed);
  assert.equal(redirectFor('/admin/events/12/settings', mod), '/admin/dashboard');
  assert.equal(redirectFor('/admin/fees', mod), '/admin/dashboard');
  assert.equal(redirectFor('/admin/events/12/payouts', moderator), '/admin/dashboard');
});

test('whoever may schedule a competition may run it', () => {
  for (const who of [moderator, treasurer, modWhoAuthors, admin]) {
    assert.equal(redirectFor('/admin/events/weekly/4', who), allowed, who.role);
    assert.equal(redirectFor('/admin/events/weekly/4/settings', who), allowed, who.role);
  }
  // Board-scoped staff hold no competition job, and every route behind it refuses them.
  assert.equal(redirectFor('/admin/events/weekly/4', { ...boardEditor, boardMoney: true }), '/admin/events');
  assert.equal(redirectFor('/admin/events/weekly/4', { ...treasurer, treasurerScope: 'assigned' }), '/admin/events');
  assert.equal(redirectFor('/admin/events/weekly/4', plainMember), '/');
});

// ── Making events ──────────────────────────────────────────────────────────────────────────
test('"Can create events" opens New event on any tier, and what they made opens on its tiles', () => {
  for (const base of [plainMember, moderator, treasurer]) {
    const maker = { ...base, canEditTiles: true, canCreateEvents: true };
    assert.equal(redirectFor('/admin/events/new', maker), allowed, base.role);
    assert.equal(redirectFor('/admin/events/12', maker), '/admin/events/12/tiles', base.role);
    assert.equal(redirectFor('/admin/events/12/settings', maker), '/admin/events/12/tiles', base.role);
    assert.notEqual(redirectFor('/admin/events/new', { ...base, canEditTiles: true }), allowed, base.role);
  }
});
