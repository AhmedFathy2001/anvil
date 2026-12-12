// Streamer-supplied regexes (Chat Fade, Spell Reminder) run in every viewer: catastrophic ones must be refused or finish fast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/lib/replay3d/overlays/catalog.ts';
import { MAX_PATTERNS, regexShapeSafe, safeRegex, safeRegexLines, subject } from '../src/lib/replay3d/overlays/hubx/safeRegex.ts';
import { wholeMatch } from '../src/lib/replay3d/overlays/hubx/reminderTape.ts';
import { chatFadeSettings, filterMatches } from '../src/lib/replay3d/overlays/hubx/chatFade.ts';

const EVIL = ['(a+)+$', '(a*)*b', '(a|aa)+$', '(a|a?)+$', '(.*a){12}', '(\\w+\\s?)+$', '^(([a-z])+.)+[A-Z]([a-z])+$', '(x+x+)+y', '(a+){2,}', '(?:a+)+$', '(?<n>a+)+$', '(a)\\1', '\\w*\\w*\\w*\\w*$', 'a+*'];

test('catastrophic patterns are refused', () => {
  for (const p of EVIL) assert.equal(safeRegex(p), null, p);
});

test('ordinary patterns still work', () => {
  for (const p of ['^You have been chosen', 'thrall (died|has returned)', 'pet!?$', '[0-9]{1,3} kills?', '(?:foo|bar) baz', 'a.*b.*c', '\\d+ doses?']) assert.ok(safeRegex(p, 'i'), p);
  assert.equal(safeRegex('(unclosed'), null, 'invalid: skipped, not thrown');
  assert.equal(safeRegex('x'.repeat(201)), null, 'too long');
  assert.equal(regexShapeSafe('(ab)+'), true);
});

test('pattern count and subject length are capped', () => {
  assert.equal(safeRegexLines(Array.from({ length: 50 }, (_, i) => `w${i}`).join('\n')).length, MAX_PATTERNS);
  assert.equal(subject('x'.repeat(10_000)).length, 500);
});

test('hostile config finishes fast in Chat Fade and the reminders', () => {
  const attack = 'a'.repeat(5000) + '!';
  const t0 = performance.now();
  const s = chatFadeSettings(new Map([['chatfade.ignoredRegex', EVIL.join('\n')], ['chatfade.filteredRegex', EVIL.join('\n')], ['chatfade.allowedRegex', '(a+)+$\nfoo']]));
  assert.equal(s.ignoredRegex.length, 0);
  assert.equal(chatFadeSettings(new Map([['chatfade.ignoredRegex', '(a+)+$\nfoo\d+']])).ignoredRegex.length, 1, 'the safe line kept');
  filterMatches(s.filter, attack, attack);
  for (const p of EVIL) assert.equal(wholeMatch(p)(attack), false, p);
  // Polynomial but allowed: run on the capped subject only.
  assert.equal(wholeMatch('a.*a.*a.*b')(attack), false);
  assert.ok(performance.now() - t0 < 500, `took ${performance.now() - t0} ms`);
});
