// The board's rules (lib/rulesMechanics) and the Discord mark URL (lib/clanMarkUrl) — pure halves.
//
// Run: npx tsx --test tests/event-rulebook.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickRulebook, buildRulesEmbeds, mechanicsLines, type RulesFacts } from '../src/lib/rulesMechanics.ts';
import { clanMarkUrl } from '../src/lib/clanMarkUrl.ts';
import { DEFAULT_EVENT_RULES, parseEventRules, validateEventRules } from '../src/lib/eventRules.ts';
import { en } from '../src/lib/discordI18n/index.ts';

test('pickRulebook: the event text wins over the host clan', () => {
  const r = pickRulebook('Board rules', 'Clan rules', 'https://x/rules', 'Host');
  assert.equal(r.text, 'Board rules');
  assert.equal(r.source, 'event');
  assert.equal(r.url, 'https://x/rules');
});

test('pickRulebook: blank event text falls back to the host clan', () => {
  const r = pickRulebook('   ', 'Clan rules', null, 'Host');
  assert.equal(r.text, 'Clan rules');
  assert.equal(r.source, 'clan');
  assert.equal(r.hostClanName, 'Host');
});

test('pickRulebook: a link alone is still a rulebook; nothing at all is none', () => {
  assert.equal(pickRulebook(null, null, 'https://x', 'H').source, 'clan');
  const none = pickRulebook(null, '', '  ', 'H');
  assert.equal(none.source, 'none');
  assert.equal(none.text, null);
});

const facts = (over: Partial<RulesFacts> = {}): RulesFacts => ({
  event: { id: 1, name: 'Autumn Bingo', scoringMode: 'tiles', format: 'bingo', tilesRevealed: true, playerCount: 10 },
  rules: DEFAULT_EVENT_RULES,
  pool: 0,
  fee: null,
  missionCounts: { total: 0, announced: 0 },
  boardTiles: [{ trackedStat: null }],
  rulesMessage: null,
  rulebook: pickRulebook('Keep a screenshot.', null, null, 'The AFK Spot'),
  ...over,
});

test('buildRulesEmbeds: mechanics embed + rulebook embed titled with the HOST', () => {
  const embeds = buildRulesEmbeds(en, facts(), { origin: 'https://anvilosrs.com/c/guest', footer: '-# Guest · Autumn Bingo' });
  assert.equal(embeds.length, 2);
  assert.match(embeds[0].title ?? '', /Autumn Bingo/);
  assert.match(embeds[0].description ?? '', /Guest · Autumn Bingo/);
  assert.match(embeds[1].title ?? '', /The AFK Spot/);
  assert.equal(embeds[1].description, 'Keep a screenshot.');
});

test('buildRulesEmbeds: no rulebook → mechanics only', () => {
  const embeds = buildRulesEmbeds(en, facts({ rulebook: pickRulebook(null, null, null, 'H') }), { origin: null });
  assert.equal(embeds.length, 1);
});

test('buildRulesEmbeds: an event-specific Discord message replaces the generated mechanics body', () => {
  const embeds = buildRulesEmbeds(en, facts({ rulesMessage: 'Custom rules for this bingo.' }), {
    origin: 'https://anvilosrs.com',
    footer: '-# context',
  });
  assert.match(embeds[0].description ?? '', /^Custom rules for this bingo\./);
  assert.match(embeds[0].description ?? '', /context$/);
  assert.doesNotMatch(embeds[0].description ?? '', /Scoring/);
});

test('buildRulesEmbeds: a long rulebook is trimmed and points at the full link', () => {
  const long = 'x'.repeat(6000);
  const embeds = buildRulesEmbeds(en, facts({ rulebook: pickRulebook(long, null, 'https://x/full', 'H') }), { origin: null });
  assert.ok((embeds[1].description ?? '').length <= 4096);
  assert.match(embeds[1].description ?? '', /https:\/\/x\/full/);
});

test('buildRulesEmbeds: a trimmed site rulebook links straight to the open rules card', () => {
  const long = 'x'.repeat(6000);
  const embeds = buildRulesEmbeds(en, facts({ rulebook: pickRulebook(long, null, null, 'H') }), {
    origin: 'https://anvilosrs.com',
    eventUrl: 'https://anvilosrs.com/events/42',
  });
  assert.match(embeds[1].description ?? '', /View the full rules on the event page/);
  assert.match(embeds[1].description ?? '', /https:\/\/anvilosrs\.com\/events\/42\?rules=1#rules/);
  assert.doesNotMatch(embeds[1].description ?? '', /ask staff/);
});

test('mechanicsLines: lockout and first bonus show only when on', () => {
  const off = mechanicsLines(en, facts().event, DEFAULT_EVENT_RULES, 0, null, { total: 0, announced: 0 });
  const on = mechanicsLines(en, facts().event, { ...DEFAULT_EVENT_RULES, lockout: true, firstBonus: 3 }, 0, null, { total: 0, announced: 0 });
  assert.ok(on.length >= off.length + 2);
  assert.ok(on.some((l) => l.includes('+3')));
});

test('rulesAtStart: on by default, only an explicit false turns it off, and off survives validation', () => {
  assert.equal(parseEventRules(null).rulesAtStart, true);
  assert.equal(parseEventRules('{}').rulesAtStart, true);
  assert.equal(parseEventRules('{"rulesAtStart":false}').rulesAtStart, false);
  assert.deepEqual(validateEventRules({ rulesAtStart: true }), { rules: null });
  const off = validateEventRules({ rulesAtStart: false });
  assert.ok('rules' in off && off.rules && JSON.parse(off.rules).rulesAtStart === false);
  assert.ok('error' in validateEventRules({ rulesAtStart: 'no' }));
});

test('clanMarkUrl: versioned by the logo, stable otherwise', () => {
  const a = clanMarkUrl('https://anvilosrs.com/c/afk', 'theafkspot', null);
  const b = clanMarkUrl('https://anvilosrs.com', 'theafkspot', 'https://r2/logo.webp');
  const c = clanMarkUrl('https://anvilosrs.com', 'theafkspot', 'https://r2/logo.webp');
  const d = clanMarkUrl('https://anvilosrs.com', 'theafkspot', 'https://r2/logo2.webp');
  assert.match(a, /^https:\/\/anvilosrs\.com\/api\/og\/crest\/theafkspot\?v=[0-9a-z]+$/);
  assert.notEqual(a, b);
  assert.equal(b, c);
  assert.notEqual(b, d);
});

test('proof is sent to the event board, not the old My Team page', () => {
  const [withUrl] = buildRulesEmbeds(en, facts(), { origin: 'https://anvilosrs.com/c/guest' });
  assert.ok(withUrl.description?.includes(`https://anvilosrs.com/c/guest/events/${facts().event.id}`));
  const [without] = buildRulesEmbeds(en, facts(), { origin: null });
  for (const e of [withUrl, without]) assert.doesNotMatch(e.description ?? '', /My Team|\/team/);
});

test('mechanicsLines: a game mode explains itself, and says nothing that is not true of it', () => {
  const lines = (rules: Record<string, unknown>) =>
    mechanicsLines(en, { ...facts().event, tilesRevealed: true }, parseEventRules(JSON.stringify(rules)), 0, null, { total: 0, announced: 0 }).join('\n');
  assert.match(lines({ battleship: { hitPoints: 2, sinkPoints: 5 } }), /Battleship.*\n.*`\+2`.*`\+5`/);
  assert.match(lines({ battleship: { targeting: 'every' } }), /Finishing any tile fires/);
  assert.match(lines({ territory: {} }), /Territory war/);
  const out = lines({ elimination: { roundHours: 12, knockedOut: 'sit-out' } });
  assert.match(out, /each round lasts 12 hours/);
  assert.match(out, /sits out/);
  assert.doesNotMatch(out, /open from the start/);
  const road = lines({ snakes: {} });
  assert.match(road, /first team over the finish wins/);
  assert.doesNotMatch(road, /Scoring|open from the start/);
  assert.doesNotMatch(lines({}), /Battleship|Territory|Elimination|skulls/);
});

test('missions are in the rules when the board has mission tiles, whatever was saved', () => {
  const words = (rules: RulesFacts['rules'], missionCounts: RulesFacts['missionCounts']) => {
    const f = facts({ rules, missionCounts });
    return mechanicsLines(en, f.event, f.rules, f.pool, f.fee, f.missionCounts, null).join('\n');
  };
  const daily = parseEventRules(JSON.stringify({ mission: { announceMode: 'daily', daily: { times: ['20:00'], timezone: 'UTC' } } }));
  // No timing saved: staff drop them.
  assert.match(words(DEFAULT_EVENT_RULES, { total: 3, announced: 1 }), /when staff drop them[\s\S]*1 of 3 announced/);
  assert.match(words(daily, { total: 3, announced: 1 }), /on a schedule/);
  // Timing left over from before, and no missions: nothing to say.
  assert.doesNotMatch(words(daily, { total: 0, announced: 0 }), /Mission/);
});
