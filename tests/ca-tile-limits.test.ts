// Limits on a combat task tile (lib/gearRules): the plugin judges the task itself and sends a `tile`
// fact carrying the fight it was completed in (`enc`, from plugin 1.18.0). The rule table asks for
// that fight, the site judges it like a kill's, the editor offers Limits on the Combat task type, and
// the tile says Coming soon until 1.18.0 is out. Pure: no database.
//
// Run: npx tsx --test tests/ca-tile-limits.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatGp } from '@/lib/itemPrices';
import type { GearRules } from '@/lib/gearRules';
import { type GearCheck, matchFacts, type Tracked } from '@/lib/pluginFacts/match';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { buildRuleTable } from '@/lib/pluginFacts/rules';
import { tileComingSoonFeatures } from '@/lib/pluginFeatureGate';
import { conditionsKindError } from '@/lib/tileConditionsCheck';
import { buildTilePayload, deriveFields, fieldsFromTile } from '@/lib/tileEditorFields';
import { TASK_LIMITS_HINT, taskLimitsApply } from '@/lib/tileEditorTypes';
import type { TileConfig } from '@/lib/types';

const SHARK = 385;
const WHIP = 4151;
const TWISTED_BOW = 20997;
const VOID_TOP = 8839;
const NAMES: Record<number, string> = { [SHARK]: 'Shark', [WHIP]: 'Abyssal whip', [TWISTED_BOW]: 'Twisted bow', [VOID_TOP]: 'Void knight top' };
const PRICES: Record<number, number> = { [TWISTED_BOW]: 120_000_000, [WHIP]: 1_500_000, [SHARK]: 800 };
const gear: GearCheck = { price: (id) => PRICES[id], name: (id) => NAMES[id], fmt: formatGp };

function caTile(rules: GearRules | null, extra: Record<string, unknown> = {}): Tracked {
  return {
    trackedCombatTasks: [{ tileId: 7, label: 'Snake Rebound', requiredAmount: 1, currentAmount: 0, ...(rules ? { conditions: { v: 1, gear: rules } } : {}), ...extra }],
  } as unknown as Tracked;
}

const caFact = (enc?: unknown) => parseFacts([{ k: 'tile', t: 7, n: 1, what: 'Snake Rebound', tier: 'Elite', ...(enc ? { enc } : {}) }]);

// ── The rule table ──────────────────────────────────────────────────────────────────────────

test('rule table: a combat task tile with limits asks for the fight; without, it does not', () => {
  const ruled = buildRuleTable({ trackedCombatTasks: [{ tileId: 7, label: 'Snake Rebound', tasks: ['Snake Rebound'], requiredAmount: 1, currentAmount: 0, conditions: { v: 1, gear: { noFood: true } } }] } as never);
  assert.equal(ruled.enc, true);
  assert.equal(ruled.events.length, 1);
  assert.equal(ruled.events[0].on, 'ca');
  // Not a live "failed this run" limit: the task's fight isn't known in advance.
  assert.equal(ruled.lim, undefined);

  const plain = buildRuleTable({ trackedCombatTasks: [{ tileId: 7, label: 'Snake Rebound', tasks: ['Snake Rebound'], requiredAmount: 1, currentAmount: 0 }] } as never);
  assert.equal(plain.enc, undefined);
});

// ── Judging the fact ────────────────────────────────────────────────────────────────────────

test('a combat task done within the limits counts, judged on the site', () => {
  const out = matchFacts(caFact({ g: [WHIP, VOID_TOP] }), caTile({ noFood: true, maxGp: 50_000_000, banned: [TWISTED_BOW] }), gear);
  assert.deepEqual(out.notes, []);
  assert.equal(out.credits.length, 1);
  const c = out.credits[0];
  assert.equal(c.tileKind, 'ca');
  assert.equal(c.judged, true, 'marked site-judged so the submissions route takes it');
  assert.equal(c.gp, 1_500_000);
});

test('a combat task done eating is refused, with the reason in plain words', () => {
  const out = matchFacts(caFact({ g: [WHIP], e: [SHARK] }), caTile({ noFood: true }), gear);
  assert.equal(out.credits.length, 0);
  assert.deepEqual(out.notes, ['Not counted: Snake Rebound: you ate a Shark (no food is allowed).']);
});

test('a combat task done in gear over the cap is refused', () => {
  const out = matchFacts(caFact({ g: [TWISTED_BOW] }), caTile({ maxGp: 50_000_000 }), gear);
  assert.equal(out.credits.length, 0);
  assert.equal(out.notes.length, 1);
  assert.match(out.notes[0], /^Not counted: Snake Rebound: your gear was worth .+, over the .+ cap\.$/);
});

test('a combat task done with a banned item is refused', () => {
  const out = matchFacts(caFact({ g: [WHIP, VOID_TOP] }), caTile({ banned: [WHIP] }), gear);
  assert.equal(out.credits.length, 0);
  assert.deepEqual(out.notes, ["Not counted: Snake Rebound: you had Abyssal whip (it's banned on this tile)."]);
});

test("a combat task fact with no fight (an older plugin) is refused: update the plugin", () => {
  const out = matchFacts(caFact(), caTile({ noFood: true }), gear);
  assert.equal(out.credits.length, 0);
  assert.deepEqual(out.notes, ["Not counted: Snake Rebound: your gear wasn't seen; update the Anvil plugin."]);
});

test('a combat task tile with no limits counts as before, fight or not', () => {
  const out = matchFacts(caFact(), caTile(null), undefined);
  assert.deepEqual(out.notes, []);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].judged, undefined);
});

// ── Saving and the editor ──────────────────────────────────────────────────────────────────

test('combat task tiles may carry limits, but not team gear or raid scale', () => {
  assert.equal(conditionsKindError('ca', { v: 1, gear: { noFood: true, maxGp: 50_000_000 } } as never, false), null);
  assert.ok(conditionsKindError('ca', { v: 1, gear: { maxTeamGp: 500_000_000 } } as never, false));
  assert.ok(conditionsKindError('ca', { v: 1, gear: { minExtraScale: 2 } } as never, false));
  // Other plugin-judged kinds still can't.
  assert.ok(conditionsKindError('diary', { v: 1, gear: { noFood: true } } as never, false));
});

test('the editor offers Limits on a combat task tile and saves them', () => {
  assert.equal(taskLimitsApply('ca'), true);
  assert.equal(taskLimitsApply('diary'), false);
  assert.equal(TASK_LIMITS_HINT, 'Judged on the fight the task was completed in. A task done over several kills only checks the last fight.');
  const tile = { label: 'Snake Rebound', tileType: 'ca', targetNpcs: ['Snake Rebound'], requiredAmount: 1, points: 1, conditions: null } as unknown as TileConfig;
  const { fields } = fieldsFromTile(tile);
  const d = deriveFields(fields);
  assert.equal(d.limits, true);
  assert.equal(d.fights, false, 'a combat task never competes');
  const saved = buildTilePayload({ ...fields, gearRules: { noFood: true, maxGp: 50_000_000 } });
  assert.deepEqual((saved.conditions as { gear: unknown }).gear, { noFood: true, maxGp: 50_000_000 });
  assert.equal(saved.compete, null);
  // A diary tile has none: anything left in the fields is dropped.
  const diary = buildTilePayload({ ...fieldsFromTile({ ...tile, tileType: 'diary', targetNpcs: ['Any Elite'] } as unknown as TileConfig).fields, gearRules: { noFood: true } });
  assert.equal((diary.conditions as { gear?: unknown } | null | undefined)?.gear, undefined);
});

test('a combat task tile with limits says Coming soon until the next plugin is out', () => {
  const t = { tileType: 'ca', conditions: { v: 1, gear: { noFood: true } } } as never;
  assert.deepEqual(tileComingSoonFeatures(t, '1.17.3'), ['limits']);
  assert.deepEqual(tileComingSoonFeatures(t, '1.18.0'), []);
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'ca', conditions: null }, '1.17.3'), []);
});
