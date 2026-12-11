// Trials to join a clan (lib/clanTrials): reading a pasted sheet, the applicant's choices, grading.
//
// Run: npx tsx --test tests/clan-trials.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { cleanEntries, cleanSheet, entryProblems, parsePastedSheet, tally, type TrialSheet } from '../src/lib/clanTrials.ts';

const pasted = readFileSync(new URL('./fixtures/trial-sheet.txt', import.meta.url), 'utf8');

test('a sheet pasted from a clan doc reads as raids, rooms and tagged items', () => {
  const s = parsePastedSheet(pasted);
  assert.deepEqual(s.general.map((g) => g.text), ['Minimal DPS loss when running around or gear switching', 'Minimal time spent at the shop', 'No ragging']);
  assert.deepEqual(s.raids.map((r) => [r.name, r.sections.length]), [
    ['Chambers of Xeric', 11],
    ['Theatre of Blood', 7],
    ['The Fractured Archive', 8],
  ]);
  const cox = s.raids[0];
  const room = (n: string) => cox.sections.find((x) => x.name === n)!;
  assert.deepEqual(room('Crabs').items.map((i) => i.text), ['Complete 55-second crabs', 'NO stunning south crabs; run up the north side']);
  assert.deepEqual(room('Tightrope').items.map((i) => i.tag), ['Chin', 'TG', 'TG', 'TG']);
  assert.equal(room('Muttadile').items[1].tag, 'Role'); // "If on role"
  assert.equal(room('Great Olm').items.at(-1)!.text, 'Brew on 15s');
  const tob = s.raids[1];
  assert.deepEqual(tob.sections.find((x) => x.name === 'Sotetseg')!.items[0].text, 'Correct spec rotation');
  const archive = s.raids[2];
  assert.equal(archive.sections.find((x) => x.name === 'Ocellus P2')!.items[1].tag, 'bonus');
  // Every id is unique, so grades never land on two items.
  const ids = [...s.general, ...s.raids.flatMap((r) => r.sections.flatMap((x) => x.items))].map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('marked form: # raid, ## room, - item [tag]', () => {
  const s = parsePastedSheet('# General\n- Be on time\n# CoX\n## Olm\n- Instaset [Mage]\n- Brew on 15s\n## Tekton\n- Correct tick [Bonus]');
  assert.deepEqual(s.general.map((g) => g.text), ['Be on time']);
  assert.deepEqual(s.raids[0].sections.map((x) => [x.name, x.items.map((i) => `${i.text}|${i.tag}`)]), [
    ['Olm', ['Instaset|Mage', 'Brew on 15s|null']],
    ['Tekton', ['Correct tick|bonus']],
  ]);
});

const sheet: TrialSheet = cleanSheet({
  on: true,
  general: [{ id: 'g0', text: 'No ragging' }],
  raids: [
    { id: 'cox', name: 'CoX', required: true, sections: [{ id: 's1', name: 'Olm', items: [{ id: 'a', text: 'Instaset' }, { id: 'b', text: 'Prep', tag: 'Prep' }, { id: 'c', text: 'Skip', tag: 'bonus' }] }] },
    { id: 'tob', name: 'ToB', required: false, sections: [{ id: 's2', name: 'Maiden', items: [{ id: 'd', text: 'Spec' }] }] },
  ],
});

test('required raids are always in, optional ones only when picked; recordings need a link', () => {
  assert.deepEqual(Object.keys(cleanEntries({}, sheet)), ['cox']);
  const e = cleanEntries({ tob: { way: 'recording', links: ['javascript:alert(1)', 'https://youtu.be/x'] } }, sheet);
  assert.deepEqual(e.tob, { way: 'recording', links: ['https://youtu.be/x'] });
  assert.deepEqual(entryProblems(cleanEntries({ tob: { way: 'recording' } }, sheet), sheet), ['Add a recording link for ToB.']);
});

test('passing: every needed item done; role items can be "not their role", bonus never needed', () => {
  const entries = cleanEntries({}, sheet);
  assert.equal(tally(sheet, entries, { g0: 'done', a: 'done' }).passes, false); // Prep not graded
  assert.equal(tally(sheet, entries, { g0: 'done', a: 'done', b: 'na' }).passes, true);
  assert.equal(tally(sheet, entries, { g0: 'done', a: 'na', b: 'na' }).passes, false); // untagged can't be skipped
  const t = tally(sheet, entries, { g0: 'done', a: 'missed', b: 'done', c: 'done' });
  assert.deepEqual([t.done, t.of, t.missed, t.bonus, t.passes], [2, 3, 1, 1, false]);
  // ToB counts only when they're doing it.
  assert.equal(tally(sheet, cleanEntries({ tob: { way: 'staff' } }, sheet), { g0: 'done', a: 'done', b: 'na' }).passes, false);
});
