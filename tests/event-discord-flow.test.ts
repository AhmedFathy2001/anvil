// Event Discord servers for co-hosted events, end to end against a fake Discord.
//
// Pins the promises the feature makes: a separate server only for co-hosted events, only bound by
// someone who manages it, never re-pointed once built; one role per team with shared channels only
// those roles can see; planning made in each clan's OWN server with its own bot; players already in
// get their role, the rest get one DM that carries the verification code and never an invite; the
// invite only comes from the player's own page; and a join is noticed by the sweep.
//
// Run: npm run test:eventdiscordflow

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('event-discord-flow');
process.env.DISCORD_BOT_TOKEN = 'fake-bot-token';
delete process.env.DISCORD_TOKEN_KEY; // auto-join off: everyone takes the invite path

const EVENT_GUILD = '111111111111111111';
const COHOST_GUILD = '222222222222222222';

// ── Fake Discord ─────────────────────────────────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fake request bodies are arbitrary JSON
type Body = any;
interface Call { method: string; path: string; body: Body }
const calls: Call[] = [];
const inGuild = new Map<string, Set<string>>([
  [EVENT_GUILD, new Set(['u-host-player'])],
  [COHOST_GUILD, new Set(['u-cohost-player'])],
]);
let nextId = 1000;
/** Members the bot may not rename (above its role, or the owner — 'u-host-admin' owns the fakes). */
const nickRefused = new Set<string>();
/** What the event server had before Anvil. */
let serverChannels: Body[] = [];
let serverRoles: Body[] = [];
/** `member:role` pairs held in the event server. */
const held = new Set<string>();
/** Calls Discord refuses, as `METHOD path`. */
let refuses: RegExp | null = null;
const realFetch = globalThis.fetch;

function json(status: number, body: unknown): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeDiscord(method: string, path: string, body: Body): Response {
  let m: RegExpMatchArray | null;
  if (refuses?.test(`${method} ${path}`)) return json(403, { code: 50013, message: 'Missing Permissions' });
  if (method === 'GET' && path === '/users/@me') return json(200, { id: 'bot-1' });
  if (method === 'GET' && (m = path.match(/^\/guilds\/(\d+)$/))) {
    return json(200, { id: m[1], name: m[1] === EVENT_GUILD ? 'AFK Spot x LFL' : 'LFL', icon: null, owner_id: 'u-host-admin' });
  }
  if (method === 'GET' && (m = path.match(/^\/guilds\/(\d+)\/members\/bot-1$/))) return json(200, { roles: ['bot-role'] });
  if (method === 'GET' && (m = path.match(/^\/guilds\/(\d+)\/channels$/))) return json(200, m[1] === EVENT_GUILD ? serverChannels : []);
  if (method === 'GET' && /^\/guilds\/\d+\/roles\/member-counts$/.test(path)) return json(200, { 'old-lfl': 24 });
  if (method === 'GET' && (m = path.match(/^\/channels\/([^/]+)$/))) return json(200, serverChannels.find((c) => c.id === m![1]) ?? { id: m[1] });
  if (method === 'GET' && (m = path.match(/^\/guilds\/(\d+)\/roles$/))) {
    if (m[1] === EVENT_GUILD && serverRoles.length) return json(200, [{ id: m[1], permissions: '0' }, { id: 'bot-role', permissions: String(1 << 3), position: 10 }, ...serverRoles]);
    return json(200, [{ id: m[1], permissions: '0' }, { id: 'bot-role', permissions: String(1 << 3) }]);
  }
  if (method === 'GET' && (m = path.match(/^\/guilds\/(\d+)\/members\/(.+)$/))) {
    return inGuild.get(m[1])?.has(m[2]) ? json(200, { roles: [...held].filter((h) => h.startsWith(`${m![2]}:`)).map((h) => h.split(':')[1]) }) : json(404, { code: 10007 });
  }
  if (method === 'POST' && /^\/guilds\/\d+\/roles$/.test(path)) return json(200, { id: `role-${nextId++}` });
  if (method === 'POST' && /^\/guilds\/\d+\/channels$/.test(path)) return json(200, { id: `ch-${nextId++}` });
  if ((method === 'PUT' || method === 'DELETE') && (m = path.match(/^\/channels\/([^/]+)\/permissions\/(.+)$/))) {
    const [, on, who] = m;
    const c = serverChannels.find((x) => x.id === on);
    if (c) c.permission_overwrites = [...(c.permission_overwrites ?? []).filter((o: Body) => o.id !== who), ...(method === 'PUT' ? [{ id: who, ...body }] : [])];
    return json(204, null);
  }
  if (method === 'PUT' && (m = path.match(/^\/guilds\/(\d+)\/members\/([^/]+)$/))) {
    // guilds.join: only with the player's own token.
    if (body?.access_token !== 'player-access-token') return json(403, { code: 50025 });
    const set = inGuild.get(m[1])!;
    if (set.has(m[2])) return json(204, null);
    set.add(m[2]);
    return json(201, { user: { id: m[2] } });
  }
  if (method !== 'GET' && (m = path.match(/^\/guilds\/\d+\/members\/([^/]+)\/roles\/([^/]+)$/))) held[method === 'PUT' ? 'add' : 'delete'](`${m[1]}:${m[2]}`);
  if (method === 'PUT' && (m = path.match(/^\/guilds\/(\d+)\/members\/([^/]+)\/roles\/[^/]+$/))) {
    return inGuild.get(m[1])?.has(m[2]) ? json(204, null) : json(404, { code: 10007, message: 'Unknown Member' });
  }
  if (method === 'POST' && path === '/users/@me/channels') return json(200, { id: `dm-${body.recipient_id}` });
  if (method === 'POST' && /^\/channels\/dm-[^/]+\/messages$/.test(path)) return json(200, { id: 'msg' });
  if (method === 'POST' && /^\/channels\/[^/]+\/invites$/.test(path)) {
    return json(200, { code: 'abcInvite', expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  }
  if (method === 'DELETE') return json(204, null);
  if (method === 'PATCH' && (m = path.match(/^\/guilds\/\d+\/members\/(.+)$/)) && nickRefused.has(m[1])) {
    return json(403, { code: 50013, message: 'Missing Permissions' });
  }
  if (method === 'PATCH') return json(200, { id: path.split('/').pop() });
  return json(500, { message: `fake discord: unhandled ${method} ${path}` });
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('https://discord.com/api/v10')) return realFetch(input, init);
  const path = url.slice('https://discord.com/api/v10'.length);
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method, path, body });
  return fakeDiscord(method, path, body);
}) as typeof fetch;

// ── Seed ─────────────────────────────────────────────────────────────────────────────────────────
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let E: typeof import('../src/lib/eventDiscord.ts');
let hostClan: number;
let cohostClan: number;
let eventId: number;
let hostAdminUser: number;
let cohostAdminUser: number;
let cohostPlayerUser: number;
let cohostRowId: number;

async function person(name: string, discordId: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: name, discordId }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
  return { playerId: p.id, userId: u.id, accountId: a.id };
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  E = await import('../src/lib/eventDiscord.ts');

  [{ id: hostClan }] = await db.insert(s.hosts).values({ slug: 'afkspot', name: 'AFK Spot' }).returning();
  [{ id: cohostClan }] = await db.insert(s.hosts).values({ slug: 'lfl', name: 'LFL' }).returning();
  // The co-host's own verified server, for planning.
  await db.insert(s.settings).values([
    { clanId: cohostClan, key: 'discord_guild_id', value: COHOST_GUILD },
    { clanId: cohostClan, key: 'discord_guild_verified_id', value: COHOST_GUILD },
  ]);

  hostAdminUser = (await person('Host Admin', 'u-host-admin')).userId;
  cohostAdminUser = (await person('Cohost Admin', 'u-cohost-admin')).userId;
  const hp = await person('Host Player', 'u-host-player');
  const cp = await person('Cohost Player', 'u-cohost-player');
  cohostPlayerUser = cp.userId;

  const [ev] = await db
    .insert(s.events)
    .values({ clanId: hostClan, name: 'Clan Wars discord.gg/scam', boardSize: 5, teamFormation: 'per_clan' })
    .returning();
  eventId = ev.id;
  const [hostTeam] = await db.insert(s.teams).values({ eventId, name: 'AFK Spot', color: '#ff0000', clanId: hostClan }).returning();
  const [cohostTeam] = await db.insert(s.teams).values({ eventId, name: 'LFL', color: '#0000ff', clanId: cohostClan }).returning();
  const [cohostRow] = await db
    .insert(s.eventCohosts)
    .values({ eventId, clanId: cohostClan, status: 'pending', teamId: cohostTeam.id })
    .returning();
  cohostRowId = cohostRow.id;

  const [hs] = await db.insert(s.clanMemberships).values({ clanId: hostClan, accountId: hp.accountId, kind: 'member' }).returning();
  const [cs] = await db.insert(s.clanMemberships).values({ clanId: cohostClan, accountId: cp.accountId, kind: 'member' }).returning();
  await db.insert(s.eventParticipants).values([
    { eventId, teamId: hostTeam.id, clanMemberId: hs.id, accountId: hp.accountId, name: 'Host Player' },
    { eventId, teamId: cohostTeam.id, clanMemberId: cs.id, accountId: cp.accountId, name: 'Cohost Player' },
  ]);
});

after(async () => {
  globalThis.fetch = realFetch;
  await pool?.end();
  await dropDatabase(DB);
});

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────
test('a separate server is only for co-hosted events', async () => {
  const r = await E.configureEventServer({ eventId, actorClanId: hostClan, actorUserId: hostAdminUser, layout: 'joint', guildId: EVENT_GUILD });
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /co-hosted/);
  await db.update(s.eventCohosts).set({ status: 'accepted' }).where(eq(s.eventCohosts.id, cohostRowId));
});

test('binding needs someone who manages the server', async () => {
  // The fake says u-host-admin owns it; the co-host admin is not even a member.
  const r = await E.configureEventServer({ eventId, actorClanId: cohostClan, actorUserId: cohostAdminUser, layout: 'joint', guildId: EVENT_GUILD });
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  const strangerClan = (await db.insert(s.hosts).values({ slug: 'nope', name: 'Nope' }).returning())[0].id;
  const r2 = await E.configureEventServer({ eventId, actorClanId: strangerClan, actorUserId: hostAdminUser, layout: 'joint', guildId: EVENT_GUILD });
  assert.equal(r2.status, 403, 'a clan not running the event cannot touch it');
});

test('the host binds a joint server', async () => {
  const r = await E.configureEventServer({ eventId, actorClanId: hostClan, actorUserId: hostAdminUser, layout: 'joint', guildId: EVENT_GUILD });
  assert.deepEqual(r, { ok: true });
  const ev = await db.query.events.findFirst({ where: eq(s.events.id, eventId) });
  assert.equal(ev?.discordLayout, 'joint');
  assert.equal(ev?.eventGuildClanId, hostClan);
});

test('joint: one role per team, shared text + voice only those roles can see, no private channels', async () => {
  calls.length = 0;
  const r = await E.provisionEventServer(eventId);
  assert.ok(r.ok, r.error);
  assert.equal(r.rolesCreated, 2);
  const roleCreates = calls.filter((c) => c.method === 'POST' && c.path.endsWith('/roles'));
  assert.ok(roleCreates.every((c) => c.body.permissions === '0'), 'team roles grant nothing server-wide');
  const channels = calls.filter((c) => c.method === 'POST' && c.path === `/guilds/${EVENT_GUILD}/channels`);
  assert.deepEqual(channels.map((c) => c.body.type).sort(), [0, 2, 4], 'category + shared text + shared voice only');
  const ev = await db.query.events.findFirst({ where: eq(s.events.id, eventId) });
  const resources = await db.select().from(s.teamDiscordResources);
  const roleIds = resources.map((x) => x.roleId).sort();
  for (const shared of channels.filter((c) => c.body.type !== 4)) {
    const ow = shared.body.permission_overwrites as { id: string; type: number; allow?: string; deny?: string }[];
    assert.ok(ow.some((o) => o.id === EVENT_GUILD && o.deny), '@everyone denied');
    assert.deepEqual(ow.filter((o) => o.type === 0 && o.allow).map((o) => o.id).sort(), roleIds);
  }
  assert.ok(ev?.eventGuildTextChannelId && ev.eventGuildVoiceChannelId);
});

test('players already in get their role; the rest get ONE DM with the code and no invite', async () => {
  calls.length = 0;
  const r = await E.syncEventServerMembers(eventId);
  assert.ok(r.ok, r.error);
  assert.equal(r.joined, 1);
  assert.equal(r.dmSent, 1);
  const dm = calls.find((c) => c.path === '/channels/dm-u-cohost-player/messages');
  assert.ok(dm);
  const text = JSON.stringify(dm!.body);
  assert.ok(!/discord\.gg|discord\.com\/invite/i.test(text), 'never an invite in a DM');
  const row = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-cohost-player') });
  assert.ok(text.includes(row!.joinCode));
  assert.ok(text.includes('lfl.'), 'links to the player’s own clan site');

  // Re-running does not DM again.
  calls.length = 0;
  await E.syncEventServerMembers(eventId);
  assert.equal(calls.filter((c) => c.path === '/users/@me/channels').length, 0);
});

test('the invite comes only from the player’s own page, and the sweep notices the join', async () => {
  const view = await E.playerJoinView(eventId, cohostPlayerUser);
  assert.equal(view.available, true);
  assert.equal(view.status, 'pending');
  assert.equal(view.server?.name, 'AFK Spot x LFL');
  assert.equal((await E.playerJoinView(eventId, cohostAdminUser)).available, false, 'nobody else’s row');

  const inv = await E.playerInvite(eventId, cohostPlayerUser);
  assert.equal(inv.url, 'https://discord.gg/abcInvite');
  const invCall = calls.filter((c) => c.path.endsWith('/invites')).pop();
  assert.equal(invCall?.body.max_uses, 1);

  inGuild.get(EVENT_GUILD)!.add('u-cohost-player');
  assert.equal(await E.recheckPendingEventServerMembers(), 1);
  const row = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-cohost-player') });
  assert.equal(row?.status, 'joined');
  assert.equal(row?.method, 'invite');
});

test('planning goes in the co-host’s OWN server, made with its own bot', async () => {
  calls.length = 0;
  const r = await E.provisionClanPlanning(eventId, cohostClan);
  assert.ok(r.ok, r.error);
  assert.equal(r.membersAssigned, 1);
  assert.ok(calls.filter((c) => c.method === 'POST' && c.path.startsWith('/guilds/')).every((c) => c.path.startsWith(`/guilds/${COHOST_GUILD}/`)));
  const planning = await db.select().from(s.teamDiscordResources).where(and(eq(s.teamDiscordResources.purpose, 'planning')));
  assert.equal(planning.length, 1);
  assert.equal(planning[0].guildId, COHOST_GUILD);
  assert.equal(planning[0].clanId, cohostClan);
  assert.ok(planning[0].textChannelId && planning[0].voiceChannelId);
  // The host has no server connected, so it cannot plan anywhere.
  assert.equal((await E.provisionClanPlanning(eventId, hostClan)).ok, false);
});

test('a built server cannot be re-pointed until it is torn down', async () => {
  const r = await E.configureEventServer({ eventId, actorClanId: hostClan, actorUserId: hostAdminUser, layout: 'single', guildId: EVENT_GUILD });
  assert.equal(r.status, 409);
  const t = await E.teardownEventServer(eventId);
  assert.ok(t.ok, t.error);
  assert.equal((await db.select().from(s.eventDiscordMembers)).length, 0);
  const r2 = await E.configureEventServer({ eventId, actorClanId: hostClan, actorUserId: hostAdminUser, layout: 'single', guildId: EVENT_GUILD });
  assert.deepEqual(r2, { ok: true });
  // The co-host's planning is the co-host's to remove.
  const tp = await E.teardownClanPlanning(eventId, cohostClan);
  assert.ok(tp.ok, tp.error);
});

test('single: each team also gets private planning channels in the one server', async () => {
  calls.length = 0;
  const r = await E.provisionEventServer(eventId);
  assert.ok(r.ok, r.error);
  const types = calls.filter((c) => c.method === 'POST' && c.path === `/guilds/${EVENT_GUILD}/channels`).map((c) => c.body.type);
  // category + 2 teams × (text + voice) + shared text + shared voice
  assert.equal(types.length, 7);
});

test('opted-in players are added straight away with their team role; the grant is stored encrypted', async () => {
  process.env.DISCORD_TOKEN_KEY = 'k'.repeat(40);
  const T = await import('../src/lib/discordUserTokens.ts');
  inGuild.get(EVENT_GUILD)!.delete('u-cohost-player');
  const stored = await T.storeJoinGrant(cohostPlayerUser, {
    accessToken: 'player-access-token',
    refreshToken: 'player-refresh-token',
    expiresIn: 3600,
    scope: 'identify email guilds.join',
  });
  assert.equal(stored, true);
  const row = await db.query.userDiscordTokens.findFirst({ where: eq(s.userDiscordTokens.userId, cohostPlayerUser) });
  assert.ok(row && !row.accessToken.includes('player-access-token') && row.accessToken.startsWith('enc1:'));
  // A plain login (no guilds.join) stores nothing.
  assert.equal(await T.storeJoinGrant(hostAdminUser, { accessToken: 'x', refreshToken: null, expiresIn: 60, scope: 'identify email' }), false);

  calls.length = 0;
  const r = await E.syncEventServerMembers(eventId);
  assert.ok(r.ok, r.error);
  assert.equal(r.autoJoined, 1);
  assert.equal(r.dmSent, 0, 'nothing is sent to someone added automatically');
  const join = calls.find((c) => c.method === 'PUT' && c.path === `/guilds/${EVENT_GUILD}/members/u-cohost-player`);
  assert.equal(join?.body.access_token, 'player-access-token');
  assert.equal(join?.body.roles.length, 1);
  delete process.env.DISCORD_TOKEN_KEY;
});

test('a rename follows the team into the event server, and into planning only with that clan’s consent', async () => {
  const lfl = (await db.query.teams.findFirst({ where: and(eq(s.teams.eventId, eventId), eq(s.teams.clanId, cohostClan)) }))!;
  await db.update(s.teams).set({ name: 'LFL Legends', color: '#00ff00' }).where(eq(s.teams.id, lfl.id));
  // A planning row in the co-host's own server (built while the event was joint).
  await db.insert(s.teamDiscordResources).values({
    teamId: lfl.id, clanId: cohostClan, guildId: COHOST_GUILD, purpose: 'planning',
    roleId: 'plan-role', textChannelId: 'plan-text', voiceChannelId: 'plan-voice',
  });

  calls.length = 0;
  const byHost = await E.updateTeamEventDiscordIdentity(lfl.id, hostClan);
  assert.deepEqual(byHost, { updated: 1, skipped: 1, failed: 0 }, 'event server yes; co-host planning not without consent');
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.ok(patches.every((c) => !c.path.includes('plan-')), 'never touched the co-host’s server');
  const ev = (await db.select().from(s.teamDiscordResources).where(and(eq(s.teamDiscordResources.teamId, lfl.id), eq(s.teamDiscordResources.purpose, 'event'))))[0];
  assert.deepEqual(patches.find((c) => c.path.endsWith(`/roles/${ev.roleId}`))?.body, { name: 'LFL Legends', color: 0x00ff00 });
  assert.equal(patches.find((c) => c.path === `/channels/${ev.textChannelId}`)?.body.name, 'lfl-legends-planning');
  assert.equal(patches.find((c) => c.path === `/channels/${ev.voiceChannelId}`)?.body.name, 'LFL Legends planning');

  // The team's own clan renaming it (its captain) updates its own planning.
  calls.length = 0;
  assert.deepEqual(await E.updateTeamEventDiscordIdentity(lfl.id, cohostClan), { updated: 2, skipped: 0, failed: 0 });
  assert.ok(calls.some((c) => c.method === 'PATCH' && c.path === `/guilds/${COHOST_GUILD}/roles/plan-role`));

  // Or anyone, once that clan switched team sync on.
  await db.insert(s.settings).values({ clanId: cohostClan, key: 'discord_team_sync_enabled', value: 'true' });
  assert.deepEqual(await E.updateTeamEventDiscordIdentity(lfl.id, hostClan), { updated: 2, skipped: 0, failed: 0 });
});

test('with no DISCORD_TOKEN_KEY, allowing auto-join still adds the player right then, and stores nothing', async () => {
  delete process.env.DISCORD_TOKEN_KEY;
  await db.delete(s.userDiscordTokens);
  inGuild.get(EVENT_GUILD)!.delete('u-cohost-player');
  await db
    .update(s.eventDiscordMembers)
    .set({ status: 'pending', method: null })
    .where(eq(s.eventDiscordMembers.discordId, 'u-cohost-player'));

  assert.equal(await E.joinPendingEventServersNow('u-cohost-player', 'player-access-token'), 1);
  const row = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-cohost-player') });
  assert.equal(row?.status, 'joined');
  assert.equal(row?.method, 'auto');
  assert.equal((await db.select().from(s.userDiscordTokens)).length, 0);
  // A token for someone else's account is refused by Discord and changes nothing.
  assert.equal(await E.joinPendingEventServersNow('u-host-player', 'wrong-token'), 0);
});

test('an operator acting as the co-host’s admin can author the co-hosted board; an expired grant can’t', async () => {
  const { cohostBoardEventIds } = await import('../src/lib/eventEditors.ts');
  await db.update(s.eventCohosts).set({ staffCanEditBoard: true }).where(eq(s.eventCohosts.id, cohostRowId));
  const [grant] = await db
    .insert(s.platformActAs)
    .values({ clanId: cohostClan, userId: hostAdminUser, role: 'admin', reason: 'test', expiresAt: new Date(Date.now() + 3600_000).toISOString() })
    .returning();
  assert.deepEqual(await cohostBoardEventIds(hostAdminUser, { eventId }), [eventId]);
  await db.update(s.platformActAs).set({ expiresAt: new Date(Date.now() - 1000).toISOString() }).where(eq(s.platformActAs.id, grant.id));
  assert.deepEqual(await cohostBoardEventIds(hostAdminUser, { eventId }), []);
});

test('the co-host’s panel offers its own contestant role tools; the host’s does not', async () => {
  const cohost = await E.adminStatus(eventId, cohostClan);
  assert.equal(cohost?.role, 'cohost');
  assert.deepEqual(cohost?.cohostRole, { ready: false }, 'not switched on under Integrations yet');
  assert.equal((await E.adminStatus(eventId, hostClan))?.cohostRole, null);
});

test('players are nicknamed after their enrolled name, also when added automatically', async () => {
  inGuild.get(EVENT_GUILD)!.add('u-host-player');
  inGuild.get(EVENT_GUILD)!.delete('u-cohost-player');
  await db.update(s.eventDiscordMembers).set({ status: 'pending' }).where(eq(s.eventDiscordMembers.discordId, 'u-cohost-player'));

  calls.length = 0;
  const r = await E.syncEventServerMembers(eventId);
  assert.ok(r.ok, r.error);
  const nick = calls.find((c) => c.method === 'PATCH' && c.path === `/guilds/${EVENT_GUILD}/members/u-host-player`);
  assert.deepEqual(nick?.body, { nick: 'Host Player' });

  calls.length = 0;
  assert.equal(await E.joinPendingEventServersNow('u-cohost-player', 'player-access-token'), 1);
  const join = calls.find((c) => c.method === 'PUT' && c.path === `/guilds/${EVENT_GUILD}/members/u-cohost-player`);
  assert.equal(join?.body.nick, 'Cohost Player');
});

test('a refused rename keeps the join, and the note says why', async () => {
  nickRefused.add('u-host-player');
  await E.syncEventServerMembers(eventId);
  const row = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-host-player') });
  assert.equal(row?.status, 'joined');
  assert.match(row?.lastError ?? '', /roles sits above the bot’s/);
  nickRefused.delete('u-host-player');
  await E.syncEventServerMembers(eventId);
  const after = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-host-player') });
  assert.equal(after?.lastError, null, 'cleared once the rename works');
});

test('a subbed-out player loses their team role, is never re-added, and gets it back when subbed in', async () => {
  const hostPlayer = (await db.query.eventParticipants.findFirst({ where: eq(s.eventParticipants.name, 'Host Player') }))!;
  await db.update(s.eventParticipants).set({ frozenAt: new Date().toISOString() }).where(eq(s.eventParticipants.id, hostPlayer.id));

  calls.length = 0;
  const r = await E.syncEventServerMembers(eventId);
  assert.ok(r.ok, r.error);
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path.startsWith(`/guilds/${EVENT_GUILD}/members/u-host-player/roles/`)), 'role taken back');
  assert.ok(!calls.some((c) => c.method === 'PUT' && c.path.includes('/members/u-host-player')), 'not handed out again');
  const row = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-host-player') });
  assert.equal(row?.status, 'removed');
  assert.ok(!(await E.adminStatus(eventId, hostClan))?.members.some((m) => m.name === 'Host Player'), 'off the players list');

  calls.length = 0;
  await E.recheckPendingEventServerMembers();
  assert.ok(!calls.some((c) => c.path.includes('u-host-player')), 'the sweep leaves them alone');

  await db.update(s.eventParticipants).set({ frozenAt: null }).where(eq(s.eventParticipants.id, hostPlayer.id));
  calls.length = 0;
  await E.syncEventServerMembers(eventId);
  assert.ok(calls.some((c) => c.method === 'PUT' && c.path.startsWith(`/guilds/${EVENT_GUILD}/members/u-host-player/roles/`)), 'role back');
  const back = await db.query.eventDiscordMembers.findFirst({ where: eq(s.eventDiscordMembers.discordId, 'u-host-player') });
  assert.equal(back?.status, 'joined');
});

test('roles Anvil creates grant nothing server-wide, so the pickers can always list them', async () => {
  const { createGuildRole } = await import('../src/lib/discord-roles.ts');
  calls.length = 0;
  assert.ok(await createGuildRole(cohostClan, 'bingo'));
  const post = calls.find((c) => c.method === 'POST' && c.path === `/guilds/${COHOST_GUILD}/roles`);
  assert.equal(post?.body.permissions, '0', 'without it Discord copies @everyone’s permissions');
});

test('commands in an unbound server answer for the invoker’s own clan, only when it’s public', async () => {
  const { resolveForeignClan } = await import('../src/lib/discordContext.ts');
  await db.update(s.hosts).set({ visibility: 'members' }).where(eq(s.hosts.id, cohostClan));
  assert.equal(await resolveForeignClan(EVENT_GUILD, 'u-cohost-player'), null, 'a members-only clan stays home');
  await db.update(s.hosts).set({ visibility: 'public' }).where(eq(s.hosts.id, cohostClan));
  const ctx = await resolveForeignClan(EVENT_GUILD, 'u-cohost-player');
  assert.equal(ctx?.clanId, cohostClan);
  assert.equal(ctx?.visiting, true);
  assert.equal(ctx?.guildId, EVENT_GUILD, 'passes the guild check here');
  assert.equal(await resolveForeignClan(EVENT_GUILD, 'nobody-we-know'), null);
});

test('co-host sign-up staff: the co-host’s moderators and up, or an operator acting as one', async () => {
  const { cohostSignupClanFor } = await import('../src/lib/eventEditors.ts');
  assert.equal(await cohostSignupClanFor(eventId, cohostAdminUser), null, 'no seat yet');
  await db.insert(s.clanStaff).values({ clanId: cohostClan, userId: cohostAdminUser, role: 'member' });
  assert.equal(await cohostSignupClanFor(eventId, cohostAdminUser), null, 'a plain member seat is not staff');
  await db.update(s.clanStaff).set({ role: 'moderator' }).where(eq(s.clanStaff.userId, cohostAdminUser));
  assert.equal(await cohostSignupClanFor(eventId, cohostAdminUser), cohostClan);
  // The host's own admin is not a co-host's staff (their authority there is the host's own).
  assert.equal(await cohostSignupClanFor(eventId, hostAdminUser), null);
  await db.insert(s.platformActAs).values({
    clanId: cohostClan, userId: hostAdminUser, role: 'admin', reason: 'test',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  assert.equal(await cohostSignupClanFor(eventId, hostAdminUser), cohostClan, 'a live act-as grant counts');
});

test('classic layout: a co-host’s own team gets channels in the co-host’s server; the host sees it in its partner list', async () => {
  const [ev] = await db.insert(s.events).values({ clanId: hostClan, name: 'Classic', boardSize: 5, teamFormation: 'per_clan' }).returning();
  await db.insert(s.teams).values({ eventId: ev.id, name: 'Host side', color: '#ff0000', clanId: hostClan });
  const [theirs] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Their side', color: '#0000ff', clanId: cohostClan }).returning();
  await db.insert(s.teams).values({ eventId: ev.id, name: 'Drafted', color: '#00ff00', clanId: null });
  await db.insert(s.eventCohosts).values({ eventId: ev.id, clanId: cohostClan, status: 'accepted', teamId: theirs.id });

  calls.length = 0;
  const r = await E.provisionClanPlanning(ev.id, cohostClan);
  assert.ok(r.ok, r.error);
  assert.ok(calls.filter((c) => c.method === 'POST' && c.path.startsWith('/guilds/')).every((c) => c.path.startsWith(`/guilds/${COHOST_GUILD}/`)));
  const category = calls.find((c) => c.method === 'POST' && c.body?.type === 4);
  assert.equal(category?.body.name, 'Classic', 'the board’s own name, not “planning”');
  const rows = await db.select().from(s.teamDiscordResources).where(eq(s.teamDiscordResources.teamId, theirs.id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].guildId, COHOST_GUILD);
  // The host builds its channels on the Teams tab; this is never the way into its server.
  assert.equal((await E.provisionClanPlanning(ev.id, hostClan)).ok, false);

  const { partnerDiscordReadiness } = await import('../src/lib/partnerDiscordReadiness.ts');
  const [partner] = await partnerDiscordReadiness(ev.id, hostClan);
  assert.equal(partner.clanId, cohostClan);
  assert.equal(partner.pending, false);
  assert.equal(partner.facts.ownTeams, 1, 'the drafted team stays in the host’s server');
  assert.equal(partner.facts.teamsBuilt, 1);
  assert.equal(partner.facts.botConnected, true);

  // Only a co-host that let Anvil manage them loses them automatically at the end. Its clan-wide
  // team sync is on (an earlier test), but its choice for this board wins.
  const { savePartnerDiscordPrefs } = await import('../src/lib/eventDiscordPrefs.ts');
  await savePartnerDiscordPrefs(ev.id, cohostClan, { teamChannels: false });
  await E.teardownAutoClanChannels(ev.id);
  assert.equal((await db.select().from(s.teamDiscordResources).where(eq(s.teamDiscordResources.teamId, theirs.id))).length, 1);
  await savePartnerDiscordPrefs(ev.id, cohostClan, { teamChannels: true });
  assert.equal(await E.autoTeamChannels(ev.id, cohostClan, hostClan), true);
  await E.teardownAutoClanChannels(ev.id);
  assert.equal((await db.select().from(s.teamDiscordResources).where(eq(s.teamDiscordResources.teamId, theirs.id))).length, 0);
});

// ── A server that has things in it already ───────────────────────────────────────────────────────
test('an event uses what its server already has, and never deletes or renames it', async () => {
  const VIEW = String(1 << 10);
  const hidden = [{ id: EVENT_GUILD, type: 0, deny: VIEW }];
  serverChannels = [
    { id: 'old-cat', name: 'AFK vs LFL', type: 4 },
    { id: 'old-text', name: 'bingo-chat', type: 0, parent_id: 'old-cat', permission_overwrites: [...hidden, { id: 'old-lfl', type: 0, allow: String((1 << 10) | (1 << 15)) }] },
    { id: 'old-voice', name: 'Bingo', type: 2, parent_id: 'old-cat', permission_overwrites: hidden },
    { id: 'lobby', name: 'lobby', type: 0 },
  ];
  serverRoles = [
    { id: 'old-lfl', name: 'DK LFL', permissions: '0', position: 2 },
    { id: 'old-afk', name: 'The AFK Spot', permissions: '0', position: 3 },
    { id: 'mods', name: 'LFL mods', permissions: String(1 << 13), position: 4 },
    { id: 'high', name: 'High', permissions: '0', position: 20 },
    { id: 'bots', name: 'Some bot', permissions: '0', position: 1, managed: true },
  ];
  const [ev] = await db.insert(s.events).values({ clanId: hostClan, name: 'Rematch', boardSize: 5, teamFormation: 'per_clan', discordLayout: 'joint', eventGuildId: EVENT_GUILD, eventGuildClanId: hostClan }).returning();
  const [afk] = await db.insert(s.teams).values({ eventId: ev.id, name: 'AFK Spot', color: '#ff0000', clanId: hostClan }).returning();
  const [lfl] = await db.insert(s.teams).values({ eventId: ev.id, name: 'LFL', color: '#0000ff', clanId: cohostClan }).returning();
  await db.insert(s.eventCohosts).values({ eventId: ev.id, clanId: cohostClan, status: 'accepted', teamId: lfl.id });

  // Only the clan that bound the server, and only somebody who manages it.
  assert.ok('error' in (await E.existingInServer(ev.id, cohostClan, cohostAdminUser)));
  assert.ok('error' in (await E.existingInServer(ev.id, hostClan, cohostAdminUser)));
  assert.ok('error' in (await E.pickFromServer(ev.id, hostClan, cohostAdminUser, { text: 'lobby' })));

  // It was set up before anyone could pick: Anvil's own copies are there.
  assert.ok((await E.provisionEventServer(ev.id)).ok);
  const before = (await db.query.events.findFirst({ where: eq(s.events.id, ev.id) }))!;
  const [madeAfk] = await db.select().from(s.teamDiscordResources).where(eq(s.teamDiscordResources.teamId, afk.id));

  const got = await E.existingInServer(ev.id, hostClan, hostAdminUser);
  assert.ok(!('error' in got));
  assert.deepEqual(got.roles.map((r) => r.id).sort(), ['old-afk', 'old-lfl'], 'no staff role, none above the bot, no bot’s own');
  assert.deepEqual([got.suggested.roles[afk.id], got.suggested.roles[lfl.id]], ['old-afk', 'old-lfl']);
  assert.equal(got.roles.find((r) => r.id === 'old-lfl')?.members, 24);
  assert.equal(got.roles.find((r) => r.id === 'old-lfl')?.opens, 1);
  assert.equal(got.texts.find((c) => c.id === 'lobby')?.open, true);
  assert.equal(got.current.text?.made, true);

  const refused = async (picks: Parameters<typeof E.pickFromServer>[3]) => assert.ok('error' in (await E.pickFromServer(ev.id, hostClan, hostAdminUser, picks)));
  await refused({ roles: { [afk.id]: 'mods' } });
  await refused({ roles: { [afk.id]: 'old-lfl', [lfl.id]: 'old-lfl' } });
  await refused({ text: 'old-voice' });
  assert.equal((await db.query.events.findFirst({ where: eq(s.events.id, ev.id) }))!.eventGuildKept, null, 'a refusal changes nothing');

  calls.length = 0;
  const r = await E.pickFromServer(ev.id, hostClan, hostAdminUser, { category: 'old-cat', text: 'old-text', voice: 'old-voice', roles: { [afk.id]: 'old-afk', [lfl.id]: 'old-lfl' } });
  assert.ok(!('error' in r) && r.provision.ok, JSON.stringify(r));
  assert.equal(r.removed, 5, 'Anvil’s category, two channels and two roles');
  const gone = calls.filter((c) => c.method === 'DELETE').map((c) => c.path.split('/').pop());
  assert.ok([before.eventGuildCategoryId, before.eventGuildTextChannelId, before.eventGuildVoiceChannelId, madeAfk.roleId].every((id) => gone.includes(id!)));
  assert.ok(!gone.some((id) => id!.startsWith('old-')));
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/(roles|channels)$/.test(c.path) && c.path.startsWith('/guilds')).length, 0, 'nothing new was made');
  const lets = calls.find((c) => c.method === 'PUT' && c.path === '/channels/old-text/permissions/old-lfl');
  assert.ok(BigInt(lets!.body.allow) & BigInt(1 << 15), 'what the role could already do there is kept');

  // Again changes nothing, and a rename leaves the server's own role alone.
  calls.length = 0;
  assert.ok((await E.provisionEventServer(ev.id)).ok);
  await db.update(s.teams).set({ name: 'AFK' }).where(eq(s.teams.id, afk.id));
  await E.updateTeamEventDiscordIdentity(afk.id, hostClan);
  assert.equal(calls.filter((c) => c.method === 'PATCH' || c.method === 'DELETE' || c.method === 'POST').length, 0);

  // Two teams trading roles leaves both marked as the server's own.
  assert.ok(!('error' in (await E.pickFromServer(ev.id, hostClan, hostAdminUser, { roles: { [afk.id]: 'old-lfl', [lfl.id]: 'old-afk' } }))));
  assert.ok(!('error' in (await E.pickFromServer(ev.id, hostClan, hostAdminUser, { roles: { [afk.id]: 'old-afk', [lfl.id]: 'old-lfl' } }))));

  // Two players: one had the role from before, one gets it from Anvil.
  inGuild.get(EVENT_GUILD)!.add('u-old').add('u-new');
  held.clear();
  held.add('u-old:old-lfl');
  for (const [name, discordId] of [['Old hand', 'u-old'], ['New hand', 'u-new']]) {
    const p = await person(name, discordId);
    const [seat] = await db.insert(s.clanMemberships).values({ clanId: cohostClan, accountId: p.accountId, kind: 'member' }).returning();
    await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: lfl.id, clanMemberId: seat.id, accountId: p.accountId, name });
  }
  await E.syncEventServerMembers(ev.id);
  await E.syncEventServerMembers(ev.id);
  assert.ok(held.has('u-old:old-lfl') && held.has('u-new:old-lfl'));

  // Not knowing whether somebody had the role before, Anvil doesn't hand it out.
  held.delete('u-new:old-lfl');
  await db.update(s.eventDiscordMembers).set({ grantedRoleId: null }).where(eq(s.eventDiscordMembers.discordId, 'u-new'));
  refuses = /^GET .*members\/u-new$/;
  calls.length = 0;
  await E.syncEventServerMembers(ev.id);
  assert.ok(!held.has('u-new:old-lfl') && !calls.some((c) => c.path.includes('dm-u-new')));
  refuses = null;
  await E.syncEventServerMembers(ev.id);
  assert.ok(held.has('u-new:old-lfl'));

  // A hiccup marks them as pending, then they are benched: the role still comes off, however many tries it takes.
  await db.update(s.eventDiscordMembers).set({ status: 'pending' }).where(eq(s.eventDiscordMembers.discordId, 'u-new'));
  const seatOf = eq(s.eventParticipants.name, 'New hand');
  await db.update(s.eventParticipants).set({ teamId: null }).where(seatOf);
  refuses = /^DELETE .*members\/u-new\/roles/;
  await E.syncEventServerMembers(ev.id);
  refuses = null;
  calls.length = 0;
  await E.recheckPendingEventServerMembers();
  assert.ok(!calls.some((c) => c.method === 'PUT' && c.path.includes('/u-new/')), 'never handed back while waiting');
  await E.recheckPendingEventServerMembers(new Date(Date.now() + 20 * 60_000));
  assert.ok(!held.has('u-new:old-lfl'), 'the sweep takes it back');
  await db.update(s.eventParticipants).set({ teamId: lfl.id }).where(seatOf);
  await E.syncEventServerMembers(ev.id);
  assert.ok(held.has('u-new:old-lfl'));

  // Discord refusing to take something back is not forgotten: the record stays, and the next try does it.
  for (const no of [/^DELETE .*members\/u-new\/roles/, /^GET \/channels\/old-text$/]) {
    refuses = no;
    const stuck = await E.teardownEventServer(ev.id);
    assert.equal(stuck.ok, false);
    assert.ok((await db.query.events.findFirst({ where: eq(s.events.id, ev.id) }))!.eventGuildTextChannelId, 'still set up, so it can be tried again');
    refuses = null;
    // Still a working setup: carry on with it, then try again.
    assert.ok((await E.provisionEventServer(ev.id)).ok);
    await E.syncEventServerMembers(ev.id);
    assert.ok(held.has('u-new:old-lfl'));
  }

  // Taking the setup down lets go of all of it.
  calls.length = 0;
  const down = await E.teardownEventServer(ev.id);
  assert.deepEqual([down.ok, down.deleted, down.kept], [true, 0, 5]);
  assert.equal(calls.filter((c) => c.method === 'DELETE' && !/\/(permissions|members)\//.test(c.path)).length, 0);
  assert.ok(held.has('u-old:old-lfl'), 'had it before');
  assert.ok(!held.has('u-new:old-lfl'), 'only had it for the event');
  assert.deepEqual(serverChannels[1].permission_overwrites.map((o: Body) => [o.id, o.allow]).filter((o: Body) => o[1]), [['old-lfl', String((1 << 10) | (1 << 15))]], 'the channel is as it was');
  assert.deepEqual(serverChannels[2].permission_overwrites.map((o: Body) => o.id), [EVENT_GUILD]);
  const after = (await db.query.events.findFirst({ where: eq(s.events.id, ev.id) }))!;
  assert.deepEqual([after.eventGuildTextChannelId, after.eventGuildKept], [null, null]);
});

test('an older event’s tidy-up leaves what a newer event took over', async () => {
  serverChannels = [];
  serverRoles = [];
  const make = async (name: string) => (await db.insert(s.events).values({ clanId: hostClan, name, boardSize: 5, teamFormation: 'per_clan', discordLayout: 'joint', eventGuildId: EVENT_GUILD, eventGuildClanId: hostClan }).returning())[0].id;
  const [first, second] = [await make('First'), await make('Second')];
  const [t1] = await db.insert(s.teams).values({ eventId: first, name: 'LFL', color: '#0000ff', clanId: cohostClan }).returning();
  const [t2] = await db.insert(s.teams).values({ eventId: second, name: 'LFL', color: '#0000ff', clanId: cohostClan }).returning();
  await db.insert(s.eventCohosts).values([{ eventId: first, clanId: cohostClan, status: 'accepted', teamId: t1.id }, { eventId: second, clanId: cohostClan, status: 'accepted', teamId: t2.id }]);
  assert.ok((await E.provisionEventServer(first)).ok);
  const old = (await db.query.events.findFirst({ where: eq(s.events.id, first) }))!;
  const [role] = await db.select().from(s.teamDiscordResources).where(eq(s.teamDiscordResources.teamId, t1.id));
  serverChannels = [{ id: old.eventGuildCategoryId, name: 'First', type: 4 }, { id: old.eventGuildTextChannelId, name: 'first', type: 0 }, { id: old.eventGuildVoiceChannelId, name: 'First', type: 2 }];
  serverRoles = [{ id: role.roleId, name: 'LFL', permissions: '0', position: 1 }];
  const got = await E.existingInServer(second, hostClan, hostAdminUser);
  assert.ok(!('error' in got));
  assert.deepEqual([got.suggested.text, got.suggested.roles[t2.id]], [old.eventGuildTextChannelId, role.roleId], 'the last event here is the best guess');
  const r = await E.pickFromServer(second, hostClan, hostAdminUser, { text: got.suggested.text!, roles: { [t2.id]: role.roleId! } });
  assert.ok(!('error' in r) && r.provision.ok, JSON.stringify(r));
  calls.length = 0;
  assert.ok((await E.teardownEventServer(first)).ok);
  const gone = calls.filter((c) => c.method === 'DELETE').map((c) => c.path.split('/').pop());
  assert.ok(!gone.includes(old.eventGuildTextChannelId!) && !gone.includes(role.roleId!), 'still in use by the second');
  assert.ok(gone.includes(old.eventGuildVoiceChannelId!), 'its own voice channel goes');
});

test('two events borrowing the same things: the last one to finish gives them back', async () => {
  serverChannels = [{ id: 'both-text', name: 'chat', type: 0, permission_overwrites: [{ id: EVENT_GUILD, type: 0, deny: String(1 << 10) }] }];
  serverRoles = [{ id: 'both', name: 'LFL', permissions: '0', position: 1 }, { id: 'only-a', name: 'AFK', permissions: '0', position: 2 }];
  held.clear();
  inGuild.get(EVENT_GUILD)!.add('u-both');
  const p = await person('Both', 'u-both');
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: cohostClan, accountId: p.accountId, kind: 'member' }).returning();
  const setup = async (name: string, extra: boolean) => {
    const [ev] = await db.insert(s.events).values({ clanId: hostClan, name, boardSize: 5, teamFormation: 'per_clan', discordLayout: 'joint', eventGuildId: EVENT_GUILD, eventGuildClanId: hostClan }).returning();
    const [t] = await db.insert(s.teams).values({ eventId: ev.id, name: 'LFL', color: '#0000ff', clanId: cohostClan }).returning();
    const [t2] = await db.insert(s.teams).values({ eventId: ev.id, name: 'AFK', color: '#ff0000', clanId: hostClan }).returning();
    await db.insert(s.eventCohosts).values({ eventId: ev.id, clanId: cohostClan, status: 'accepted', teamId: t.id });
    await db.insert(s.eventParticipants).values({ eventId: ev.id, teamId: t.id, clanMemberId: seat.id, accountId: p.accountId, name: 'Both' });
    const r = await E.pickFromServer(ev.id, hostClan, hostAdminUser, { text: 'both-text', roles: { [t.id]: 'both', ...(extra ? { [t2.id]: 'only-a' } : {}) } });
    assert.ok(!('error' in r) && r.provision.ok, JSON.stringify(r));
    return ev.id;
  };
  const a = await setup('A', true);
  const b = await setup('B', false);
  const allowed = () => serverChannels[0].permission_overwrites.filter((o: Body) => o.allow && o.id !== 'bot-1').map((o: Body) => o.id);
  assert.ok((await E.teardownEventServer(a)).ok);
  assert.ok(held.has('u-both:both'), 'still playing in B');
  assert.ok(allowed().includes('both') && !allowed().includes('only-a'), 'only what B needs stays open');
  assert.ok((await E.teardownEventServer(b)).ok);
  assert.ok(!held.has('u-both:both'));
  assert.ok(!allowed().includes('both'));
});
