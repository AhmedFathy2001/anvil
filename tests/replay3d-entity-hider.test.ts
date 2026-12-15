import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  EH_CLAN,
  EH_DYING,
  EH_FRIEND,
  EH_FRIENDS_CHAT,
  EH_IGNORED,
  EH_NO_NAME,
  EH_PARTY,
  EH_PET,
  entityHiddenByTick,
  entityHiderConfig,
  shotHidden,
  shouldDraw,
  type EntityHiderConfig,
  type HiderActor,
} from '../src/lib/replay3d/entityHider.ts';
import { decodeTape } from '../src/lib/reelTape.ts';
import { sanitizeLive, scrubPrivate } from '../src/lib/replay3d/privacy.ts';

const cfg = (m: Record<string, string> = {}): EntityHiderConfig => entityHiderConfig(new Map(Object.entries({ entityhider: 'on', ...m })))!;
const player = (key: string, facts = 0, interacting: string | null = null): HiderActor => ({ key, npcId: -1, interacting, facts });
const npc = (id: number, facts = 0, interacting: string | null = null): HiderActor => ({ key: 'n1', npcId: id, interacting, facts });
const both = (c: EntityHiderConfig, a: HiderActor) => [shouldDraw(c, a, false), shouldDraw(c, a, true)];

test('off or never recorded: no config at all', () => {
  assert.equal(entityHiderConfig(new Map()), null);
  assert.equal(entityHiderConfig(new Map([['entityhider.hidePlayers', 'true']])), null);
});

test("RuneLite's defaults: other players hidden, model and 2D; everything else drawn", () => {
  const c = cfg();
  assert.deepEqual(both(c, player('p1')), [false, false]);
  assert.deepEqual(both(c, player('me')), [true, true]);
  assert.deepEqual(both(c, npc(3135)), [true, true]);
  assert.deepEqual(both(c, player('p1', EH_FRIEND)), [true, true]);
});

test('others and others 2D apart', () => {
  const c = cfg({ 'entityhider.hidePlayers': 'false', 'entityhider.hidePlayers2D': 'true' });
  assert.deepEqual(both(c, player('p1')), [true, false]);
});

test('friends, friends chat, clan, ignored and party in the plugin order', () => {
  const c = cfg({ 'entityhider.hidePlayers': 'false', 'entityhider.hidePlayers2D': 'false', 'entityhider.hideFriends': 'true', 'entityhider.hideIgnores': 'true' });
  assert.deepEqual(both(c, player('p1', EH_FRIEND)), [false, false]);
  assert.deepEqual(both(c, player('p1', EH_IGNORED)), [false, false]);
  assert.deepEqual(both(c, player('p1', EH_CLAN)), [true, true]);
  // A party member who is also a friend goes by the party switch (checked first).
  assert.deepEqual(both(c, player('p1', EH_PARTY | EH_FRIEND)), [true, true]);
  const fc = cfg({ 'entityhider.hidePlayers': 'false', 'entityhider.hideClanMates': 'true', 'entityhider.hideClanChatMembers': 'true' });
  assert.equal(shouldDraw(fc, player('p1', EH_FRIENDS_CHAT), false), false);
  assert.equal(shouldDraw(fc, player('p1', EH_CLAN), false), false);
  // A player with no name is always drawn.
  assert.deepEqual(both(cfg(), player('p1', EH_NO_NAME)), [true, true]);
});

test('the local player and its 2D apart', () => {
  const c = cfg({ 'entityhider.hideLocalPlayer': 'true' });
  assert.deepEqual(both(c, player('me')), [false, true]);
  assert.deepEqual(both(cfg({ 'entityhider.hideLocalPlayer2D': 'true' }), player('me')), [true, false]);
});

test('attackers: players hidden outright, NPCs follow the NPC switches when either is on', () => {
  const c = cfg({ 'entityhider.hidePlayers': 'false', 'entityhider.hidePlayers2D': 'false', 'entityhider.hideAttackers': 'true' });
  assert.deepEqual(both(c, player('p1', EH_FRIEND, 'me')), [false, false]);
  assert.deepEqual(both(c, npc(3135, 0, 'me')), [false, false]);
  assert.deepEqual(both(c, npc(3135, 0, 'p2')), [true, true]);
  // Hide NPCs 2D on: an attacker keeps its model, loses its 2D.
  assert.deepEqual(both(cfg({ 'entityhider.hideAttackers': 'true', 'entityhider.hideNPCs2D': 'true' }), npc(3135, 0, 'me')), [true, false]);
  assert.deepEqual(both(cfg({ 'entityhider.hideAttackers': 'false', 'entityhider.hideNPCs': 'true' }), npc(3135, 0, 'me')), [true, true]);
});

test('NPCs, pets, thralls, random events and dying NPCs', () => {
  assert.deepEqual(both(cfg({ 'entityhider.hideNPCs': 'true' }), npc(3135)), [false, true]);
  assert.deepEqual(both(cfg({ 'entityhider.hideNPCs2D': 'true' }), npc(3135)), [true, false]);
  assert.deepEqual(both(cfg({ 'entityhider.hidePets': 'true' }), npc(3135, EH_PET)), [false, false]);
  // A pet goes by the pet switch alone, whatever the NPC switches.
  assert.deepEqual(both(cfg({ 'entityhider.hideNPCs': 'true' }), npc(3135, EH_PET)), [true, true]);
  assert.deepEqual(both(cfg({ 'entityhider.hideThralls': 'true' }), npc(10878)), [false, false]);
  assert.deepEqual(both(cfg({ 'entityhider.hideThralls': 'true' }), npc(15709)), [false, false]);
  assert.deepEqual(both(cfg({ 'entityhider.hideNPCs': 'true' }), npc(10878)), [true, true]);
  assert.deepEqual(both(cfg({ 'entityhider.hideRandomEvents': 'true' }), npc(5510)), [false, false]);
  // Dying comes before attacking.
  assert.deepEqual(both(cfg({ 'entityhider.hideDeadNpcs': 'true' }), npc(3135, EH_DYING, 'me')), [false, false]);
  assert.deepEqual(both(cfg(), npc(3135, EH_DYING)), [true, true]);
});

test('projectiles, and the Nylocas death graphics with dead NPCs', () => {
  const h = { model: new Set<string>(), ui: new Set<string>(), projectiles: true, deathGfx: true };
  assert.equal(shotHidden(h, { id: 1 }), true);
  assert.equal(shotHidden(h, { id: 1562, still: true }), true);
  assert.equal(shotHidden(h, { id: 99, still: true }), false);
  assert.equal(shotHidden({ ...h, projectiles: false, deathGfx: false }, { id: 1562, still: true }), false);
  assert.equal(shotHidden(null, { id: 1 }), false);
});

/** A recorded tape: Entity Hider on (others hidden by default, NPCs' 2D, attackers, projectiles), a friend, a pet, then switched off. */
const tape = () => decodeTape(2, JSON.parse(readFileSync(new URL('./fixtures/entity-hider-tape.json', import.meta.url), 'utf8')))!;

test('a tape with hidden others: hidden tick by tick from its settings and facts', () => {
  const frames = tape().frames;
  assert.deepEqual((frames[0][5] as Record<string, unknown>).eh, { p12: 1, n9: 32 }, 'eh survives decoding');
  const h = entityHiddenByTick(frames)!;
  assert.ok(h);
  // Others hidden (p13), the friend drawn (p12), the attacking player hidden (p14); the attacking NPC (n7) keeps its
  // model (Hide NPCs 2D on: attackers follow it) and loses its 2D, the thrall (n8) and pet (n9) go by their own switches.
  assert.deepEqual([...h[0]!.model].sort(), ['p13', 'p14']);
  assert.deepEqual([...h[0]!.ui].sort(), ['n7', 'p13', 'p14']);
  assert.equal(h[0]!.projectiles, true);
  // p13 left out of tick 1 (a crowd's gap): still hidden while actors.ts bridges it.
  assert.ok(h[1]!.model.has('p13'));
  // Switched off: nothing hidden.
  assert.equal(h[2], null);
});

test('old tapes without the plugin: nothing hidden, nothing worked out', () => {
  const frames = tape().frames.map((f) => [...f.slice(0, 5), null, ...f.slice(6)]);
  assert.equal(entityHiddenByTick(frames), null);
});

test('live viewers get eh, and the recording scrub keeps it', () => {
  const live = tape().frames;
  sanitizeLive(live, new Set(), false);
  assert.deepEqual((live[0][5] as Record<string, unknown>).eh, { p12: 1, n9: 32 });
  const rec = tape().frames;
  scrubPrivate(rec, false);
  assert.deepEqual((rec[0][5] as Record<string, unknown>).eh, { p12: 1, n9: 32 });
  assert.ok(entityHiddenByTick(live)![0]!.model.has('p13'));
});
