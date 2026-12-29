// The plugin's Lookup and You tabs are built by the site (lib/pluginUi/views) and only drawn by the
// plugin. This drives the views and the goal actions against a real database, as the route would.
//
// Run: npx tsx --test tests/plugin-ui-views.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import type { Node } from '../src/lib/pluginUi/nodes.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('plugin-ui-views');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let V: typeof import('../src/lib/pluginUi/views.ts');

const TOKEN = 'ui-token';

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  V = await import('../src/lib/pluginUi/views.ts');

  const [me] = await db.insert(s.players).values({ displayName: 'Me' }).returning();
  await db.insert(s.users).values({ displayName: 'me', discordId: 'disc-me', pluginTokenHash: tokenHash(TOKEN), playerId: me.id });
  const [mine] = await db.insert(s.accounts).values({ playerId: me.id, rsn: 'Ui Main', rsnNormalized: 'ui main', claimedAt: new Date().toISOString() }).returning();
  await db.insert(s.memberClog).values({ accountId: mine.id, obtained: 1, total: 1600, pagesSynced: 1, pagesTotal: 1, syncedAt: new Date().toISOString() });
  await db.insert(s.memberClogItems).values({ accountId: mine.id, itemId: 12921, pageName: 'Zulrah', quantity: 1 });

  const [other] = await db.insert(s.players).values({ displayName: 'Other' }).returning();
  await db.insert(s.accounts).values({ playerId: other.id, rsn: 'Ui Shared', rsnNormalized: 'ui shared', claimedAt: new Date().toISOString() });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const req = (headers: Record<string, string> = {}) => new Request('http://site/api/plugin/ui', { headers });
const asMe = () => req({ Authorization: `Bearer ${TOKEN}`, 'X-RSN': 'Ui Main' });

function texts(n: Node): string[] {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    const o = x as Record<string, unknown>;
    if (o.t === 'text' && typeof o.s === 'string') out.push(o.s);
    if (o.t === 'button' && typeof o.label === 'string') out.push(o.label);
    Object.values(o).forEach(walk);
  };
  walk(n);
  return out;
}

test('a character is anyone’s card, and its owner’s', async () => {
  const shared = await V.pluginView(req(), 'player', { rsn: 'Ui Shared' });
  assert.ok(texts(shared!.ui).includes('Ui Shared'));

  const mine = await V.pluginView(asMe(), 'player', { rsn: 'Ui Main' });
  assert.ok(texts(mine!.ui).includes('Ui Main'));
  assert.ok(!texts(mine!.ui).some((t) => t.startsWith('Not on Anvil')));
});

test('You: your own private card with goals; nobody logged in gets a line, not a card', async () => {
  const you = await V.pluginView(asMe(), 'you', {});
  assert.ok(texts(you!.ui).includes('Ui Main'));
  assert.ok(texts(you!.ui).includes('Goals'));
  assert.ok(!texts(you!.ui).some((t) => t.startsWith('Log in to a character that is yours')), 'it is yours, so goals are kept');
  const nobody = await V.pluginView(req({ Authorization: `Bearer ${TOKEN}` }), 'you', {});
  assert.deepEqual(texts(nobody!.ui), ['Log in to a character to see your card.']);
});

test('goals: add from the form, then remove; someone else’s character can’t keep goals', async () => {
  const form = await V.pluginView(asMe(), 'goal-new', { kind: 'clog' });
  assert.ok(texts(form!.ui).includes('Log page'), 'the log is synced, so pages are offered');

  const added = await V.pluginAct(asMe(), 'goal-add', { kind: 'skill' }, { metric: 'slayer', target: '99', due: '30' });
  assert.ok(texts(added!.ui).includes('99 Slayer'));
  // A simple goal is a tile on the character's "My goals" board (lib/goals).
  const [acct] = await db.select().from(s.accounts).where(eq(s.accounts.rsn, 'Ui Main'));
  const [goal] = await (await import('../src/lib/goals.ts')).listGoals(acct.id);
  assert.match(goal.dueOn ?? '', /^\d{4}-\d{2}-\d{2}$/);

  const refused = await V.pluginAct(asMe(), 'goal-add', { kind: 'skill' }, { metric: 'notaskill', target: '99', due: '' });
  assert.ok(texts(refused!.ui).some((t) => t.length > 0 && !t.includes('Slayer') && t !== 'Goals' && t !== '+ Add goal'), 'the reason shows');

  const removed = await V.pluginAct(asMe(), 'goal-remove', { id: String(goal.id) }, {});
  assert.ok(!texts(removed!.ui).includes('99 Slayer'));

  const notMine = await V.pluginAct(req({ Authorization: `Bearer ${TOKEN}`, 'X-RSN': 'Ui Shared' }), 'goal-add', { kind: 'skill' }, { metric: 'slayer', target: '99' });
  // Somebody else's character: every panel action is refused outright (lib/pluginForeign).
  assert.ok(texts(notMine!.ui).some((t) => t.startsWith('This character belongs to another Anvil player')));
});

test('a log page marks what is owned, faint for the rest', async () => {
  const page = await V.pluginView(asMe(), 'clog-page', { rsn: 'Ui Main', page: 'zulrah', back: 'cat:Bosses' });
  const icons: { item?: number; dim?: boolean }[] = [];
  const walk = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    const o = x as Record<string, unknown>;
    if (o.t === 'icon' && typeof o.item === 'number') icons.push(o as { item: number; dim?: boolean });
    Object.values(o).forEach(walk);
  };
  walk(page!.ui);
  assert.equal(icons.find((i) => i.item === 12921)?.dim, false);
  assert.ok(icons.some((i) => i.dim === true));
});

test('unknown views and actions are refused, so the plugin can only ask for what is listed', async () => {
  assert.equal(await V.pluginView(req(), 'admin', {}), null);
  assert.equal(await V.pluginAct(asMe(), 'delete-everything', {}, {}), null);
});

test('the board page: an enrolled player claims a tile from it, and the Teams page lists the team', async () => {
  const [clan] = await db.insert(s.hosts).values({ slug: 'uiboard', name: 'UI Board' }).returning();
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: 'Live Bingo', boardSize: 5, tilesRevealed: 1, startDate: new Date(Date.now() - 864e5).toISOString() })
    .returning();
  const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Red', color: '#ff0000' }).returning();
  const [fire] = await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Fire cape', tileType: 'drop', trackedItemIds: '[6570]' }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'Board Player' }).returning();
  await db.insert(s.users).values({ playerId: person.id, displayName: 'Board Player', discordId: 'ui-board', pluginTokenHash: tokenHash('ui-board-token') });
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Board Main', rsnNormalized: 'board main' }).returning();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
  await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: team.id, clanMemberId: seat.id, accountId: acct.id, name: 'Board Main' });
  const asPlayer = () =>
    new Request('https://example.test/api/plugin/ui', { headers: { Authorization: 'Bearer ui-board-token', 'X-RSN': 'Board Main', ...clanHeaders('uiboard') } });

  const page = await V.pluginView(asPlayer(), 'board', { event: '0', clan: 'uiboard', track: '1', pins: '' });
  assert.ok(texts(page!.ui).includes('1 tile'));
  assert.ok(texts(page!.ui).includes('Fire cape'));
  assert.ok(texts(page!.ui).includes('Click for details, right-click to claim.'));

  const claimed = await V.pluginAct(asPlayer(), 'claim', { event: '0', tile: String(fire.id), part: 'rows', clan: 'uiboard' }, { note: 'tonight' });
  assert.ok(texts(claimed!.ui).includes('Your note: “tonight”'), JSON.stringify(texts(claimed!.ui)));
  assert.ok(texts(claimed!.ui).includes('Change note…'));
  const dropped = await V.pluginAct(asPlayer(), 'unclaim', { event: '0', tile: String(fire.id), part: 'rows' }, {});
  assert.ok(texts(dropped!.ui).includes('Claim tile'));

  // Someone not on the board reads it, but can't claim on it.
  const outsider = await V.pluginView(req({ ...clanHeaders('uiboard') }), 'board', { event: String(ev.id) });
  assert.ok(texts(outsider!.ui).includes('Click for details, join this event to claim tiles.'));

  const teamsPage = await V.pluginView(asPlayer(), 'teams', { event: '0' });
  // One person a team: the roster ranks the players.
  assert.ok(texts(teamsPage!.ui).includes('Board Main'));
  const members = await V.pluginView(asPlayer(), 'teams', { event: String(ev.id), team: String(team.id), part: 'list' });
  assert.ok(texts(members!.ui).includes('Board Main'));

  // The Clan tab, off the same config the plugin polls: the board on the list, then its page.
  // An open-ended event (no end date) is running: the Clan tab reads it the way tracking does.
  const home = await V.pluginView(asPlayer(), 'home', { track: '1', pins: '' });
  assert.ok(texts(home!.ui).includes('Live Bingo'), JSON.stringify(texts(home!.ui)));
  const boardHome = await V.pluginView(asPlayer(), 'home', { open: 'board' });
  assert.ok(texts(boardHome!.ui).includes('All events'));
  assert.ok(texts(boardHome!.ui).includes('Closest to done'), JSON.stringify(texts(boardHome!.ui)));
  // From the page, "All tiles" comes back with a way home.
  const tilesPage = await V.pluginView(asPlayer(), 'board', { event: '0', back: 'board', backLabel: 'Live Bingo' });
  assert.ok(texts(tilesPage!.ui).includes('Live Bingo') && texts(tilesPage!.ui).includes('All tiles'));

  // A tile's detail keeps its progress in a self-loading slot (plugin 1.17.3 refreshes only those while
  // a tile is open): the view it loads answers the very block the pane carries inline.
  const detail = await V.pluginView(asPlayer(), 'board', { event: '0', tile: String(fire.id), track: '1', pins: '' });
  const find = (n: unknown, id: string): Record<string, unknown> | null => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) return n.map((x) => find(x, id)).find(Boolean) ?? null;
    const o = n as Record<string, unknown>;
    if (o.t === 'slot' && o.id === id) return o;
    return Object.entries(o).filter(([k]) => k !== 'panes').map(([, v]) => find(v, id)).find(Boolean) ?? null;
  };
  const slot = find(detail!.ui, 'progress') as { c: Node; load: { v: string; args: Record<string, string> } } | null;
  assert.ok(slot, 'the opened tile carries slot progress');
  assert.ok(texts(slot.c).includes('Fire cape'));
  const block = await V.pluginView(asPlayer(), slot.load.v, { ...slot.load.args, track: '1', pins: '' });
  assert.deepEqual(block!.ui, slot.c);
});

test('a race tile’s progress slot: the view answers the block its pane carries', async () => {
  const [clan] = await db.insert(s.hosts).values({ slug: 'uirace', name: 'UI Race' }).returning();
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: 'Live Race', format: 'tilerace', boardSize: 5, tilesRevealed: 1, startDate: new Date(Date.now() - 864e5).toISOString() })
    .returning();
  const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Blue', color: '#0000ff' }).returning();
  const [last] = await db.insert(s.tiles).values({ eventId: ev.id, position: 1, label: 'Finish line', tileType: 'drop', trackedItemIds: '[4151]', raceStep: 1, raceNext: [] }).returning();
  const [first] = await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Flax run', tileType: 'gain', trackedItemIds: '[1779]', requiredAmount: 25, raceStep: 0, raceNext: [last.id] }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'Race Player' }).returning();
  await db.insert(s.users).values({ playerId: person.id, displayName: 'Race Player', discordId: 'ui-race', pluginTokenHash: tokenHash('ui-race-token') });
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Race Main', rsnNormalized: 'race main' }).returning();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
  await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: team.id, clanMemberId: seat.id, accountId: acct.id, name: 'Race Main' });
  const asRacer = () =>
    new Request('https://example.test/api/plugin/ui', { headers: { Authorization: 'Bearer ui-race-token', 'X-RSN': 'Race Main', ...clanHeaders('uirace') } });

  const page = await V.pluginView(asRacer(), 'board', { event: '0', clan: 'uirace', track: '1', pins: '' });
  const race = JSON.stringify(page!.ui);
  assert.ok(race.includes('Tile race'), 'the race page');
  const pane = (page!.ui as { panes?: Record<string, Node> }).panes?.[`t:${first.id}`];
  assert.ok(pane, 'the open tile has its pane');
  const find = (n: unknown): Record<string, unknown> | null => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) return n.map(find).find(Boolean) ?? null;
    const o = n as Record<string, unknown>;
    if (o.t === 'slot' && o.id === 'progress') return o;
    return Object.values(o).map(find).find(Boolean) ?? null;
  };
  const slot = find(pane) as { c: Node; load: { v: string; args: Record<string, string> } } | null;
  assert.ok(slot, 'the race tile carries slot progress');
  assert.ok(texts(slot.c).includes('Flax run'));
  const block = await V.pluginView(asRacer(), slot.load.v, { ...slot.load.args, track: '1', pins: '' });
  assert.deepEqual(block!.ui, slot.c);
});

test('a tile’s proofs: the team’s list under the tile, images only for a plugin that draws them, and delete', async () => {
  process.env.S3_PUBLIC_BASE_URL = 'https://media.example';
  const [clan] = await db.insert(s.hosts).values({ slug: 'uiproofs', name: 'UI Proofs' }).returning();
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: 'Proof Bingo', boardSize: 5, tilesRevealed: 1, startDate: new Date(Date.now() - 864e5).toISOString() })
    .returning();
  const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Red', color: '#ff0000' }).returning();
  const [vork] = await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Vorkath KC', tileType: 'kill', requiredAmount: 5 }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'Proof Player' }).returning();
  await db.insert(s.users).values({ playerId: person.id, displayName: 'Proof Player', discordId: 'ui-proofs', pluginTokenHash: tokenHash('ui-proofs-token') });
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Proof Main', rsnNormalized: 'proof main' }).returning();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
  const [me] = await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: team.id, clanMemberId: seat.id, accountId: acct.id, name: 'Proof Main' }).returning();
  const [mate] = await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: team.id, name: 'Mate' }).returning();
  const [mine] = await db.insert(s.submissions).values({ tileId: vork.id, teamId: team.id, playerId: me.id, amount: 2, imageUrl: 'https://media.example/a.webp' }).returning();
  await db.insert(s.submissions).values({ tileId: vork.id, teamId: team.id, playerId: mate.id, amount: 1, imageUrl: null });
  const as = (extra: Record<string, string> = {}) =>
    new Request('https://example.test/api/plugin/ui', { headers: { Authorization: 'Bearer ui-proofs-token', 'X-RSN': 'Proof Main', ...clanHeaders('uiproofs'), ...extra } });

  // The tile's detail carries the slot that loads them.
  const board = await V.pluginView(as(), 'board', { event: '0', clan: 'uiproofs', tile: String(vork.id) });
  assert.ok(JSON.stringify(board!.ui).includes('"v":"proofs"'));

  const args = { ev: String(ev.id), tile: String(vork.id), event: '0', status: 'all', page: '0', q: '', pre: '' };
  const withImages = await V.pluginView(as({ 'X-Anvil-Panel-Images': '1' }), 'proofs', args);
  const json = JSON.stringify(withImages!.ui);
  assert.ok(texts(withImages!.ui).includes('Proof Main') && texts(withImages!.ui).includes('Mate'));
  assert.ok(texts(withImages!.ui).includes('2 KC'));
  assert.match(json, new RegExp(`"t":"img","src":"/api/plugin/proof-image/${mine.id}\\?t=1&s=`));
  assert.equal((json.match(/"act":"proof-delete"/g) ?? []).length, 2, 'only my own proof: the icon and its menu entry');
  const old = await V.pluginView(as(), 'proofs', args);
  assert.ok(!JSON.stringify(old!.ui).includes('"t":"img"'));
  assert.ok(texts(old!.ui).includes('View screenshot'));

  // The server decides: the teammate's proof can't go, mine can, and the answer is the tile again.
  const [theirs] = await db.select().from(s.submissions).where(eq(s.submissions.playerId, mate.id));
  const refused = await V.pluginAct(as(), 'proof-delete', { ...args, part: 'rows', id: String(theirs.id) }, { note: '' });
  assert.ok(texts(refused!.ui).includes('You can only remove your own proofs.'));
  const done = await V.pluginAct(as(), 'proof-delete', { ...args, part: 'rows', id: String(mine.id) }, { note: 'wrong boss' });
  assert.ok(texts(done!.ui).includes('Vorkath KC'));
  assert.equal(await db.query.submissions.findFirst({ where: eq(s.submissions.id, mine.id) }), undefined);
});

test('logging in with a clan vote open says so, until they vote', async () => {
  const [clan] = await db.insert(s.hosts).values({ slug: 'uivote', name: 'UI Vote', kind: 'clan' }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'Vote Player' }).returning();
  await db.insert(s.users).values({ playerId: person.id, displayName: 'Vote Player', discordId: 'ui-vote', pluginTokenHash: tokenHash('ui-vote-token') });
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Vote Main', rsnNormalized: 'vote main', claimedAt: new Date().toISOString() }).returning();
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' });
  const P = await import('../src/lib/clanPollsDb.ts');
  const poll = await P.createPoll({
    clanId: clan.id, question: 'What next?', options: [{ id: '1', type: 'skill', metric: 'agility' }, { id: '2', type: 'skill', metric: 'mining' }] as never, multi: false, hours: 24, channelId: null,
    resultMode: 'winner', topN: 1, make: 'ask', startAt: null, lengthDays: 7, templateCompetitionId: null, rosterOnly: true, copyMoney: false, createdById: null,
  });
  const { GET } = await import('../src/app/api/plugin/brief/route.ts');
  const lines = async () => {
    const r = await GET(new Request('https://example.test/api/plugin/brief', { headers: { Authorization: 'Bearer ui-vote-token', 'X-RSN': 'Vote Main', ...clanHeaders('uivote') } }));
    assert.equal(r.status, 200);
    return ((await r.json()) as { lines: { text: string }[] }).lines.map((l) => l.text);
  };
  assert.ok((await lines()).some((t) => t.startsWith('Clan vote: What next? Closes in 23h.')));
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  await P.setSiteVote(row, person.id, ['1']);
  assert.ok(!(await lines()).some((t) => t.startsWith('Clan vote')));
});
