import { tileGameArt } from '../src/lib/tileIcons';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { CaLookup } from '../src/lib/combatTasks';
import type { GoalView } from '../src/lib/goalProgress';
import { shapePlayerCard, type PlayerCard, type PlayerCardInput } from '../src/lib/playerCardShape';
import { clanCardUi, clanSearchUi } from '../src/lib/pluginUi/clanUi';
import { type Action, type Node, col } from '../src/lib/pluginUi/nodes';
import { completionRow, feedTabUi, momentRow } from '../src/lib/pluginUi/feedUi';
import { h2hUi } from '../src/lib/pluginUi/h2hUi';
import { milestoneSubject, notFoundUi, playerCardUi, virtualLevel } from '../src/lib/pluginUi/playerCardUi';
import { casUi, clogPageUi, compareUi, dueOnFrom, goalFormUi, goalsUi } from '../src/lib/pluginUi/playerMoreUi';

const input: PlayerCardInput = {
  rsn: 'Drenvox mdps',
  accountType: 'ironman',
  clan: { slug: 'theafkspot', name: 'The AFK Spot' },
  totalLevel: 2277,
  combatLevel: 126,
  overallXp: 512_000_000,
  ehp: 1210,
  ehb: 830,
  statsAt: '2026-10-12T09:00:00.000Z',
  bosses: [
    { key: 'zulrah', kc: 812 },
    { key: 'vorkath', kc: 1240 },
  ],
  skills: [
    { key: 'attack', level: 99, xp: 200_000_000 },
    { key: 'slayer', level: 87, xp: 4_000_000 },
  ],
  activities: [{ key: 'cluesHard', label: 'Clue Scrolls (hard)', shortLabel: 'Hard', group: 'clues', score: 41 }],
  bests: [{ activity: 'Zulrah', time: '0:58.20' }],
  clogHeader: { obtained: 600, total: 1600 },
  clogPages: [
    { name: 'Zulrah', obtained: 3, total: 8 },
    { name: 'Vorkath', obtained: 4, total: 4 },
  ],
  recentItems: [{ itemId: 12922, name: 'Tanzanite fang', at: '2026-10-11T12:00:00.000Z' }],
  milestones: [],
};
const card: PlayerCard = shapePlayerCard(input);

/** Every node in the tree, panes and toggle faces and tab bodies included. */
function walk(n: Node, out: Node[] = []): Node[] {
  out.push(n);
  for (const v of Object.values(n)) {
    if (v && typeof v === 'object') {
      for (const child of Array.isArray(v) ? v : Object.values(v).some((x) => x && typeof x === 'object' && 't' in x) && !('t' in v) ? Object.values(v) : [v]) {
        if (child && typeof child === 'object' && 't' in child) walk(child as Node, out);
        else if (child && typeof child === 'object' && 'c' in child && 'label' in child) walk((child as { c: Node }).c, out);
      }
    }
  }
  return out;
}

const actions = (n: Node) => walk(n).flatMap((x) => (x.on ? [x.on] : x.t === 'slot' && x.load ? [x.load] : []));
const texts = (n: Node) => walk(n).flatMap((x) => (x.t === 'text' && x.s ? [x.s] : []));

test('the hub rule: nothing in a view is a URL, and every link is a path on the site', () => {
  const ui = playerCardUi(card, { sectionKey: 'lookup', cas: true, me: 'Someone else' });
  assert.ok(!JSON.stringify(ui).includes('http'), 'no URL anywhere in the tree');
  const known = new Set(['site', 'lookup', 'clan', 'load', 'pane', 'flip', 'post']);
  for (const a of actions(ui)) {
    assert.ok(known.has(a.a), `unknown action ${a.a}`);
    if (a.a === 'site') assert.match(a.path, /^\/[^/]/);
  }
});

test('a card: identity, then Stats | Bosses | Collection log, the rest folded under them', () => {
  const ui = playerCardUi(card, { sectionKey: 'lookup', cas: true });
  const all = texts(ui);
  assert.ok(all.includes('Drenvox mdps'));
  assert.ok(all.includes('2,277 total, cb 126'));
  assert.ok(all.includes('600 / 1,600'), 'the log total heads its own tab');
  assert.ok(all.includes('Tanzanite fang'));
  const tabs = walk(ui).filter((x) => x.t === 'tabs') as Extract<Node, { t: 'tabs' }>[];
  assert.deepEqual(tabs[0].tabs.map((t) => t.label), ['Stats', 'Bosses', 'Log']);
  assert.equal(tabs[0].key, 'lookup');
  // Clues, Minigames & activities, Times and Combat tasks are an accordion: one toggle each, a raised
  // header (chevron, name, summary) with a flip action, and a body with real content.
  const acc = walk(ui).filter((x) => x.t === 'toggle') as Extract<Node, { t: 'toggle' }>[];
  const named = acc.filter((a) => a.key.startsWith('acc:lookup:'));
  assert.deepEqual(named.map((a) => a.key.slice('acc:lookup:'.length)), ['Minigames & activities', 'Times', 'Combat tasks']);
  for (const a of named) {
    assert.ok(walk(a.off).some((x) => x.on?.a === 'flip' && x.on.key === a.key), `${a.key} header flips`);
    assert.ok(walk(a.lit).some((x) => x.on?.a === 'flip' && x.on.key === a.key), `${a.key} header shuts it again`);
    assert.ok(walk(a.lit).length > walk(a.off).length, `${a.key} has a body`);
  }
  // Lookup keeps the log out of the top card; your own card carries its progress there.
  const own = texts(playerCardUi(card, { sectionKey: 'you', cas: false, own: true }));
  assert.ok(own.includes('Collection log'));
});

test('panel media, clan mark and this character’s display case are part of the player card', () => {
  const shown: PlayerCard = {
    ...card,
    clan: { slug: 'theafkspot', name: 'The AFK Spot', logoUrl: 'stored-but-never-sent-directly' },
    panelMedia: { avatar: true, avatarAnimated: true, banner: true, bannerAnimated: true },
    displayCase: [{ id: 1, kind: 'clog', itemId: 27277, statKey: null, headline: null, name: "Tumeken's shadow", source: 'Tombs of Amascut' }],
  };
  const ui = playerCardUi(shown, { sectionKey: 'lookup', cas: false, images: true });
  const images = walk(ui).filter((n): n is Extract<Node, { t: 'img' }> => n.t === 'img');
  assert.ok(walk(ui).some((n) => n.t === 'hero' && n.src?.includes('kind=banner') && n.motion));
  assert.ok(images.some((n) => n.src.includes('kind=avatar') && n.motion && n.rad === 8));
  assert.ok(texts(ui).includes('Display case'));
  assert.ok(texts(ui).includes("Tumeken's shadow"));
  assert.ok(texts(ui).includes('The AFK Spot, Ironman, on Anvil'), 'the muted line');
  assert.ok(!JSON.stringify(ui).includes('stored-but-never-sent-directly'));
});

test('the log is pages of one nav slot: categories, then pages, then a fetched page, searchable by item', () => {
  const ui = playerCardUi(card, { sectionKey: 'lookup', cas: false });
  assert.ok(ui.t === 'slot' && ui.nav && ui.id === 'prof' && ui.open === 'main');
  const panes = ui.panes!;
  assert.ok(panes.main && panes['cat:Bosses']);
  const loads = actions(panes['cat:Bosses']).filter((a): a is Extract<Action, { a: 'load' }> => a.a === 'load' && !a.args?.page?.startsWith('{')); // not the search's templates
  assert.deepEqual(
    loads.map((a) => [a.v, a.args?.page, a.args?.back, a.args?.kc, a.into]),
    [
      ['clog-page', 'Vorkath', 'cat:Bosses', '1240', 'prof'],
      ['clog-page', 'Zulrah', 'cat:Bosses', '812', 'prof'],
    ],
  );
  assert.ok(actions(panes['cat:Bosses']).some((a) => a.a === 'pane' && a.pane === 'main'), 'one Back to the profile');
  // The Log tab's search lists pages by their own name or an item on them, each opening its page.
  const search = walk(panes.main).filter((x): x is Extract<Node, { t: 'filter' }> => x.t === 'filter').find((f) => f.hint === 'Search pages and items…')!;
  const rows = (search.c[0] as Extract<Node, { t: 'grid' }>).c.filter((r) => r.q);
  const vork = rows.find((r) => r.k?.startsWith('Vorkath'))!;
  assert.ok(/vorkath/i.test(vork.k!) && vork.on && (vork.on as Extract<Action, { a: 'load' }>).v === 'clog-page');
});

test('hero card: banner or tint, badge ringed over it, name beside the badge', () => {
  const ui = playerCardUi({ ...card, panelMedia: { avatar: true, avatarAnimated: false, banner: false, bannerAnimated: false } }, { sectionKey: 'lookup', cas: false, images: true });
  const h = walk(ui).find((n) => n.t === 'hero') as Extract<Node, { t: 'hero' }>;
  assert.ok(h && !h.src && h.grad?.length === 2, 'no banner: a gradient, not a plain strip');
  assert.ok(texts(h).includes(card.rsn));
  const withBanner = walk(playerCardUi({ ...card, panelMedia: { avatar: false, avatarAnimated: false, banner: true, bannerAnimated: false } }, { sectionKey: 'lookup', cas: false, images: true })).find((n) => n.t === 'hero') as Extract<Node, { t: 'hero' }>;
  assert.ok(withBanner.src?.includes('kind=banner') && !withBanner.grad);
});

test('the Bosses tab is a list: kill count in full, most first or A–Z, a row opens its log page', () => {
  const big = shapePlayerCard({ ...input, bosses: [...input.bosses, { key: 'brutus', kc: 900 }] });
  const ui = playerCardUi(big, { sectionKey: 'lookup', cas: false });
  const sort = walk(ui).find((x) => x.t === 'toggle' && x.key === 'boss-sort:lookup') as Extract<Node, { t: 'toggle' }>;
  assert.ok(sort, 'the two orders are a toggle');
  const listOf = (face: Node) => {
    const filter = walk(face).find((x) => x.t === 'filter') as Extract<Node, { t: 'filter' }>;
    return (filter.c[0] as Extract<Node, { t: 'grid' }>).c;
  };
  const killedNames = (face: Node) => listOf(face).filter((r) => !r.q).map((r) => r.k!.split(' ')[0]);
  assert.deepEqual(killedNames(sort.off), ['Vorkath', 'Brutus', 'Zulrah'], 'most kills first');
  assert.deepEqual(killedNames(sort.lit), ['Brutus', 'Vorkath', 'Zulrah'], 'A–Z on the lit face');
  assert.ok(texts(sort.off).includes('1,240'), 'the count in full, never cut to 1,2…');
  assert.ok(walk(sort.off).some((x) => x.on?.a === 'flip' && x.on.key === 'boss-sort:lookup'), 'a chip flips the order');
  const vork = listOf(sort.off).find((r) => r.k?.startsWith('Vorkath'))!;
  assert.equal(vork.t, 'row');
  assert.deepEqual(vork.on, { a: 'load', v: 'clog-page', args: { rsn: 'Drenvox mdps', page: 'Vorkath', back: 'main', kc: '1240' }, into: 'prof' });
  const zero = listOf(sort.off).find((c) => c.k?.startsWith('Kraken'));
  assert.equal(zero?.q, true, 'a never-killed boss shows only while searching');
  const filter = walk(sort.off).find((x) => x.t === 'filter') as Extract<Node, { t: 'filter' }>;
  assert.equal(filter.box, false, 'three bosses need no search box');
});

test('a log category pane searches only its own pages, by page name or an item on them', () => {
  const ui = playerCardUi(card, { sectionKey: 'lookup', cas: false });
  const pane = (ui as Extract<Node, { t: 'slot' }>).panes!['cat:Bosses'];
  const filter = walk(pane).find((x) => x.t === 'filter') as Extract<Node, { t: 'filter' }>;
  assert.ok(filter, 'the pane has its own search');
  const rows = (filter.c[0] as Extract<Node, { t: 'grid' }>).c;
  assert.equal(rows.length, 2, 'only this category’s pages');
  const zul = rows.find((r) => r.k?.startsWith('Zulrah'))!;
  assert.match(zul.k!, /Tanzanite fang/, 'an item on the page finds it');
});

/** The plugin's UiView.fill, as it fills a filter template: a quoted "{i}" takes the value whole, {i} in a text is spliced. */
function fill(t: Node, v: (string | number | boolean)[]): Node {
  let s = JSON.stringify(t);
  v.forEach((e, i) => {
    s = s.split(`"{${i}}"`).join(JSON.stringify(e)).split(`{${i}}`).join(JSON.stringify(String(e)).slice(1, -1));
  });
  return JSON.parse(s) as Node;
}

test('log category search: a page found by an item says which, and the matching items follow with what they hold', () => {
  const ui = playerCardUi({ ...card, clogQty: { 12922: 2 } }, { sectionKey: 'lookup', cas: false, logSearch: true });
  const filter = walk((ui as Extract<Node, { t: 'slot' }>).panes!['cat:Bosses']).find((x) => x.t === 'filter') as Extract<Node, { t: 'filter' }>;
  const zul = (filter.c[0] as Extract<Node, { t: 'grid' }>).c.find((r) => r.k?.startsWith('Zulrah'))!;
  assert.equal(zul.k!.split('|')[0], 'Zulrah', 'the page name first, the items after it');
  const alt = fill(filter.at!, ['Tanzanite fang', ...zul.av!]);
  assert.ok(texts(alt).includes('matched item: Tanzanite fang') && texts(alt).includes('Zulrah'));
  assert.deepEqual(alt.on, { a: 'load', v: 'clog-page', args: { rsn: 'Drenvox mdps', page: 'Zulrah', back: 'cat:Bosses', kc: '812' }, into: 'prof' });
  assert.ok(walk(alt).some((n) => n.t === 'icon' && typeof n.item === 'number'), 'the icon id stays a number');
  const fang = filter.x!.find((e) => e[0] === 'Tanzanite fang')!;
  const got = fill(filter.xt!, fang);
  assert.ok(texts(got).includes('Zulrah, got 2'));
  assert.ok(walk(got).some((n) => n.t === 'icon' && n.item === 12922 && n.dim === false));
  const missing = fill(filter.xt!, filter.x!.find((e) => e[2] === 'Zulrah' && e[0] !== 'Tanzanite fang')!);
  assert.ok(texts(missing).some((s) => s.endsWith(', not yet')) && walk(missing).some((n) => n.t === 'icon' && n.dim === true));
  assert.ok(texts(filter.xh!).includes('Matching items'));
  // A plugin that doesn't fill templates gets the search as before: one text to match, no templates.
  const old = playerCardUi({ ...card, clogQty: { 12922: 2 } }, { sectionKey: 'lookup', cas: false });
  const plain = walk((old as Extract<Node, { t: 'slot' }>).panes!['cat:Bosses']).find((x) => x.t === 'filter') as Extract<Node, { t: 'filter' }>;
  assert.ok(!plain.at && !plain.x && !plain.xt);
  const row0 = (plain.c[0] as Extract<Node, { t: 'grid' }>).c.find((r) => r.k?.startsWith('Zulrah'))!;
  assert.ok(!row0.k!.includes('|') && !row0.av && /Tanzanite fang/.test(row0.k!));
});

test('virtual levels are the lit face of a toggle', () => {
  const ui = playerCardUi(card, { sectionKey: 'you', cas: false });
  const t = walk(ui).find((x) => x.t === 'toggle') as Extract<Node, { t: 'toggle' }>;
  assert.ok(texts(t.off).includes('99'));
  assert.ok(!texts(t.off).includes('126'));
  assert.ok(texts(t.lit).includes('126'));
  assert.equal(virtualLevel(13_034_431), 99);
  assert.equal(virtualLevel(200_000_000), 126);
});

test('Compare with me: only for someone else, and never for a hiscores card', () => {
  const has = (ui: Node) => texts(ui).length > 0 && walk(ui).some((x) => x.t === 'button' && x.label === 'Compare with me');
  assert.ok(has(playerCardUi(card, { sectionKey: 'lookup', cas: true, me: 'Lynx Titan' })));
  assert.ok(!has(playerCardUi(card, { sectionKey: 'lookup', cas: true, me: 'drenvox MDPS ' })));
  const hiscores = { ...card, source: 'hiscores' as const, fetchedAt: '2026-10-12T09:00:00.000Z' };
  const ui = playerCardUi(hiscores, { sectionKey: 'lookup', cas: true, me: 'Lynx Titan' });
  assert.ok(!has(ui));
  assert.ok(!walk(ui).some((x) => x.t === 'slot'), 'no log and no CAs for a hiscores card');
  assert.ok(texts(notFoundUi('Nobody')).includes('Nobody'));
});

test('milestones wear their subject', () => {
  assert.equal(milestoneSubject('500 Zulrah KC'), 'Zulrah');
  assert.equal(milestoneSubject('50M Attack XP'), 'Attack');
  assert.equal(milestoneSubject('99 Attack'), 'Attack');
});

const cas: CaLookup = {
  tiers: ['Easy', 'Medium', 'Hard'],
  earned: 120,
  nextTier: 'Hard',
  nextAt: 200,
  perTier: [
    { done: 2, total: 2 },
    { done: 1, total: 2 },
    { done: 0, total: 1 },
  ],
  monsters: [
    {
      name: 'Vorkath',
      done: 1,
      total: 3,
      tasks: [
        { n: 'Dodge', t: 1, y: null, d: false, x: 'Dodge it' },
        { n: 'Speed', t: 2, y: 'Speed', d: false, x: null },
        { n: 'Kill', t: 1, y: null, d: true, x: null },
      ],
    },
    { name: 'Zulrah', done: 2, total: 2, tasks: [{ n: 'Snake', t: 0, y: null, d: true, x: null }, { n: 'Snake 2', t: 0, y: null, d: true, x: null }] },
  ],
};

test('CAs: the switches reload the view with their filter; a tier drops bosses without one', () => {
  const ui = casUi('Drenvox mdps', cas, { tier: 1, byTask: false, missingOnly: false });
  assert.ok(texts(ui).includes('Medium'), 'reached the tier before the next one');
  const folds = walk(ui).filter((x) => x.t === 'fold');
  assert.equal(folds.length, 1, 'Zulrah has no Medium task');
  const reloads = actions(ui).filter((a): a is Extract<Action, { a: 'load' }> => a.a === 'load');
  assert.ok(reloads.every((a) => a.v === 'cas' && a.into === 'cas'));
  assert.ok(reloads.some((a) => a.args?.tier === '-1'), 'clicking the picked tier clears it');
  assert.ok(reloads.some((a) => a.args?.mode === 'task'));

  const missing = casUi('Drenvox mdps', cas, { tier: -1, byTask: true, missingOnly: true });
  assert.deepEqual(
    texts(missing).filter((s) => /^[✗✓] /.test(s) && !s.endsWith('Missing only')),
    ['✗ Dodge', '✗ Speed'],
  );
});

test('compare: headline rows lead in orange, then the biggest gaps', () => {
  const them = shapePlayerCard({ ...input, rsn: 'Lynx Titan', totalLevel: 2376, bosses: [{ key: 'vorkath', kc: 10 }] });
  const ui = compareUi(card, them);
  const total = walk(ui).find((x) => x.t === 'grid' && texts(x)[0] === 'Total level') as Extract<Node, { t: 'grid' }>;
  assert.deepEqual(
    total.c.map((c) => (c.t === 'text' ? c.color : null)),
    ['muted', 'white', 'brand'],
  );
  assert.ok(walk(ui).some((x) => x.t === 'button' && x.on?.a === 'site' && x.on.path === '/compare?a=Drenvox%20mdps&b=Lynx%20Titan'));
});

test('goals: remove posts the id, and the form only offers log pages once the log is synced', () => {
  const goals: GoalView[] = [
    { id: 4, kind: 'skill', metric: 'slayer', target: 99, label: '99 Slayer', current: 4_000_000, of: 13_034_431, text: 'Lv 87 / 99', done: false, due: null },
  ];
  const ui = goalsUi(goals, null);
  const menus = walk(ui).flatMap((n) => (n as { menu?: { on: Action }[] }).menu ?? []);
  assert.ok(menus.some((m) => m.on.a === 'post' && m.on.act === 'goal-remove' && m.on.args?.id === '4'), 'remove is on the row menu');
  assert.ok(walk(ui).some((n) => n.t === 'icon' && n.glyph === 'close' && n.tip === 'Remove goal' && (n.on as Action).a === 'flip'), 'a visible remove x');
  assert.ok(texts(ui).includes('Remove 99 Slayer?') && walk(ui).some((n) => n.t === 'button' && n.label === 'No'), 'asks inline first');
  assert.ok(JSON.stringify(ui).includes('+ New goal'));
  const kinds = (pages: string[]) =>
    texts(goalFormUi('skill', pages)).filter((s) => ['Skill level', 'Boss kills', 'Log page'].includes(s));
  assert.deepEqual(kinds([]), ['Skill level', 'Boss kills']);
  assert.deepEqual(kinds(['Zulrah']), ['Skill level', 'Boss kills', 'Log page']);
  const clog = goalFormUi('clog', ['Zulrah']);
  assert.ok(!walk(clog).some((x) => x.t === 'input' && x.name === 'target'), 'a log page has no target');
  assert.equal(dueOnFrom('30', new Date('2026-10-01T10:00:00Z')), '2026-10-31');
  assert.equal(dueOnFrom(''), null);
});

test('clans: members open in Lookup, compare only when offered, search rows open the clan', () => {
  const ui = clanCardUi(
    {
      slug: 'theafkspot',
      name: 'The AFK Spot',
      logoUrl: 'https://example.com/logo.png',
      members: 144,
      activeThisWeek: 60,
      weekHours: 512.4,
      totalEhp: 9000,
      totalEhb: 4000,
      topWeek: [{ rsn: 'Zezima', hours: 20.5 }],
      topPlayers: [{ rsn: 'Zezima', overallXp: 4_600_000_000 }],
      clog: null,
      highlights: [],
      competitions: [{ type: 'boss', metric: 'vorkath', label: 'Vorkath' }],
    },
    false, false, false, true,
  );
  assert.ok(!JSON.stringify(ui).includes('http'), 'the clan logo URL never reaches the plugin');
  assert.ok(actions(ui).some((a) => a.a === 'lookup' && a.rsn === 'Zezima'));
  assert.ok(!walk(ui).some((x) => x.t === 'button'));
  assert.ok(texts(ui).includes('BOTW') && texts(ui).includes('Vorkath'));
  assert.ok(walk(ui).some((x) => x.t === 'icon' && x.boss === 'vorkath'), 'the boss in its own picture');
  const mark = walk(ui).find((n) => n.t === 'img' && n.src.includes('kind=logo')) as Extract<Node, { t: 'img' }>;
  assert.equal(mark.rad, 8);
  assert.equal(mark.motion, true, 'an uploaded clan logo may animate without the banner boost gate');
  assert.ok(actions(clanSearchUi('afk', [{ slug: 'theafkspot', name: 'The AFK Spot' }])).some((a) => a.a === 'load' && a.v === 'clan'));
});

test('a creator space in the panel: its name and page, never members, a week or "Compare with my clan"', () => {
  const card = {
    slug: 'cool-streamer',
    name: 'Cool Streamer',
    kind: 'creator' as const,
    logoUrl: null,
    members: 0,
    activeThisWeek: 0,
    weekHours: 0,
    totalEhp: 0,
    totalEhb: 0,
    topWeek: [],
    topPlayers: [],
    clog: null,
    highlights: [],
    competitions: [],
  };
  // Even asked to offer the compare button, a space's card has none.
  const ui = clanCardUi(card, true);
  const all = texts(ui).join(' | ');
  assert.ok(all.includes('Cool Streamer'));
  assert.ok(all.includes('Events by Cool Streamer on Anvil'));
  assert.ok(!/member|clan|this week/i.test(all), all);
  assert.ok(!walk(ui).some((x) => x.t === 'button'), 'no compare button');
  assert.ok(actions(ui).some((a) => a.a === 'site' && a.path === '/s/cool-streamer'));
  // An ordinary clan's card is unchanged: members line and the compare button when offered.
  const clan = clanCardUi({ ...card, kind: 'clan', slug: 'afk', name: 'The AFK Spot', members: 12 }, true);
  assert.ok(texts(clan).includes('12') && texts(clan).includes('members'), 'the members tile');
  assert.ok(walk(clan).some((x) => x.t === 'button' && x.label === 'Compare with my clan'));
});

test('recent drops point at the Feed tab: a link for a plugin that can open it, a hint for an older one', () => {
  const card = {
    slug: 'afk', name: 'The AFK Spot', kind: 'clan' as const, logoUrl: null, members: 3, activeThisWeek: 0,
    weekHours: 0, totalEhp: 0, totalEhb: 0, topWeek: [], topPlayers: [], clog: null, competitions: [],
    highlights: [{ itemId: 26235, label: 'Masori mask', kind: 'drop', at: '2026-11-04T10:00:00Z', rsn: 'Titoo' }],
  } as unknown as Parameters<typeof clanCardUi>[0];
  const link = clanCardUi(card, false, true, true);
  assert.ok(actions(link).some((a) => a.a === 'tab' && a.tab === 'feed'));
  const hint = clanCardUi(card, false, true, false);
  assert.ok(!actions(hint).some((a) => a.a === 'tab'));
  assert.ok(texts(hint).includes('The full list, live, is in the Feed tab.'));
});

// ---- The board's tiles page and the Teams page ------------------------------------------------

import { type BoardContext, type BoardTile, TILE_PROGRESS_VIEW, boardRowsUi, boardUi, claimLine, filterTiles, isManual, tileDetailUi, tileProgressUi, trackingLines } from '../src/lib/pluginUi/boardUi';
import { rosterUi, teamLine } from '../src/lib/pluginUi/teamsUi';

const tileOf = (id: number, extra: Partial<BoardTile> = {}): BoardTile =>
  ({
    tileId: id,
    position: id,
    label: `Tile ${id}`,
    description: null,
    points: 10,
    tier: null,
    tierKey: null,
    category: null,
    tileType: 'drop',
    statType: null,
    statName: null,
    statLabel: null,
    itemIds: [1],
    trackedItems: [{ itemId: 1, name: 'Thing' }],
    requiredAmount: 1,
    requirement: null,
    howItCounts: null,
    sources: [],
    autoTrackDisabled: 0,
    complete: false,
    ...extra,
  }) as BoardTile;

const boardOf = (tiles: BoardTile[], readOnly = false) =>
  ({ eventId: 7, name: 'Bingo', readOnly, tilesRevealed: true, tiles, teams: [{ teamId: 1, name: 'Red', color: '#ff0000', completedTileIds: [2] }] }) as never;
const ctxOf = (extra: Partial<BoardContext> = {}): BoardContext => ({ eventId: 7, claimBlock: null, pins: [], progress: new Map(), boardPath: '/c/afk/events/7', ...extra });
const state = { event: 0, pre: false, q: '', status: 'all' as const, page: 0 };

test('board search: a category name brings its tiles first; nicknames find bosses; statuses split open tiles', () => {
  const tiles = [
    tileOf(1, { label: 'Big hilt energy', sources: ['General Graardor'], category: 'GWD' }),
    tileOf(2, { label: 'Tombs of Amascut purple', complete: true }),
    tileOf(3, { label: 'Zulrah scales', category: 'PvM' }),
    tileOf(4, { label: 'Barrows set', tileType: 'drop', itemRequirements: [{ itemId: 5, name: 'Ahrim hood', requiredAmount: 1, currentAmount: 0, group: 'Ahrim', groupRequire: 0 }] }),
  ];
  const progress = new Map([[3, { current: 20, goal: 100 }]]);
  assert.deepEqual(filterTiles(tiles, 'graardor', 'all', false, progress).map((t) => t.tileId), [1]);
  assert.deepEqual(filterTiles(tiles, 'toa', 'all', false, progress).map((t) => t.tileId), [2]);
  assert.deepEqual(filterTiles(tiles, 'pvm', 'all', false, progress).map((t) => t.tileId), [3]);
  assert.deepEqual(filterTiles(tiles, 'set', 'all', false, progress).map((t) => t.tileId), [4]);
  assert.deepEqual(filterTiles(tiles, '', 'open', false, progress).map((t) => t.tileId), [1, 3, 4]);
  assert.deepEqual(filterTiles(tiles, '', 'progress', false, progress).map((t) => t.tileId), [3]);
  assert.deepEqual(filterTiles(tiles, '', 'new', false, progress).map((t) => t.tileId), [1, 4]);
  assert.deepEqual(filterTiles(tiles, '', 'closest', false, progress)[0].tileId, 3);
  assert.deepEqual(filterTiles(tiles, '', 'done', true, progress), [], 'nothing is done before the start');
});

test('board rows: fifteen a page, every page and detail carried as a pane, and the menu claims or says why not', () => {
  const tiles = Array.from({ length: 20 }, (_, i) => tileOf(i + 1));
  const first = boardRowsUi(boardOf(tiles), state, ctxOf());
  assert.ok(texts(first).includes('1–15 of 20'));
  const rows = walk((first as Extract<Node, { t: 'slot' }>).c).filter((x) => x.menu);
  assert.equal(rows.length, 15);
  assert.deepEqual(rows[0].on, { a: 'pane', into: 'tile', pane: 't:1' });
  const panes = (first as Extract<Node, { t: 'slot' }>).panes!;
  assert.deepEqual(Object.keys(panes).length, 2 + 20, 'two pages and a detail per tile');
  const next = walk(first).find((x) => x.t === 'button' && x.label === 'Next ›') as Extract<Node, { t: 'button' }>;
  assert.deepEqual(next.on, { a: 'pane', into: 'tile', pane: 'p1' });
  const back = (id: number) => (walk(panes[`t:${id}`]).find((x) => x.tip === 'Return to the searchable tile list') as { on: unknown }).on;
  assert.deepEqual(back(17), { a: 'pane', into: 'tile', pane: 'p1' }, 'a tile goes back to its own page');
  const opened = boardRowsUi(boardOf(tiles), state, ctxOf(), tiles[16]);
  const shown = walk((opened as Extract<Node, { t: 'slot' }>).c);
  const backRow = shown.find((x) => x.tip === 'Return to the searchable tile list') as { on: unknown } | undefined;
  assert.ok(backRow, 'opened on a tile, the detail shows first');
  assert.deepEqual(back(17), backRow.on);
  assert.deepEqual(rows[0].menu!.map((m) => m.label), ['I’m going for this', 'I’m going for this, with a note…', 'Track on screen']);
  const prev = walk(first).find((x) => x.t === 'button' && x.label === '‹ Previous') as Extract<Node, { t: 'button' }>;
  assert.equal(prev.off, true);

  const readOnly = boardRowsUi(boardOf(tiles, true), state, ctxOf({ claimBlock: 'Join this event to claim tiles.', pins: null }));
  assert.deepEqual(walk(readOnly).find((x) => x.menu)!.menu, [{ label: 'Join this event to claim tiles.' }]);
  const page = boardUi(boardOf(tiles, true), state, ctxOf({ claimBlock: 'Join this event to claim tiles.' }), readOnly);
  assert.ok(texts(page).includes('Click for details, join this event to claim tiles.'));
});

test('tile detail: claim buttons, the pin (and its limit), the site link, and an error from the claim', () => {
  const t = tileOf(5, { claims: [{ name: 'Alice', note: 'tonight', mine: false }] });
  const ui = tileDetailUi(boardOf([t]), t, state, ctxOf({ pins: [1, 2] }), 'Slow down a moment and try again.');
  const all = texts(ui);
  assert.ok(all.includes('Slow down a moment and try again.'));
  assert.ok(all.includes('Alice (tonight)'));
  const pin = walk(ui).find((x) => x.t === 'button' && x.label === 'Track on screen')!;
  assert.deepEqual(pin.on, { a: 'pin', event: 7, tile: 5, on: true, then: { a: 'load', v: 'board', args: { event: '0', pre: '', q: '', status: 'all', page: '0', part: 'rows', tile: '5' }, into: 'tiles' } });
  const claim = walk(ui).find((x) => x.t === 'button' && x.label === 'Add note…')!;
  assert.equal(claim.on?.a === 'post' && claim.on.ask?.startsWith('Note for your team'), true);
  assert.ok(walk(ui).some((x) => x.on?.a === 'site' && x.on.path === '/c/afk/events/7?tile=5'));

  const full = tileDetailUi(boardOf([t]), t, state, ctxOf({ pins: [1, 2, 3] }));
  assert.ok(texts(full).some((s) => s.startsWith('You\'re already tracking 3 tiles')));
  assert.equal(claimLine([{ name: 'Bob', note: null, mine: false }, { name: 'Me', note: null, mine: true }]), 'Planning: You, Bob');
});

test('tile detail: its progress is a self-loading slot holding the block, so plugin 1.17.3 refreshes the count', () => {
  const t = tileOf(5, { tileType: 'gain', requiredAmount: 25 });
  const ctx = ctxOf({ progress: new Map([[5, { current: 15, goal: 25 }]]) });
  const ui = tileDetailUi(boardOf([t]), t, state, ctx);
  const slot = walk(ui).find((x) => x.t === 'slot' && (x as { id?: string }).id === 'progress') as Extract<Node, { t: 'slot' }> | undefined;
  assert.ok(slot, 'the detail carries slot progress');
  assert.deepEqual(slot.load, { a: 'load', v: TILE_PROGRESS_VIEW, args: { event: '0', pre: '', q: '', status: 'all', page: '0', tile: '5' } });
  // The placeholder is the block itself (never a "Loading"), and the view answers that same block.
  assert.deepEqual(slot.c, tileProgressUi(boardOf([t]), t, state, ctx));
  assert.ok(texts(slot.c).includes('15 of 25'));
  const live = walk(slot.c).find((x) => (x as { live?: unknown }).live) as { live: unknown } | undefined;
  assert.deepEqual(live?.live, { tile: 5, cur: 15, goal: 25, fmt: 'raw' }, 'the live count sits inside the slot');
  // The proofs stay their own slot, outside the block.
  assert.ok(!walk(slot.c).some((x) => x.t === 'slot'));
  assert.ok(walk(ui).some((x) => x.t === 'slot' && (x as { id?: string }).id === 'proofs'));
  // A preview has no counts to keep current: the block is inline.
  const pre = tileDetailUi(boardOf([t]), t, { ...state, pre: true }, ctx);
  assert.ok(!walk(pre).some((x) => x.t === 'slot'));
});

test('tracking lines: sets say how much of each is needed and what is done', () => {
  const t = tileOf(9, {
    itemRequirements: [
      { itemId: 1, name: 'Hood', requiredAmount: 1, currentAmount: 1, group: 'Ahrim', groupRequire: 0 },
      { itemId: 2, name: 'Top', requiredAmount: 1, currentAmount: 1, group: 'Ahrim', groupRequire: 0 },
      { itemId: 3, name: 'Skirt', requiredAmount: 1, currentAmount: 0, group: 'Karil', groupRequire: 0 },
    ],
  });
  assert.deepEqual(trackingLines(t), ['Ahrim set — all 2, done:', '  ✓ Hood', '  ✓ Top', 'Karil set — all 1:', '  1× Skirt']);
});

test('teams: the ranked list opens a team; a team page goes back; search rows open the player', () => {
  const team = { teamId: 3, name: 'Red', color: '#ff0000', rank: 1, score: '9 tiles', members: 12, yours: true };
  assert.equal(teamLine(team), '#1, 9 tiles, 12 members');
  const overview = rosterUi({ mode: 'teams', page: 1, pageSize: 25, total: 1, pages: 1, teams: [team], yourTeam: null, unplaced: 0 }, { event: 7, team: 0, page: 1, back: 1 });
  assert.ok(actions(overview).some((a) => a.a === 'load' && a.args?.team === '3'));
  const members = rosterUi(
    { mode: 'members', page: 1, pageSize: 25, total: 1, pages: 1, team, players: [{ name: 'Cap', teamId: 3, teamName: 'Red', teamColor: '#ff0000', rank: null, score: null, captain: true, you: false }] },
    { event: 7, team: 3, page: 1, back: 2 },
  );
  assert.ok(actions(members).some((a) => a.a === 'load' && a.args?.team === '0' && a.args?.page === '2'), 'back lands on the overview page it came from');
  assert.ok(actions(members).some((a) => a.a === 'lookup' && a.rsn === 'Cap'));
  assert.ok(texts(members).includes('Captain'));
});

test('players board: your accounts off the page show (three, then +N), and search hits carry their rank', () => {
  const pl = (name: string, rank: number, you = false) => ({ name, teamId: rank, teamName: name, teamColor: '#fff', rank, score: `${rank} tiles`, captain: false, you });
  const yours = [pl('Alt1', 40, true), pl('Alt2', 41, true), pl('Alt3', 90, true), pl('Alt4', 99, true)];
  const page = rosterUi(
    { mode: 'players', page: 1, pageSize: 25, total: 170, pages: 7, players: [pl('Top', 1)], you: yours[0], yours },
    { event: 7, team: 0, page: 1, back: 1 },
  );
  const t = texts(page);
  assert.ok(t.includes('Your accounts'));
  assert.ok(t.includes('Alt3') && !t.includes('Alt4'));
  assert.ok(t.includes('+1 more'));
  assert.ok(t.includes('170 players'));
  const search = rosterUi(
    { mode: 'search', query: 'zez', page: 1, pageSize: 25, total: 1, pages: 1, ranked: true, players: [pl('Zezima', 12)] },
    { event: 7, team: 0, page: 1, back: 1 },
  );
  assert.ok(texts(search).includes('#12'), 'ranked on a players board');
  assert.ok(!texts(search).some((s) => s.includes('Not on a team')));
});

test('clan search: a boosted name wears its own dark look as-is on the panel, else the adapted main look', () => {
  const textOf = (n: Node): Record<string, unknown> | null => {
    const found = JSON.stringify(n).match(/\{"t":"text","s":"Dim Clan"[^}]*\}/);
    return found ? (JSON.parse(found[0]) as Record<string, unknown>) : null;
  };
  const style = { stops: ['#101010', '#202020'] as `#${string}`[] };
  const adapted = textOf(clanSearchUi('dim', [{ slug: 'dim', name: 'Dim Clan', boostLevel: 1, boostNameStyle: style }]));
  assert.ok(adapted && adapted.color !== '#101010', 'too dark for the panel: lifted');
  const own = textOf(clanSearchUi('dim', [{ slug: 'dim', name: 'Dim Clan', boostLevel: 1, boostNameStyle: { ...style, dark: { stops: ['#303030', '#404040'] } } }]));
  assert.equal(own?.color, '#303030');
  assert.deepEqual(own?.grad, ['#303030', '#404040']);
});

// RACE_FIXTURES=<dir> also writes the Feed, You and Lookup views for the plugin's offscreen render
// test (RacePanelRenderTest), beside the race and Clan-tab ones.
if (process.env.RACE_FIXTURES) {
  const dir = process.env.RACE_FIXTURES;
  const write = (name: string, ui: Node) => writeFileSync(`${dir}/${name}.json`, JSON.stringify({ ui }));
  const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const later = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

  const m = (id: number, rsn: string, kind: string, extra: Partial<Parameters<typeof momentRow>[0]>) =>
    momentRow({ id, rsn, kind, itemId: null, itemName: null, quantity: 1, valueGp: null, source: null, teamId: null, occurredAt: ago(id * 3), ...extra }, {
      team: { name: id % 2 ? 'Jade' : 'Ruby', color: id % 2 ? '#5fd35f' : '#ff8f8f' },
      reacts: { tally: () => ({ n: id + 3, mine: false }), act: () => ({ a: 'post', act: 'react-row' }) },
    });
  const scopes = [
    { kind: 'clan' as const, id: 1, slug: 'iron-forge', name: 'Iron Forge' },
    { kind: 'event' as const, id: 5, name: 'Autumn Bingo' },
  ];
  write('feed', feedTabUi({
    scopes, current: scopes[1], pane: 'feed', chatAvailable: true, filter: 'all', teamId: 2,
    rows: [
      m(1, 'Lab~Field4', 'drop', { itemId: 20997, itemName: 'Twisted bow', valueGp: 1_400_000_000 }),
      completionRow({ tileId: 3, teamId: 1, label: 'Kill 5 bosses', who: 'Lab~Field9', team: { name: 'Iron Lads', color: '#4aa3ff' }, at: ago(5) }),
      m(4, 'Drenvox', 'pet', { itemId: 21992, itemName: 'Vorki' }),
      m(5, 'Lab~Field7', 'drop', { itemId: 21907, itemName: "Vorkath's head", valueGp: 900_000, run: { n: 12 } }),
      m(6, 'Lab~Field24', 'level', { itemName: 'Slayer', quantity: 99 }),
      m(7, 'Lab~Field88', 'death', { source: 'Vorkath' }),
    ],
    floorNote: '+214 smaller drops in the last minute',
  }));

  const rich: PlayerCard = {
    ...card,
    rsn: 'Drenvox',
    displayCase: [
      { id: 1, kind: 'kc', itemId: 0, statKey: 'vorkath', headline: '1,204 KC', name: 'Vorkath', source: null },
      { id: 2, kind: 'pb', itemId: 0, statKey: '4:theatre_of_blood', headline: '17:42.6', name: 'ToB, 4 players', source: null },
      { id: 3, kind: 'drop', itemId: 20997, statKey: null, headline: null, name: 'Twisted bow', source: 'Chambers of Xeric' },
      { id: 4, kind: 'clog', itemId: 21992, statKey: null, headline: null, name: 'Vorki', source: 'Vorkath' },
    ],
  };
  const h2h = (id: number, status: 'pending' | 'active', side: 'challenger' | 'opponent', them: string, me: number, they: number) => ({
    id, kind: 'kc' as const, label: 'Vorkath kills', sentence: `${status === 'pending' ? 'Vorkath' : 'Zulrah'} kills, 7 days`, status, durationMin: 10_080, side,
    me: { rsn: 'Drenvox', score: me, hitAt: null }, them: { rsn: them, playerId: id, score: they, hitAt: null },
    createdAt: ago(60), respondBy: later(20 * 60), startedAt: ago(60), endsAt: later(2 * 24 * 60), finishedAt: null, outcome: null, resultLine: null,
    myPublic: true, isPublic: true, cancelAsked: null, itemIds: [], statKey: status === 'pending' ? 'vorkath' : 'zulrah',
  });
  const goals: GoalView[] = [
    { id: 1, kind: 'skill', metric: 'slayer', target: 99, label: '99 Slayer', current: 10_200_000, of: 13_034_431, text: '96, 4.2m xp left', done: false, due: null },
    { id: 2, kind: 'boss', metric: 'vorkath', target: 500, label: '500 Vorkath', current: 312, of: 500, text: '312 / 500', done: false, due: null },
    { id: 3, kind: 'clog', metric: 'Barrows', target: 25, label: 'Barrows log', current: 22, of: 25, text: '22 / 25', done: false, due: { text: 'due in 2d', pace: null, tone: 'behind', days: 2, when: '14 Nov 2026' } },
    { id: 4, kind: 'clog', metric: 'Fight Caves', target: 1, label: 'Fire cape', current: 1, of: 1, text: '1 / 1', done: true, due: null },
  ] as GoalView[];
  write('you', col([
    playerCardUi(rich, { sectionKey: 'you', cas: true, own: true, slots: 4, afterTop: [h2hUi([h2h(1, 'pending', 'opponent', 'Lab~Field88', 0, 0), h2h(2, 'active', 'challenger', 'Lab~Field4', 41, 36)])] }),
    goalsUi(goals, null),
  ], { gap: 8 }));

  const them: PlayerCard = { ...card, rsn: 'Lab~Field146' };
  write('lookup-player', playerCardUi(them, { sectionKey: 'lookup', cas: true, me: 'Drenvox' }));
  const media = { avatar: true, avatarAnimated: false, banner: true, bannerAnimated: false, revision: 'x' };
  write('lookup-player-img', playerCardUi({ ...them, panelMedia: media }, { sectionKey: 'lookup', cas: true, me: 'Drenvox', images: true }));
  write('you-img', col([playerCardUi({ ...rich, panelMedia: media }, { sectionKey: 'you', cas: true, own: true, slots: 4, images: true, tint: '#c58cff' })], { gap: 8 }));
  const clog = playerCardUi(them, { sectionKey: 'lookup-clog', cas: true, me: 'Drenvox' });
  const tabs = walk(clog).find((x) => x.t === 'tabs') as Extract<Node, { t: 'tabs' }>;
  tabs.open = 'Log';
  write('lookup-clog', clog);
  write('lookup-clan', col([
    clanSearchUi('iron', [{ slug: 'iron-lads', name: 'Iron Lads', boostLevel: 2 }, { slug: 'iron-forge', name: 'Iron Forge' }, { slug: 'ironside', name: 'Ironside' }]),
    clanCardUi({
      slug: 'iron-lads', accent: '#d9822b', bannerUrl: null, name: 'Iron Lads', logoUrl: null, members: 212, activeThisWeek: 97, weekHours: 2010, totalEhp: 9000, totalEhb: 4000,
      topWeek: [{ rsn: 'Lab~Field9', hours: 52.1 }, { rsn: 'Lab~Field57', hours: 40.4 }, { rsn: 'Lab~Field24', hours: 38.8 }],
      topPlayers: [], clog: { average: 612, synced: 120 }, highlights: [],
      competitions: [{ type: 'boss', metric: 'vorkath', label: 'Vorkath' }],
    } as unknown as Parameters<typeof clanCardUi>[0], true),
  ], { gap: 8 }));
  const ironLads = {
    slug: 'iron-lads', name: 'Iron Lads', logoUrl: 'x', bannerUrl: 'x', members: 212, activeThisWeek: 97, weekHours: 2010, totalEhp: 9000, totalEhb: 4000,
    topWeek: [], topPlayers: [], clog: { average: 612, synced: 120 }, highlights: [], competitions: [{ type: 'boss', metric: 'vorkath', label: 'Vorkath' }],
  } as unknown as Parameters<typeof clanCardUi>[0];
  write('lookup-clan-img', clanCardUi(ironLads, true, false, false, true));
  write('lookup-clan-long', clanCardUi({
    ...ironLads, name: 'The Very Long Named Iron Clan of Gielinor and Beyond',
    competitions: [{ type: 'boss', metric: 'a', label: 'Chambers of Xeric Challenge Mode' }, { type: 'skill', metric: 'b', label: 'Runecrafting' }, { type: 'boss', metric: 'c', label: 'Theatre of Blood Hard Mode' }],
  } as unknown as Parameters<typeof clanCardUi>[0], true, false, false, true));
  write('feed-clan', feedTabUi({
    scopes: [scopes[0]], current: { ...scopes[0], banner: true, logo: true, mediaRevision: 'x' } as unknown as (typeof scopes)[0], pane: 'feed', chatAvailable: false, filter: 'all', teamId: null, images: true,
    rows: [m(1, 'Lab~Field4', 'drop', { itemId: 20997, itemName: 'Twisted bow', valueGp: 1_400_000_000 })],
  } as unknown as Parameters<typeof feedTabUi>[0]));
  write('lookup-clan-plain', clanCardUi({ ...ironLads, logoUrl: null, bannerUrl: null }, true, false, false, true));
}

test('display case: every pin kind shows its value, items keep a full-size icon', () => {
  const shown: PlayerCard = {
    ...card,
    displayCase: [
      { id: 1, kind: 'kc', itemId: 0, statKey: 'vorkath', headline: '1,204 KC', name: 'Vorkath', source: null },
      { id: 2, kind: 'pb', itemId: 0, statKey: '1:tob', headline: '17:42.6', name: 'ToB, 4 players', source: null },
      { id: 3, kind: 'drop', itemId: 20997, statKey: null, headline: null, name: 'Twisted bow', source: 'CoX', kc: 312, when: null },
      { id: 4, kind: 'clog', itemId: 21992, statKey: null, headline: null, name: 'Vorki', source: 'Vorkath', kc: null, when: '2026-11-01T10:00:00Z' },
      { id: 5, kind: 'clog', itemId: 4151, statKey: null, headline: null, name: 'Abyssal whip', source: 'Abyssal Demon', kc: null, qty: 3, when: '2026-10-01T10:00:00Z' },
      { id: 6, kind: 'clog', itemId: 11802, statKey: null, headline: null, name: 'Armadyl godsword', source: 'Kree', kc: null, when: null },
    ],
  };
  const t = texts(playerCardUi(shown, { sectionKey: 'you', cas: false }));
  for (const want of ['1,204 KC', '17:42.6', 'ToB, 4 players', '312 KC', 'Twisted bow', 'Nov 2026', 'Vorki', '×3 owned', 'Armadyl godsword']) assert.ok(t.includes(want), want);
  const ui = playerCardUi(shown, { sectionKey: 'you', cas: false });
  assert.ok(walk(ui).some((n) => n.t === 'icon' && n.item === 20997 && n.w === 36 && n.h === 32));
  const lucky = playerCardUi({ ...shown, displayCase: [{ ...shown.displayCase![2], luck: { text: 'Spooned, 54 KC (1/1,200)', tone: 'green' } }] }, { sectionKey: 'you', cas: false });
  assert.ok(texts(lucky).includes('Spooned, 54 KC (1/1,200)') && !texts(lucky).includes('312 KC'), 'the luck line outranks a bare KC');
  assert.ok(walk(lucky).some((n) => n.t === 'text' && n.s?.startsWith('Spooned') && n.color === '#6fdc6f'), 'spooned is green');
  assert.ok(!t.includes('Obtained') && !t.some((x) => x.startsWith('Obtained')), 'never the word Obtained');
  // Nothing known: the name in the normal small font, wrapped to the pin's width, with a tooltip.
  const nameNode = walk(ui).find((n) => n.t === 'text' && n.s === 'Armadyl godsword');
  assert.ok(nameNode && nameNode.t === 'text' && nameNode.font === 'small' && typeof nameNode.wrap === 'number' && nameNode.wrap <= 100 && nameNode.tip === 'Armadyl godsword');
  // A value never overflows: every pin text wraps at a width, not the whole panel.
  assert.ok(walk(ui).filter((n) => n.t === 'text' && n.font === 'bold' && ['Nov 2026', '312 KC'].includes(n.s ?? '')).every((n) => n.t === 'text' && typeof n.wrap === 'number'));
});

test('goals: name on its own line, progress and due muted, days left only when close', () => {
  const g = (id: number, label: string, days: number): GoalView => ({
    id, kind: 'skill', metric: 'slayer', target: 99, label, current: 2, of: 11, text: '2 / 11', done: false,
    due: { text: 'x', pace: null, tone: 'ok', days, when: '12 Nov 2027' },
  }) as GoalView;
  const runsOf = (ui: Node) => walk(ui).flatMap((n) => (n.t === 'text' && n.runs ? n.runs.map((r) => r.s) : []));
  const far = goalsUi([g(1, '99 Slayer', 369)], null);
  assert.ok(texts(far).includes('99 Slayer'));
  assert.ok(runsOf(far).join('').includes('2 / 11, due 12 Nov 2027') && !runsOf(far).join('').includes('days left'));
  assert.ok(runsOf(goalsUi([g(2, 'Barrows', 3)], null)).join('').includes('3 days left'));
  const done = goalsUi([{ ...g(3, 'Fire cape', 0), done: true } as GoalView], null);
  assert.ok(walk(done).some((n) => n.t === 'text' && n.s === 'Done' && n.chip));
});

test('clan card: heat gets its own card, the hottest streaks a bar each, and only 2+ week streaks wear a chip', () => {
  const ui = clanCardUi(
    {
      slug: 'afk', name: 'The AFK Spot', logoUrl: null, members: 174, activeThisWeek: 83, weekHours: 692, totalEhp: 0, totalEhb: 0,
      topWeek: [{ rsn: 'Taurak', hours: 68.6 }, { rsn: '1p Sweet', hours: 36.3 }],
      topPlayers: [{ rsn: 'SPOOKZ', overallXp: 555_200_000 }],
      clog: null, highlights: [], competitions: [],
      heat: { on: 76, total: 174, pct: 44, weeks: [30, 35, 40, 44], change: 6 },
      streaks: { '1p Sweet': 3, SPOOKZ: 13 },
      hottest: [{ rsn: 'SPOOKZ', weeks: 13 }, { rsn: '1p Sweet', weeks: 3 }],
    },
    false,
  );
  const all = texts(ui);
  assert.ok(all.includes('Clan heat') && all.includes('44%') && all.includes('up 6 from last week'));
  assert.ok(walk(ui).some((x) => x.t === 'segs' && x.c.length === 4), 'the last weeks as a strip');
  assert.ok(all.includes('Hottest streaks') && all.includes('13 wk') && all.includes('3 wk'));
  assert.ok(!all.some((t) => /^1 ?wk$/.test(t)), 'no one-week marks');
  assert.ok(walk(ui).filter((x) => x.t === 'bar').length >= 4, 'a bar per hottest streak and per player this week');
});

test('tracking lines: a combo lists its parts with the team’s count on each', () => {
  const t = tileOf(20, { tileType: 'combo', comboLead: 'any one of', parts: [{ tileId: 21, label: 'Vorkath kills' }, { tileId: 22, label: 'Draconic visage' }, { tileId: 23, label: 'Any Brutus unique', what: 'Mooleta, Cow slippers' }] });
  const progress = new Map([[21, { current: 37, goal: 100 }], [22, { current: 1, goal: 1 }]]);
  assert.deepEqual(trackingLines(t, progress), ['Any one of:', '  Vorkath kills (37/100)', '  ✓ Draconic visage', '  Any Brutus unique', '    Mooleta, Cow slippers']);
  assert.equal(isManual(t), false, 'a combo is not a manual tile');
});

test('a log page: each mode’s best time and kills, the items, then luck only where it is known', () => {
  const ui = clogPageUi('Drenvox', {
    page: 'Brutus', obtained: 2, total: 4,
    items: [
      { id: 1, name: 'Mooleta', owned: true, quantity: 35, luck: { text: '35 in 1,378 kc, expected 27, lucky', tone: 'green' } },
      { id: 2, name: 'Moo-ve over boots', owned: true, quantity: 8, luck: { text: '8 in 1,378 kc, expected 11, a bit dry', tone: 'dry' } },
      { id: 3, name: 'Beef', owned: true, quantity: 1, luck: null },
      { id: 4, name: 'Bucket', owned: false, quantity: 0 },
    ],
    bests: [{ name: 'Brutus', time: '0:41.20', kc: 1166 }, { name: 'Demonic Brutus', time: '1:12.80', kc: 212 }],
  }, 'cat:Bosses', 1378);
  const t = texts(ui);
  for (const want of ['Personal bests', 'Brutus', '0:41.20', '1,166 kc', 'Demonic Brutus', '1:12.80', '212 kc', 'Luck']) assert.ok(t.includes(want), want);
  const chips = walk(ui).filter((n): n is Extract<Node, { t: 'text' }> => n.t === 'text' && !!n.chip);
  assert.deepEqual(chips.map((c) => c.s), ['35 in 1,378 kc, expected 27, lucky', '8 in 1,378 kc, expected 11, a bit dry']);
  assert.ok(!t.includes('Beef'), 'no rate or kills: no luck row');
  const bare = texts(clogPageUi('Drenvox', { page: 'Brutus', obtained: 0, total: 1, items: [{ id: 4, name: 'Bucket', owned: false, quantity: 0 }] }, 'main', null));
  assert.ok(!bare.includes('Personal bests') && !bare.includes('Luck'), 'nothing known: neither block');
});

test('display case: a pin with a luck read says its name, then how it went', () => {
  const ui = playerCardUi({
    ...card,
    displayCase: [{ id: 1, kind: 'clog', itemId: 27277, statKey: null, headline: null, name: "Tumeken's shadow", source: 'Tombs of Amascut', qty: 2, luck: { text: '2 in 200 kc, expected 0.5, mega spooned', tone: 'green' } }],
  }, { sectionKey: 'you', cas: false });
  const t = texts(ui);
  assert.ok(t.indexOf("Tumeken's shadow") < t.indexOf('2 in 200 kc, expected 0.5, mega spooned'));
  assert.ok(walk(ui).some((n) => n.t === 'icon' && n.item === 27277 && n.qty === 2), 'copies held on the icon');
});

test('You tab goals: a goals board’s goals sit with the rest, open ones as rows, the rest on the website', () => {
  const goal = (label: string, done = false) => ({ label, text: done ? 'Done' : '0 / 1', percent: done ? 100 : 0, done, dueText: null });
  // One board, no other goals: its goals are just goals, no board heading.
  const one = texts(goalsUi([], null, [{ eventId: 54, name: 'My goals', done: 0, goals: [goal('Augury / Dex')] }]));
  assert.ok(one.includes('Augury / Dex') && !one.includes('My goals') && !one.some((t) => t.startsWith('Nothing set yet')));
  assert.ok(one.includes('Open on the website'));
  // Two boards: each named, with its count; past five open goals the rest are on the site.
  const many = Array.from({ length: 7 }, (_, i) => goal(`Goal ${i}`));
  const two = texts(goalsUi([], null, [{ eventId: 54, name: 'My goals', done: 0, goals: many }, { eventId: 55, name: 'Pets', done: 1, goals: [goal('Pet', true)] }]));
  assert.ok(two.includes('My goals') && two.includes('Pets') && two.includes('0 of 7 done') && two.includes('2 more on the website'));
  assert.ok(!two.includes('Goal 5') && two.includes('Goal 4'));
});

test('You tab goals: a goals board’s goal wears the same picture as on the site', () => {
  assert.deepEqual(tileGameArt({ tileType: 'drop', trackedItemIds: '[27277]' }), { item: 27277 });
  assert.deepEqual(tileGameArt({ tileType: 'standard', trackedStat: 'level:slayer', statType: 'skill' }), { skill: 'slayer' });
  assert.deepEqual(tileGameArt({ tileType: 'standard', trackedStat: 'vorkath', statType: 'boss' }), { boss: 'vorkath' });
  assert.equal(tileGameArt({ tileType: 'standard' }), null);
  assert.equal(tileGameArt({ tileType: 'kill', targetNpcs: 'not json' }), null);
  const goal = { label: 'Maybe one day', text: 'Not yet', percent: 0, done: false, dueText: 'By 20 Jan', art: { item: 27277 } };
  const ui = goalsUi([], null, [{ eventId: 55, name: 'My goals', done: 0, goals: [goal, { ...goal, label: 'By hand', art: null }] }]);
  assert.equal(walk(ui).filter((n) => n.t === 'icon' && (n as { item?: number }).item === 27277).length, 1);
  assert.ok(texts(ui).includes('By hand'));
});

test('You tab goals: a couple of quick goals, or one done, point at the goals board they sit on', () => {
  const g = (id: number, label: string, done = false) => ({ id, kind: 'skill', metric: 'slayer', target: 99, dueOn: null, label, current: 1, of: 2, text: '1 / 2', done, due: null }) as unknown as GoalView;
  const nudge = (n: Node) => texts(n).some((t) => t.startsWith('These are on your goals board'));
  assert.ok(!nudge(goalsUi([g(1, '99 Slayer')], null, [], 54)), 'one goal under way: quiet');
  assert.ok(nudge(goalsUi([g(1, '99 Slayer'), g(2, '99 Agility')], null, [], 54)));
  assert.ok(nudge(goalsUi([g(1, '99 Slayer', true)], null, [], 54)));
  assert.ok(!nudge(goalsUi([g(1, 'a'), g(2, 'b')], null, [], null)), 'no board yet: nothing to open');
  const link = walk(goalsUi([g(1, 'a'), g(2, 'b')], null, [], 54)).find((x) => x.t === 'text' && (x as { s?: string }).s === 'Open your board') as { on?: unknown } | undefined;
  assert.deepEqual(link?.on, { a: 'site', path: '/goals/54' });
});
