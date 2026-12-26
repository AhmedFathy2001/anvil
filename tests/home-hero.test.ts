// What the signed-in home leads with, and that nothing it does not lead with goes missing.
// Run: npx tsx --test tests/home-hero.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftWords, ordinal, pickHero, restOf, timeLeft } from '../src/lib/homeHero';
import type { ApexHomeView, ClanCard, LiveItem, OpenSignup } from '../src/lib/apexHome';
import type { Arena } from '../src/lib/apexHomeSignals';
import type { PlayerStanding } from '../src/lib/clanLeaderboard';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const live = (id: number, over: Partial<LiveItem> = {}): LiveItem => ({ kind: 'event', id, name: `Event ${id}`, endDate: null, icon: null, playing: false, ...over });
const clan = (id: number, over: Partial<ClanCard> = {}) => ({ id, slug: `c${id}`, name: `Clan ${id}`, clanKind: 'clan', staff: false, seat: 'member', live: [], next: null, ...over }) as unknown as ClanCard;
const signup = (eventId: number, deadline: string | null, startDate: string | null = null) => ({ eventId, name: `Sign ${eventId}`, deadline, startDate, clanSlug: 'c1', clanName: 'Clan 1' }) as OpenSignup;
const view = (over: Partial<ApexHomeView>): ApexHomeView => ({ discover: [], clans: [], openSignups: [], characters: [], ...over });
const arena = { competitionId: 5 } as Arena;
const standing = { rank: 3 } as PlayerStanding;
const nothing = { arena: null, standing: null };

test('a race they are in leads, and leaves the list of what is on', () => {
  const v = view({ clans: [clan(1, { live: [live(5), live(5, { kind: 'weekly' }), live(6)] })] });
  const hero = pickHero(v, { arena, standing });
  assert.equal(hero?.kind, 'arena');
  // The event that happens to share the competition's id stays.
  assert.deepEqual(restOf(v, hero).live.map((x) => `${x.live.kind}${x.live.id}`), ['event5', 'event6']);
});

test('then an event they play in, a sign-up, any event, their week, a clan to plan for', () => {
  const clans = [clan(1, { live: [live(1, { endDate: day(1) }), live(2, { playing: true, endDate: day(9) }), live(3, { playing: true, endDate: day(4) })] })];
  const openSignups = [signup(10, null, day(6)), signup(11, day(2), day(8))];
  const a = pickHero(view({ clans, openSignups }), { arena: null, standing });
  assert.ok(a?.kind === 'event' && a.live.id === 3, 'the one ending first');
  const idle = [clan(1, { live: [live(1)] }), clan(2, { staff: true })];
  const b = pickHero(view({ clans: idle, openSignups }), { arena: null, standing });
  assert.ok(b?.kind === 'signup' && b.signup.eventId === 11, 'the one shutting first');
  assert.equal(pickHero(view({ clans: idle }), { arena: null, standing })?.kind, 'event');
  const c = pickHero(view({ clans: [idle[1]] }), { arena: null, standing });
  assert.ok(c?.kind === 'standing' && c.plan?.id === 2);
  assert.equal(pickHero(view({ clans: [idle[1]] }), nothing)?.kind, 'plan');
  assert.equal(pickHero(view({ clans: [clan(1)] }), nothing), null);
});

test('nothing is lost: the hero and the lists hold everything once', () => {
  const v = view({ clans: [clan(1, { live: [live(1), live(2, { playing: true }), live(3, { kind: 'weekly' })] }), clan(2, { staff: true }), clan(3, { staff: true })], openSignups: [signup(10, day(1)), signup(11, day(2))] });
  for (const s of [nothing, { arena: { competitionId: 3 } as Arena, standing }]) {
    const hero = pickHero(v, s);
    const rest = restOf(v, hero);
    assert.equal(rest.live.length + rest.signups.length + rest.idle.length + 1, 7);
  }
  const quiet = view({ clans: [clan(2, { staff: true }), clan(3, { staff: true })] });
  assert.deepEqual(restOf(quiet, pickHero(quiet, { arena: null, standing })).idle.map((c) => c.id), [3]);
});

test('time left and places read as words', () => {
  const now = Date.parse('2026-12-26T00:00:00Z');
  assert.equal(leftWords('2026-12-28T05:00:00Z', now), '2 days left');
  assert.equal(leftWords('2026-12-27 00:00:00', now), '1 day left');
  assert.equal(leftWords('2026-12-26T03:59:00Z', now), '3 hours left');
  assert.equal(leftWords('2026-12-26T00:00:20Z', now), '1 minute left');
  assert.equal(leftWords('2026-12-25T00:00:00Z', now), '');
  assert.equal(timeLeft(null, now), null);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 112].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '112th']);
});
