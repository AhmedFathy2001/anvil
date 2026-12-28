// Piles, places, versions and what each weapon does to each monster (lib/loadout/groups, versions,
// lib/dps/targets): the rates come out near the wiki's own, and a weapon wins on damage alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, type Monster } from '../src/lib/dps/engine.ts';
import { stylesFor } from '../src/lib/dps/tables.ts';
import { buildLoadout, freezeBonus } from '../src/lib/loadout/engine.ts';
import { factsOf } from '../src/lib/loadout/fights.ts';
import { areaMost, damageToKill, isWild, spotFor, spotsOf } from '../src/lib/loadout/groups.ts';
import { profileFor } from '../src/lib/loadout/profiles/index.ts';
import { rolesFor, teamScaled } from '../src/lib/loadout/team.ts';
import { CHEAP, lossOf, partsPrice } from '../src/lib/loadout/risk.ts';
import { versionsOf } from '../src/lib/loadout/versions.ts';
import type { Loadout, PlayerInput } from '../src/lib/loadout/types.ts';
import { idx, maxPlayer, midPlayer } from './fixtures/loadoutBanks.ts';

const id = (n: string) => {
  const it = idx.items.find((i) => i.n === n);
  assert.ok(it, `no ${n} in the gear data`);
  return it!.id;
};
const name = (i: number | undefined) => idx.item(i ?? null)?.n ?? '';
const cannonParts = [[6, 'Cannon base', 1], [8, 'Cannon stand', 1], [10, 'Cannon barrels', 1], [12, 'Cannon furnace', 1], [2, 'Steel cannonball', 5000]] as const;
const withCannon = cannonParts.map(([i, n, q]) => ({ id: i, name: n, q }));

function build(key: string, extra: string[] = [], over: Partial<PlayerInput> = {}) {
  const p = maxPlayer(over);
  return buildLoadout({ profile: profileFor(key, idx)!, preset: 'experienced', player: { ...p, owned: [...p.owned, ...extra.map(id)] }, idx });
}

/** The best style's result of one weapon and a few worn pieces. */
function hit(weapon: string, monster: string | Monster, worn: Record<string, string> = {}, o: { spell?: string; onTask?: boolean } = {}) {
  const w = idx.item(id(weapon))!;
  const m = typeof monster === 'string' ? idx.monster(monster)! : monster;
  assert.ok(m, `no ${monster}`);
  const gear = { weapon: w.id, ...Object.fromEntries(Object.entries(worn).map(([s, n]) => [s, id(n)])) };
  const all = stylesFor(w.c).map((_, style) => calculate({ gear, style, spell: o.spell ?? null, stats: { attack: 99, strength: 99, ranged: 99, magic: 99, hitpoints: 99 }, prayer: [], boost: null, onTask: !!o.onTask } as Parameters<typeof calculate>[0], m, idx.item));
  return all.filter((r) => !!r && (!o.spell || r.kind === 'magic')).sort((a, b) => b!.dps - a!.dps)[0]!;
}

test('leafy monsters: leaf-bladed weapons, broad ammunition and Magic Dart, nothing else', () => {
  for (const w of ['Scythe of Vitur', "Osmumten's fang"]) assert.equal(hit(w, 'Kurask#Normal').maxHit, 0);
  assert.ok(hit('Leaf-bladed battleaxe', 'Kurask#Normal').dps > 0);
  assert.equal(hit('Rune crossbow', 'Turoth#Baby', { ammo: 'Runite bolts' }).maxHit, 0);
  assert.ok(hit('Rune crossbow', 'Turoth#Baby', { ammo: 'Broad bolts' }).maxHit > 0);
  assert.ok(hit("Slayer's staff", 'Turoth#Baby', {}, { spell: 'Magic Dart' }).maxHit > 0);
  assert.equal(name(build('m:Kurask', ['Leaf-bladed battleaxe']).worn.weapon), 'Leaf-bladed battleaxe');
});

test('vampyres: nothing ordinary hurts a vyre, silver hurts a juvinate, and the card says what is missing', () => {
  assert.equal(hit('Scythe of Vitur', 'Vyrewatch Sentinel').maxHit, 0);
  assert.equal(hit('Silverlight', 'Vyrewatch Sentinel').maxHit, 0);
  assert.ok(hit('Silverlight', 'Vampyre Juvinate').maxHit > 0);
  assert.ok(hit('Blisterwood flail', 'Vyrewatch Sentinel').dps > hit('Ivandis flail', 'Vyrewatch Sentinel').dps);
  // Efaritay's aid: half damage from the rest, on the second tier only.
  assert.ok(hit('Scythe of Vitur', 'Vampyre Juvinate', { ring: "Efaritay's aid" }).maxHit > 0);
  assert.equal(hit('Scythe of Vitur', 'Vyrewatch Sentinel', { ring: "Efaritay's aid" }).maxHit, 0);
  assert.equal(name(build('m:Vyrewatch Sentinel', ['Blisterwood flail']).worn.weapon), 'Blisterwood flail');
  assert.match(build('m:Vyrewatch Sentinel').requirementsUnmet[0].message, /vampyrebane/i);
});

test('the Mage Arena bosses: one god spell, from its staff, in its cape', () => {
  const l = build('m:Derwen', ['Guthix staff', 'Imbued Guthix cape']);
  assert.equal(name(l.worn.weapon), 'Guthix staff');
  assert.equal(name(l.worn.cape), 'Imbued Guthix cape');
  assert.match(build('m:Derwen').requirementsUnmet[0].message, /Claws of Guthix/);
});

test('a weapon made for the monster wins only where it deals more', () => {
  const demons = ['Twisted bow', 'Scorching bow', 'Emberlight', 'Scythe of Vitur'];
  // Doom is a demon, and the Twisted bow still beats the Scorching bow there.
  assert.equal(name(build('doom', demons).worn.weapon), 'Twisted bow');
  // Duke resists demonbane; Skotizo doesn't, and Emberlight is a main weapon there, not only a special.
  assert.equal(name(build('duke', demons).worn.weapon), 'Scythe of Vitur');
  assert.equal(name(build('m:Skotizo', demons).worn.weapon), 'Emberlight');
});

test('rat bone, golem, shade and kalphite weapons: their own kind only', () => {
  assert.equal(hit('Bone mace', 'Goblin').maxHit, 0);
  assert.ok(hit('Bone mace', 'Scurrius#Solo').maxHit > 10);
  const plainGolem = { ...idx.monster('Rock Golem (monster)')!, a: [] };
  assert.ok(hit('Granite hammer', 'Rock Golem (monster)').maxHit > hit('Granite hammer', plainGolem).maxHit);
  const kq = idx.monsters.find((m) => m.a?.includes('kalphite'))!;
  assert.ok(hit('Keris partisan of breaching', kq).accuracy > hit('Keris partisan', kq).accuracy);
  assert.ok(hit('Keris partisan', kq).dps > hit('Keris partisan', { ...kq, a: [] }).dps * 1.3);
});

test('the revenant weapons: half again as hard in the Wilderness alone', () => {
  const m = idx.monster('Callisto')!;
  const wild = { ...m, mods: { wilderness: true } };
  for (const w of ['Webweaver bow', "Craw's bow", 'Ursine chainmace', 'Accursed sceptre']) assert.ok(hit(w, wild).maxHit >= Math.floor(hit(w, m).maxHit * 1.5), w);
  assert.ok(isWild('Callisto') && isWild('Spindel') && !isWild('Cerberus'));
  const l = build('m:Callisto', ['Webweaver bow', 'Ursine chainmace']);
  assert.match(name(l.worn.weapon), /webweaver|ursine/i);
  assert.ok(l.notes!.some((n) => /^Wilderness/.test(n)));
});

test('the elemental amulet on elemental spells, the occult on powered staves and Ancients', () => {
  const m = 'Cerberus';
  const neck = (n: string) => ({ neck: n });
  const surge = (n: string) => hit('Twinflame staff', m, neck(n), { spell: 'Fire Surge' }).maxHit;
  assert.ok(surge('Elemental amulet') > surge('Occult necklace'));
  assert.ok(surge('Amulet of fire') === surge('Elemental amulet') && surge('Amulet of water') < surge('Elemental amulet'));
  const staff = (n: string) => hit('Trident of the Swamp', m, neck(n)).dps;
  assert.ok(staff('Occult necklace') > staff('Elemental amulet'));
  const ice = (n: string) => hit('Kodai wand', m, neck(n), { spell: 'Ice Barrage' }).dps;
  assert.ok(ice('Occult necklace') > ice('Elemental amulet'));
  // And the setup picks the neck by its spell.
  const owned = ['Twinflame staff', 'Elemental amulet', 'Occult necklace', 'Imbued Saradomin cape', 'Ancestral hat', 'Ancestral robe top', 'Ancestral robe bottom'].map(id);
  const l = buildLoadout({ profile: profileFor('m:Blue dragon', idx)!, preset: 'experienced', player: maxPlayer({ owned }), idx });
  assert.equal(name(l.worn.neck), 'Elemental amulet');
});

test('piles: a barrage or the Venator bow on abyssal demons and dust devils, near the wiki’s rates', () => {
  const xp = (key: string, extra: string[]) => {
    const l = build(key, extra, { onTask: true });
    // The version it picked: the first of its choices, when it has any.
    const m = idx.monster(profileFor(key, idx)!.variants?.[0]?.key ?? key.slice(2))!;
    return { l, rate: (3600 / l.expectedTime) * m.hp };
  };
  const magic = ['Kodai wand', 'Virtus mask', 'Virtus robe top', 'Virtus robe bottom', 'Slayer helmet (i)'];
  const abby = xp('m:Abyssal demon', magic);
  assert.equal(name(abby.l.worn.weapon), 'Kodai wand');
  assert.ok(abby.l.phases[0].pile! > 1);
  assert.equal(abby.l.spot?.key, 'Catacombs of Kourend');
  // Wiki: about 80k an hour bursting abyssal demons, 100k to 110k on dust devils. Ours is an estimate.
  assert.ok(abby.rate > 56_000 && abby.rate < 104_000, `${abby.rate}`);
  const dust = xp('m:Dust devil', magic);
  assert.ok(dust.rate > 80_000 && dust.rate < 140_000, `${dust.rate}`);
  // Single-way: one at a time.
  const tower = build('m:Abyssal demon', magic, { onTask: true, mode: { spot: 'Slayer Tower' } });
  assert.equal(tower.spot?.key, 'Slayer Tower');
  assert.ok(!tower.phases[0].pile);
});

test('an area hit reaches fewer big monsters, and overkill is lost', () => {
  assert.ok(areaMost(1) > areaMost(2) && areaMost(3) === 1);
  assert.ok(damageToKill(10, 60) > 10);
  assert.ok(Math.abs(damageToKill(2000, 50) / 2000 - 1) < 0.05);
});

test('the Wilderness is never picked by itself, and a cannon only where one can stand', () => {
  const spots = spotsOf('Abyssal demon');
  assert.ok(spots.some((s) => s.wild));
  assert.equal(spotFor(spots, undefined, false)?.wild, false);
  const fire = build('m:Mutated Bloodveld', [], { onTask: true, supplies: [...(maxPlayer().supplies ?? []), ...withCannon] });
  assert.equal(fire.cannon, true);
  const left = build('m:Mutated Bloodveld', [], { onTask: true, noCannon: true, supplies: [...(maxPlayer().supplies ?? []), ...withCannon] });
  assert.equal(left.cannon, false);
  assert.ok(!spotsOf('Kurask').some((s) => s.cannon));
});

test('versions: Awakened, quest and levels are separate fights', () => {
  const labels = (n: string) => versionsOf(idx, n).map((v) => v.label);
  assert.deepEqual(labels('Vardorvis').sort(), ['Awakened', 'Post-quest', 'Quest']);
  assert.ok(labels('Goblin').length > 1);
  const time = (key: string, variant?: string) => build(key, [], { mode: { variant } }).expectedTime;
  for (const [key, awake, quest] of [['duke', 'awakened', 'quest'], ['leviathan', 'awakened', 'quest'], ['whisperer', 'awakened', 'quest']]) assert.ok(time(key, awake) > time(key) && time(key) > time(key, quest), key);
  // The Slayer helmet does nothing to an Awakened boss.
  assert.doesNotMatch(name(build('duke', [], { onTask: true, mode: { variant: 'awakened' } }).worn.head), /slayer helmet/i);
});

test('Slayer equipment is worn whatever the damage, and thralls stay home where they do nothing', () => {
  const l = build('m:Basilisk Knight', ['Mirror shield'], { onTask: true });
  assert.equal(name(l.worn.shield), 'Mirror shield');
  assert.ok(factsOf('Vorkath').noThralls && factsOf('Kurask').noThralls && !factsOf('Cerberus').noThralls);
});

// ── Raids: the bag ───────────────────────────────────────────────────────────────────────────

const raid = (key: string, preset: 'learner' | 'experienced' | 'max', extra: string[] = [], over: Partial<PlayerInput> = {}) => {
  const p = maxPlayer(over);
  return buildLoadout({ profile: profileFor(key, idx)!, preset, player: { ...p, owned: [...p.owned, ...extra.map(id)] }, idx });
};
const kinds = (l: ReturnType<typeof raid>, re: RegExp) => l.inventory.filter((s) => s && re.test(s.name)).length;

test('raids: gear as the guides carry, brews and restores in the rest, no slots kept empty', () => {
  for (const key of ['toa', 'cox', 'tob'])
    for (const preset of ['learner', 'experienced', 'max'] as const) {
      const l = raid(key, preset);
      const gear = l.switches.length + l.specs.length;
      assert.ok(!l.inventory.some((s) => s?.kind === 'reserved'), `${key} ${preset}`);
      assert.ok(l.inventory.filter((s) => s == null).length <= 3, `${key} ${preset}: a full bag`);
      assert.ok(gear >= 6 && gear <= profileFor(key, idx)!.presets[preset].switchBudget, `${key} ${preset}: ${gear} gear slots`);
      assert.ok(kinds(l, /saradomin brew/i) >= 2 && kinds(l, /super restore|sanfew/i) >= 2, `${key} ${preset}`);
    }
  const count = (p: 'learner' | 'max') => raid('toa', p).inventory.filter((s) => s?.kind === 'supply').length;
  assert.ok(count('learner') > count('max'), 'a learner brings more supplies');
});

test('raids: a switch is packed only for the time it saves', () => {
  const l = raid('toa', 'experienced', ['Dragon dagger', 'Book of the Dead']);
  const armour = l.why.map((w) => /saves ([\d.]+)s/.exec(w.why)?.[1]).filter(Boolean).map(Number);
  assert.ok(armour.length > 3 && armour.every((s) => s >= 5), armour.join(', '));
  // The blowpipe shoots the swarms two and a half times as fast as the bow.
  assert.equal(l.phases.find((p) => p.key === 'swarms')?.stance?.weapon, 'Toxic blowpipe');
  assert.ok(l.specs.some((s) => s.name === 'Dragon dagger'), 'for the core');
  assert.ok(!/soulreaper/i.test(l.phases.find((p) => p.key === 'p2-core')?.stance?.weapon ?? ''));
  assert.ok(l.casts!.includes('Resurrect Greater Ghost') && kinds(l, /^book of the dead$/i) === 1 && kinds(l, /^rune pouch$/i) === 1);
  assert.equal(l.spellbook, 'arceuus');
  assert.ok(!raid('toa', 'experienced').casts!.some((c) => /ghost/i.test(c)), 'no book, no thrall');
});

test('the Wardens: accuracy sets the damage on the shield, and the core is a real part of the fight', () => {
  const l = raid('toa', 'max');
  const at = (k: string) => l.phases.find((p) => p.key === k)!;
  assert.ok(at('p2-core').seconds > 20 && at('p2-core').seconds < 90, `${at('p2-core').seconds}`);
  const bare = raid('toa', 'max', [], { owned: maxPlayer().owned.filter((i) => !/^(ancestral|occult|confliction|magus)/i.test(name(i))) });
  assert.ok(bare.phases.find((p) => p.key === 'p2-elidinis')!.dps < at('p2-elidinis').dps);
});

// ── Several bosses at once ───────────────────────────────────────────────────────────────────

test('the Dagannoth Kings: each with the style it is weak to', () => {
  const l = raid('dks', 'experienced');
  const style = (k: string) => l.phases.find((p) => p.key === k)?.stance?.type;
  assert.ok(['stab', 'slash', 'crush'].includes(style('supreme')!), style('supreme'));
  assert.equal(style('rex'), 'magic');
  assert.equal(style('prime'), 'ranged');
  assert.ok(l.killsPerTrip! >= 1 && l.inventory.length === 28);
  // One style owned: it does all three, with no broken rule.
  const only = raid('dks', 'experienced', [], { owned: ['Abyssal whip', 'Dragon defender', 'Barrows gloves'].map(id) });
  assert.deepEqual(only.requirementsUnmet, []);
  assert.equal(only.wornStyle, 'melee');
});

test('Barrows: a spade, all six brothers, and no switch that saves less than its slot', () => {
  const spade = { id: 952, name: 'Spade', q: 1 };
  const l = raid('barrows', 'max', [], { supplies: [...(maxPlayer().supplies ?? []), spade] });
  assert.equal(l.phases.length, 6);
  assert.ok(l.phases.every((p) => p.kit));
  assert.ok(l.inventory.some((s) => s?.name === 'Spade'));
  assert.ok(raid('barrows', 'max').notes!.some((n) => /spade/i.test(n)));
});

test('Nex: her mages and reavers are part of the kill, and a fast weapon comes along when it pays', () => {
  const crossbow = maxPlayer().owned.filter((i) => !/^twisted bow|^bow of faerdhinen/i.test(name(i)));
  const l = raid('nex', 'experienced', [], { owned: crossbow });
  assert.ok(['fumus', 'umbra', 'cruor', 'glacies', 'reavers'].every((k) => l.phases.find((p) => p.key === k)?.kit === 'ranged'));
  assert.notEqual(name(l.worn.weapon), 'Toxic blowpipe', 'the crossbow for Nex herself');
  assert.equal(l.phases.find((p) => p.key === 'fumus')?.stance?.weapon, 'Toxic blowpipe');
});

// ── Teams and roles ──────────────────────────────────────────────────────────────────────────

test('each raid scales with its team as the game does', () => {
  const m = (hp: number, lv: number[] = [100, 100], n = 'x') => ({ n, hp, lv, d: [0, 0, 0, 0, 0, 0, 0] }) as never;
  const hp = (x: Parameters<typeof teamScaled>, want: number) => assert.equal(teamScaled(...x).hp, want);
  hp([m(4000), 'tob', 5], 4000);
  hp([m(4000), 'tob', 4], 3500);
  hp([m(4000), 'tob', 2], 3000);
  hp([m(2000), 'tob', 1, 'entry'], 500);
  hp([m(1000), 'toa', 3], 2800);
  hp([m(1000), 'toa', 5], 4000);
  hp([m(300), 'cox', 1], 300);
  hp([m(300), 'cox', 5], 900);
  hp([m(800, [150, 250], 'Great Olm'), 'cox', 3], 1600);
  assert.equal(teamScaled(m(300, [200, 100]), 'cox', 5).lv[0], 208);
  hp([m(3400), 'none', 5], 3400);
});

test('Freezing: the magic attack needed, as the wiki tables have it', () => {
  // Nylocas Matomenos: none, Augury, void, void with Augury.
  assert.deepEqual([[1, false], [1.25, false], [1, true], [1.25, true]].map(([p, v]) => freezeBonus(140, 99, p as number, v as boolean)), [140, 103, 81, 54]);
  // Xarth's corpses: none, Augury, and the Ice ancient sceptre with each.
  assert.deepEqual([freezeBonus(75, 99, 1, false), freezeBonus(75, 99, 1.25, false), freezeBonus(75, 99, 1, false, true), freezeBonus(75, 99, 1.25, false, true)], [75, 50, 63, 40]);
});

test('Void in the Theatre: one body, a helm a style', () => {
  const p = midPlayer();
  const worn = ['Void melee helm', 'Void ranger helm', 'Void mage helm', 'Elite void top', 'Elite void robe', 'Void knight gloves'];
  const l = buildLoadout({ profile: profileFor('tob', idx)!, preset: 'learner', player: { ...p, owned: [...p.owned, ...worn.map(id)], mode: { team: 4 } }, idx });
  const has = l.inventory.map((s) => s?.name);
  assert.equal(idx.item(l.worn.body)?.n, 'Elite void top');
  for (const h of ['Void ranger helm', 'Void mage helm']) assert.ok(has.includes(h), h);
  for (const x of ["Ahrim's robetop", "Black d'hide body"]) assert.ok(!has.includes(x), x);
  assert.ok(l.notes?.some((n) => n.startsWith('Void all through')));
});

test('Barrows and Moon sets: worn whole where they win, left alone where they don’t', () => {
  const p = midPlayer();
  const best = (boss: string, add: string[]) => {
    const l = buildLoadout({ profile: profileFor(boss, idx)!, preset: 'experienced', player: { ...p, mode: { role: 'face' }, owned: [...p.owned, ...add.map(id)] }, idx });
    return Object.values(l.worn).map((i) => idx.item(i)?.n ?? '');
  };
  const verac = ["Verac's helm", "Verac's brassard", "Verac's plateskirt", "Verac's flail"];
  for (const v of verac) assert.ok(best('m:General Graardor', verac).includes(v), v);
  assert.ok(!best('m:General Graardor', verac.slice(1)).includes("Verac's flail"));
  assert.ok(!best('m:Cerberus', verac).includes("Verac's flail"));
  assert.ok(best('m:Cerberus', ['Blood Moon helm', 'Blood Moon chestplate', 'Blood Moon tassets', 'Dual macuahuitl']).includes('Dual macuahuitl'));
});

test('Maggot King: shot from afar, melee for the slams, a bow for the larvae', () => {
  const dh = ["Dharok's helm", "Dharok's platebody", "Dharok's platelegs", "Dharok's greataxe"];
  const cake = { id: 7510, name: 'Dwarven rock cake', q: 1 };
  const go = (preset: 'experienced' | 'max', add: string[]) => {
    const p = maxPlayer();
    return buildLoadout({ profile: profileFor('m:Maggot King#Far', idx)!, preset, player: { ...p, supplies: [...(p.supplies ?? []), cake], owned: [...p.owned, ...add.map(id)] }, idx });
  };
  const at = (l: Loadout, key: string) => l.phases.find((x) => x.key === key)!;
  const names = (l: Loadout) => l.inventory.map((s) => s?.name);
  const plain = go('max', ['Webweaver bow']);
  assert.notEqual(plain.wornStyle, 'melee');
  assert.equal(idx.item(id(at(plain, 'near').stance!.weapon))?.s, 'weapon');
  assert.equal(at(plain, 'near').stance!.type, 'crush');
  assert.ok(names(plain).includes('Webweaver bow'));
  // Fire spells burn it: the harmonised staff over the crossbow.
  assert.equal(at(go('max', ['Webweaver bow', 'Harmonised Nightmare staff']), 'far').stance!.weapon, 'Harmonised Nightmare staff');
  // Dharok's on low hitpoints for the slams: the max plan only, the whole set, and what gets you there.
  const low = go('max', ['Webweaver bow', ...dh]);
  assert.equal(at(low, 'near').stance!.weapon, "Dharok's greataxe");
  for (const n of [...dh, 'Dwarven rock cake']) assert.ok(names(low).includes(n), n);
  assert.ok(low.notes?.some((n) => n.startsWith('Dharok’s hits harder')));
  assert.ok(low.expectedTime < plain.expectedTime);
  const safe = go('experienced', ['Webweaver bow', ...dh]);
  assert.notEqual(at(safe, 'near').stance!.weapon, "Dharok's greataxe");
  assert.ok(!names(safe).includes('Dwarven rock cake'));
});

test('Theatre chinchompas: the ranger carries them, nobody else, and the nylocas weapon stays', () => {
  const go = (role: string, add: string[], preset: 'learner' | 'max' = 'max') => {
    const p = maxPlayer();
    const l = buildLoadout({ profile: profileFor('tob', idx)!, preset, player: { ...p, owned: [...p.owned, ...add.map(id)], mode: { team: 4, role } }, idx });
    return { has: l.inventory.some((s) => /chinchompa/i.test(s?.name ?? '')), nylo: l.phases.find((x) => x.key === 'nylo-ranged')?.stance?.weapon };
  };
  const chins = ['Black chinchompa', 'Red chinchompa'];
  assert.deepEqual(go('ranger', chins), { has: true, nylo: go('ranger', []).nylo });
  assert.equal(go('ranger', []).has, false);
  assert.equal(go('ranger', chins, 'learner').has, false);
  for (const r of ['melee', 'north-freeze', 'south-freeze']) assert.equal(go(r, chins).has, false, r);
});

test('Theatre roles: their own nylocas and spellbook, every style still carried for Vasilias', () => {
  const role = (r: string | undefined, team = 4) => {
    const p = maxPlayer();
    return buildLoadout({ profile: profileFor('tob', idx)!, preset: 'experienced', player: { ...p, owned: [...p.owned, id('Book of the Dead')], mode: { team, ...(r ? { role: r } : {}) } }, idx });
  };
  const melee = role('melee');
  assert.equal(melee.spellbook, 'arceuus');
  assert.ok(melee.phases.some((p) => p.key === 'nylo-melee') && !melee.phases.some((p) => p.key === 'nylo-magic'));
  assert.deepEqual(melee.requirementsUnmet, []);
  assert.ok(role('ranger').casts!.includes('Vengeance'));
  const names = (n: number) => rolesFor(profileFor('tob', idx)!, n).map((r) => r.label);
  assert.deepEqual(names(2), []);
  assert.deepEqual(names(3), ['Melee DPS', 'Range DPS', 'Freeze']);
  for (const n of [4, 5]) assert.deepEqual(names(n), ['Melee DPS', 'Range DPS', 'North freeze', 'South freeze']);
  const nylos = (r: string, n: number) => role(r, n).phases.filter((p) => p.key.startsWith('nylo-')).map((p) => p.key);
  for (const n of [4, 5]) assert.deepEqual([nylos('north-freeze', n), nylos('south-freeze', n)], [['nylo-melee'], ['nylo-magic']]);
  assert.deepEqual(nylos('freeze', 3), ['nylo-magic']);
  for (const [r, n] of [['freeze', 3], ['north-freeze', 4], ['south-freeze', 5]] as const) assert.ok(role(r, n).casts!.includes('Ice Barrage'), r);
  const mage = role('south-freeze');
  assert.equal(mage.spellbook, 'ancient');
  assert.ok(mage.casts!.includes('Ice Barrage'));
  const magicPieces = (l: Loadout) => l.switches.filter((s) => s.kit === 'magic' && s.slot !== 'weapon').length;
  assert.ok(magicPieces(mage) > magicPieces(role('ranger')), 'a freezer packs magic armour');
  // Augury lands the freeze with less magic attack: fewer pieces than without it.
  const noAugury = buildLoadout({ profile: profileFor('tob', idx)!, preset: 'experienced', player: { ...maxPlayer(), prayers: ['piety', 'rigour'], mode: { team: 4, role: 'south-freeze' } }, idx });
  assert.ok(magicPieces(noAugury) >= magicPieces(mage));
  // Two players have no roles: the pick is left aside.
  assert.equal(role('freeze', 2).phases.length, role(undefined, 2).phases.length);
});

test('a bigger team has less to do each, and no slot goes to waste', () => {
  for (const key of ['tob', 'cox', 'toa']) {
    const solo = raid(key, 'experienced', [], { mode: { team: key === 'tob' ? 3 : 1 } });
    const five = raid(key, 'experienced', [], { mode: { team: 5 } });
    assert.ok(five.expectedTime < solo.expectedTime, key);
    assert.ok(five.inventory.every((s) => s), `${key}: a full bag`);
  }
});

// ── The Wilderness ───────────────────────────────────────────────────────────────────────────

test('what a Wilderness death costs: prices, repairs, what is lost for good, parts', () => {
  assert.equal(lossOf('Rune platelegs', 38_000), 38_000);
  assert.equal(lossOf('Fire cape', null), 150_000);
  assert.equal(lossOf('Infernal cape', null), Infinity);
  assert.equal(lossOf('Infernal cape (l)', null), 500_000);
  assert.equal(lossOf('Barrows gloves', null), 0);
  const priced = (n: string) => ({ 'crystal armour seed': 10, 'ursine chainmace (u)': 7, 'ring of suffering': 3 })[n.toLowerCase()] ?? null;
  assert.equal(partsPrice('Crystal body', priced), 30);
  assert.equal(partsPrice('Ursine chainmace', priced), 7);
  assert.equal(partsPrice('Ring of suffering (i)', priced), 3);
  assert.equal(partsPrice('Mythical cape', priced), null);
});

test('low risk in the Wilderness: only what a death leaves you is worth much; off, or elsewhere, the best is worn', () => {
  const cheap = ["Black d'hide body", "Black d'hide chaps", 'Rune platelegs', 'Rune platebody', 'Barrows gloves', 'Dragon boots', 'Fire cape', 'Helm of Neitiznot'].map(id);
  const price = (i: number) => (cheap.includes(i) ? 50_000 : 20_000_000);
  const go = (monster: string, over: Partial<PlayerInput> = {}) => {
    const p = maxPlayer();
    return buildLoadout({ profile: profileFor(`m:${monster}`, idx)!, preset: 'experienced', player: { ...p, owned: [...p.owned, ...cheap], priceOf: price, ...over }, idx });
  };
  const dear = (l: Loadout) => [...new Set([...Object.values(l.worn), ...l.inventory.map((s) => s?.id)])].filter((i) => i != null && idx.item(i) && lossOf(name(i), price(i)) > CHEAP).length;
  const low = go("Calvar'ion");
  assert.equal(low.lowRisk, true);
  assert.ok(dear(low) <= 4, `${dear(low)} valuable pieces`);
  assert.ok(low.notes!.some((n) => /a death leaves you/.test(n)));
  const any = go("Calvar'ion", { anyRisk: true });
  assert.equal(any.lowRisk, false);
  assert.ok(dear(any) > 4 && any.expectedTime <= low.expectedTime);
  assert.equal(go('Vorkath').lowRisk, null);
  assert.ok(isWild('Revenant dragon'));
});

test('blighted supplies: first in the Wilderness, never anywhere else', () => {
  const supplies = [...(maxPlayer().supplies ?? []), { id: 24589, name: 'Blighted manta ray', q: 100 }, { id: 24598, name: 'Blighted super restore(4)', q: 20 }];
  const bag = (monster: string) => buildLoadout({ profile: profileFor(`m:${monster}`, idx)!, preset: 'experienced', player: maxPlayer({ supplies }), idx }).inventory.map((s) => s?.name ?? '');
  assert.ok(bag("Calvar'ion").includes('Blighted manta ray') && !bag("Calvar'ion").includes('Anglerfish'));
  assert.ok(!bag('General Graardor').some((n) => /^blighted/i.test(n)));
});

// ── The Fractured Archive ────────────────────────────────────────────────────────────────────

const tfa = (over: Partial<PlayerInput> = {}, add: string[] = [], preset: 'experienced' | 'max' = 'max') => {
  const p = maxPlayer();
  return buildLoadout({ profile: profileFor('tfa', idx)!, preset, player: { ...p, owned: [...p.owned, ...add.map(id)], ...over }, idx });
};
const carried = (l: Loadout) => l.inventory.map((s) => s?.name ?? '');

test('Fractured Archive: every route is built from bosses the gear data has, with nothing missing', () => {
  const p = profileFor('tfa', idx)!;
  assert.equal(p.variants!.length, 8);
  for (const v of p.variants!)
    for (const team of [1, 2, 3, 8]) {
      const l = tfa({ mode: { variant: v.key, team } });
      assert.deepEqual(l.requirementsUnmet, [], `${v.label} in ${team}`);
      assert.ok(Number.isFinite(l.expectedTime), v.label);
      const names = l.phases.map((x) => x.name).join();
      for (const boss of v.label.split(', ')) assert.ok(names.includes(boss), `${boss} in ${v.label}`);
    }
});

test('Fractured Archive: one and two players meet the same hitpoints, each one more adds 43.63%', () => {
  const m = idx.monster('Ezekiel')!;
  assert.equal(teamScaled(m, 'tfa', 1).hp, 3000);
  assert.equal(teamScaled(m, 'tfa', 2).hp, 3000);
  assert.equal(teamScaled(m, 'tfa', 3).hp, 4309);
  assert.equal(teamScaled(m, 'tfa', 8).hp, Math.round(3000 * (1 + 6 * 0.4363)));
});

test('Fractured Archive: alone it is Ezekiel, Dreadnoth and Xarth unless another route is picked', () => {
  const names = (mode: PlayerInput['mode']) => tfa({ mode }).phases.map((x) => x.name).join();
  assert.match(names({ team: 1 }), /Ezekiel.*Dreadnoth.*Xarth/);
  assert.match(names({ team: 1, variant: 'bmd' }), /Bork.*Moia.*Dagon/);
  assert.match(names({}), /Ezekiel.*Moia.*Dagon/);
});

test('Fractured Archive: its roles follow the route', () => {
  const p = profileFor('tfa', idx)!;
  const roles = (route: string, n = 3) => rolesFor(p, n, route).map((r) => r.key);
  assert.deepEqual(roles('emd'), ['damage', 'caster']);
  assert.deepEqual(roles('bmx'), ['damage', 'freezer']);
  assert.deepEqual(roles('edd'), ['damage', 'caster', 'freezer']);
  assert.deepEqual(roles('emd', 1), []);
  const staves = ["Tumeken's shadow", 'Harmonised Nightmare staff', 'Kodai wand', 'Book of the Dead'];
  const caster = tfa({ mode: { variant: 'emd', team: 3, role: 'caster' } }, staves);
  assert.equal(caster.spellbook, 'standard');
  assert.deepEqual(caster.casts, ['Fire Surge', 'Earth Surge', 'Water Surge', 'Wind Surge']);
  assert.ok(carried(caster).includes('Harmonised Nightmare staff') && !carried(caster).includes("Tumeken's shadow"), 'a Shadow can’t cast the elements');
  assert.ok(!carried(caster).includes('Book of the Dead'));
  const freezer = tfa({ mode: { variant: 'bdx', team: 5, role: 'freezer' } }, staves);
  assert.equal(freezer.spellbook, 'ancient');
  assert.ok(freezer.casts!.includes('Ice Barrage') && freezer.phases.some((x) => /barrage/.test(x.name)));
  const damage = tfa({ mode: { variant: 'emd', team: 3, role: 'damage' } }, staves);
  assert.ok(damage.spellbook === 'arceuus' && carried(damage).includes('Book of the Dead') && !damage.phases.some((x) => /channels/.test(x.name)));
  const low = tfa({ mode: { variant: 'emd', team: 3, role: 'caster' }, levels: { ...maxPlayer().levels, magic: 80 } }, staves);
  assert.deepEqual(low.casts, ['Fire Wave', 'Earth Wave', 'Water Wave', 'Wind Wave']);
});

test('Fractured Archive: its own crush weapon and crossbows beat the Scythe and the blowpipe', () => {
  const l = tfa({ mode: { variant: 'emd', team: 3 } }, ['Obligator', 'Ascension crossbows', 'Diamond ascension bolts (e)']);
  const at = (k: string) => l.phases.find((x) => x.key === k)!.stance!.weapon;
  assert.equal(at('ezekiel'), 'Obligator');
  assert.equal(at('ocellus-p3'), 'Obligator');
  assert.equal(at('ocellus-p1'), 'Ascension crossbows');
  assert.ok(l.expectedTime < tfa({ mode: { variant: 'emd', team: 3 } }).expectedTime);
});
