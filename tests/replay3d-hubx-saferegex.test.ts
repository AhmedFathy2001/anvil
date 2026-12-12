// Streamer-supplied regexes (the reminders' chat patterns) run in every viewer: only a strict grammar runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/lib/replay3d/overlays/catalog.ts';
import { regexShapeSafe, safeRegex, subjectLimit } from '../src/lib/replay3d/overlays/hubx/safeRegex.ts';
import { wholeMatch } from '../src/lib/replay3d/overlays/hubx/reminderTape.ts';

const REFUSED = [
  '(a+)+$', '(a*)*b', '(a|aa)+$', '(a|a?)+$', '(.*a){12}', '(\\w+\\s?)+$', '(?:a+)+$', '(?<n>a+)+$', '(a)\\1', 'a+*',
  // The reviewer's case: a repeated group holding only `?`.
  '(a?)+$', '(?:a?b?)*c', '(ab)+', '(ab){2}',
  // Lookarounds, alternation inside a group, other escapes.
  '(?=a)a', '(?!a)b', '(?<=a)b', '(a|b)c', '\\k<n>', '\\u0041', '\\x41', '\\p{L}',
  // Too many variable quantifiers, huge counts, stray brackets.
  'a?b?c?d?', '\\w{1,9}\\s?\\w{1,9}\\s?\\w{1,9}\\s?!', 'a{1000}', 'a{5,2}', 'a]', '(a', 'a)', '*a',
];

test('outside the grammar: refused', () => {
  for (const p of REFUSED) assert.equal(safeRegex(p), null, p);
  assert.equal(safeRegex('x'.repeat(201)), null, 'too long');
  for (const p of REFUSED) assert.equal(wholeMatch(p)('aaaa'), false, p);
});

test('ordinary reminder patterns are allowed', () => {
  for (const p of ['You have been chosen', 'Your thrall returns to the grave\\.', 'thrall returns', 'a|b|c', '^\\d+ doses? left$', '[0-9]{1,3} kills?', 'a.*b.*c', '(?:foo) bar', 'x{3}y{2}z*']) assert.ok(regexShapeSafe(p), p);
  assert.equal(wholeMatch('Your thrall returns to the grave\\.')('Your thrall returns to the grave.'), true);
  assert.equal(wholeMatch('a|b')('b'), true);
});

test('the text shrinks with the number of variable quantifiers', () => {
  assert.equal(subjectLimit('abc'), 500);
  assert.equal(subjectLimit('\\w*!'), 500);
  assert.equal(subjectLimit('\\w*\\w*!'), 200);
  assert.equal(subjectLimit('\\w*\\w*\\w*!'), 60);
  assert.equal(subjectLimit('(a+)+'), 0);
});

test('the worst allowed shapes finish in under 150 ms (CI machines vary; the attack unbounded takes seconds) on a 500-character attack string', () => {
  const attack = 'a'.repeat(500);
  for (const p of ['\\w*\\w*\\w*!', '.*.*.*!', '[a-z]+[a-z]+[a-z]+!', '\\w*\\w*!', '.*.*!', 'a|\\w*\\w*\\w*!']) {
    assert.ok(regexShapeSafe(p), p);
    const t0 = performance.now();
    assert.equal(wholeMatch(p)(attack), false);
    const re = safeRegex(p)!;
    re.test(attack.slice(0, subjectLimit(p)));
    const ms = performance.now() - t0;
    assert.ok(ms < 150, `${p} took ${ms.toFixed(1)} ms`);
  }
});

test('classes JavaScript ends early are refused, and every pattern is compiled with u', () => {
  for (const p of ['[]', '[^]', '[]a]+(b+)+', '[^]a]+(b+)+$', 'x[]a]*', '[]]', '\\!', '\\a']) {
    assert.equal(safeRegex(p), null, p);
    assert.equal(subjectLimit(p), 0, p);
    assert.equal(wholeMatch(p)('aaaa'), false, p);
  }
  assert.ok(safeRegex('[a\\]]+')?.flags.includes('u'), 'an escaped ] inside a class is fine');
});
