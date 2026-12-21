import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  aliveMin,
  cropGrid,
  heroModes,
  leadTeam,
  pickShowcase,
  publicCreditName,
  showcaseEligible,
  showcaseStatus,
  type ShowcaseCandidate,
} from '../src/lib/landingShowcaseRules.ts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const day = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const cand = (over: Partial<ShowcaseCandidate> = {}): ShowcaseCandidate => ({
  eventId: 1,
  name: 'Winter bingo',
  clanSlug: 'iron',
  clanKind: 'clan',
  clanName: 'Iron',
  clanLogoUrl: null,
  mode: 'classic',
  format: 'bingo',
  startDate: iso(NOW - 10 * day),
  endDate: iso(NOW + 4 * day),
  forceEndedAt: null,
  visibility: 'clan',
  practice: false,
  hasInviteToken: false,
  tilesRevealed: true,
  standingsHidden: false,
  raceHidden: false,
  solo: false,
  tiles: 25,
  completions: 10,
  teams: 3,
  ...over,
});

test('a board a stranger could not open, or that hides something right now, is never shown', () => {
  assert.equal(showcaseEligible(cand(), NOW), true);
  assert.equal(showcaseEligible(cand({ visibility: 'public' }), NOW), true);
  for (const bad of [
    { visibility: 'invited' },
    { visibility: 'members' },
    { practice: true },
    { hasInviteToken: true },
    { clanKind: 'goals' },
    { clanKind: 'friends' },
    { tilesRevealed: false },
    { standingsHidden: true },
    { raceHidden: true },
    // Solo teams are named after their player, who may not be on Anvil.
    { solo: true },
  ] as Partial<ShowcaseCandidate>[]) {
    assert.equal(showcaseEligible(cand(bad), NOW), false, JSON.stringify(bad));
  }
});

test('a board must have started and look played', () => {
  assert.equal(showcaseEligible(cand({ startDate: null }), NOW), false);
  assert.equal(showcaseEligible(cand({ startDate: iso(NOW + day) }), NOW), false);
  assert.equal(showcaseEligible(cand({ teams: 0 }), NOW), false);
  assert.equal(aliveMin(25), 5);
  assert.equal(aliveMin(6), 3);
  assert.equal(showcaseEligible(cand({ completions: 4 }), NOW), false);
  assert.equal(showcaseEligible(cand({ completions: 5 }), NOW), true);
  // The database's space form reads the same as ISO.
  assert.equal(showcaseEligible(cand({ startDate: '2026-12-01 10:00:00' }), NOW), true);
});

test('running boards beat finished ones; then the most recently finished; one per format', () => {
  const picked = pickShowcase(
    [
      cand({ eventId: 1, endDate: iso(NOW - 2 * day), completions: 25 }),
      cand({ eventId: 2, endDate: iso(NOW + day), completions: 6 }),
      cand({ eventId: 3, endDate: iso(NOW - day), mode: 'leagues' }),
      cand({ eventId: 4, endDate: iso(NOW - 5 * day), mode: 'leagues' }),
      cand({ eventId: 5, mode: 'battleship', practice: true }),
    ],
    NOW,
  );
  assert.equal(picked.get('classic')?.eventId, 2);
  assert.equal(picked.get('leagues')?.eventId, 3);
  assert.equal(picked.has('battleship'), false);
});

test('between two finished the same day, the busier board wins, then the newer one', () => {
  const end = iso(NOW - day);
  assert.equal(pickShowcase([cand({ eventId: 1, endDate: end, completions: 6 }), cand({ eventId: 2, endDate: end, completions: 20 })], NOW).get('classic')?.eventId, 2);
  assert.equal(pickShowcase([cand({ eventId: 1, endDate: end }), cand({ eventId: 2, endDate: end })], NOW).get('classic')?.eventId, 2);
  // A force-end counts as the end.
  assert.equal(
    pickShowcase([cand({ eventId: 1, endDate: iso(NOW - 3 * day) }), cand({ eventId: 2, endDate: iso(NOW + 9 * day), forceEndedAt: iso(NOW - 5 * day) })], NOW).get('classic')?.eventId,
    1,
  );
});

test('the hero only takes formats it draws whole, in its own order', () => {
  const m = new Map([['race', 1], ['leagues', 1], ['classic', 1], ['battleship', 1]] as const);
  assert.deepEqual(heroModes(m), ['classic', 'leagues']);
  assert.deepEqual(heroModes(new Map()), []);
});

test('a name leaves only for a character on Anvil whose owner is not banned', () => {
  assert.equal(publicCreditName({ rsn: 'Zezima', claimed: true, erased: false, banned: false }), 'Zezima');
  assert.equal(publicCreditName({ rsn: 'Zezima', claimed: false, erased: false, banned: false }), null);
  assert.equal(publicCreditName({ rsn: 'Zezima', claimed: true, erased: true, banned: false }), null);
  assert.equal(publicCreditName({ rsn: 'Zezima', claimed: true, erased: false, banned: true }), null);
  assert.equal(publicCreditName({ rsn: null, claimed: true, erased: false, banned: false }), null);
});

test('cropping a grid keeps its top-left corner, re-laid on the smaller grid', () => {
  const tiles = Array.from({ length: 49 }, (_, i) => ({ id: i + 1, position: i }));
  const c = cropGrid(tiles, 7, 4, 3);
  assert.equal(c.length, 12);
  assert.deepEqual(c.map((t) => t.id), [1, 2, 3, 4, 8, 9, 10, 11, 15, 16, 17, 18]);
  assert.deepEqual(c.map((t) => t.position), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('the lead team is the one with the most done, the lower id on a tie', () => {
  assert.equal(leadTeam([{ teamId: 3 }, { teamId: 2 }, { teamId: 3 }]), 3);
  assert.equal(leadTeam([{ teamId: 3 }, { teamId: 2 }]), 2);
  assert.equal(leadTeam([]), null);
});

test('the status line says running, or how long ago it finished', () => {
  assert.equal(showcaseStatus(cand(), NOW), 'Running now');
  assert.equal(showcaseStatus(cand({ endDate: iso(NOW - 2 * day - 1000) }), NOW), 'Finished 2 days ago');
  assert.equal(showcaseStatus(cand({ endDate: iso(NOW - day - 1000) }), NOW), 'Finished yesterday');
  assert.equal(showcaseStatus(cand({ endDate: iso(NOW - 21 * day) }), NOW), 'Finished 3 weeks ago');
});
