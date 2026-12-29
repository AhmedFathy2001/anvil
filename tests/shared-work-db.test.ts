// Work and allowances shared between the site's processes (lib/crossProcess).
//
// Run: npx tsx --test tests/shared-work-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('shared-work');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let cp: typeof import('../src/lib/crossProcess.ts');

before(async () => {
  await resetDatabase(DB);
  ({ pool } = await loadDb());
  cp = await import('../src/lib/crossProcess.ts');
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('five asking for the same thing at once: one does the work, everybody gets the answer', async () => {
  let answer: string | null = null;
  let runs = 0;
  const ask = () =>
    cp.sharedWork('t', 'zezima', 10_000, async () => answer, async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 400));
      return (answer = 'found');
    });
  assert.deepEqual(await Promise.all([ask(), ask(), ask(), ask(), ask()]), Array(5).fill('found'));
  assert.equal(runs, 1);
});

test('when the work ends with nothing stored, those waiting are told so instead of hanging', async () => {
  const ask = () => cp.sharedWork<string>('t', 'blip', 10_000, async () => null, async () => {
    await new Promise((r) => setTimeout(r, 400));
    return 'busy';
  });
  const got = await Promise.all([ask(), ask()]);
  assert.deepEqual(got.sort(), ['busy', null].sort());
  assert.equal(await ask(), 'busy', 'and the next one may try again');
});

test('a failure gives the claim back', async () => {
  await assert.rejects(cp.sharedWork('t', 'boom', 10_000, async () => null, async () => { throw new Error('no'); }));
  assert.equal(await cp.windowHeld('t', 'boom'), false);
});

test('the allowance is never overspent by lookups starting together, and unspent requests go back', async () => {
  const take = () => cp.takeBudget('api', 4, 20, 60_000, 60_000);
  const holds = (await Promise.all(Array.from({ length: 8 }, take))).filter((h) => h != null);
  assert.equal(holds.length, 5);
  assert.equal(await take(), null);
  await holds[0].settle(1);
  assert.equal(await take(), null, '3 back is not room for 4');
  await holds[1].settle(1);
  assert.ok(await take(), '6 back is');
  assert.ok(await cp.takeBudget('other', 4, 20, 60_000, 60_000), 'another allowance is its own');
});
