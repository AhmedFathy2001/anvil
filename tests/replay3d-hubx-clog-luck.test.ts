// Collection Log Luck (overlays/hubx/collectionLogLuck, clogLuckMath): the luck maths against the hub build's own
// numbers, the labels on the recorded collection log, what the tape must have shown before a label is drawn, and
// the HUD's region. Run: npx tsx --test tests/replay3d-hubx-clog-luck.test.ts
//
// tests/fixtures/clog-luck-golden.json: the plugin's own jar (hub build dff28573) run over made-up logs, each case
// [item id, custom settings?, {source: kill count}, {item id: count}, luck, dryness, overall, colour]: every kind of
// drop it supports, its bin drops sampled; with its defaults, and with every maths setting moved (CUSTOM below).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parsePluginSettings } from '../src/lib/replay3d/overlays/parse.ts';
import { brighter, clogLuck, clogLuckKnobs, clogLuckLabel, clogLuckTableLoaded, COUNT_CAP, darker, DEFAULT_KNOBS, loadClogLuckTable, luckColour, ordinalSuffix, overallLuck, type ClogView } from '../src/lib/replay3d/overlays/hubx/clogLuckMath.ts';
import { LOG_ITEMS } from '../src/lib/replay3d/overlays/hubx/clogLuckItems.ts';
import { clogLabels, clogLuckRegion, clogLuckSettings, clogLuckTimeline, collectionLogLuck, isOwnLog, parseKillCount, type LabelFont } from '../src/lib/replay3d/overlays/hubx/collectionLogLuck.ts';
import { hubxAboveWidgets, hubxHudTimeline } from '../src/lib/replay3d/overlays/hubx/hud.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { overlayRenderer } from '../src/lib/replay3d/overlays/overlayMap.ts';
import type { HudExtras } from '../src/lib/replay3d/hud/runelite.ts';
import type { HudState, SideItem } from '../src/lib/replay3d/hud/state.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';

type Golden = [number, number, Record<string, number>, Record<string, number>, number, number, number, number];
const GOLDEN = JSON.parse(readFileSync(new URL('./fixtures/clog-luck-golden.json', import.meta.url), 'utf8')) as Golden[];

const CUSTOM: Record<string, string> = {
  avg_personal_cox_points: '45000', avg_personal_cox_cm_points: '52000', avg_personal_tob_points: '0.31', avg_personal_tob_hm_points: '0.22',
  entry_toa_unique_chance: '0.04', regular_toa_unique_chance: '0.2', expert_toa_unique_chance: '0.5', fractured_archive_unique_chance: '0.3',
  avg_nightmare_team_size: '7', avg_nightmare_contribution: '0.15', avg_nex_contribution: '0.3', avg_hueycoatl_contribution: '0.4',
  avg_royal_titans_contribution: '0.6', num_royal_titans_sacrificed: '3', avg_callisto_contribution: '0.5', avg_venenatis_contribution: '0.5',
  avg_vetion_contribution: '0.5', avg_scurrius_mvp_rate: '0.7', avg_zalcano_contribution: '0.4', avg_zalcano_points: '600', num_invalid_barrows_kc: '5',
  barrows_bolt_racks_enabled: 'false', num_fire_capes_sacrificed: '2', num_infernal_capes_sacrificed: '1', num_dizanas_quivers_sacrificed: '2',
  num_araxxor_destroyed: '4', num_maggot_king_eggs_taken_key: '3', skotizo_kc_pre_buff: '10', kq_kc_pre_d_pick_buff: '20', kbd_kc_pre_d_pick_buff: '30',
  nightmare_kc_pre_buff: '12', phosanis_nightmare_kc_pre_buff: '8', shellbane_gryphon_kc_pre_buff: '4', shellbane_gryphon_kc_pre_buff2: '6',
  sarachnis_kc_before_pristine_spider_silk: '9', demonic_brutus_kc: '7', num_crystal_weapon_seeds_purchased: '1',
};

// First, before anything loads the drop table: it isn't in the bundle until a log is on screen with the plugin on.
test('the drop table loads only when a collection log is drawn, and the labels follow', async () => {
  assert.equal(clogLuckTableLoaded(), false);
  const s = clogLuckSettings(new Map());
  // A log page without the plugin's table yet: nothing this frame, the load started.
  assert.deepEqual(clogLabels(coxLog(COX_KCS), s, null), []);
  await loadClogLuckTable();
  assert.equal(clogLuckTableLoaded(), true);
  assert.equal(clogLabels(coxLog(COX_KCS), s, null).length, COX_PAGE.filter(([, , l]) => l).length);
});

test("the maths gives the plugin's own luck, dryness, label and colour for every golden case", () => {
  const custom = clogLuckKnobs((k) => CUSTOM[k]);
  const kinds = new Set<string>();
  for (const [id, c, kcs, qtys, luck, dryness, overall, rgb] of GOLDEN) {
    // The jar's empty log: whatever a case doesn't list is 0.
    const view: ClogView = { kc: (n) => kcs[n] ?? 0, qty: (i) => qtys[i] ?? 0 };
    const r = clogLuck(id, view, c ? custom : DEFAULT_KNOBS);
    assert.ok(r, `item ${id}`);
    assert.ok(Math.abs(r.luck - luck) < 1e-9 && Math.abs(r.dryness - dryness) < 1e-9, `item ${id}: ${r.luck}/${r.dryness} want ${luck}/${dryness}`);
    assert.ok(Math.abs(overallLuck(r.luck, r.dryness) - overall) < 1e-9);
    assert.equal(clogLuckLabel(r, false).text, clogLuckLabel({ luck, dryness }, false).text, `item ${id}`);
    assert.equal(luckColour(overall), rgb, `item ${id} colour`);
    kinds.add(LOG_ITEMS.find((row) => row[0] === id)![2]);
  }
  assert.deepEqual([...kinds].sort(), ['bin', 'dupe', 'dupeFirst', 'finite', 'inter', 'interFinite', 'once', 'pb', 'pity', 'shard', 'stack', 'usum']);
});

// Ahmed's client, 2026-12-18: Chambers of Xeric, 118 completions and 63 challenge mode, the plugin's defaults.
const COX_PAGE: [string, number, string | null][] = [
  ['Olmlet', 0, '44th'], ['Metamorphic dust', 0, '43rd'], ['Twisted bow', 0, '40th'], ['Elder maul', 0, '40th'], ['Kodai insignia', 0, '40th'],
  ['Dragon claws', 1, '84th'], ['Ancestral hat', 0, '36th'], ['Ancestral robe top', 1, '84th'], ['Ancestral robe bottom', 1, '84th'], ["Dinh's bulwark", 0, '36th'],
  ['Dexterous prayer scroll', 1, '24th'], ['Arcane prayer scroll', 2, '51st'], ['Dragon hunter crossbow', 0, '33rd'], ['Twisted buckler', 1, '79th'], ['Torn prayer scroll', 10, '40th'],
  ['Dark relic', 12, '64th'], ['Onyx', 2, null], ['Twisted ancestral colour kit', 1, '61st'],
];
const idOf = (name: string) => LOG_ITEMS.find((r) => r[1] === name)?.[0] ?? { Onyx: 6573 }[name as 'Onyx']!;

/** The collection log interface as Reel records it: title, the page's lines, then the items (faded ones at opacity 140). */
function coxLog(kcs: [string, number][], page = COX_PAGE, title = 'Collection Log - 518/1738'): SideItem[] {
  const text = (y: number, t: string): SideItem => ({ k: 'text', x: 300, y, w: 200, h: 15, font: 495, colour: 0xff981f, xAlign: 0, yAlign: 1, shadow: true, text: t });
  return [
    text(10, title),
    text(40, 'Chambers of Xeric'),
    text(55, 'Obtained: <col=ffff00>10/23</col>'),
    ...kcs.map(([n, v], i) => text(70 + i * 15, `${n}: <col=ffffff>${v}</col>`)),
    ...page.map(([name, qty], i): SideItem => ({ k: 'item', x: 300 + (i % 5) * 42, y: 120 + Math.floor(i / 5) * 40, id: idOf(name), qty: qty || 1, qmode: 2, ...(qty ? {} : { opacity: 140 }) })),
  ];
}
const COX_KCS: [string, number][] = [['Chambers of Xeric completions', 118], ['Chambers of Xeric (CM) completions', 63]];

test("the recorded Chambers of Xeric page labels as the plugin's did on the client", () => {
  const s = clogLuckSettings(new Map());
  const labels = clogLabels(coxLog(COX_KCS), s, null);
  const want = COX_PAGE.filter(([, , l]) => l);
  assert.deepEqual(labels.map((l) => l.text), want.map(([, , l]) => l));
  // Slots in place; red-ish for the dry, green-ish for the lucky.
  assert.deepEqual([labels[0].x, labels[0].y], [300, 120]);
  const claws = labels[5];
  assert.ok(((claws.rgb >> 8) & 255) > ((claws.rgb >> 16) & 255) / 2, 'lucky: green');
  // The text is the tint's colour brightened twice (alpha 200), the tint the luck colour itself.
  assert.equal(claws.rgb, brighter(brighter(claws.background!)));
});

test('a kill count the tape never showed leaves the item blank, never a guess; one shown earlier is kept', () => {
  const s = clogLuckSettings(new Map());
  // Only the normal completions on the page: every CoX unique reads the CM count too.
  assert.equal(clogLabels(coxLog([COX_KCS[0]]), s, null).length, 0);
  const seen = { kcs: new Map([['chambers of xeric (cm) completions', 63]]), qtys: new Map<number, number>() };
  assert.equal(clogLabels(coxLog([COX_KCS[0]]), s, seen).length, COX_PAGE.filter(([, , l]) => l).length);
  // The page on screen wins over what was seen before.
  const stale = { kcs: new Map([['chambers of xeric completions', 5], ['chambers of xeric (cm) completions', 63]]), qtys: new Map<number, number>() };
  assert.deepEqual(clogLabels(coxLog(COX_KCS), s, stale).map((l) => l.text), clogLabels(coxLog(COX_KCS), s, null).map((l) => l.text));
});

test("another player's log (the adventure log) and an unknown item draw nothing", () => {
  const s = clogLuckSettings(new Map());
  assert.equal(isOwnLog(coxLog(COX_KCS, COX_PAGE, "Zezima's Collection Log")), false);
  assert.equal(clogLabels(coxLog(COX_KCS, COX_PAGE, "Zezima's Collection Log"), s, null).length, 0);
  assert.equal(clogLabels([...coxLog(COX_KCS).filter((it) => it.k !== 'item'), { k: 'item', x: 0, y: 0, id: 4151, qty: 1 }], s, null).length, 0);
});

test('a forged recording with a billion kills is capped and costs next to nothing', () => {
  assert.deepEqual(parseKillCount('Chambers of Xeric completions: 1,000,000,000'), ['Chambers of Xeric completions', COUNT_CAP]);
  const s = clogLuckSettings(new Map());
  const huge: [string, number][] = [['Chambers of Xeric completions', 2_000_000_000], ['Chambers of Xeric (CM) completions', 2_000_000_000]];
  const items = coxLog(huge, COX_PAGE.map(([n, q, l]) => [n, q ? 2_000_000_000 : 0, l]));
  const t0 = performance.now();
  const labels = clogLabels(items, s, null);
  assert.ok(labels.length > 0);
  // Every source and count read as given to the maths directly too (no cap there): still quick, as sums over the rolls.
  const view: ClogView = { kc: () => 2_000_000_000, qty: () => 1_000_000 };
  for (const name of ['Twisted bow', 'Olmlet', 'Dark relic', 'Dragon pickaxe', 'Abyssal pearls']) clogLuck(idOf(name), view, DEFAULT_KNOBS);
  assert.ok(performance.now() - t0 < 2000, `took ${performance.now() - t0} ms`);
});

test('kill count lines read as the plugin reads them', () => {
  assert.deepEqual(parseKillCount('Chambers of Xeric completions: <col=ffffff>1,118</col>'), ['Chambers of Xeric completions', 1118]);
  assert.equal(parseKillCount('Obtained: <col=ffff00>10/23</col>'), null);
  assert.equal(parseKillCount('Chambers of Xeric'), null);
});

test('settings: dry-calc number, text or background off, hidden', () => {
  const m = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [`collectionlogluck.${k}`, v]));
  const dry = clogLuckSettings(m({ replace_percentile_with_drycalc_number: 'true', avg_personal_cox_points: '45000' }));
  assert.equal(dry.drycalc, true);
  assert.equal(dry.knobs.avgPersonalCoxPoints, 45000);
  assert.equal(dry.knobs.avgPersonalCoxCmPoints, 45000);
  assert.ok(clogLabels(coxLog(COX_KCS), dry, null).every((l) => l.text?.endsWith('%')));
  assert.equal(clogLuckLabel({ luck: 0.3, dryness: 0.6 }, true).text, '40%');
  const noText = clogLuckSettings(m({ show_luck_text_on_collection_log: 'false' }));
  assert.ok(clogLabels(coxLog(COX_KCS), noText, null).every((l) => l.text == null && l.background != null));
  assert.equal(collectionLogLuck.drawn!(m({ hide_personal_luck_calculation: 'true' })), false);
  assert.equal(collectionLogLuck.drawn!(m({ show_luck_text_on_collection_log: 'false', show_luck_background_on_collection_log: 'false' })), false);
  assert.equal(collectionLogLuck.drawn!(m({})), true);
});

test('on only when this Reel reports it installed; mapped from its overlay; in the registry', () => {
  assert.ok(HUBX_PLUGINS.includes(collectionLogLuck));
  assert.equal(overlayRenderer('Collection Log Luck/CollectionLogWidgetItemOverlay'), 'collectionLogLuck');
  const on = new Map([['runelite.externalPlugins', 'collection-log-luck'], ['collectionlogluck', 'on']]);
  assert.equal(installedOn(on, collectionLogLuck), true);
  assert.equal(installedOn(new Map([...on, ['runelite.collectionlogluckplugin', 'false']]), collectionLogLuck), false);
  // An older Reel (it lists only the hub plugins it knew, and never records this one's group): nothing drawn.
  assert.equal(installedOn(new Map([['runelite.externalPlugins', 'timers-ca']]), collectionLogLuck), false);
  assert.equal(installedOn(new Map([['runelite.externalPlugins', 'timers-ca'], ['collectionlogluck', 'on']]), collectionLogLuck), false);
  const s = parsePluginSettings({ 'runelite.externalPlugins': 'collection-log-luck', collectionlogluck: 'on', 'collectionlogluck.avg_nex_contribution': '0.3' });
  assert.ok(s.hubx.collectionLogLuck);
});

test('the colour and suffix helpers are java.awt.Color and the plugin', () => {
  // Color.HSBtoRGB(0, 1, 1) = red, darker twice = (124, 0, 0); brighter of black is (3, 3, 3).
  assert.equal(luckColour(0), (124 << 16) | 0);
  assert.equal(darker(0xff0000), 178 << 16);
  assert.equal(brighter(0), 0x030303);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 100].map((n) => n + ordinalSuffix(n)), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '100th']);
  // A NaN luck prints as the plugin's Math.round(NaN) = 0.
  assert.equal(clogLuckLabel({ luck: NaN, dryness: 0 }, false).text, '0th');
});

/** A tape of ticks whose ui carries interface 621 at the ticks given. */
function tape(pages: Record<number, SideItem[] | null>, n: number): unknown[][] {
  const raw = (items: SideItem[]) =>
    items.map((it) => (it.k === 'text' ? [1, it.x, it.y, it.w, it.h, it.font, it.colour, it.xAlign, it.yAlign, it.shadow ? 1 : 0, it.text] : it.k === 'item' ? [2, it.x, it.y, it.id, it.qty, it.qmode ?? 2, ...(it.opacity ? [it.opacity] : [])] : []));
  return Array.from({ length: n }, (_, i) => [1_000_000 + i * 600, 0, [], [], 0, i in pages ? { w621: pages[i] ? raw(pages[i]!) : [] } : null, 5000 + i * 30]);
}

test('the timeline folds each page drawn, only while the plugin is on', () => {
  const frames = tape({ 1: coxLog([COX_KCS[1]]), 3: coxLog([COX_KCS[0]]) }, 5);
  const tl = clogLuckTimeline(frames, (i) => i !== 4);
  assert.equal(tl[0]?.kcs.size, 0);
  assert.equal(tl[1]?.kcs.get('chambers of xeric (cm) completions'), 63);
  assert.equal(tl[2], tl[1]);
  assert.equal(tl[3]?.kcs.get('chambers of xeric (cm) completions'), 63);
  assert.equal(tl[3]?.kcs.get('chambers of xeric completions'), 118);
  // Faded items are 0, obtained ones their count.
  assert.equal(tl[3]?.qtys.get(idOf('Olmlet')), 0);
  assert.equal(tl[3]?.qtys.get(idOf('Dark relic')), 12);
  assert.equal(tl[4], null);
  const hud = hubxHudTimeline(frames, () => ({ collectionLogLuck: clogLuckSettings(new Map()) }));
  assert.equal((hud?.[3].collectionLogLuck as { kcs: Map<string, number> }).kcs.size, 2);
});

test('a world hop or a logout forgets what the log showed, as the plugin clears its cache; a map load does not', () => {
  const frames = tape({ 1: coxLog([COX_KCS[1]]) }, 8);
  const ui = (i: number) => (frames[i][5] ??= {}) as Record<string, unknown>;
  // Counts [left LOGGED_IN, HOPPING, LOGIN_SCREEN]: the first tick's are where they start.
  ui(0).gsn = [5, 2, 1];
  ui(3).gsn = [6, 2, 1]; // a map loading: kept
  ui(5).gsn = [8, 3, 1]; // a hop (HOPPING, LOADING): forgotten
  const tl = clogLuckTimeline(frames, () => true);
  assert.equal(tl[1]?.kcs.size, 1);
  assert.equal(tl[4]?.kcs.size, 1);
  assert.equal(tl[5]?.kcs.size, 0);
  // A logout, then the log opened again: only what it shows from then.
  const out = tape({ 1: coxLog([COX_KCS[1]]), 6: coxLog([COX_KCS[0]]) }, 8);
  out[0][5] = { gsn: [1, 0, 0] };
  out[4][5] = { gsn: [2, 0, 1] };
  const tlo = clogLuckTimeline(out, () => true);
  assert.equal(tlo[3]?.kcs.size, 1);
  assert.equal(tlo[4]?.kcs.size, 0);
  assert.equal(tlo[6]?.kcs.get('chambers of xeric completions'), 118);
  assert.equal(tlo[6]?.kcs.has('chambers of xeric (cm) completions'), false);
  // An older live tape: its pause tick (pz) stands for the hop.
  const old = tape({ 1: coxLog([COX_KCS[1]]) }, 5);
  old[3][5] = { brb: 1, pz: 2 };
  const tlp = clogLuckTimeline(old, () => true);
  assert.equal(tlp[2]?.kcs.size, 1);
  assert.equal(tlp[3]?.kcs.size, 0);
});

/** A font one pixel wide a character: draws a pixel per character at the baseline. */
const font: LabelFont = {
  width: (t) => t.length,
  draw: (s: Surface, t: string, x: number, y: number, rgb: number, _shadow?: number, alpha = 255) => {
    for (let i = 0; i < t.length; i++) s.plot(x + i, y, rgb, alpha);
  },
};
const px = (sf: Surface, x: number, y: number) => Array.from(sf.data.slice((y * sf.width + x) * 4, (y * sf.width + x) * 4 + 4));

test("the HUD draws each slot's tint and its label on the slot's bottom edge, shadow a pixel down and right", () => {
  const s = clogLuckSettings(new Map());
  const r = clogLuckRegion(font, s, coxLog(COX_KCS), null)!;
  assert.deepEqual([r.x, r.y], [300, 120]);
  // Olmlet: its slot at (0, 0) of the region; text at the baseline y 32, shadow at (1, 33).
  assert.equal(px(r.surface, 0, 32)[3] > 0, true);
  assert.deepEqual(px(r.surface, 1, 33).slice(0, 3), [0, 0, 0]);
  // The tint inside the slot (alpha 40 over nothing).
  assert.ok(px(r.surface, 10, 10)[3] > 0);
  // Nothing on the Onyx (slot 16: column 1, row 3).
  assert.equal(px(r.surface, 42 + 10, 120 + 10)[3], 0);
  // Through the HUD: on with the plugin's settings, gone with them.
  const st = { side: new Map([[621, coxLog(COX_KCS)]]) } as unknown as HudState;
  const ex = (hubx: Record<string, unknown>) => ({ settings: { hubx, look: { font: 494 } }, hubx: { collectionLogLuck: null } }) as unknown as HudExtras;
  const a = { font: () => font };
  assert.equal(hubxAboveWidgets(a, ex({ collectionLogLuck: s }), st, [765, 503], 0).length, 1);
  assert.equal(hubxAboveWidgets(a, ex({}), st, [765, 503], 0).length, 0);
});

test('an item a scroll layer cuts has its label cut there too', () => {
  const s = clogLuckSettings(new Map());
  const items = coxLog(COX_KCS).map((it) => (it.k === 'item' && it.y === 120 && it.x === 300 ? { ...it, rows: [120, 140] as [number, number] } : it));
  const r = clogLuckRegion(font, s, items, null)!;
  assert.equal(px(r.surface, 0, 32)[3], 0, 'below the cut');
  assert.ok(px(r.surface, 5, 5)[3] > 0, 'tint above it');
});
