// Anvil Reel beside the Anvil plugin: token scopes (lib/pluginClient), one occurrence reported by both
// plugins kept once (lib/eventClaimRules), Reel's raw events (lib/pluginEventRules), its settings
// (lib/reelConfig) and its push socket (lib/push/reelWire, ticket, hub). Pure: no database.
//
// Run: npx tsx --test tests/anvil-reel.test.ts

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { acceptPluginClients, acceptedPluginClients, BOTH, pluginClientAllowed, readPluginClient, REEL_ONLY } from '../src/lib/pluginClient.ts';
import { claimSubject, judgeClaim, SAME_OCCURRENCE_MS, type ClaimRow } from '../src/lib/eventClaimRules.ts';
import { clipOnlyMoments, eventAsMoment, fmtTime, readEvents, MAX_EVENTS } from '../src/lib/pluginEventRules.ts';
import { reelConfig, reelOwnerId } from '../src/lib/reelConfig.ts';
import { CLIP_DEFAULTS, clipCaption, lootKeyClips, pkCandidates, planClips } from '../src/lib/clipRules.ts';
import { REEL_CHAT_MAX, parseReel, plainChat, reelChatNotice, reelNotice } from '../src/lib/push/reelWire.ts';
import { signTicket, ticketKey, verifyTicket } from '../src/lib/push/ticket.ts';
import { ViewHub } from '../src/lib/push/hub.ts';

const req = () => new Request('https://anvilosrs.com/api/x');

// ── Token scopes ─────────────────────────────────────────────────────────────────────────────────

test('a route takes Anvil tokens only unless it says otherwise', () => {
  const r = req();
  assert.deepEqual(acceptedPluginClients(r), ['anvil']);
  assert.equal(pluginClientAllowed('anvil', r), true);
  assert.equal(pluginClientAllowed('reel', r), false, 'a Reel token cannot call an Anvil-only route');
  assert.equal(pluginClientAllowed('reel', null), false);
});

test('a Reel-only route refuses Anvil tokens, and a shared one takes both', () => {
  const reelOnly = req();
  acceptPluginClients(reelOnly, REEL_ONLY);
  assert.equal(pluginClientAllowed('reel', reelOnly), true);
  assert.equal(pluginClientAllowed('anvil', reelOnly), false, 'an Anvil token cannot pose as Reel');
  const shared = req();
  acceptPluginClients(shared, BOTH);
  assert.equal(pluginClientAllowed('reel', shared), true);
  assert.equal(pluginClientAllowed('anvil', shared), true);
});

test('the marking belongs to one request: another request is Anvil-only again', () => {
  const a = req();
  acceptPluginClients(a, BOTH);
  assert.equal(pluginClientAllowed('reel', req()), false);
});

test('anything stored or sent other than "reel" is the Anvil plugin', () => {
  assert.equal(readPluginClient('reel'), 'reel');
  for (const v of ['anvil', null, undefined, 'REEL', 'admin', 1]) assert.equal(readPluginClient(v), 'anvil');
});

// ── One occurrence, two plugins ──────────────────────────────────────────────────────────────────

let id = 0;
const row = (o: Partial<ClaimRow>): ClaimRow => ({ id: ++id, client: 'anvil', kind: 'pet', subject: '', clientKey: `k${id}`, at: 1_000_000, matched: false, dupOf: null, ...o });

test('a pet both plugins report is one occurrence: the second report repeats the first', () => {
  const anvil = row({ client: 'anvil', clientKey: 'pet|zulrah|1' });
  const v = judgeClaim([anvil], { client: 'reel', kind: 'pet', subject: '', clientKey: 'r-1', at: 1_004_000 });
  assert.equal(v.type, 'dupOf');
  assert.equal(v.type === 'dupOf' && v.row.id, anvil.id);
});

test('the same plugin twice is two occurrences (two of one drop off one kill)', () => {
  const first = row({ client: 'reel', kind: 'drop', subject: 'abyssal whip' });
  assert.deepEqual(judgeClaim([first], { client: 'reel', kind: 'drop', subject: 'abyssal whip', clientKey: 'other', at: 1_000_500 }), { type: 'fresh' });
});

test('a resent key is a retry, and a duplicate stays a duplicate', () => {
  const dup = row({ client: 'reel', clientKey: 'r-9', dupOf: 1 });
  const v = judgeClaim([dup], { client: 'reel', kind: 'pet', subject: '', clientKey: 'r-9', at: 9 });
  assert.equal(v.type, 'retry');
  assert.equal(v.type === 'retry' && v.row.dupOf, 1);
});

test('pairing is one to one, by subject, within the window', () => {
  const a1 = row({ kind: 'drop', subject: 'abyssal whip', at: 1_000_000, matched: true });
  const a2 = row({ kind: 'drop', subject: 'abyssal whip', at: 1_001_000 });
  const v = judgeClaim([a1, a2], { client: 'reel', kind: 'drop', subject: 'abyssal whip', clientKey: 'x', at: 1_000_000 });
  assert.equal(v.type === 'dupOf' && v.row.id, a2.id, 'the paired one is passed over');
  assert.equal(judgeClaim([a2], { client: 'reel', kind: 'drop', subject: 'dragon bones', clientKey: 'y', at: 1_001_000 }).type, 'fresh');
  assert.equal(judgeClaim([a2], { client: 'reel', kind: 'drop', subject: 'abyssal whip', clientKey: 'z', at: 1_001_000 + SAME_OCCURRENCE_MS + 1 }).type, 'fresh');
  assert.equal(judgeClaim([a2], { client: 'reel', kind: 'clog', subject: 'abyssal whip', clientKey: 'w', at: 1_001_000 }).type, 'fresh', 'another kind');
});

test('of two candidates the nearer in time is paired', () => {
  const far = row({ at: 1_000_000 });
  const near = row({ at: 1_020_000 });
  const v = judgeClaim([far, near], { client: 'reel', kind: 'pet', subject: '', clientKey: 'n', at: 1_018_000 });
  assert.equal(v.type === 'dupOf' && v.row.id, near.id);
});

test('subjects: what each kind pairs on, the same from either plugin', () => {
  // The Anvil plugin's drop carries an id and a name; Reel's (off the "Valuable drop" line) only the name.
  assert.deepEqual(claimSubject({ kind: 'drop', itemId: 4151, itemName: 'Abyssal whip' }), claimSubject({ kind: 'drop', itemName: '<col=ff0000>Abyssal whip</col>' }));
  assert.deepEqual(claimSubject({ kind: 'drop', itemId: 4151 }), { kind: 'drop', subject: '#4151' });
  assert.deepEqual(claimSubject({ kind: 'pet', itemName: 'Pet snakeling' }), claimSubject({ kind: 'pet' }), 'a pet is one a moment, named or not');
  assert.deepEqual(claimSubject({ kind: 'death', source: 'Zulrah' }), claimSubject({ kind: 'death' }));
  assert.deepEqual(claimSubject({ kind: 'level', itemName: 'Attack', quantity: 99 }), { kind: 'level', subject: 'attack:99' });
  assert.deepEqual(claimSubject({ kind: 'ca', taskName: 'Perfect Zulrah' }), { kind: 'ca', subject: 'perfect zulrah' });
  assert.equal(claimSubject({ kind: 'clip' }), null, 'a hotkey press is never paired');
  assert.equal(claimSubject({ kind: 'kill' }), null, "Reel's own kinds are never paired");
  assert.equal(claimSubject({ kind: 'drop' }), null, 'a drop naming nothing');
});

// ── Reel's events ────────────────────────────────────────────────────────────────────────────────

const at = new Date(1_800_000_000_000).toISOString();

test('the body: events[] of known kinds, at most 25', () => {
  assert.deepEqual(readEvents({}), { error: 'events[] required' });
  assert.ok('error' in readEvents({ events: Array(MAX_EVENTS + 1).fill({ kind: 'pet' }) }));
  const r = readEvents({ events: [{ kind: 'pet' }, { kind: 'nonsense' }, null, 'x'] });
  assert.ok('events' in r && r.events.length === 1);
});

test('an event becomes the report the feed already reads', () => {
  assert.deepEqual(eventAsMoment({ kind: 'drop', key: 'd1', at, itemName: 'Twisted bow', quantity: 1, valueGp: 1_400_000_000, npc: 'Great Olm', raid: 'cox', raidMode: 'cm' }), {
    kind: 'drop', key: 'd1', at, itemName: 'Twisted bow', quantity: 1, valueGp: 1_400_000_000, source: 'Great Olm', sourceKind: 'event', raidMode: 'cm',
  });
  assert.deepEqual(eventAsMoment({ kind: 'level', key: 'l', at, skill: 'Slayer', level: 85 }), { kind: 'level', key: 'l', at, itemName: 'Slayer', quantity: 85 });
  assert.deepEqual(eventAsMoment({ kind: 'ca', key: 'c', at, task: 'Perfect Zulrah', tier: 'Elite' }), { kind: 'ca', key: 'c', at, taskName: 'Perfect Zulrah', tier: 'Elite' });
  assert.deepEqual(eventAsMoment({ kind: 'death', key: 'x', at, cause: 'Zebak', raid: 'toa' }), { kind: 'death', key: 'x', at, source: 'Zebak', raid: 'toa' });
  assert.equal(eventAsMoment({ kind: 'kill', key: 'k', at, npc: 'Vorkath' }), null, 'clip-only');
  assert.equal(eventAsMoment({ kind: 'pet', at }), null, 'no key');
});

test("Reel's own kinds clip, worded by the site", () => {
  const m = clipOnlyMoments([
    { kind: 'kill', key: 'k', at, npc: 'Vorkath', kc: 512 },
    { kind: 'pb', key: 'p', at, npc: 'Zulrah', timeMs: 54_600 },
    { kind: 'raid', key: 'r', at, room: 'The Wardens', timeMs: 83_400 },
    { kind: 'raid', key: 'c', at, raid: 'tob', stage: 'complete', timeMs: 1_234_000 },
    { kind: 'wipe', key: 'w', at, raid: 'tob' },
    { kind: 'chest', key: 'h', at, raid: 'toa', purple: true },
    { kind: 'chest', key: 'n', at, raid: 'toa', purple: false },
    { kind: 'pet', key: 'q', at },
  ]);
  assert.deepEqual(m.map((x) => [x.kind, x.text]), [
    ['kill', 'killed Vorkath (kill 512)'],
    ['pb', 'set a personal best at Zulrah: 0:54.6'],
    ['raid', 'cleared The Wardens in 1:23.4'],
    ['raid', 'completed the Theatre of Blood in 20:34.0'],
    ['raid', 'wiped in the Theatre of Blood'],
    ['chest', 'opened a purple in the Tombs of Amascut'],
  ]);
  assert.equal(fmtTime(3_723_400), '1:02:03.4');
});

test("Reel's player kill: the victim rides as the report's source, worded like the Anvil plugin's and paired with it", () => {
  const pk = eventAsMoment({ kind: 'pk', key: 'pk1', at, victim: 'Zezima' });
  assert.deepEqual(pk, { kind: 'pk', key: 'pk1', at, source: 'Zezima' });
  assert.deepEqual(pkCandidates([pk]).map((x) => [x.kind, x.text]), [['pk', 'killed Zezima']]);
  assert.deepEqual(claimSubject(pk!), claimSubject({ kind: 'pk', source: 'Zezima' }), 'the same subject as the Anvil plugin’s pk');
});

test("Reel's loot key: worded with its value, clipped only at or over the person's loot key value", () => {
  const [worth, blank] = clipOnlyMoments([
    { kind: 'lootkey', key: 'lk', at, valueGp: 245_003 },
    { kind: 'lootkey', key: 'lb', at },
  ]);
  assert.deepEqual([worth.kind, worth.text, worth.valueGp], ['lootkey', 'opened a loot key worth 245,003 coins', 245_003]);
  assert.equal(blank.text, 'opened a loot key');
  assert.ok(lootKeyClips(worth, 200_000));
  assert.ok(!lootKeyClips(worth, 1_000_000), 'under the floor');
  assert.ok(!lootKeyClips(blank, 0), 'no value: never judged worth a clip');
  assert.equal(clipCaption('Flat Pint', [worth]), '🔑 Flat Pint opened a loot key worth 245,003 coins');
  assert.ok((readEvents({ events: [{ kind: 'lootkey' }] }) as { events: unknown[] }).events.length === 1, 'an accepted kind');
  const now = 1_800_000_000_000;
  const [k] = clipOnlyMoments([{ kind: 'lootkey', key: 'k', at: new Date(now - 2_000).toISOString(), valueGp: 2_000_000 }]);
  assert.equal(planClips([k], [], CLIP_DEFAULTS, now).fresh.length, 0, 'off by default');
  assert.equal(planClips([k], [], { ...CLIP_DEFAULTS, kinds: ['lootkey'] }, now).fresh.length, 1);
});

test('a ticked Reel kind clips; an unticked one does not', () => {
  const now = 1_800_000_000_000;
  const [kill] = clipOnlyMoments([{ kind: 'kill', key: 'k', at: new Date(now - 2_000).toISOString(), npc: 'Vorkath' }]);
  assert.equal(planClips([kill], [], CLIP_DEFAULTS, now).fresh.length, 0, 'boss kills are off by default');
  assert.equal(planClips([kill], [], { ...CLIP_DEFAULTS, kinds: ['kill'] }, now).fresh.length, 1);
});

test("Reel's settings come from the person's Clips settings, and nothing for a character that isn't theirs", () => {
  const prefs = { ...CLIP_DEFAULTS, obs: true, perWindow: true, session: true };
  assert.deepEqual(reelConfig(prefs, true), { mine: true, replays: true, obs: true, perWindow: true, session: true, raids: false, liveWithRec: false, liveLowLatency: false, kinds: CLIP_DEFAULTS.kinds, livePublic: true, chat: { live: ['public', 'trade', 'game'], rec: ['public', 'clan', 'friends', 'gim', 'trade', 'game'] } });
  // Low latency reaches Reel only at No delay: a delay always wins.
  assert.equal(reelConfig({ ...prefs, liveLowLatency: true, liveDelay: 0 }, true).liveLowLatency, true);
  assert.equal(reelConfig({ ...prefs, liveLowLatency: true, liveDelay: 60 }, true).liveLowLatency, false);
  assert.equal(reelConfig({ ...prefs, liveLowLatency: true, liveDelay: 0 }, false).liveLowLatency, false);
  const other = reelConfig(prefs, false);
  assert.equal(other.replays || other.obs || other.session, false);
  assert.deepEqual(other.kinds, []);
  assert.equal(reelConfig({ ...prefs, on: false }, true).obs, false, 'Clips off is everything off');
});

// ── Reel's push socket ───────────────────────────────────────────────────────────────────────────

test("a Reel ticket names its character and round-trips; an Anvil ticket carries none", () => {
  const key = ticketKey('s');
  const { ticket } = signTicket({ userId: 7, eventIds: [], teamId: null, me: true, reel: 42 }, key, 0);
  assert.deepEqual(verifyTicket(ticket, key, 1), { userId: 7, eventIds: [], teamId: null, me: true, reel: 42 });
  const plain = signTicket({ userId: 7, eventIds: [3], teamId: 1 }, key, 0).ticket;
  assert.equal(verifyTicket(plain, key, 1)?.reel, undefined);
});

test('clip orders reach only that character’s Reel sockets, never an Anvil socket of the same person', () => {
  const hub = new ViewHub({ fetchView: async () => null, later: () => () => {} });
  const got: Record<string, string[]> = { reel: [], otherReel: [], anvil: [] };
  const sock = (name: string, scope: object) => ({ scope: { userId: 7, eventIds: [], teamId: null, ...scope }, send: (m: string) => got[name].push(m) });
  hub.add(sock('reel', { reel: 42, me: true }));
  hub.add(sock('otherReel', { reel: 43, me: true }));
  hub.add(sock('anvil', { feed: true, rows: true, me: true }));
  const notice = reelNotice(42, { clips: [{ key: 'k', token: 't' }], replays: [] });
  const parsed = parseReel(notice!);
  assert.ok(parsed);
  assert.equal(hub.deliverReel(parsed.accountId, parsed.m), 1);
  assert.equal(got.reel.length, 1);
  assert.deepEqual(JSON.parse(got.reel[0]).clips, [{ key: 'k', token: 't' }]);
  assert.equal(got.otherReel.length + got.anvil.length, 0);
  // A Reel socket hears no feed line or rows, but does hear {"t":"me"}.
  hub.deliver({ u: [7], m: { t: 'feed' } } as never);
  assert.equal(got.reel.length, 1);
  hub.tellPeople([7]);
  assert.equal(got.reel.at(-1), '{"t":"me"}');
});

test('a look change aimed at a person reaches their Reel sockets too, and no row ever does', () => {
  const hub = new ViewHub({ fetchView: async () => null, later: () => () => {} });
  const got: Record<string, string[]> = { reel: [], anvil: [], oldAnvil: [], otherReel: [] };
  const sock = (name: string, userId: number, scope: object) => ({ scope: { userId, eventIds: [], teamId: null, ...scope }, send: (m: string) => got[name].push(m) });
  hub.add(sock('reel', 7, { reel: 42, me: true }));
  hub.add(sock('anvil', 7, { rows: true, me: true }));
  hub.add(sock('oldAnvil', 7, { me: true }));
  hub.add(sock('otherReel', 8, { reel: 43, me: true }));
  hub.deliverRows({ u: [7], m: { t: 'look' } });
  assert.deepEqual(got.reel, ['{"t":"look"}']);
  assert.deepEqual(got.anvil, ['{"t":"look"}']);
  assert.equal(got.oldAnvil.length + got.otherReel.length, 0, 'not a plugin that reads no rows, not someone else');
  hub.deliverRows({ u: [7], m: { t: 'rows', rows: [] } });
  assert.equal(got.reel.length, 1, 'a Reel socket hears no panel rows');
  assert.equal(got.anvil.length, 2);
});

test('Reel’s owner id: stable per person, different across people and secrets, not the user id', () => {
  const a = reelOwnerId(7, 'secret-a');
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(reelOwnerId(7, 'secret-a'), a, 'the same for every sign-in');
  assert.notEqual(reelOwnerId(8, 'secret-a'), a);
  assert.notEqual(reelOwnerId(7, 'secret-b'), a, 'keyed by the server secret');
  assert.notEqual(a, createHash('sha256').update('7').digest('hex').slice(0, 16), 'not a plain hash anyone could rebuild');
});

test('no orders, no notice; and only a well-formed reel payload is read', () => {
  assert.equal(reelNotice(42, { clips: [], replays: [] }), null);
  assert.equal(parseReel('{"k":"reel","a":"42","m":{"t":"clips"}}'), null);
  assert.equal(parseReel('{"k":"feed","u":[1]}'), null);
  assert.equal(reelNotice(42, { clips: [{ x: 'y'.repeat(8_000) }], replays: [] }), null, 'too big for NOTIFY');
});

test('every route Anvil Reel calls takes its token, and no other plugin route does', () => {
  const reel = [
    'src/app/api/plugin/event/route.ts',
    'src/app/api/plugin/clip/route.ts',
    'src/app/api/plugin/replay/route.ts',
    'src/app/api/plugin/replay/asset/route.ts',
    'src/app/api/plugin/replay/poster/route.ts',
    'src/app/api/plugin/push/ticket/route.ts',
    'src/app/api/reel/config/route.ts',
    'src/app/api/plugin/clips/missed/route.ts',
    'src/app/api/reel/status/route.ts',
  ];
  for (const f of reel) assert.match(readFileSync(f, 'utf8'), /acceptPluginClients\(request, (BOTH|REEL_ONLY)\)/, f);
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  for (const f of walk('src/app/api/plugin').filter((f) => f.endsWith('route.ts') && !reel.includes(f)))
    assert.doesNotMatch(readFileSync(f, 'utf8'), /acceptPluginClients\(/, `${f} takes a Reel token`);
});

test('in the ingest, every credit path is the Anvil plugin\'s only', () => {
  const src = readFileSync('src/lib/momentsIngest.ts', 'utf8');
  assert.match(src, /const credits = opts\.client === 'anvil';/);
  assert.match(src, /if \(!mode && credits\) await recordH2hDrops\(/);
  assert.match(src, /if \(!mode && credits && observations\.some\(\(o\) => o\.kind === 'death'\)\) \{\n\s+await breakStreaksOnDeaths/);
  // Hunts, unnamed pets, seat and mode moments, panel rows and highlights all come after Reel's own return.
  const reelReturn = src.indexOf('if (!credits) {');
  assert.ok(reelReturn > 0);
  for (const call of ['recordHuntReports(', 'settleUnnamedPets(', 'recordSeatMoments(', 'recordModeMoments(', 'emitMomentRows(', 'queueMomentHighlights(']) {
    const i = src.indexOf(call, src.indexOf('export async function ingestMoments'));
    assert.ok(i > reelReturn, `${call} is reached by a Reel event`);
  }
});

test('a viewer’s live chat line reaches only the streamer’s Reel, one plain line, capped', () => {
  const n = reelChatNotice(42, '<col=ff0000>Zezima</col>', '<img=1>hello <b>there</b>\n' + 'x'.repeat(200), 1_000);
  const parsed = parseReel(n!);
  assert.ok(parsed);
  assert.equal(parsed.m.t, 'liveChat');
  const [[who, body, at]] = parsed.m.lines as [string, string, number][];
  assert.equal(who, 'Zezima');
  assert.ok(!/[<>]/.test(body) && !body.includes('\n'));
  assert.ok(body.startsWith('hello there x'));
  assert.equal(body.length, REEL_CHAT_MAX);
  assert.equal(at, 1_000);
  assert.equal(reelChatNotice(42, 'A', '<b></b>  ', 1), null, 'nothing left to say');
  const hub = new ViewHub({ fetchView: async () => null, later: () => () => {} });
  const got: string[] = [], other: string[] = [];
  hub.add({ scope: { userId: 7, eventIds: [], teamId: null, reel: 42 }, send: (m: string) => got.push(m) } as never);
  hub.add({ scope: { userId: 8, eventIds: [], teamId: null, reel: 43 }, send: (m: string) => other.push(m) } as never);
  assert.equal(hub.deliverReel(parsed.accountId, parsed.m), 1);
  assert.equal(JSON.parse(got[0]).t, 'liveChat');
  assert.equal(other.length, 0);
});

test('a live chat line goes to Reel only once posted and kept, never the streamer’s own, never a banned account’s', () => {
  const src = readFileSync('src/lib/streamChat.ts', 'utf8');
  const send = src.slice(src.indexOf('export async function sendLine'), src.indexOf('async function modCheck'));
  const push = send.indexOf('offerChatToReel(');
  assert.ok(push > send.indexOf('blockOf(') && push > send.indexOf('checkBody(') && push > send.indexOf('insert(replayStreamChat)'));
  assert.match(send, /if \(!owner && !u\?\.banned\) await offerChatToReel\(/);
});

test('no markup reaches the game chat: unclosed tags, <lt>/<gt> literals, <img=', () => {
  for (const evil of ['<col=ff0000', 'hi <img=12', '<img=1', 'x<lt>col=ff0000<gt>y', '<lt>img=1<gt>', '>><<col=ff0000>>', 'a<', '<']) {
    const out = plainChat(evil + ' tail', 80);
    assert.ok(!/[<>]/.test(out), evil);
    const n = reelChatNotice(42, evil + 'Name', evil + ' body', 1);
    const [[who, body]] = parseReel(n!)!.m.lines as [string, string, number][];
    assert.ok(!/[<>]/.test(who) && !/[<>]/.test(body), evil);
  }
});
