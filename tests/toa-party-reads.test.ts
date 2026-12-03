// Pure tests for pooling the party's ToA Invocations-tab reads (lib/toaPartyReads): fresh reads, the
// same-raid match, the newest read winning, a disagreement held for staff, the older-plugin path,
// the `toa` fact parse, and the credit's flag and note through match and plan. No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRESH_READ_SECONDS,
  NO_FRESH_READ,
  READS_DISAGREE,
  TOA_READS_DISAGREE_FLAG,
  MAX_READS_PER_REQUEST,
  entryInWindow,
  isFreshRead,
  storableReads,
  judgeToaRun,
  partyNote,
  pickPartyRead,
  readLine,
  rsnKey,
  sameRaid,
  toPartyRead,
  type PartyRead,
  TOA_UNCONFIRMED_FLAG,
} from '@/lib/toaPartyReads';
import { parseInvocationRead } from '@/lib/toaInvocations';
import { parseFacts, parseToaReads } from '@/lib/pluginFacts/parse';
import { matchFacts, type FactBoard, type RaidTile } from '@/lib/pluginFacts/match';
import { planSubmissions } from '@/lib/pluginFacts/plan';
import { toaEntryNotes } from '@/lib/toaEntryNotes';
import type { TileConditions } from '@/lib/tileConditions';

const E0 = 1_796_000_000;
const PATH = ['Walk the Path', 'Insanity']; // 100
const SWAP = ['Walk the Path', 'Pathmaster']; // 100 too: the same level, another set

/** Ann's own read; Bob and Cy are her party. */
const ann = (o: Partial<PartyRead> = {}): PartyRead => ({ accountId: 1, rsn: 'Ann', key: 'ann', e0: E0, l0: 100, il: 100, i: PATH, ia: 300, pt: ['ann', 'bob', 'cy'], ...o });
const bob = (o: Partial<PartyRead> = {}): PartyRead => ({ accountId: 2, rsn: 'Bob', key: 'bob', e0: E0 + 1, l0: 100, il: 100, i: PATH, ia: 40, pt: ['ann', 'bob', 'cy'], ...o });
const cy = (o: Partial<PartyRead> = {}): PartyRead => ({ accountId: 3, rsn: 'Cy', key: 'cy', e0: E0 + 2, l0: 100, il: 100, i: PATH, ia: 10, pt: ['ann', 'bob', 'cy'], ...o });

test('names fold like the rest of the site: case, spaces, underscores, non-breaking spaces', () => {
  assert.equal(rsnKey(' GIM_Nis Bro '), 'gim nis bro');
});

test('a read is fresh only when the tab was seen at most 2 minutes before entering', () => {
  assert.equal(FRESH_READ_SECONDS, 120);
  assert.equal(isFreshRead({ ia: 120, i: [] }), true);
  assert.equal(isFreshRead({ ia: 121, i: PATH }), false);
  assert.equal(isFreshRead({ ia: null, i: PATH }), false);
  assert.equal(isFreshRead({ ia: 5, i: null }), false);
});

test('same raid: own reads, or a member named in the party who names this player back, same level, within 60s', () => {
  const me = ann();
  assert.equal(sameRaid(me, bob()), true);
  assert.equal(sameRaid(me, ann({ e0: E0 + 30 })), true);
  assert.equal(sameRaid(me, bob({ e0: E0 + 61 })), false);
  assert.equal(sameRaid(me, bob({ l0: 150 })), false);
  // Bob's instance didn't have Ann in it: another raid.
  assert.equal(sameRaid(me, bob({ pt: ['bob', 'cy'] })), false);
  // Dee claims Ann, but Ann never saw Dee.
  assert.equal(sameRaid(me, { ...bob(), accountId: 4, rsn: 'Dee', key: 'dee' }), false);
});

test('own read stale: the newest fresh teammate read wins, and the pool agreeing is no flag', () => {
  const v = pickPartyRead(ann({ ia: 300 }), [bob(), cy()]);
  assert.equal(v.by, 'Cy');
  assert.equal(v.age, 10);
  assert.equal(v.own, false);
  assert.equal(v.disagree, false);
  assert.equal(v.fresh, 2);
  assert.deepEqual(v.read, { i: PATH, il: 100, l0: 100 });
  // Stale reads never count, however many.
  const stale = pickPartyRead(ann(), [bob({ ia: 500 }), cy({ ia: 121 })]);
  assert.equal(stale.read, null);
  // Reads from another raid are ignored even when fresh.
  assert.equal(pickPartyRead(ann(), [bob({ e0: E0 + 400 })]).read, null);
});

test('the stale-read hole: Ann looked 5 minutes before entering, the leader swapped, Bob saw the swap', () => {
  const rule = { need: ['Insanity'] };
  // Ann's own old read alone: not confirmed. Best effort: it counts, held for staff with the set it saw.
  const own = { i: PATH, il: 100, l0: 100, ia: 300, e0: E0, pt: ['Bob', 'Cy'] };
  assert.deepEqual(judgeToaRun(rule, own, pickPartyRead(ann(), []), 100), {
    ok: true,
    flag: TOA_UNCONFIRMED_FLAG,
    note: `Invocations not confirmed: ${NO_FRESH_READ}. Last set seen: Walk the Path, Insanity, which meets the rule.`,
  });
  // Bob's fresh read says Insanity was off: refused on the newest read.
  const v = pickPartyRead(ann(), [bob({ i: SWAP })]);
  assert.equal(v.disagree, false); // Ann's read isn't fresh, so it doesn't disagree
  assert.deepEqual(judgeToaRun(rule, own, v, 100), { ok: false, why: 'Insanity was not on' });
});

test('own fresh confirmed read decides: a teammate can never turn its failure into a pass', () => {
  // Ann's own read (100s old, adds up) says Insanity on; Bob's newer read says Pathmaster instead.
  const v = pickPartyRead(ann({ ia: 100 }), [bob({ i: SWAP, ia: 30 })]);
  assert.equal(v.disagree, true);
  assert.equal(v.by, 'Ann');
  assert.equal(v.own, true);
  const own = { i: PATH, il: 100, l0: 100, ia: 100, e0: E0, pt: ['Bob'] };
  // Bob's read would pass a Pathmaster tile; Ann's own fails it: refused, the disagreement said.
  assert.deepEqual(judgeToaRun({ need: ['Pathmaster'] }, own, v, 100), { ok: false, why: `Pathmaster was not on (${READS_DISAGREE})` });
  // Ann's own read passing while a teammate's disagrees: counted, held for staff with the reason.
  const passes = judgeToaRun({ need: ['Insanity'] }, own, v, 100);
  assert.equal(passes.ok, true);
  assert.equal(passes.ok && passes.flag, TOA_READS_DISAGREE_FLAG);
  assert.equal(passes.ok && passes.note, `Invocations: Walk the Path, Insanity. Read by Ann 1m 40s before entering. The party's reads disagree: invocations changed in the lobby.`);
});

test('a teammate confirms only when the own read is missing, stale or does not add up', () => {
  const missing = pickPartyRead(ann({ i: null, ia: null }), [bob({ i: SWAP })]);
  assert.equal(missing.by, 'Bob');
  const stale = pickPartyRead(ann({ ia: 121 }), [bob({ i: SWAP })]);
  assert.equal(stale.by, 'Bob');
  // Fresh but the tab showed another level than entered: a confirmed teammate read wins, even if older.
  const off = pickPartyRead(ann({ ia: 5, il: 95 }), [bob({ i: SWAP, ia: 60 })]);
  assert.equal(off.by, 'Bob');
  assert.equal(off.disagree, true);
  // A teammates-only disagreement: judged on the newest, held for staff.
  const two = pickPartyRead(ann({ ia: 300 }), [bob({ i: SWAP, ia: 30 }), cy({ ia: 90 })]);
  assert.equal(two.by, 'Bob');
  const r = judgeToaRun({ need: ['Pathmaster'] }, { i: PATH, il: 100, l0: 100, ia: 300, e0: E0 }, two, 100);
  assert.equal(r.ok && r.flag, TOA_READS_DISAGREE_FLAG);
});

test('stored reads: entry time near the server clock only, a handful per request', () => {
  const now = E0 + 600;
  assert.equal(entryInWindow(E0, now), true);
  assert.equal(entryInWindow(now + 301, now), false);
  assert.equal(entryInWindow(4_000_000_000, now), false);
  assert.equal(entryInWindow(now - 6 * 3_600 - 1, now), false);
  const who = { accountId: 1, rsn: 'Ann' };
  const read = (e0: number, o: object = {}) => ({ i: PATH, il: 100, l0: 100, ia: 50, e0, pt: ['Bob'], ...o });
  assert.deepEqual(storableReads(who, [read(4_000_000_000), read(now + 3_600)], now), []);
  const many = storableReads(who, Array.from({ length: 20 }, (_, n) => read(E0 - n * 10)), now);
  assert.equal(many.length, MAX_READS_PER_REQUEST);
  assert.equal(many[0].e0, E0);
  // Same entry twice in a batch: the fresher look is kept.
  const one = storableReads(who, [read(E0, { ia: 90 }), read(E0, { ia: 20 }), read(E0, { i: undefined, ia: undefined })], now);
  assert.equal(one.length, 1);
  assert.equal(one[0].ia, 20);
});

test('no fresh read: counted and held for staff, unless the tile counts unconfirmed runs (then the own last read is judged)', () => {
  const own = { i: PATH, il: 100, l0: 100, ia: 600, e0: E0, pt: [] };
  const none = pickPartyRead(toPartyRead({ accountId: 1, rsn: 'Ann' }, own)!, []);
  assert.equal(none.read, null);
  const held = judgeToaRun({ need: ['Insanity'] }, own, none, 100);
  assert.equal(held.ok && held.flag, TOA_UNCONFIRMED_FLAG);
  // The last set seen breaking the rule is said for staff, still held rather than refused.
  const breaks = judgeToaRun({ need: ['Pathmaster'] }, own, none, 100);
  assert.match(breaks.ok ? String(breaks.note) : '', /Last set seen: Walk the Path, Insanity, by which Pathmaster was not on\.$/);
  assert.deepEqual(judgeToaRun({ need: ['Insanity'], unconfirmed: 'allow' }, own, none, 100), { ok: true });
  assert.deepEqual(judgeToaRun({ need: ['Pathmaster'], unconfirmed: 'allow' }, own, none, 100), { ok: false, why: 'Pathmaster was not on' });
  // A run with no pooled verdict at all is the same as none.
  const nothing = judgeToaRun({ need: ['Insanity'] }, own, undefined, 100);
  assert.equal(nothing.ok && nothing.flag, TOA_UNCONFIRMED_FLAG);
});

test('the level checks stay: a tab level off the entry level is held for staff, and a failed timer lowers the end level', () => {
  const tabOff = pickPartyRead(ann({ ia: 10, il: 95 }), []);
  const own = { i: PATH, il: 95, l0: 100, ia: 10, e0: E0 };
  const r = judgeToaRun({ need: ['Insanity'] }, own, tabOff, 100);
  assert.equal(r.ok && r.flag, TOA_UNCONFIRMED_FLAG);
  assert.match(r.ok ? String(r.note) : '', /adds up to 95, the raid started at 100/);
  const timer = ['Walk for It', 'Walk the Path', 'Insanity']; // 110
  const t = pickPartyRead(ann({ ia: 10, il: 110, l0: 110, i: timer }), []);
  const own2 = { i: timer, il: 110, l0: 110, ia: 10, e0: E0 };
  assert.deepEqual(judgeToaRun({ need: ['Walk for It'] }, own2, t, 100), { ok: false, why: 'the timer failed: the raid ended at 100 instead of 110' });
  assert.equal(judgeToaRun({ need: ['Walk for It'] }, own2, t, 110).ok, true);
});

test('an older plugin (no entry time, no ia) is judged exactly as before', () => {
  const old = { i: PATH, il: 100, l0: 100 };
  assert.deepEqual(judgeToaRun({ need: ['Insanity'] }, old, undefined, 100), { ok: true });
  assert.equal(judgeToaRun({ need: ['Insanity'] }, { i: PATH, il: 90, l0: 100 }, undefined, 100).ok, false);
  // Its reads never join a pool.
  assert.equal(toPartyRead({ accountId: 1, rsn: 'Ann' }, old), null);
});

test('toPartyRead: names folded, invocation names in the game spelling, no ia without a set', () => {
  const r = toPartyRead({ accountId: 7, rsn: 'Ann_B' }, { i: ['insanity'], il: 50, l0: 50, ia: 12, e0: E0, pt: ['Bob Two', 'bob two', 'CY'] })!;
  assert.deepEqual(r, { accountId: 7, rsn: 'Ann_B', key: 'ann b', e0: E0, l0: 50, il: 50, i: ['Insanity'], ia: 12, pt: ['bob two', 'cy'] });
  assert.equal(toPartyRead({ accountId: 7, rsn: 'A' }, { l0: 50, e0: E0, ia: 5 })!.ia, null);
});

test('readLine and partyNote: plain words, no middle dots', () => {
  assert.equal(readLine('Bob', 40), 'Read by Bob 40s before entering');
  assert.equal(readLine('Bob', 65), 'Read by Bob 1m 5s before entering');
  assert.equal(readLine('Bob', 120), 'Read by Bob 2m before entering');
  const note = partyNote(pickPartyRead(ann({ ia: 40, i: [] , il: 0, l0: 0}), []));
  assert.equal(note, 'Invocations: none. Read by Ann 40s before entering.');
  assert.ok(!note!.includes('·'));
});

test('parse: the new enc fields, and `toa` facts are kept apart from the facts that credit', () => {
  const enc = { i: PATH, il: 100, l0: 100, ia: 40, e0: E0, pt: ['Bob', 'Cy', 42, ''] };
  assert.deepEqual(parseInvocationRead(enc), { i: PATH, il: 100, l0: 100, ia: 40, e0: E0, pt: ['Bob', 'Cy'] });
  assert.deepEqual(parseInvocationRead({ ...enc, ia: -1, e0: 12 }), { i: PATH, il: 100, l0: 100, pt: ['Bob', 'Cy'] });
  const raw = [
    { k: 'toa', enc: { i: PATH, il: 100, ia: 40, l0: 100, e0: E0, pt: ['Bob'] } },
    { k: 'toa', enc: { l0: 100, e0: E0, pt: [] } }, // no read: kept, it still places the player
    { k: 'toa', enc: { i: PATH } }, // no entry: not a pool read
    { k: 'raid', key: 'tombs of amascut', lvl: 100, enc },
  ];
  // The `toa` facts never reach matching and never error.
  const facts = parseFacts(raw);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].k, 'raid');
  assert.equal(facts[0].inv?.e0, E0);
  const reads = parseToaReads(raw);
  assert.equal(reads.length, 2);
  assert.equal(reads[0].ia, 40);
  assert.equal(reads[1].i, undefined);
});

const invos = (rule: object): TileConditions => ({ v: 1, toaInvos: rule });
const board: FactBoard = { eventId: 1, teamId: 2, playerId: 3 };

test('match and plan: a disagreeing pool files the credit flagged, with whose read in the note', () => {
  const raid = (): RaidTile => ({ tileId: 1, label: 'Path raid', requiredAmount: 1, currentAmount: 0, keys: ['tombs of amascut'], conditions: { ...invos({ need: ['Walk the Path'] }), raids: [{ raid: 'toa', toa: { min: 0, entry: true } }] }, board });
  const inv = { i: PATH, il: 100, l0: 100, ia: 300, e0: E0, pt: ['Bob'] };
  const toa = pickPartyRead(ann({ ia: 300 }), [bob({ i: SWAP, ia: 30 }), cy({ ia: 60 })]);
  // Ann's own read is stale; Bob (newest) and Cy disagree: Bob's set passes Walk the Path, held for staff.
  const m = matchFacts([{ k: 'raid', key: 'tombs of amascut', lvl: 100, inv, toa }], { trackedRaids: [raid()] });
  assert.equal(m.credits.length, 1);
  assert.equal(m.credits[0].inferred, TOA_READS_DISAGREE_FLAG);
  const [plan] = planSubmissions(m.credits, () => board, null, null, null);
  assert.equal(plan.body.inferred, TOA_READS_DISAGREE_FLAG);
  assert.match(String(plan.body.note), /Read by Bob 30s before entering\. The party's reads disagree: invocations changed in the lobby\.$/);

  // Agreeing: no flag, the note still says whose read it was.
  const agree = pickPartyRead(ann({ ia: 300 }), [bob()]);
  const ok = matchFacts([{ k: 'raid', key: 'tombs of amascut', lvl: 100, inv, toa: agree }], { trackedRaids: [raid()] });
  assert.equal(ok.credits[0].inferred, undefined);
  assert.equal(String(planSubmissions(ok.credits, () => board, null, null, null)[0].body.note), '[Auto] Tombs Of Amascut clear checked and counted by the site from the RuneLite plugin. Invocations: Walk the Path, Insanity. Read by Bob 40s before entering.');

  // A current plugin with nobody's fresh read: counted, flagged for staff with why in the note.
  const none = matchFacts([{ k: 'raid', key: 'tombs of amascut', lvl: 100, inv: { ...inv, ia: 400 }, toa: pickPartyRead(ann(), []) }], { trackedRaids: [raid()] });
  assert.deepEqual(none.notes, []);
  assert.equal(none.credits[0].inferred, TOA_UNCONFIRMED_FLAG);
  assert.match(String(planSubmissions(none.credits, () => board, null, null, null)[0].body.note), /Invocations not confirmed: /);
});

test('entering: a heads-up per invocation tile, on the read the run will be judged on', () => {
  const tile = (need: string[], min = 0) => ({ tileId: need.length, label: `T ${need.join('+')}`, conditions: { ...invos({ need }), raids: [{ raid: 'toa' as const, toa: { min, entry: true } }] } });
  const own = { i: PATH, il: 100, l0: 100, ia: 20, e0: E0, pt: [] };
  const v = pickPartyRead(toPartyRead({ accountId: 1, rsn: 'Ann' }, own)!, []);
  assert.deepEqual(toaEntryNotes({ trackedRaids: [tile(['Insanity']), tile(['Pathmaster', 'Insanity'])] }, own, v), [
    'T Insanity: invocations confirmed.',
    "Heads up: T Pathmaster+Insanity won't count this raid: Pathmaster was not on.",
  ]);
  // Same level, nobody looked lately: it can count, staff check it.
  const stale = { ...own, ia: 400 };
  assert.match(toaEntryNotes({ trackedRaids: [tile(['Insanity'])] }, stale, pickPartyRead(toPartyRead({ accountId: 1, rsn: 'Ann' }, stale)!, []))[0], /not confirmed\. It can count, and staff will check it/);
  // Entered below the tile's level: said up front.
  assert.deepEqual(toaEntryNotes({ trackedRaids: [tile(['Insanity'], 500)] }, own, v), ["Heads up: T Insanity won't count this raid: it started at level 100, the tile needs 500+."]);
  // Completed tiles and tiles without an invocation rule say nothing.
  assert.deepEqual(toaEntryNotes({ trackedRaids: [{ ...tile(['Insanity']), completed: true }], trackedKills: [{ tileId: 9, label: 'k', conditions: { v: 1 } }] }, own, v), []);
});

test("fight limits: the client is told each open tile's food, potion and spec limits, and where they apply", async () => {
  const { buildRuleTable } = await import('@/lib/pluginFacts/rules');
  const raid = (tileId: number, raids: object[], gear: object, done = false): RaidTile => ({ tileId, label: `R${tileId}`, requiredAmount: 1, currentAmount: 0, completed: done, conditions: { v: 1, raids, gear } as TileConditions });
  const t = buildRuleTable({
    trackedRaids: [
      raid(1, [{ raid: 'doom', depth: 8 }], { noFood: true }),
      raid(2, [{ raid: 'toa', toa: { min: 0, entry: true } }], { noSpec: true, maxPotionDoses: 6 }),
      raid(3, [{ raid: 'doom', depth: 16 }], { maxGp: 50_000_000 }),
      raid(4, [{ raid: 'inferno', depth: 30 }], { noFood: true }, true),
      raid(6, [{ raid: 'toa', party: { op: 'eq', n: 1 }, toa: { min: 0, entry: true } }], { noSpells: ['ice'], noHealing: true }),
    ],
    trackedKills: [{ tileId: 5, label: 'Phosani no food', requiredAmount: 1, currentAmount: 0, targetNpcs: ["Phosani's Nightmare"], conditions: { v: 1, gear: { noFood: true } } as TileConditions }],
  });
  assert.deepEqual(t.lim, [
    { t: 5, label: 'Phosani no food', src: ["phosani's nightmare", 'phosanis'], f: true },
    { t: 1, label: 'R1', src: ['doom of mokhaiotl'], f: true, dl: 8 },
    { t: 2, label: 'R2', src: ['raid:toa'], s: true, md: 6 },
    { t: 6, label: 'R6', src: ['raid:toa'], hl: true, sp: ['ice rush', 'ice burst', 'ice blitz', 'ice barrage'], sx: [34, 38, 42, 46], po: 'eq', pn: 1 },
  ]);
  assert.ok(t.heal?.includes('saradomin brew'));
  const cox = buildRuleTable({ trackedRaids: [raid(7, [{ raid: 'cox' }], { rooms: { need: ['cox:tekton'], avoid: ['cox:vanguards'] } })] });
  assert.deepEqual(cox.lim, [{ t: 7, label: 'R7', src: ['raid:cox'], rn: ['tekton'], ra: ['vanguards'] }]);
});
