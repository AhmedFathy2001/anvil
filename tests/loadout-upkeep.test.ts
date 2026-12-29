import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLoadout } from '../src/lib/loadout/engine.ts';
import { profileFor } from '../src/lib/loadout/profiles/index.ts';
import type { OwnedSupply, PlayerInput } from '../src/lib/loadout/types.ts';
import { energyLoss, runeStacks } from '../src/lib/loadout/upkeep.ts';
import { idOf, idx, maxPlayer } from './fixtures/loadoutBanks.ts';

const GEAR = ['Book of the dead', 'Saradomin godsword', 'Ancient godsword', 'Voidwaker', 'Blood ancient sceptre', "Guthan's helm", "Guthan's platebody", "Guthan's chainskirt", "Guthan's warspear", 'Spectral spirit shield', 'Bronze crossbow', 'Slayer helmet (i)'];
const THINGS: OwnedSupply[] = [
  { id: 27281, name: 'Divine rune pouch', q: 1 },
  { id: 8015, name: 'Bones to peaches', q: 50 },
  { id: 9419, name: 'Mith grapple', q: 5 },
  { id: 26374, name: 'Ecumenical key', q: 5 },
  { id: 12625, name: 'Stamina potion(4)', q: 50 },
  { id: 2347, name: 'Hammer', q: 1 },
  { id: 8013, name: 'Teleport to house', q: 50 },
  { id: 30843, name: 'Aether rune', q: 5000 },
];
const without = (re: RegExp, over: Partial<PlayerInput> = {}): PlayerInput => {
  const p = maxPlayer(over);
  return { ...p, owned: [...p.owned, ...GEAR.filter((g) => !re.test(g)).map(idOf)], supplies: [...p.supplies!, ...THINGS.filter((s) => !re.test(s.name))] };
};
const all = (over: Partial<PlayerInput> = {}) => without(/^$/, over);
const pack = (name: string, player = all()) => {
  const m = idx.monsters.find((x) => x.n === name)!;
  const l = buildLoadout({ profile: profileFor(`m:${m.v ? `${m.n}#${m.v}` : m.n}`, idx)!, preset: 'experienced', player, idx });
  return { l, n: (re: RegExp) => l.inventory.filter((s) => s && re.test(s.name)).length };
};

test('God Wars: blood spells on the bodyguards replace the food, with what gets you in', () => {
  const g = pack("Kree'arra");
  assert.equal(g.l.spellbook, 'ancient');
  assert.ok(g.l.casts!.includes('Blood Barrage'));
  assert.equal(g.n(/ancient sceptre/i), 1);
  assert.ok(g.n(/anglerfish/i) <= 6, `food ${g.n(/anglerfish/i)}`);
  assert.ok(pack('General Graardor').n(/^hammer|ecumenical key|teleport/i) === 3);
  assert.ok(!g.l.specs.some((s) => /maul|hammer/i.test(s.name)), 'it flies: no maul reaches');
  const k = pack("Kree'arra");
  assert.ok(k.n(/mith grapple/i) === 1 && k.n(/bronze crossbow/i) === 1);
  assert.equal(pack("Kree'arra", without(/mith grapple/i)).n(/mith grapple/i), 0, 'only what is owned');
});

test('without a blood staff something else heals, or the food comes back', () => {
  const g = pack('General Graardor', without(/sceptre|bones to peaches|guthan|godsword/i, { constraints: { bannedNames: ['^kodai wand'] } }));
  assert.ok(!g.l.casts!.some((c) => /blood/i.test(c)));
  assert.ok(g.n(/anglerfish/i) > 6);
});

test('thralls where they help, never where they do nothing or harm', () => {
  for (const n of ['Cerberus', 'Vardorvis', 'Duke Sucellus', 'Araxxor']) assert.ok(pack(n).l.casts!.some((c) => /ghost/i.test(c)), n);
  for (const n of ['Vorkath', 'Giant Mole', 'Doom of Mokhaiotl']) {
    const p = pack(n);
    assert.ok(!p.l.casts!.some((c) => /ghost/i.test(c)), n);
    assert.equal(p.n(/book of the dead/i), 0, n);
  }
  // Doom sprays acid on every hit from delve 3: Death Charge still pays.
  assert.ok(pack('Doom of Mokhaiotl').l.casts!.includes('Death Charge'));
});

test('running fights bring staminas; Vile Vigour stands in when there are none', () => {
  assert.ok(pack('Commander Zilyana').n(/stamina/i) >= 2);
  const dry = pack('Commander Zilyana', without(/stamina/i));
  assert.equal(dry.n(/stamina/i), 0);
  assert.ok(dry.l.casts!.includes('Vile Vigour'));
  assert.equal(dry.l.spellbook, 'arceuus');
  assert.equal(pack('Vardorvis').n(/stamina/i), 0, 'no running, none packed');
});

test("Yama's Forfeit Breath contract is packed for the run energy it drains", () => {
  const run = (variant: string) => buildLoadout({ profile: profileFor('yama')!, preset: 'experienced', player: all({ mode: { variant } }), idx });
  const contract = run('forfeit breath');
  const plain = run('normal');
  const energy = (l: typeof plain) => l.casts!.includes('Vile Vigour') || l.inventory.some((s) => /stamina/i.test(s?.name ?? ''));
  assert.ok(energy(contract));
  assert.ok(!energy(plain));
});

test('the Olm: a stamina, or Vile Vigour from the pouch', () => {
  const cox = (player: PlayerInput) => buildLoadout({ profile: profileFor('cox')!, preset: 'experienced', player, idx });
  assert.ok(cox(all()).inventory.some((s) => /stamina/i.test(s?.name ?? '')));
  const dry = cox(without(/stamina/i));
  assert.equal(dry.spellbook, 'arceuus');
  assert.ok(dry.casts!.includes('Vile Vigour'));
  assert.ok(dry.runePouch!.length <= 4, 'the rest of the runes are carried beside the pouch');
});

test('on a task the Slayer helm is worn, off it never', () => {
  const head = (onTask: boolean) => idx.item(pack('Cerberus', all({ onTask })).l.worn.head)!.n;
  assert.match(head(true), /slayer helmet/i);
  assert.doesNotMatch(head(false), /slayer helmet/i);
});

test('the bag always fits, whatever is owned', () => {
  for (const m of idx.monsters.filter((x) => !x.hid && x.hp >= 200).slice(0, 80)) {
    const p = profileFor(`m:${m.v ? `${m.n}#${m.v}` : m.n}`, idx);
    if (!p) continue;
    const l = buildLoadout({ profile: p, preset: 'experienced', player: all(), idx });
    assert.equal(l.inventory.length, 28, m.n);
    assert.ok(!l.requirementsUnmet.some((u) => u.code === 'budget'), m.n);
    const ids = l.inventory.filter((s) => s && s.kind !== 'supply' && s.id != null).map((s) => s!.id);
    assert.equal(new Set(ids).size, ids.length, `${m.n}: a switch packed twice`);
  }
});

test('combination runes stand in for two; stamina slows the loss', () => {
  assert.deepEqual(runeStacks({ fire: 10, blood: 5, cosmic: 1, soul: 1 }, ['aether']).map((r) => r.rune).sort(), ['aether', 'blood', 'fire']);
  assert.ok(energyLoss(0.6, 70) > energyLoss(0.6, 70, 0.7));
  assert.ok(energyLoss(0.6, 99) < energyLoss(0.6, 50));
});

const yama = (variant: string, player = all()) => {
  const extra = ['Obligator', 'Scorching bow', 'Accursed sceptre', 'Eye of Ayak', 'Sunfire fanatic helm', 'Sunfire fanatic cuirass', 'Sunfire fanatic chausses', 'Ring of the gods (i)', 'Echo boots', "Rada's blessing 4"].map(idOf);
  const l = buildLoadout({ profile: profileFor('yama')!, preset: 'experienced', player: { ...player, owned: [...player.owned, ...extra], supplies: [...player.supplies!, { id: 1, name: `Contract of ${variant}`, q: 1 }, { id: 2, name: 'Locator orb', q: 1 }, { id: 3, name: 'Guthix rest(4)', q: 9 }], mode: { variant } }, idx });
  return { l, names: l.inventory.map((s) => s?.name ?? ''), worn: Object.values(l.worn).map((id) => idx.item(id)!.n) };
};

test('Yama: every contract is a setup that fits, with the contract packed', () => {
  const vs = profileFor('yama')!.variants!;
  assert.equal(vs.length, 9);
  for (const v of vs) {
    const { l, names } = yama(v.key);
    assert.deepEqual(l.requirementsUnmet, [], v.label);
    assert.equal(l.inventory.length, 28);
    assert.ok(Number.isFinite(l.expectedTime), v.label);
    if (!/acquisition|normal/.test(v.key)) assert.ok(names.includes(`Contract of ${v.key}`), v.label);
  }
});

test('Glyphic Attenuation: crush on Yama, magic for the Judge and the flares, prayer bonus 50', () => {
  const { l, worn } = yama('glyphic attenuation');
  assert.equal(idx.item(l.worn.weapon)!.n, 'Obligator');
  for (const k of ['main', 'p3']) assert.equal(l.phases.find((p) => p.key === k)!.stance?.type, 'crush');
  for (const k of ['judge', 'flares']) assert.equal(l.phases.find((p) => p.key === k)!.stance?.type, 'magic');
  assert.ok(Object.values(l.worn).reduce((n, id) => n + (idx.item(id)?.b[8] ?? 0), 0) >= 50, worn.join());
});

test('Sensory Clouding: fought from range, with the Scorching bow, its arrows and a Lightbearer', () => {
  const { l, names, worn } = yama('sensory clouding');
  assert.notEqual(l.wornStyle, 'melee');
  assert.ok(names.includes('Scorching bow') && worn.includes('Dragon arrow') && worn.includes('Lightbearer'));
});

test('Familiar has no food or potions; Bloodied Blows packs what holds your hitpoints down', () => {
  assert.ok(!yama('familiar acquisition').names.some((n) => /anglerfish|restore|brew|karambwan/i.test(n)));
  const b = yama('bloodied blows').names;
  assert.ok(b.includes('Locator orb') && b.filter((n) => /guthix rest/i.test(n)).length === 7);
});

test('demonbane only from a staff that autocasts it, with the runes for Mark of Darkness', () => {
  const p = without(/^$/, { constraints: { bannedNames: ['^purging staff', '^kodai', "^slayer's staff"] } });
  const { l } = yama('divine severance', { ...p, owned: [...p.owned, idOf('Eldritch nightmare staff')] });
  assert.ok(!l.spells.some((s) => /demonbane/i.test(s)));
  assert.ok(yama('divine severance').l.casts!.includes('Mark of Darkness'));
});

test('God Wars: the bodyguards die while the boss is away, and only what runs over costs time', () => {
  const l = pack('General Graardor').l;
  assert.ok(l.notes!.some((n) => /bodyguards take your gear about \d+ seconds and the boss is back after 90: no switch/.test(n)), l.notes!.join(' / '));
  assert.ok(pack("Kree'arra").l.notes!.some((n) => n.includes('Blood Barrage on Flight Kilisa and Flockleader Geerin')));
  // Demons leave ashes, not bones.
  assert.equal(pack("K'ril Tsutsaroth").n(/bones to peaches/i), 0);
  // Weak gear: they are still alive when the boss is back, and the kill costs more for it.
  const weak = { attack: 60, strength: 60, defence: 60, ranged: 40, magic: 40, prayer: 43, hitpoints: 60 };
  const slow = buildLoadout({ profile: profileFor('m:General Graardor', idx)!, preset: 'experienced', player: { levels: weak, owned: ['Rune scimitar'].map(idOf), supplies: THINGS }, idx });
  assert.ok(slow.notes!.some((n) => /may still be up when it returns/.test(n)), slow.notes!.join(' / '));
});

test('Commander Zilyana is kited: melee only for those who own nothing else', () => {
  assert.notEqual(pack('Commander Zilyana').l.wornStyle, 'melee');
  const run = (names: string[]) => buildLoadout({ profile: profileFor('m:Commander Zilyana', idx)!, preset: 'experienced', player: { ...maxPlayer(), owned: names.map(idOf) }, idx }).wornStyle;
  assert.equal(run(['Abyssal whip', 'Magic shortbow', 'Rune arrow']), 'ranged');
  assert.equal(run(['Abyssal whip']), 'melee');
});
