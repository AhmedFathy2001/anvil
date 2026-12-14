import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay settings first, as the app loads them (they list the hubx modules).
import '../src/lib/replay3d/overlays/parse.ts';

import { classicSnapView, placeOverlays, snapCorners } from '../src/lib/replay3d/overlays/panels.ts';
import { chatClosed, classicChatByTick } from '../src/lib/replay3d/overlays/hubx/chatArea.ts';
import { addedPriority, wholeMatch } from '../src/lib/replay3d/overlays/hubx/reminderTape.ts';
import { flashColour, masterCombatAchievements, reminderText, spellReminder, spellReminderSettings, spellReminderTimeline, TRACKERS } from '../src/lib/replay3d/overlays/hubx/spellReminder.ts';
import { tobMetronomeSettings } from '../src/lib/replay3d/overlays/hubx/tobMetronome.ts';
import { unpottedReminderSettings, unpottedReminderTimeline } from '../src/lib/replay3d/overlays/hubx/unpottedReminder.ts';
import { vengeanceHelperSettings, vengeanceHelperTimeline } from '../src/lib/replay3d/overlays/hubx/vengeanceHelper.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';

/** A tape of `n` ticks, 600 ms apart by game cycle; `ui(i)` and `me(i)` fill in frame i. */
function tape(n: number, ui: (i: number) => Record<string, unknown> | null, me: (i: number) => unknown[] | null = () => null): unknown[][] {
  return Array.from({ length: n }, (_, i) => {
    const row = me(i);
    return [1_000_000 + i * 600, 0, row ? [row] : [], [], 0, ui(i), 5000 + i * 30];
  });
}
/** The `me` actor row with an animation (and its frame), spot animations and overhead text. */
const meRow = (anim = -1, frame = -1, spots: number[] = [], text: string | null = null) => ['me', -1, 0, 0, 0, anim, 808, -1, -1, -1, null, 0, frame, spots.length ? spots.map((g) => [g, 0, 0, 0]) : null, null, text];
/** `lv`: 24 boosted then 24 real, all 99 but the ones given. */
const lv = (boosted: Record<number, number> = {}, real: Record<number, number> = {}) => [...Array.from({ length: 24 }, (_, k) => boosted[k] ?? 99), ...Array.from({ length: 24 }, (_, k) => real[k] ?? 99)];
const defaults = spellReminderSettings(new Map());
const THRALL = 0;

test('spell reminder: enable key and defaults (thrall on in red, the rest off; Ahmed’s stored colours read)', () => {
  assert.equal(spellReminder.enableKey, 'thrallhelperplugin');
  assert.equal(installedOn(new Map([['runelite.externalPlugins', 'chat-fade,thrall-helper']]), spellReminder), true);
  // Reel lists only its own few hub names: for the others the recorded group stands for installed.
  const reel = 'target-true-tile,better-npc-highlight';
  assert.equal(installedOn(new Map([['runelite.externalPlugins', reel], ['thrallhelper', 'on']]), spellReminder), true);
  assert.equal(installedOn(new Map([['runelite.externalPlugins', reel]]), spellReminder), false);
  assert.equal(installedOn(new Map([['runelite.externalPlugins', reel], ['thrallhelper', 'on'], ['runelite.thrallhelperplugin', 'false']]), spellReminder), false);
  // A Reel that lists more than its old few: unlisted is not installed.
  assert.equal(installedOn(new Map([['runelite.externalPlugins', `${reel},chat-fade`], ['thrallhelper', 'on']]), spellReminder), false);
  assert.equal(TRACKERS.length, 10);
  assert.deepEqual(
    defaults.trackers.map((t) => t.enabled),
    [true, false, false, false, false, false, false, false, false, false],
  );
  const t = defaults.trackers[THRALL];
  assert.equal(t.timeout, 60);
  assert.equal(t.style, 'LONG_TEXT');
  assert.equal(t.colour, 0x96ff0000);
  assert.equal(t.flashColour, 0x96464646);
  assert.equal(defaults.trackers[9].timeout, 3);
  // The thrall's colour is stored as flashColor2 (Ahmed's: grey), its flash colour as flashColor1.
  const mine = spellReminderSettings(new Map([['thrallhelper.flashColor2', '-1773781710'], ['thrallhelper.flashColor1', '-1761673216'], ['thrallhelper.thrallTimeoutSeconds', '120']]));
  assert.equal(mine.trackers[THRALL].colour, 0x96463d32);
  assert.equal(mine.trackers[THRALL].flashColour, 0x96ff0000);
  assert.equal(mine.trackers[THRALL].timeout, 120);
});

test('spell reminder: a thrall lasts its boosted Magic level + 4 ticks; the box comes the tick after and goes on the next cast', () => {
  const frames = tape(60, (i) => {
    if (i === 0) return { lv: lv({ 6: 20 }), tabs: [3, 0, 0] };
    // "You resurrect" rides on the frame after its tick: casts on ticks 5 and 40.
    if (i === 6 || i === 41) return { chat: [[0, '', '@mes_hl_mag@You resurrect a greater ghostly thrall.']] };
    return null;
  });
  const t = spellReminderTimeline(frames, () => defaults);
  const shown = t.map((x) => x.boxes.length);
  // Final tick 5 + 24 = 29: stopped then, the box from tick 30, removed at tick 40.
  assert.equal(shown[29], 0);
  assert.equal(shown[30], 1);
  assert.equal(shown[39], 1);
  assert.equal(shown[40], 0);
  assert.deepEqual(t[30].boxes[0], { tracker: THRALL, since: 30 * 600, added: 30 });
  // Off: nothing kept.
  assert.ok(spellReminderTimeline(frames, () => null).every((x) => x.boxes.length === 0));
});

test('spell reminder: only on Arceuus skips the reminder off it (and the plugin returns, skipping later trackers that tick)', () => {
  const only = { trackers: defaults.trackers.map((c, k) => (k === THRALL ? { ...c, onlySpellbook: true } : c)) };
  const frames = (book: number) =>
    tape(40, (i) => {
      if (i === 0) return { lv: lv({ 6: 5 }), tabs: [book, 0, 0] };
      if (i === 2) return { chat: [[0, '', 'You resurrect a lesser skeletal thrall.']] };
      return null;
    });
  assert.ok(spellReminderTimeline(frames(2), () => only).every((x) => x.boxes.length === 0));
  assert.equal(spellReminderTimeline(frames(3), () => only)[11].boxes.length, 1);
});

test('spell reminder: Master combat achievements double thralls, read off a thrall outliving its level', () => {
  const frames = (graveAt: number) =>
    tape(300, (i) => {
      if (i === 0) return { lv: lv({ 6: 99 }), tabs: [3, 0, 0] };
      if (i === 2) return { chat: [[0, '', 'You resurrect a greater zombified thrall.']] };
      if (i === graveAt) return { chat: [[0, '', 'Your greater zombified thrall returns to the grave.']] };
      return null;
    });
  assert.equal(masterCombatAchievements(frames(100)), false);
  assert.equal(masterCombatAchievements(frames(200)), true);
  const t = spellReminderTimeline(frames(200), () => defaults);
  // 99 x 2 + 4 from tick 1: the box from tick 204.
  assert.equal(t[203].boxes.length, 0);
  assert.equal(t[204].boxes.length, 1);
});

test('spell reminder: death charge’s graphic starts its 60 s cooldown; its box the tick it ends (a varbit stop, before the plugin’s tick)', () => {
  const on = { trackers: defaults.trackers.map((c, k) => (k === 1 ? { ...c, enabled: true } : c)) };
  const frames = tape(120, (i) => (i === 0 ? { lv: lv(), tabs: [3, 0, 0] } : null), (i) => (i === 3 ? meRow(8970, 0, [3288]) : meRow()));
  const t = spellReminderTimeline(frames, () => on);
  assert.equal(t[102].boxes.length, 0);
  assert.equal(t[103].boxes[0]?.tracker, 1);
});

test('spell reminder: custom chat patterns match the whole message', () => {
  assert.equal(wholeMatch('Your thrall.*')('Your thrall returns'), true);
  assert.equal(wholeMatch('thrall')('Your thrall returns'), false);
  assert.equal(wholeMatch('')('anything'), false);
  assert.equal(wholeMatch('(')('('), false);
  const s = { trackers: defaults.trackers.map((c, k) => (k === THRALL ? { ...c, notifyRegex: 'Remind me', removeRegex: 'Done' } : c)) };
  const frames = tape(10, (i) => (i === 3 ? { chat: [[2, 'me', 'Remind me']] } : i === 6 ? { chat: [[2, 'me', 'Done']] } : null));
  const t = spellReminderTimeline(frames, () => s);
  assert.equal(t[1].boxes.length, 0);
  assert.equal(t[2].boxes.length, 1);
  assert.equal(t[5].boxes.length, 0);
  // Game messages only: a player's line doesn't count.
  const g = { trackers: s.trackers.map((c, k) => (k === THRALL ? { ...c, gameOnly: true } : c)) };
  assert.ok(spellReminderTimeline(frames, () => g).every((x) => x.boxes.length === 0));
});

test('spell reminder: box text, width and flash', () => {
  const c = defaults.trackers[THRALL];
  assert.deepEqual(reminderText(THRALL, c), { text: 'You need to summon a thrall!', pad: -20 });
  assert.deepEqual(reminderText(THRALL, { ...c, style: 'SHORT_TEXT' }), { text: 'Thrall', pad: 10 });
  assert.deepEqual(reminderText(THRALL, { ...c, style: 'CUSTOM_TEXT', customText: 'Thrall!' }), { text: 'Thrall!', pad: -20 });
  assert.equal(reminderText(THRALL, { ...c, style: 'INFOBOX' }), null);
  assert.equal(flashColour(c, 25), c.colour);
  assert.equal(flashColour({ ...c, flash: true }, 19), c.colour);
  assert.equal(flashColour({ ...c, flash: true }, 20), c.flashColour);
  assert.equal(flashColour({ ...c, flash: true }, 40), c.colour);
});

test('spell reminder: the panel wraps the long text at its width less 20 and hides after the timeout', () => {
  // Every character 6 px: 28 characters, 168 px; the box 148 wide wraps "thrall!" onto a second line.
  const world = { text: (_f: number, t: string) => ({ img: null as never, ascent: 12, width: t.length * 6 }) };
  const look = { interfaceFont: 495 } as never;
  const x = { world, look, ms: 10_000, frames: [[0, 0, [], [], 0, null, 0]] } as never;
  const [p] = spellReminder.panels!(x, defaults, { boxes: [{ tracker: THRALL, since: 0, added: 4 }] });
  assert.equal(p.name, 'ThrallOverlay');
  assert.equal(p.position, 'ABOVE_CHATBOX_RIGHT');
  assert.equal(p.w, 148);
  assert.equal(p.h, 4 + 16 * 2 + 4);
  assert.equal(p.priority, addedPriority(4));
  const late = { world, look, ms: 60_001, frames: [[0, 0, [], [], 0, null, 0]] } as never;
  assert.equal(spellReminder.panels!(late, defaults, { boxes: [{ tracker: THRALL, since: 0, added: 4 }] }).length, 0);
});

test('vengeance helper: the box when vengeance is neither on nor cooling down, off the Lunar book or timed out it goes', () => {
  const s = vengeanceHelperSettings(new Map());
  assert.deepEqual(s, { flash: false, timeout: 180, onlyLunar: true, preferredColour: null });
  // Cast on tick 2 (spent on 10, inside the cooldown: no box), the cooldown ends on 52: the box.
  const frames = tape(
    400,
    (i) => (i === 0 ? { tabs: [2, 0, 0] } : i === 70 ? { tabs: [3, 0, 0] } : i === 72 ? { tabs: [2, 0, 0] } : null),
    (i) => meRow(i === 2 ? 8316 : -1, i === 2 ? 0 : -1, i === 2 ? [2605] : [], i >= 10 && i < 14 ? 'Taste vengeance!' : null),
  );
  const t = vengeanceHelperTimeline(frames, () => s);
  assert.equal(t[51].since, null);
  assert.deepEqual(t[52], { since: 52 * 600, added: 52 });
  assert.equal(t[69].since, 52 * 600);
  // A tick on Arceuus clears it; back on Lunar nothing changes until a varbit does.
  assert.equal(t[70].since, null);
  assert.equal(t[72].since, null);
  // Not only on Lunar: it stays until 180 s.
  const all = vengeanceHelperTimeline(frames, () => ({ ...s, onlyLunar: false }));
  assert.equal(all[70].since, 52 * 600);
  assert.equal(all[351].since, 52 * 600);
  assert.equal(all[352].since, null);
});

test('vengeance helper: vengeance spent after the cooldown puts the box up at once', () => {
  const s = vengeanceHelperSettings(new Map());
  const frames = tape(
    80,
    (i) => (i === 0 ? { tabs: [2, 0, 0] } : null),
    (i) => meRow(i === 1 ? 8316 : -1, i === 1 ? 0 : -1, [], i === 60 ? 'Taste vengeance!' : null),
  );
  const t = vengeanceHelperTimeline(frames, () => s);
  assert.equal(t[51].since, null);
  assert.equal(t[59].since, null);
  assert.deepEqual(t[60], { since: 60 * 600, added: 60 });
});

test('unpotted reminder: a small ranged xp drop unboosted with a ranging potion along; drinking or the timeout ends it', () => {
  const s = unpottedReminderSettings(new Map());
  assert.equal(s.message, 'Drink a boost potion!');
  assert.equal(s.colour1, 0x960080ff);
  assert.equal(s.magic, false);
  const frames = (invIds: number[], gain: number) =>
    tape(50, (i) => {
      if (i === 0) return { lv: lv(), inv: invIds.flatMap((id) => [id, 1]) };
      if (i === 5) return { xp: [4, gain] };
      if (i === 30) return { xp: [4, 40] };
      if (i === 33) return { chat: [[0, '', 'You drink some of your divine ranging potion.']] };
      return null;
    });
  const t = unpottedReminderTimeline(frames([23733], 40), () => s);
  assert.equal(t[4].since, null);
  assert.deepEqual(t[5], { since: 5 * 600, added: 5 });
  // 10 s: gone once more than 10 s have passed (tick 22, 10.2 s).
  assert.equal(t[21].since, 5 * 600);
  assert.equal(t[22].since, null);
  // Up again on tick 30, the drink (frame 33's chat is tick 32's) takes it away.
  assert.equal(t[31].since, 30 * 600);
  assert.equal(t[32].since, null);
  // No potion for it, or a drop over 500: nothing.
  assert.ok(unpottedReminderTimeline(frames([2440], 40), () => s).every((x) => x.since == null));
  assert.equal(unpottedReminderTimeline(frames([23733], 600), () => s)[5].since, null);
  // Boosted: nothing.
  const boosted = tape(10, (i) => (i === 0 ? { lv: lv({ 4: 112 }), inv: [23733, 1] } : i === 5 ? { xp: [4, 40] } : null));
  assert.ok(unpottedReminderTimeline(boosted, () => s).every((x) => x.since == null));
});

test('tob utilities metronome: always 25 by 25 above the chatbox, or the size the player gave it', () => {
  assert.deepEqual(tobMetronomeSettings(new Map()), { w: 25, h: 25 });
  assert.deepEqual(tobMetronomeSettings(new Map([['runelite.MetronomeOverlay_preferredSize', '40x30']])), { w: 40, h: 30 });
});

test('chat area: closed when only the tab buttons are recorded; classic layout from the recorded interfaces', () => {
  const buttons = [
    [0, 0, 516, 519, 23, 1018, 0, 0],
    [1, 5, 516, 56, 22, 494, 16777215, 1, 1, 1, 'All'],
  ];
  assert.equal(chatClosed(buttons), true);
  assert.equal(chatClosed([...buttons, [0, 0, 374, 519, 142, 1017, 0, 0]]), false);
  assert.equal(chatClosed([...buttons, [6, 0, 0]]), false);
  assert.equal(chatClosed([]), null);
  const frames = tape(4, (i) => (i === 0 ? { wo: [161, 162], w162: buttons } : i === 2 ? { w162: [...buttons, [0, 0, 374, 519, 142, 1017, 0, 0]] } : null));
  assert.deepEqual(classicChatByTick(frames), [{ closed: true }, { closed: true }, { closed: false }, { closed: false }]);
  assert.deepEqual(classicChatByTick(tape(2, () => ({ wo: [164, 162] }))), [null, null]);
});

test('snap corners: above the chatbox at the chat area’s right edge, lower by its height when it is closed', () => {
  const canvas: [number, number] = [914, 539];
  const open = classicSnapView(canvas, false);
  assert.deepEqual(open.vp, { x: 0, y: 0, w: 664, h: 374 });
  const c = snapCorners(open.vp, 914, true, open.chat);
  assert.deepEqual(c.ABOVE_CHATBOX_RIGHT, [514, 369]);
  assert.deepEqual(c.BOTTOM_RIGHT, [659, 369]);
  assert.deepEqual(c.BOTTOM_LEFT, [5, 369]);
  const closed = classicSnapView(canvas, true);
  const d = snapCorners(closed.vp, 914, true, closed.chat);
  assert.deepEqual(d.ABOVE_CHATBOX_RIGHT, [514, 511]);
  assert.deepEqual(d.BOTTOM_LEFT, [5, 511]);
  assert.deepEqual(d.BOTTOM_RIGHT, [659, 369]);
  // Without the chat area (fixed mode, other layouts): as before, the bottom right corner.
  assert.deepEqual(snapCorners({ x: 0, y: 0, w: 914, h: 539 }, 914, true).ABOVE_CHATBOX_RIGHT, [909, 534]);
});

test('placing: the real client’s boxes at 2:38:54 in session 13 (metronome, then Cast Vengeance!, then the thrall; the potion box bottom right)', () => {
  const { vp, chat } = classicSnapView([914, 539], true);
  const at = placeOverlays(
    vp,
    [914, 539],
    true,
    [],
    [
      // Offered in the registry's order: the thrall's box was added after vengeance's.
      { name: 'ThrallOverlay', position: 'ABOVE_CHATBOX_RIGHT', priority: addedPriority(16768), w: 142, h: 40 },
      { name: 'VengeanceHelperOverlay', position: 'ABOVE_CHATBOX_RIGHT', priority: addedPriority(16669), w: 129, h: 24 },
      { name: 'UnpottedReminderOverlay', position: 'BOTTOM_RIGHT', priority: addedPriority(16779), w: 124, h: 24 },
      { name: 'MetronomeOverlay', position: 'ABOVE_CHATBOX_RIGHT', priority: 0.25, w: 25, h: 25 },
    ],
    new Map(),
    chat,
  );
  assert.deepEqual(at, [
    [372, 418],
    [385, 460],
    [535, 345],
    [489, 486],
  ]);
});

test('live parity: a viewer whose buffer is cut at a teleport (assembleWindow, as LivePlayer does) shows the same thrall box and Chat Fade lines as the whole tape', async () => {
  const { assembleWindow } = await import('../src/lib/replaySessionRules.ts');
  const { chatFadeSettings, chatFadeTimeline } = await import('../src/lib/replay3d/overlays/hubx/chatFade.ts');
  // Beta live stream 8: the thrall cast at the Royal Titans (tick 5), the teleport home (tick 20: the live
  // viewer's new scene starts there), a game message just before it (tick 18) and RuneLite's own line after (tick 30).
  const full = tape(60, (i) => {
    if (i === 0) return { lv: lv({ 6: 30 }), tabs: [3, 0, 0], w162: [[0, 0, 500, 519, 23, 1, 0]] };
    if (i === 6) return { chat: [[0, '', '@mes_hl_mag@You resurrect a greater ghostly thrall.']] };
    if (i === 19) return { chat: [[0, '', 'You have no secondary bedroom for your servant.']] };
    if (i === 31) return { chat: [[99, 'RuneLite', 'Spell Reminder: You need to summon a thrall!']] };
    return null;
  });
  const cut = assembleWindow([{ v: 1, frames: full }], full[20][0] as number, Infinity)!.frames;
  assert.equal(cut.length, 40);
  const fade = chatFadeSettings(new Map());
  const fullBox = spellReminderTimeline(full, () => defaults);
  const cutBox = spellReminderTimeline(cut, () => defaults);
  const fullFade = chatFadeTimeline(full, () => fade);
  const cutFade = chatFadeTimeline(cut, () => fade);
  // Ticks are timed from each tape's own start: compare what shows, tick for tick.
  for (let i = 20; i < 60; i++) {
    assert.equal(cutBox[i - 20].boxes.length, fullBox[i].boxes.length, `thrall box on tick ${i}`);
    const shown = (t: (typeof fullFade)[number], at: number) => t.lines.filter((l) => at - l.at < fade.displayMs + fade.fadeMs).map((l) => `${l.sender ?? ''}|${l.text}|${at - l.at}`);
    assert.deepEqual(shown(cutFade[i - 20], (i - 20) * 600), shown(fullFade[i], i * 600), `chat fade on tick ${i}`);
  }
  assert.equal(fullBox[40].boxes.length, 1, 'the box shows (cast 5 + 30 + 4 = 39)');
  assert.ok(cutFade[11].lines.some((l) => l.sender === 'RuneLite'));
  assert.ok(cutFade[0].lines.some((l) => l.text.startsWith('You have no secondary')), 'a line still showing at the cut keeps showing');
});

test('live parity: the CoX instance timer started before a buffer cut runs on in step with the whole tape', async () => {
  const { assembleWindow } = await import('../src/lib/replaySessionRules.ts');
  const { coxQolTimeline } = await import('../src/lib/replay3d/overlays/hubx/coxQol.ts');
  const full = tape(40, (i) => (i === 0 ? { lv: lv() } : i === 3 ? { chat: [[0, '', 'Inviting party...']] } : null));
  for (const cutAt of [4, 9, 20]) {
    const cut = assembleWindow([{ v: 1, frames: full }], full[cutAt][0] as number, Infinity)!.frames;
    const a = coxQolTimeline(full).map((t) => t.timer);
    const b = coxQolTimeline(cut).map((t) => t.timer);
    assert.deepEqual(b, a.slice(cutAt), `cut at ${cutAt}`);
  }
});
