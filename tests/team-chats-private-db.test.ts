// "Staff can read every team's chat" switched OFF (events.rules teamChatsPrivate) against a real
// database: what the host's staff read, post, are counted, are pushed live, find on the moderation
// page and may act on. Staff who play on a team (a seat) are narrowed to their own team; staff who
// aren't playing still read every team; Anvil platform staff unaffected; the change audit-logged.
//
// Run: npx tsx --test tests/team-chats-private-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('team-chats-private');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
import { TEAM_CHATS_PRIVATE_HOST_NOTE, TEAM_CHATS_PRIVATE_NOTE, TEAM_CHATS_PRIVATE_STAFF_NOTE } from '../src/lib/eventChatRules.ts';

let C: typeof import('../src/lib/eventChat.ts');
let V: typeof import('../src/lib/pluginUi/feedView.ts');

let clanId: number;
let eventId: number;
let ruby: number;
let jade: number;
const u: Record<string, number> = {};

async function person(name: string, n: number): Promise<{ userId: number; accountId: number }> {
  const [pl] = await db.insert(s.players).values({ displayName: name }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
  const [us] = await db.insert(s.users).values({ playerId: pl.id, displayName: name, discordId: `99400000000000${String(n).padStart(4, '0')}` }).returning();
  return { userId: us.id, accountId: a.id };
}

let t = 1_000_000;
const later = () => (t += 20_000);

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  C = await import('../src/lib/eventChat.ts');
  V = await import('../src/lib/pluginUi/feedView.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'forge', name: 'Forge' }).returning();
  clanId = clan.id;
  const [ev] = await db
    .insert(s.events)
    .values({ clanId, name: 'Winter Bingo', boardSize: 5, chatEnabled: true, startDate: '2020-01-01T00:00:00.000Z', rules: JSON.stringify({ teamChatsPrivate: true }) })
    .returning();
  eventId = ev.id;
  [{ id: ruby }, { id: jade }] = await db.insert(s.teams).values([{ eventId, name: 'Ruby', color: '#cf4a3e' }, { eventId, name: 'Jade', color: '#3ecf62' }]).returning();
  // Hana (clan admin) plays Ruby; Kev (clan admin) has no seat; Tom (clan owner) plays Jade; Rikkert
  // plays Ruby, Saltbeard Jade; Opal is Anvil staff with no job in the clan and no seat.
  for (const [i, n] of ['Hana', 'Kev', 'Rikkert', 'Saltbeard', 'Opal', 'Tom'].entries()) {
    const p = await person(n, i);
    u[n] = p.userId;
    const team = n === 'Hana' || n === 'Rikkert' ? ruby : n === 'Saltbeard' || n === 'Tom' ? jade : null;
    if (team) await db.insert(s.eventParticipants).values({ eventId, name: n, accountId: p.accountId, teamId: team });
  }
  await db.insert(s.clanStaff).values([
    { clanId, userId: u.Hana, role: 'admin' },
    { clanId, userId: u.Kev, role: 'admin' },
    { clanId, userId: u.Tom, role: 'owner' },
  ]);
  await db.update(s.users).set({ platformRole: 'staff' }).where(eq(s.users.id, u.Opal));
  await C.setPlatformChat(true);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const access = async (who: string) => (await C.chatAccess(eventId, u[who]))!;

test('switch off: seated staff read and post in their own team only; announcements stay', async () => {
  assert.deepEqual(await C.sendChat(await access('Saltbeard'), u.Saltbeard, 'jade secret', 'team', later()), { ok: true });
  const a = await access('Hana');
  assert.equal(a.teamChatsPrivate, true);
  assert.equal(a.staff, true);
  assert.equal(await C.mayRead(a, `team:${jade}`), false);
  assert.equal(await C.mayRead(a, `team:${ruby}`), true);
  assert.deepEqual(await C.sendChat(a, u.Hana, 'hi jade', `team:${jade}`, later()), { ok: false, error: 'That’s another team’s channel.' });
  assert.deepEqual(await C.sendChat(a, u.Hana, 'go ruby', 'team', later()), { ok: true });
  assert.deepEqual(await C.sendChat(a, u.Hana, 'tile 9 is live', 'announce', later()), { ok: true });
  assert.deepEqual(await C.chatHistory(a, u.Hana, `team:${jade}`), []);
  assert.equal((await C.chatUnread(a, u.Hana, [`team:${jade}`])).get(`team:${jade}`), 0, 'no other-team counts');

  const pane = await V.chatPane(a, u.Hana, eventId, { f: 'team', tm: String(jade) });
  assert.equal(pane.channel, `team:${ruby}`);
  assert.equal(pane.teamPicks, null);
  assert.equal(pane.chans[0].label, 'My team');
  assert.equal(pane.ownTeam, null, '"Only my team’s chat" is not offered: the board already narrows');
  assert.equal(pane.privateNote, TEAM_CHATS_PRIVATE_NOTE, 'the players’ note shows');
});

test('switch off: the owner playing on a team is narrowed too', async () => {
  const o = await access('Tom');
  assert.equal(await C.mayRead(o, `team:${jade}`), true);
  assert.equal(await C.mayRead(o, `team:${ruby}`), false);
  assert.deepEqual(await C.sendChat(o, u.Tom, 'hi ruby', `team:${ruby}`, later()), { ok: false, error: 'That’s another team’s channel.' });
}); 

test('switch off: a host who plays can’t widen it by asking from a character with no seat here', async () => {
  const a = (await C.chatAccess(eventId, u.Hana, { rsn: 'Hana Alt' }))!;
  assert.equal(a.teamId, null, 'the asking character holds no seat');
  assert.equal(a.seatedOnBoard, true, 'but Hana plays on Ruby');
  assert.equal(await C.mayRead(a, `team:${jade}`), false);
});

test('switch off: staff without a seat (not playing) read every team, on the pane and the moderation page', async () => {
  const k = await access('Kev');
  assert.equal(await C.mayRead(k, `team:${jade}`), true);
  assert.equal(await C.mayRead(k, `team:${ruby}`), true);
  assert.ok((await C.chatHistory(k, u.Kev, `team:${jade}`)).length > 0, 'the Jade history reaches him');
  const pane = await V.chatPane(k, u.Kev, eventId, { f: 'team', tm: String(jade) });
  assert.equal(pane.channel, `team:${jade}`);
  assert.deepEqual(pane.chans.map((c) => c.label), ['Jade', 'All teams', 'Announcements']);
  assert.ok(pane.teamPicks && pane.teamPicks.length === 2, 'team chips for every team');
  assert.equal(pane.privateNote, TEAM_CHATS_PRIVATE_HOST_NOTE);
  const lines = await C.chatModLines(eventId, { teams: 'every' });
  assert.ok(lines.some((l) => l.body === 'jade secret') && lines.some((l) => l.body === 'go ruby'));
  assert.deepEqual(await C.sendChat(await access('Saltbeard'), u.Saltbeard, 'jade spare', 'team', later()), { ok: true });
  const spare = (await C.chatModLines(eventId)).find((l) => l.body === 'jade spare')!;
  assert.equal((await C.deleteChat(k, u.Kev, spare.id)).ok, true, 'he can act on any team’s line');
  const rubyLine = (await C.chatModLines(eventId)).find((l) => l.body === 'go ruby')!;
  const jadeLine = (await C.chatModLines(eventId)).find((l) => l.body === 'jade secret')!;
  assert.equal((await C.deleteChat(await access('Hana'), u.Hana, jadeLine.id)).ok, false, 'seated staff cannot act on another team’s line');
  assert.equal((await C.deleteChat(await access('Hana'), u.Hana, rubyLine.id)).ok, true, 'her own team’s line she can act on');
});

test('switch off: a team’s lines reach its players and the staff running the board who aren’t playing', async () => {
  const jadeTarget = await C.channelTarget(eventId, `team:${jade}`);
  assert.ok('u' in jadeTarget);
  const sort = (xs: number[]) => [...xs].sort((x, y) => x - y);
  assert.deepEqual(sort(jadeTarget.u), sort([u.Saltbeard, u.Tom, u.Kev]), 'not Hana, who plays on Ruby');
  const rubyTarget = await C.channelTarget(eventId, `team:${ruby}`);
  assert.ok('u' in rubyTarget);
  assert.deepEqual(sort(rubyTarget.u), sort([u.Hana, u.Rikkert, u.Kev]), 'not Tom, who plays on Jade; Hana hears it as a player');
  assert.deepEqual(await C.channelTarget(eventId, 'all'), { e: eventId });
});

test('switch off: Anvil platform staff still read every team', async () => {
  const o = await access('Opal');
  assert.equal(await C.mayRead(o, `team:${jade}`), true);
  assert.ok((await C.chatHistory(o, u.Opal, `team:${jade}`)).length > 0);
  const pane = await V.chatPane(o, u.Opal, eventId, { f: 'team' });
  assert.equal(pane.privateNote, TEAM_CHATS_PRIVATE_STAFF_NOTE);
});

test('switch on again: staff read every team, lines reach the board’s runners, and it is audit-logged', async () => {
  const [ev] = await db.select({ rules: s.events.rules, name: s.events.name }).from(s.events).where(eq(s.events.id, eventId));
  await db.update(s.events).set({ rules: null }).where(eq(s.events.id, eventId));
  await C.auditTeamChatsPrivate({ clanId, byUserId: u.Hana }, { id: eventId, name: ev.name }, true, false);
  const k = await access('Kev');
  assert.equal(k.teamChatsPrivate, false);
  assert.equal(await C.mayRead(k, `team:${jade}`), true);
  const target = await C.channelTarget(eventId, `team:${jade}`);
  assert.ok('u' in target && target.u.includes(u.Kev) && target.u.includes(u.Hana), 'admins run every board and hear it');
  const [row] = await db
    .select()
    .from(s.clanAuditLog)
    .where(and(eq(s.clanAuditLog.clanId, clanId), eq(s.clanAuditLog.eventType, 'event_chat_staff_read_changed')));
  assert.equal(row.actorUserId, u.Hana);
  assert.deepEqual(JSON.parse(row.oldValue!), { eventId, staffReadTeamChats: false });
  assert.deepEqual(JSON.parse(row.newValue!), { eventId, staffReadTeamChats: true });
  // No change, no line.
  await C.auditTeamChatsPrivate({ clanId, byUserId: u.Hana }, { id: eventId }, false, false);
  const rows = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'event_chat_staff_read_changed'));
  assert.equal(rows.length, 1);
});

test('event chat, the drops feed and the chatbox tag are audit-logged with who did it', async () => {
  await C.auditEventChatSetting({ clanId, byUserId: u.Hana }, { id: eventId, name: 'Winter Bingo' }, 'chatEnabled', true, false);
  await C.auditEventChatSetting({ clanId, byUserId: u.Hana }, { id: eventId, name: 'Winter Bingo' }, 'chatFeed', false, true);
  await C.auditEventChatSetting({ clanId, byUserId: u.Hana }, { id: eventId }, 'chatTag', null, 'WB');
  await C.auditEventChatSetting({ clanId, byUserId: u.Hana }, { id: eventId }, 'chatTag', 'WB', null);
  // No change, no line.
  await C.auditEventChatSetting({ clanId, byUserId: u.Hana }, { id: eventId }, 'chatFeed', true, true);
  const rows = (await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.clanId, clanId))).filter((r) => r.eventType.startsWith('event_chat_') && r.eventType !== 'event_chat_staff_read_changed');
  const by = (t: string) => rows.filter((r) => r.eventType === t);
  assert.equal(by('event_chat_switched').length, 1);
  assert.equal(by('event_chat_feed_switched').length, 1);
  assert.equal(by('event_chat_tag_changed').length, 2);
  const [chat] = by('event_chat_switched');
  assert.equal(chat.actorUserId, u.Hana);
  assert.deepEqual(JSON.parse(chat.oldValue!), { eventId, chatEnabled: true });
  assert.deepEqual(JSON.parse(chat.newValue!), { eventId, chatEnabled: false });
  assert.equal(chat.notes, 'Event chat turned off for Winter Bingo');
  assert.equal(by('event_chat_feed_switched')[0].notes, 'In-game drops feed turned on for Winter Bingo');
  assert.deepEqual(by('event_chat_tag_changed').map((r) => r.notes).sort(), ['Chatbox tag back to the one from the event name', 'Chatbox tag set to "WB"']);
});
