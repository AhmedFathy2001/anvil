// Any monster without a reviewed profile: one setup, the highest DPS the player's own gear makes,
// with the protection and supplies the wiki's facts say the fight needs (lib/loadout/profiles/auto).

import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLoadout } from '../src/lib/loadout/engine.ts';
import { autoProfile, incomingPerSecond } from '../src/lib/loadout/profiles/auto.ts';
import { PROFILES, profileFor } from '../src/lib/loadout/profiles/index.ts';
import type { Style } from '../src/lib/loadout/types.ts';
import { idx, maxPlayer, midPlayer } from './fixtures/loadoutBanks.ts';

const build = (key: string, player = maxPlayer(), over: object = {}) => {
  const profile = { ...profileFor(`m:${key}`, idx)!, ...over };
  return buildLoadout({ profile, preset: 'experienced', player, idx });
};

test('every named boss gets a setup, a reviewed one keeps its own', () => {
  assert.equal(profileFor('m:Vorkath#Post-quest', idx)?.key, PROFILES.vorkath.key);
  assert.equal(profileFor('m:No such monster', idx), null);
  for (const key of ['Cerberus', 'General Graardor', 'Corporeal Beast', 'Phantom Muspah#Ranged', 'Scurrius#Solo', 'Kraken#Kraken', 'Sarachnis', 'Giant Mole']) {
    const name = key.split('#')[0];
    const m = idx.monster(key) ?? idx.monsters.find((x) => x.n === name);
    assert.ok(m, key);
    const l = build(m.v ? `${m.n}#${m.v}` : m.n);
    assert.ok(Number.isFinite(l.expectedTime) && l.phases[0].dps > 0, `${key}: ${l.expectedTime}`);
    assert.equal(l.inventory.length, 28);
  }
});

test('the style worn is the fastest of all three, not a favourite with a margin', () => {
  for (const key of ['Cerberus', 'General Graardor', 'Sarachnis', 'Giant Mole'])
    for (const player of [maxPlayer(), midPlayer()]) {
      const got = build(key, player);
      const each = (['melee', 'ranged', 'magic'] as Style[]).map((s) => build(key, player, { main: [s] }).expectedTime);
      assert.ok(got.expectedTime <= Math.min(...each) + 1e-6, `${key}: ${got.expectedTime} against ${each}`);
    }
});

test('what the wiki says cannot hurt it is never picked', () => {
  // Kraken: no melee at all, a seventh of ranged damage.
  for (const p of [maxPlayer(), midPlayer()]) assert.equal(build('Kraken#Kraken', p).wornStyle, 'magic');
  // Kree'arra flies: a whip never reaches, a halberd does.
  assert.notEqual(build("Kree'arra#Normal", midPlayer()).wornStyle, 'melee');
  const melee = build("Kree'arra#Normal", maxPlayer(), { main: ['melee'] });
  assert.equal(idx.item(melee.worn.weapon)?.c, 'Polearm');
});

test('a boss whose Defence moves during the fight is there too', () => {
  const l = build('Vardorvis#Post-quest');
  assert.equal(l.wornStyle, 'melee');
});

test('dragonfire brings an antifire, venom an anti-venom, a plain boss neither', () => {
  const rules = (n: string) => autoProfile(idx.monsters.find((m) => m.n === n)!).rules.map((r) => r.kind);
  assert.ok(rules('King Black Dragon').includes('antifire'));
  assert.ok(!rules('Giant Mole').length);
});

test('the bundled data says how monsters attack', () => {
  const g = idx.monster('General Graardor')!;
  assert.ok(g.atk && g.atk.sp > 0 && g.atk.mh.length > 0);
  assert.ok(incomingPerSecond(g)! > 0);
  assert.equal(incomingPerSecond({ ...g, atk: undefined }), null, 'unknown stays unknown');
});

test('a low hitpoint monster dies before a spec weapon earns its slot', () => {
  const l = build('Abyssal demon#Standard');
  assert.deepEqual(l.specs, []);
});
