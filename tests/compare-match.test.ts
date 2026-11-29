import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { PlayerComparison } from '../src/lib/compare';
import type { PlayerCard } from '../src/lib/playerCardShape';
import { duelBadges, matchResult, overtakeTargets, roundHighlights } from '../src/lib/compareMatch';

const card = (rsn: string, extra: Partial<PlayerCard> = {}) =>
  ({ rsn, times: [], clogPages: [], bosses: [], ...extra }) as unknown as PlayerCard;
const pb = (name: string, best: string) => ({ name, base: name, mode: '', icon: 'nex', best, variants: [] });

const cmp: PlayerComparison = {
  headline: [],
  skills: [{ key: 'slayer', levelA: 99, levelB: 99, xpA: 13_000_000, xpB: 13_200_000, leader: 'b' }],
  bosses: [
    { key: 'nex', label: 'Nex', kcA: 35, kcB: 37, leader: 'b' },
    { key: 'vardorvis', label: 'Vardorvis', kcA: 410, kcB: 88, leader: 'a' },
    { key: 'zulrah', label: 'Zulrah', kcA: 10, kcB: 900, leader: 'b' },
  ],
  logPages: [{ name: 'Nex', total: 5, a: 2, b: 3, iconItemId: null, leader: 'b' }],
  skillsAhead: { a: 0, b: 1, tied: 0 },
};

test('rounds go to whoever leads more of them; the score is rounds won', () => {
  const a = card('Taurak', { times: [pb('Nex', '2:10'), pb('Vardorvis', '1:02')] as never });
  const b = card('Yakatak', { times: [pb('Nex', '2:05'), pb('Vardorvis', '1:19')] as never });
  const m = matchResult(cmp, a, b);
  assert.deepEqual(m.rounds.map((r) => [r.key, r.a, r.b, r.winner]), [
    ['skills', 0, 1, 'b'], ['bosses', 1, 2, 'b'], ['log', 0, 1, 'b'], ['times', 1, 1, 'tie'],
  ]);
  assert.deepEqual([m.a, m.b, m.winner], [0, 3, 'b']);
});

test('within reach: small gaps only, with the race to start', () => {
  const a = card('Taurak');
  const b = card('Yakatak');
  const owned = { a: new Set([1, 2]), b: new Set([1, 2, 3]) };
  const items = () => [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }, { id: 3, name: 'Nihil horn' }];
  const t = overtakeTargets(cmp, a, b, owned, items, (k) => k);
  const texts = t.map((x) => `${x.side}: ${x.text}`);
  assert.ok(texts.includes('a: 3 kc to pass Yakatak at Nex'));
  assert.ok(texts.includes('a: 1 slot to tie Yakatak on Nex'));
  assert.ok(!texts.some((x) => x.includes('Zulrah')), 'a 890 kc gap is not within reach');
  assert.deepEqual(t.find((x) => x.round === 'log')?.challenge, { kind: 'drop', item: { id: 3, name: 'Nihil horn' } });
  assert.deepEqual(t.find((x) => x.round === 'bosses')?.challenge, { kind: 'kc', stat: 'nex' });
});

test('spooned and bone dry read the unlock kill counts', () => {
  const a = card('Taurak', { bosses: [{ key: 'cox', label: 'CoX', kc: 92, clogPage: 'Chambers of Xeric' }] as never });
  const b = card('Yakatak');
  const m = matchResult({ ...cmp, skills: [], bosses: [], logPages: [], skillsAhead: { a: 0, b: 0, tied: 0 } }, a, b);
  const badges = duelBadges(m, a, b, {
    a: [{ itemId: 9, name: 'Dex', page: 'Chambers of Xeric', kc: 5 }],
    b: [
      { itemId: 9, name: 'Dex', page: 'Chambers of Xeric', kc: 40 },
      { itemId: 20997, name: 'Twisted bow', page: 'Chambers of Xeric', kc: 30 },
    ],
  });
  assert.deepEqual(badges.map((x) => [x.side, x.key, x.why]), [
    ['a', 'spooned', 'Dex at 5 kc (Yakatak: 40)'],
    ['a', 'dry', '92 kc, no Twisted bow (Yakatak: 30)'],
  ]);
});

test('knockouts: each side\'s most decisive win per round, shutouts weighted up', () => {
  const a = card('Taurak', { times: [pb('Nex', '2:10'), pb('Vardorvis', '1:02')] as never });
  const b = card('Yakatak', { times: [pb('Nex', '2:05'), pb('Vardorvis', '1:19')] as never });
  const h = roundHighlights(cmp, a, b, (k) => k);
  const get = (round: string, side: string) => h.find((x) => x.round === round && x.side === side);
  assert.equal(get('bosses', 'a')?.score, '410 to 88');
  assert.equal(get('bosses', 'b')?.label, 'Zulrah');
  assert.equal(get('bosses', 'b')?.margin, '890 kills clear');
  assert.equal(get('skills', 'b')?.margin, '200k xp clear');
  assert.equal(get('skills', 'a'), undefined);
  assert.equal(get('log', 'b')?.margin, '1 slot clear');
  assert.equal(get('times', 'a')?.margin, '17s faster');
  assert.equal(get('times', 'a')?.key, 'nex');
});
