// Attack Timer Metronome's redraw (overlays/hubx/attackTimer): its settings, the plugin's attack speeds, its
// state machine against a real Royal Titans fight (checked frame by frame against the client's own capture),
// and old tapes (nothing drawn, nothing broken).
// Run: npx tsx --test tests/replay3d-hubx-attack-timer.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The overlay settings first, as the app loads them (they list the hubx modules).
import { pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';

import {
  attackSpeed,
  attackStates,
  attackTimer,
  attackTimerSettings,
  attackTimerTimeline,
  eatDelay,
  isAttacking,
  textHeight,
  type AttackState,
} from '../src/lib/replay3d/overlays/hubx/attackTimer.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { overlayRenderer } from '../src/lib/replay3d/overlays/overlayMap.ts';

const CYAN = 0xff00ffff;
const RED = 0xffff0000;
const defaults = attackTimerSettings(new Map());

/** A tick's inputs, as `attackStates` reads them, with a melee weapon at a target. */
const st = (o: Partial<AttackState>): AttackState => ({
  anim: 8056,
  spots: [],
  target: 'n1',
  targetId: 14147,
  weapon: 22325,
  spellbook: 0,
  category: 14,
  style: 0,
  hpXp: 0,
  elementals: 1,
  distance: 1,
  ...o,
});

/**
 * A tape of the recording player: per tick its animation, whether it interacts with the NPC beside it, the
 * weapon worn (sent when it changes) and the tick's chat.
 */
function fight(anims: number[], targets: string, weapons: [number, number][], chat: Record<number, string[]> = {}, interacting = true): unknown[][] {
  return anims.map((a, i) => {
    const me: unknown[] = ['me', -1, 64, 64, 0, a, 808, -1, -1, -1, null, (10 << 16) | 10, 0, null, null, null, interacting && targets[i] === '1' ? 'n1' : null];
    const npc: unknown[] = ['n1', 14147, 192, 64, 0, -1, 808, -1, 50, 100, null, (11 << 16) | 10, 0, null, null, null, null];
    const ui: Record<string, unknown> = {};
    const w = weapons.find(([t]) => t === i);
    if (w) ui.eq = [0, 0, 0, 0, 0, 0, w[1], 1];
    if (chat[i]) ui.chat = chat[i].map((t) => [0, '', t]);
    // Trailing nulls trimmed, as Reel writes rows.
    const trim = (r: unknown[]) => {
      let n = r.length;
      while (n > 0 && r[n - 1] == null) n--;
      return r.slice(0, n);
    };
    return [1_000_000 + i * 600, 0, [trim(me), trim(npc)], [], 0, ui, 5000 + i * 30];
  });
}

test('listed, mapped, and on when Reel lists it installed with its settings recorded', () => {
  assert.ok(HUBX_PLUGINS.some((p) => p.id === 'attackTimer'));
  assert.equal(overlayRenderer('Attack Timer Metronome/AttackTimerMetronomeTileOverlay'), 'attackTimer');
  assert.equal(overlayRenderer('Attack Timer Metronome/AttackTimerBarOverlayUnderWidgets'), undefined);
  const m = new Map([
    ['runelite.externalPlugins', 'world-hider,attacktimer'],
    ['attacktimermetronome', 'on'],
  ]);
  assert.equal(installedOn(m, attackTimer), true);
  assert.equal(attackTimer.drawn!(m), true);
  assert.equal(installedOn(new Map([...m, ['runelite.attacktimermetronomeplugin', 'false']]), attackTimer), false);
  assert.equal(installedOn(new Map([['runelite.externalPlugins', 'world-hider,chat-fade']]), attackTimer), false);
  // Its group not recorded (older Reel): not drawn.
  assert.equal(attackTimer.drawn!(new Map([['runelite.externalPlugins', 'attacktimer']])), false);
});

test('settings: the plugin defaults, and a profile like the streamer’s', () => {
  assert.deepEqual(
    { ...defaults },
    {
      showTick: true,
      fontSize: 15,
      countColour: CYAN,
      lastColour: CYAN,
      fontType: 'REGULAR',
      css: null,
      position: 'DEFAULT',
      heightOffset: 0,
      zeroBased: false,
      showLost: true,
      maxLost: 2,
      lostColour: RED,
    },
  );
  const s = attackTimerSettings(
    new Map([
      ['attacktimermetronome.countColor', '-16711681'],
      ['attacktimermetronome.lostTickColor', '-65536'],
      ['attacktimermetronome.fontType', 'VERDANA'],
      ['attacktimermetronome.fontSize', '18'],
      ['attacktimermetronome.ticksPosition', 'TOP'],
      ['attacktimermetronome.useZeroBasedTickCount', 'true'],
    ]),
  );
  assert.equal(s.countColour, CYAN);
  assert.equal(s.lostColour, RED);
  assert.equal(s.css, '18px "Verdana", sans-serif');
  assert.equal(textHeight(s, 200), 214);
  assert.equal(textHeight(defaults, 200), 220);
  assert.equal(textHeight({ position: 'BOTTOM', heightOffset: 5 }, 200), 15);
});

test('attack speeds: the weapon, powered staves, spells, rapid and the 1-tick targets', () => {
  assert.equal(attackSpeed(st({})), 5, 'scythe of vitur');
  assert.equal(attackSpeed(st({ weapon: 23987, anim: 1203 })), 7, 'crystal halberd');
  assert.equal(attackSpeed(st({ weapon: -1, anim: 422 })), 4, 'bare hands');
  assert.equal(attackSpeed(st({ weapon: 12926, anim: 5061, category: 19, style: 1 })), 2, 'blowpipe on rapid');
  assert.equal(attackSpeed(st({ weapon: 12926, anim: 5061, category: 19, style: -1 })), 3, 'no attack style recorded: not rapid');
  assert.equal(attackSpeed(st({ weapon: 22323, anim: 1167 })), 4, 'sanguinesti staff');
  assert.equal(attackSpeed(st({ weapon: 22323, anim: 1167, spellbook: 1 })), 4, 'its own spell on any book');
  assert.equal(attackSpeed(st({ weapon: 1381, anim: 1162 })), 5, 'a standard bolt from a staff');
  assert.equal(attackSpeed(st({ weapon: 30634, anim: 1162 })), 6, 'twinflame staff');
  assert.equal(attackSpeed(st({ weapon: 1381, anim: 1979, spellbook: 1 })), 5, 'barrage on ancients');
  assert.equal(attackSpeed(st({ weapon: 4151, anim: 1979, spellbook: 0 })), 4, 'an ancient animation on the standard book: the whip’s speed');
  assert.equal(attackSpeed(st({ weapon: 4151, anim: 1658, targetId: 11772, category: 20 })), 1, 'Wardens’ orb, melee');
  assert.equal(attackSpeed(st({ weapon: 4151, anim: 1658, spots: [2792] })), 3, 'blood moon');
  assert.equal(attackSpeed(st({ weapon: 34725, anim: 15114 })), 3, 'Zorya’s tome (its own speed)');
});

test('Royal Titans: a standard spell killing elementals gives the ticks back once it lands', () => {
  const cast = st({ weapon: 1381, anim: 1167, targetId: 14150, hpXp: 60, spellbook: 0 });
  assert.equal(attackSpeed({ ...cast, elementals: 1, distance: 1 }), 4, 'one killed beside you: lands on 2, 3 left less 1');
  assert.equal(attackSpeed({ ...cast, elementals: 3, distance: 1 }), 2);
  assert.equal(attackSpeed({ ...cast, elementals: 3, distance: 9 }), 5, 'lands after the timer: nothing');
  assert.equal(attackSpeed({ ...cast, elementals: 3, hpXp: 40 }), 5, 'a hit under 39 kills nothing');
  assert.equal(attackSpeed({ ...cast, elementals: 3, anim: 1979, spellbook: 1 }), 5, 'not a standard spell');
});

test('food holds the next attack: 3 ticks, 2 for karambwan and gnome food, 4 for stymphike tartare', () => {
  assert.equal(eatDelay('You eat the anglerfish.It heals some health.'), 3);
  assert.equal(eatDelay('You eat the karambwan.'), 2);
  assert.equal(eatDelay('You eat the toad batta.'), 2);
  assert.equal(eatDelay("Your stomach doesn't like it... but it heals some health."), 4);
  assert.equal(eatDelay('You drink some of your restore prayer potion.'), 0);
});

test('what counts as attacking', () => {
  assert.equal(isAttacking({ anim: 8056, spots: [], target: 'n1' }), true);
  assert.equal(isAttacking({ anim: -1, spots: [], target: 'n1' }), false, 'in range, not swinging');
  assert.equal(isAttacking({ anim: 829, spots: [], target: 'n1' }), false, 'eating');
  assert.equal(isAttacking({ anim: 435, spots: [], target: 'n1' }), false, 'blocking');
  assert.equal(isAttacking({ anim: 8056, spots: [], target: null }), false, 'no target');
  assert.equal(isAttacking({ anim: 15122, spots: [], target: null }), true, 'the Obligator needs none');
  assert.equal(isAttacking({ anim: -1, spots: [952], target: 'n1' }), true, 'salamander');
  assert.equal(isAttacking({ anim: 8056, spots: [], target: undefined }), true, 'older tape: a known attack animation');
  assert.equal(isAttacking({ anim: 866, spots: [], target: undefined }), false, 'older tape: an emote');
});

// Royal Titans, stream 7 on beta (2026-12-14), ticks 0 to 100: scythe of vitur, a crystal halberd spec at 47, an
// anglerfish at 74, the kill at 91. The client's own captures (~/.runelite/anvil-verify, every 5th tick) showed
// these numbers over the player: each one is checked here.
const ANIMS = [
  8056, 8056, 8973, 8970, 8970, 8056, 8056, 8056, 435, 435, 8056, 8056, 8056, 435, 435, 8056, 8056, 8056, -1, -1, -1, -1, 8056, 8056, 8056, -1, -1, 8056,
  8056, 8056, -1, -1, 8056, 8056, 8056, 435, 435, 8056, 8056, 8056, -1, 435, 8056, 8056, 8056, 430, 430, 1203, 1203, 435, 435, -1, -1, -1, -1, -1, 8056,
  8056, 8056, -1, -1, 8056, 8056, 8056, -1, -1, 8056, 8056, 8056, -1, -1, -1, -1, -1, 829, 829, 829, -1, 829, 829, 8056, 8056, 8056, 435, 435, 8056, 8056,
  8056, -1, -1, 8056, 8056, 8056, -1, -1, -1, -1, -1, -1, -1, -1,
];
const TARGETS = '11111111111111111110001001011111111111111111100100000001111111111111111110000000111111111110000000000';
const CAPTURED: Record<number, string | null> = {
  0: '5', 5: '5', 10: '5', 15: '5', 20: '-1', 25: '2', 30: '2', 35: '2', 40: '2', 45: '2', 50: '4',
  55: '-2', 60: '1', 65: '1', 70: '1', 75: null, 80: '5', 85: '5', 90: '5', 95: '-1', 100: null,
};

test('REAL: a Royal Titans fight counts as the client showed it', () => {
  const frames = fight(ANIMS, TARGETS, [[0, 22325], [45, 23987], [49, 22325]], { 74: ['You eat the anglerfish.It heals some health.'] });
  const tl = attackTimerTimeline(frames, () => defaults);
  for (const [i, want] of Object.entries(CAPTURED)) assert.equal(tl[Number(i)]?.text ?? null, want, `tick ${i}`);
  // The full countdown after the first swing, the last tick and lost ticks in their colours.
  assert.deepEqual(tl.slice(0, 5).map((t) => t?.text), ['5', '4', '3', '2', '1']);
  assert.equal(tl[3]!.colour, CYAN);
  assert.equal(tl[20]!.colour, RED);
  assert.deepEqual(tl.slice(47, 54).map((t) => t?.text), ['7', '6', '5', '4', '3', '2', '1'], 'the halberd spec: 7 ticks');
  // Shared: one object per text and colour, nothing made per frame.
  assert.equal(tl[0], tl[5]);
});

test('switched off mid-tape: nothing kept; zero-based and no lost ticks', () => {
  const frames = fight(ANIMS.slice(0, 30), TARGETS.slice(0, 30), [[0, 22325]]);
  const tl = attackTimerTimeline(frames, (i) => (i >= 6 && i < 8 ? null : defaults));
  assert.equal(tl[6], null);
  assert.equal(tl[8], null, 'back on while blocking: nothing yet');
  assert.equal(tl[10]?.text, '5', 'the next swing starts the count again');
  const zero = attackTimerTimeline(frames, () => ({ ...defaults, zeroBased: true, showLost: false }));
  assert.deepEqual(zero.slice(0, 5).map((t) => t?.text), ['4', '3', '2', '1', '0']);
  assert.equal(zero[20], null, 'out of the fight, lost ticks off: nothing');
});

test('older tapes without the interacting actor: a known attack animation starts the count', () => {
  const frames = fight(ANIMS.slice(0, 12), TARGETS.slice(0, 12), [[0, 22325]], {}, false);
  assert.equal(attackStates(frames)[0].target, undefined);
  assert.deepEqual(attackTimerTimeline(frames, () => defaults).slice(0, 6).map((t) => t?.text), ['5', '4', '3', '2', '1', '5']);
});

test('GOLDEN: an old tape still reads, the plugin is off and its timeline finds nothing to show', () => {
  const golden = JSON.parse(readFileSync(new URL('./fixtures/tape-golden/frames.json', import.meta.url), 'utf8')) as { frames: unknown[][] };
  const frames = golden.frames;
  for (const t of pluginTimeline(frames) ?? []) assert.equal(t.settings.hubx.attackTimer, undefined);
  assert.equal(attackStates(frames).length, frames.length);
  assert.ok(attackTimerTimeline(frames, () => null).every((t) => t === null));
  // With it on, it runs over the old tape without a fault.
  assert.equal(attackTimerTimeline(frames, () => defaults).length, frames.length);
});
