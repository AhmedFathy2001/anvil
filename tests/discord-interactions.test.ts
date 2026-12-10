// Discord slash commands — the parts that must be right before anything reaches a member:
// signature verification (the endpoint's only authentication), payload parsing, the guild guard
// that keeps one clan's board out of another clan's Discord, and the command tree Discord will
// refuse to register if it's malformed.
//
// Run: npx tsx --test tests/discord-interactions.test.ts   (tsx for the `@/` alias)
//
// No DATABASE_URL needed. Everything under test is pure, but two of the modules holding it are not:
// the guild guard used to live in lib/discordContext (which reads clans) and the subcommand list
// lives beside the dispatcher (which answers them). The first moved to lib/discordScope; the second
// stays where it is, because its whole value is being `Object.keys` of the real handler table — so
// it comes in through a dynamic import, under the placeholder URL set below.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';

// A connection string that is never dialled. `lib/discordCommands` reads one at module load, and
// the three tests that reach it only want names and string formats — nothing opens a connection.
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:5432/unused';

import {
  OPTION_TYPE,
  CALLBACK_TYPE,
  MESSAGE_FLAGS,
  deferred,
  embedReply,
  invokerId,
  invokerName,
  pong,
  readSubcommand,
  readFocusedOption,
  autocompleteReply,
  textReply,
  verifyDiscordSignature,
  type Interaction,
} from '../src/lib/discordInteractions.ts';
import { COMMAND_DEFINITIONS, COMMAND_NAME } from '../src/lib/discordCommandDefs.ts';
import { checkGuild, contextLine, type ClanContext, type EventContext, type CrossClanContext } from '../src/lib/discordScope.ts';

// ── Signature verification ──────────────────────────────────────────────────────────────────────

/** A throwaway Ed25519 app identity, in the hex shape Discord publishes as `verify_key`. */
function fakeApp() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  return {
    publicKeyHex: Buffer.from(raw).toString('hex'),
    signFor(timestamp: string, body: string): string {
      return sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
    },
  };
}

test('verifyDiscordSignature: accepts a genuine signature over timestamp + raw body', async () => {
  const app = fakeApp();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ type: 1 });
  assert.equal(
    await verifyDiscordSignature({
      publicKeyHex: app.publicKeyHex,
      signature: app.signFor(timestamp, rawBody),
      timestamp,
      rawBody,
    }),
    true,
  );
});

test('verifyDiscordSignature: rejects a genuine signature that is too old to be fresh (replay)', async () => {
  const app = fakeApp();
  const timestamp = '1700000000';
  const rawBody = JSON.stringify({ type: 2, data: { name: 'bingo' } });
  const signature = app.signFor(timestamp, rawBody);
  // Valid bytes, valid signature — and an hour later it must still be refused.
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, signature, timestamp, rawBody, nowMs: 1_700_003_600_000 }),
    false,
  );
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, signature, timestamp, rawBody, nowMs: 1_700_000_060_000 }),
    true,
  );
});

test('verifyDiscordSignature: rejects a tampered body, timestamp, or signature', async () => {
  const app = fakeApp();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ type: 2, data: { name: 'bingo' } });
  const signature = app.signFor(timestamp, rawBody);

  // Replaying a valid signature over different content is THE attack this stops.
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, signature, timestamp, rawBody: '{"type":2}' }),
    false,
  );
  // Re-serialized JSON (same data, different bytes) must fail too — which is why the route verifies
  // the raw body and never JSON.parse → JSON.stringify first.
  assert.equal(
    await verifyDiscordSignature({
      publicKeyHex: app.publicKeyHex,
      signature,
      timestamp,
      rawBody: JSON.stringify(JSON.parse(rawBody), null, 2),
    }),
    false,
  );
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, signature, timestamp: String(Number(timestamp) + 1), rawBody }),
    false,
  );
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, signature: 'ff'.repeat(64), timestamp, rawBody }),
    false,
  );
});

test('verifyDiscordSignature: rejects malformed input instead of throwing', async () => {
  const app = fakeApp();
  const cases = [
    { signature: null, timestamp: '1', rawBody: '{}' },
    { signature: 'abc', timestamp: null, rawBody: '{}' },
    { signature: 'not-hex-at-all', timestamp: '1', rawBody: '{}' },
    { signature: 'aa', timestamp: '1', rawBody: '{}' }, // right charset, wrong length
  ];
  for (const c of cases) {
    assert.equal(await verifyDiscordSignature({ publicKeyHex: app.publicKeyHex, ...c }), false);
  }
  // A junk public key is a configuration error, not a crash.
  assert.equal(
    await verifyDiscordSignature({ publicKeyHex: 'zzzz', signature: 'aa'.repeat(64), timestamp: '1', rawBody: '{}' }),
    false,
  );
});

// ── Payload parsing ─────────────────────────────────────────────────────────────────────────────

function interaction(partial: Partial<Interaction>): Interaction {
  return { id: '1', type: 2, application_id: 'app', token: 'tok', ...partial } as Interaction;
}

test('readSubcommand: flattens /bingo team name:Reds share:true', () => {
  const { sub, options } = readSubcommand(
    interaction({
      data: {
        id: 'c',
        name: 'bingo',
        options: [
          {
            name: 'team',
            type: OPTION_TYPE.SUB_COMMAND,
            options: [
              { name: 'name', type: OPTION_TYPE.STRING, value: 'Reds' },
              { name: 'share', type: OPTION_TYPE.BOOLEAN, value: true },
            ],
          },
        ],
      },
    }),
  );
  assert.equal(sub, 'team');
  assert.deepEqual(options, { name: 'Reds', share: true });
});

test('readSubcommand: a subcommand with no arguments yields no options', () => {
  const { sub, options } = readSubcommand(
    interaction({ data: { id: 'c', name: 'bingo', options: [{ name: 'board', type: OPTION_TYPE.SUB_COMMAND }] } }),
  );
  assert.equal(sub, 'board');
  assert.deepEqual(options, {});
});

test('invokerId / invokerName: read from member in a guild and user in a DM', () => {
  const guild = interaction({ member: { user: { id: '42', username: 'ahmed', global_name: 'Ahmed' }, nick: 'Zezima' } });
  assert.equal(invokerId(guild), '42');
  // Server nickname wins — it's what everyone else in that channel sees them called.
  assert.equal(invokerName(guild), 'Zezima');

  const dm = interaction({ user: { id: '7', username: 'someone', global_name: null } });
  assert.equal(invokerId(dm), '7');
  assert.equal(invokerName(dm), 'someone');
  assert.equal(invokerId(interaction({})), null);
});

// ── Response envelopes ──────────────────────────────────────────────────────────────────────────

test('responses: default to ephemeral, and share:true opts into a visible post', () => {
  assert.equal(pong().type, CALLBACK_TYPE.PONG);
  assert.equal(textReply('hi').data?.flags, MESSAGE_FLAGS.EPHEMERAL);
  assert.equal(deferred().data?.flags, MESSAGE_FLAGS.EPHEMERAL);
  assert.equal(embedReply([{ title: 'x' }]).data?.flags, MESSAGE_FLAGS.EPHEMERAL);
  assert.equal(embedReply([{ title: 'x' }], { ephemeral: false }).data?.flags, undefined);
});

test('embedReply: stamps the Anvil brand at the response choke point', () => {
  const [embed] = embedReply([{ title: 'Standings' }]).data?.embeds as { footer?: { text: string } }[];
  assert.equal(embed.footer?.text, 'Powered by Anvil');
});

// ── Command tree ────────────────────────────────────────────────────────────────────────────────

test('COMMAND_DEFINITIONS: satisfies the constraints Discord enforces at registration', () => {
  // Discord rejects the whole PUT on any of these, and a rejected registration is a silent bot.
  const NAME_RE = /^[-_a-z0-9]{1,32}$/;
  for (const command of COMMAND_DEFINITIONS) {
    assert.ok(NAME_RE.test(command.name), `command name: ${command.name}`);
    assert.ok(command.description.length >= 1 && command.description.length <= 100, command.name);
    const subs = command.options ?? [];
    assert.ok(subs.length <= 25, 'at most 25 options per command');
    for (const sub of subs) {
      assert.ok(NAME_RE.test(sub.name), `subcommand name: ${sub.name}`);
      assert.ok(sub.description.length >= 1 && sub.description.length <= 100, sub.name);
      for (const opt of (sub as { options?: readonly { name: string; description: string }[] }).options ?? []) {
        assert.ok(NAME_RE.test(opt.name), `option name: ${opt.name}`);
        assert.ok(opt.description.length >= 1 && opt.description.length <= 100, opt.name);
      }
    }
  }
});

test('COMMAND_DEFINITIONS: every subcommand the tree advertises is one the dispatcher answers', async () => {
  // A command that autocompletes and then fails is worse than one that never existed, so the two
  // lists are asserted equal rather than one being a subset.
  const advertised = (COMMAND_DEFINITIONS.find((c) => c.name === COMMAND_NAME)?.options ?? []).map((o) => o.name);
  const { SUBCOMMAND_NAMES } = await import('../src/lib/discordCommands.ts');
  assert.deepEqual([...advertised].sort(), [...SUBCOMMAND_NAMES].sort());
});

test('COMMAND_DEFINITIONS: every clan-wide command the tree advertises has a handler', async () => {
  // Same guard as /bingo's subcommands, one level up: a top-level command that isn't /bingo must
  // have an entry in CLAN_COMMANDS, or it autocompletes and then answers "unknown command". /events
  // is answered by the dispatcher itself (lib/discordCommands handleEventsCommand), like /bingo, and
  // so are /thanks and /split (lib/discordPointsCommands).
  const advertised = COMMAND_DEFINITIONS.map((c) => c.name).filter((n) => n !== COMMAND_NAME && n !== 'events' && n !== 'thanks' && n !== 'split');
  const { CLAN_COMMAND_NAMES } = await import('../src/lib/discordClanCommands.ts');
  assert.deepEqual([...advertised].sort(), [...CLAN_COMMAND_NAMES].sort());
});

test('COMMAND_DEFINITIONS: /setup topics are exactly the guide outlines, offered by type-ahead', async () => {
  // A topic the outline map doesn't know answers "I don't have a guide by that name"; an outline
  // with no topic can't be reached. They must be the same set. There are more than Discord's 25
  // static choices allow, so the option autocompletes over SETUP_TOPICS instead.
  const guide = COMMAND_DEFINITIONS.find((c) => c.name === 'setup');
  const topic = guide?.options?.find((o) => o.name === 'topic') as { choices?: unknown[]; autocomplete?: boolean } | undefined;
  assert.equal(topic?.autocomplete, true);
  assert.equal(topic?.choices, undefined);
  const { SETUP_TOPICS } = await import('../src/lib/discordCommandDefs.ts');
  const { GUIDE_TOPICS } = await import('../src/lib/discordGuides.ts');
  assert.deepEqual(SETUP_TOPICS.map((c) => c.value).sort(), [...GUIDE_TOPICS].sort());
  for (const t of SETUP_TOPICS) assert.ok(t.name.length <= 100);
});

test('suggestSetupTopics: matches names and keys, never more than 25', async () => {
  const { suggestSetupTopics } = await import('../src/lib/discordCommands.ts');
  assert.ok(suggestSetupTopics('').length <= 25);
  assert.equal(suggestSetupTopics('boss of the week')[0]?.value, 'weekly');
  assert.ok(suggestSetupTopics('plugin').some((t) => t.value === 'plugin'));
  assert.deepEqual(suggestSetupTopics('zzzz'), []);
});

// ── Autocomplete ──────────────────────────────────────────────────────────────────────────────────

test('readFocusedOption: finds the focused option and the siblings already filled in', () => {
  const ix: Interaction = {
    id: '1', type: 4, application_id: 'a', token: 't', guild_id: 'g',
    data: {
      id: 'c', name: 'clog',
      options: [
        { name: 'page', type: OPTION_TYPE.STRING, value: 'zulr', focused: true },
        { name: 'member', type: OPTION_TYPE.USER, value: '123' },
      ],
    },
  };
  const f = readFocusedOption(ix);
  assert.equal(f?.command, 'clog');
  assert.equal(f?.name, 'page');
  assert.equal(f?.value, 'zulr');
  // The un-focused sibling is readable (so an `account` suggester can see `member`).
  assert.equal(f?.siblings.member, '123');
  // Nothing focused → null.
  assert.equal(readFocusedOption({ ...ix, data: { id: 'c', name: 'clog', options: [] } }), null);
});

test('autocompleteReply: caps at 25 choices and 100-char names/values', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ name: 'x'.repeat(120) + i, value: 'y'.repeat(120) + i }));
  const res = autocompleteReply(many);
  assert.equal(res.type, CALLBACK_TYPE.AUTOCOMPLETE_RESULT);
  assert.equal(res.data?.choices?.length, 25);
  assert.ok((res.data?.choices?.[0].name.length ?? 0) <= 100);
  assert.ok((res.data?.choices?.[0].value.length ?? 0) <= 100);
});

// ── Guild guard + provenance ────────────────────────────────────────────────────────────────────

const clan: ClanContext = { clanId: 1, name: 'The Afk Spot', origin: 'https://afk.example', guildId: '111', language: null };

test('checkGuild: only this clan\'s own server is served', () => {
  assert.equal(checkGuild(clan, '111'), 'ok');
  // The whole point: the shared bot is in many servers, and being installed somewhere is not the
  // same as being that clan.
  assert.equal(checkGuild(clan, '222'), 'wrong-guild');
  assert.equal(checkGuild(clan, undefined), 'dm');
  // A clan that never connected a server has nothing to contradict, so commands still work.
  assert.equal(checkGuild({ ...clan, guildId: '' }, '222'), 'ok');
});

const event: EventContext = {
  id: 3,
  name: 'Summer Bingo',
  phase: 'running',
  format: 'bingo',
  scoringMode: 'points',
  boardSize: 5,
  rules: null,
  startDate: null,
  endDate: null,
  tilesRevealed: true,
  teamCount: 4,
  playerCount: 40,
};

const noVisitors: CrossClanContext = {
  shared: false,
  visitingPlayers: 0,
  visitingTeamIds: new Set(),
  visitingTeamNames: [],
};

test('contextLine: names the clan and the board so a screenshot is never ambiguous', () => {
  const line = contextLine(clan, event, noVisitors);
  assert.ok(line.startsWith('-# '), 'renders as Discord subtext');
  assert.ok(line.includes('The Afk Spot'));
  assert.ok(line.includes('Summer Bingo'));
  assert.ok(line.includes('running'));
});

test('contextLine: says so when other clans are in the event', () => {
  const players = contextLine(clan, event, { ...noVisitors, shared: true, visitingPlayers: 6 });
  assert.ok(players.includes('6 visiting players'));

  const wholeTeams = contextLine(clan, event, {
    shared: true,
    visitingPlayers: 10,
    visitingTeamIds: new Set([1, 2]),
    visitingTeamNames: ['Ironforge', 'Nightfall'],
  });
  // A whole visiting team is a stronger statement than a headcount — it means this is a clan-v-clan
  // board, not a few guests.
  assert.ok(wholeTeams.includes('cross-clan'));
  assert.ok(wholeTeams.includes('2 visiting teams'));
});

// ── Sharing ─────────────────────────────────────────────────────────────────────────────────────

test('share ids round-trip, including team names that contain a colon', async () => {
  const { shareId, parseShareId } = await import('../src/lib/discordCommands.ts');

  assert.deepEqual(parseShareId(shareId('board', {})), { sub: 'board', options: {} });
  assert.deepEqual(parseShareId(shareId('team', { name: 'Reds' })), { sub: 'team', options: { name: 'Reds' } });

  // A team called "Ironforge: B Team" is legal, and splitting on every colon would lose half of it.
  const awkward = 'Ironforge: B Team';
  assert.deepEqual(parseShareId(shareId('team', { name: awkward })), { sub: 'team', options: { name: awkward } });

  // Anything that isn't ours is refused rather than guessed at.
  assert.equal(parseShareId('something-else'), null);
});

test('a share id fits inside the 100 characters Discord allows on a custom_id', async () => {
  const { shareId } = await import('../src/lib/discordCommands.ts');
  assert.ok(shareId('team', { name: 'x'.repeat(400) }).length <= 100);
});

test('shareRow: one grey button carrying the id, inside an action row', async () => {
  const { shareRow, COMPONENT_TYPE, BUTTON_STYLE } = await import('../src/lib/discordInteractions.ts');
  const row = shareRow('Share to channel', 'share:board');
  assert.equal(row.type, COMPONENT_TYPE.ACTION_ROW);
  assert.equal(row.components.length, 1);
  assert.equal(row.components[0].type, COMPONENT_TYPE.BUTTON);
  assert.equal(row.components[0].style, BUTTON_STYLE.SECONDARY);
  assert.equal(row.components[0].custom_id, 'share:board');
});

test('embedReply: a share button rides along, and the answer stays ephemeral', async () => {
  const { embedReply, shareRow, MESSAGE_FLAGS } = await import('../src/lib/discordInteractions.ts');
  const res = embedReply([{ title: 'Standings' }], { components: [shareRow('Share', 'share:leaderboard')] });
  assert.equal(res.data?.flags, MESSAGE_FLAGS.EPHEMERAL);
  assert.equal(res.data?.components?.length, 1);
  // The stamp still happens — components must not bypass the branding choke point.
  const [embed] = res.data?.embeds as { footer?: { text: string } }[];
  assert.equal(embed.footer?.text, 'Powered by Anvil');
});

// ── Language ────────────────────────────────────────────────────────────────────────────────────

test('resolveLocale: Discord\'s codes map onto ours, and anything unknown lands on English', async () => {
  const { resolveLocale } = await import('../src/lib/discordI18n/index.ts');

  assert.equal(resolveLocale('da'), 'da');
  assert.equal(resolveLocale('pt-BR'), 'pt-br');
  assert.equal(resolveLocale('sv-SE'), 'sv');
  assert.equal(resolveLocale('es-419'), 'es');
  assert.equal(resolveLocale('zh-CN'), 'zh-hans');
  assert.equal(resolveLocale('en-GB'), 'en');

  // Not a language we have — English rather than a broken half-translated page.
  assert.equal(resolveLocale('vi'), 'en');
  assert.equal(resolveLocale(null), 'en');

  // A regional code we don't list still finds its base language.
  assert.equal(resolveLocale('de-AT'), 'de');
});

test('resolveLocale: a clan that picked a language overrides detection', async () => {
  const { resolveLocale } = await import('../src/lib/discordI18n/index.ts');

  // Arabic is the reason this exists: Discord has no Arabic client locale, so detection can never
  // reach it and every member of an Arabic clan reports English.
  assert.equal(resolveLocale('en-US', 'ar'), 'ar');
  assert.equal(resolveLocale('da', 'de'), 'de');

  // A junk override is ignored rather than trusted — it would silently English the whole bot.
  assert.equal(resolveLocale('da', 'not-a-language'), 'da');
});

test('the dictionary falls back to English per key, not per file', async () => {
  const { getDiscordDict } = await import('../src/lib/discordI18n/index.ts');
  const da = await getDiscordDict('da');

  assert.equal(da.common.shareButton, 'Del i kanalen');
  // board.title is emoji plus an interpolation — nothing to translate, so Danish omits it and gets
  // English. That is the fallback working, not a gap.
  assert.equal(da.board.title, '📋 {event}');
});

test('fmt: leaves an unsupplied placeholder alone rather than blanking it', async () => {
  const { fmt } = await import('../src/lib/discordI18n/index.ts');
  assert.equal(fmt('Starts {when}.', { when: 'soon' }), 'Starts soon.');
  assert.equal(fmt('{a} and {b}', { a: 'x' }), 'x and {b}');
  assert.equal(fmt('{n} left', { n: 0 }), '0 left');
});
