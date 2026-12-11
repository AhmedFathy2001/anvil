import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FiredVolley } from '../src/lib/gameModes/battleship.ts';
import { bonusPlace, hitPost, ordinal, sunkPosts, teamLines, type ShotWords } from '../src/lib/gameModes/battleshipMessages.ts';

const NAMES: Record<number, string> = { 1: 'Iron Wolves', 2: 'Crimson Fleet', 3: 'Ash Vipers', 4: 'Tidecallers' };
const LABELS: Record<number, string> = { 134: 'Tanzanite fang', 140: 'Armadyl hilt', 147: 'Thermy 100' };

function words(over: Partial<ShotWords> = {}): ShotWords {
  return {
    n: 7,
    teamName: (id) => NAMES[id] ?? 'A team',
    tileLabel: (id) => LABELS[id] ?? 'a tile',
    tileOfCell: (cell) => 100 + cell,
    finisher: () => 'Kaz',
    targeting: 'team',
    callsAtOnce: 3,
    openCalls: () => 2,
    bonus: { 1: 9, 2: 5, 3: 11, 4: 3 },
    teamIds: [1, 2, 3, 4],
    repairs: true,
    teamDone: () => false,
    afloat: () => 3,
    curtain: false,
    ...over,
  };
}

// E5 = row 4, col 4 = cell 32.
const hitE5: FiredVolley = {
  shooterTeamId: 1,
  tileId: 134,
  cell: 32,
  via: 'shot',
  calledId: 7,
  results: [{ targetTeamId: 2, result: 'hit' }, { targetTeamId: 3, result: 'miss' }, { targetTeamId: 4, result: 'miss' }],
  hits: [{ targetTeamId: 2, cell: 32, result: 'hit', shipLen: 2 }],
};

test('ordinal and place by hit points', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  assert.equal(bonusPlace(1, { 1: 9, 2: 5, 3: 11 }, [1, 2, 3]), 2);
  assert.equal(bonusPlace(2, { 1: 5, 2: 5 }, [1, 2]), 1);
});

test('hit post reads like the design', () => {
  const p = hitPost(hitE5, words());
  assert.ok(p);
  assert.equal(p.title, 'Hit on E5, Crimson Fleet is burning');
  assert.match(p.description, /^Kaz got \*\*Tanzanite fang\*\* on the called square E5\./);
  assert.match(p.description, /Crimson Fleet: \*\*hit\*\*\. Ash Vipers: splash\. Tidecallers: splash\./);
  assert.match(p.description, /Iron Wolves now 9 points from hits and sinks, 2nd of 4\./);
  assert.doesNotMatch(p.description, / · /);
});

test('no hit post for a clean miss or a sinking volley (the sink post covers it)', () => {
  assert.equal(hitPost({ ...hitE5, results: [{ targetTeamId: 2, result: 'miss' }], hits: [] }, words()), null);
  const sinking: FiredVolley = { ...hitE5, results: [{ targetTeamId: 2, result: 'sunk' }], hits: [{ targetTeamId: 2, cell: 32, result: 'sunk', shipLen: 3 }] };
  assert.equal(hitPost(sinking, words()), null);
  const posts = sunkPosts(sinking, words({ finisher: () => 'Mossy Pete' }));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].title, "Sunk! Crimson Fleet's Frigate goes down");
  assert.match(posts[0].description, /^Mossy Pete \(Iron Wolves\) got \*\*Tanzanite fang\*\* on E5, the last plank of the Frigate\./);
  assert.match(posts[0].description, /Crimson Fleet have 3 ships left afloat\./);
});

test('in-game lines: shooter result, calls left, and the target told about a repair', () => {
  const lines = teamLines(hitE5, words({ tileLabel: (id) => (id === 132 ? 'Thermy 100' : LABELS[id] ?? 'a tile') }));
  assert.deepEqual(lines, [
    { teamId: 1, text: 'Your shot on E5 hit Crimson Fleet! Splash on Ash Vipers and Tidecallers.' },
    { teamId: 1, text: 'E5 was a called square. 1 call left: pick it on the site.' },
    { teamId: 2, text: 'Repair open: complete Tanzanite fang to patch your Sloop at E5.' },
  ]);
});

test('in-game lines: a sink names the shooter unless the standings are hidden; no repair line when repairs are off', () => {
  const sinking: FiredVolley = { ...hitE5, calledId: null, results: [{ targetTeamId: 2, result: 'sunk' }], hits: [{ targetTeamId: 2, cell: 32, result: 'sunk', shipLen: 3 }] };
  assert.deepEqual(teamLines(sinking, words()).map((l) => l.text), ['Your shot on E5 sank a ship of Crimson Fleet!', 'Your Frigate was sunk by Iron Wolves at E5.']);
  assert.equal(teamLines(sinking, words({ curtain: true }))[1].text, 'Your Frigate was sunk at E5.');
  assert.equal(teamLines(hitE5, words({ repairs: false })).filter((l) => l.teamId === 2).length, 0);
  assert.equal(teamLines(hitE5, words({ teamDone: () => true })).filter((l) => l.teamId === 2).length, 0);
});
