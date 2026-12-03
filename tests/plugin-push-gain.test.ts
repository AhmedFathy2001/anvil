// Live gains over the push socket (lib/push/gain): who may send one, who hears it, the tile check and
// its cache, the rate limit, and the ticket's version flag. Pure: the site lookup and clock are fakes.
//
// Run: npx tsx --test tests/plugin-push-gain.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GAIN_BURST, GAIN_MISS_GAP_MS, GAIN_RATE, GAIN_TILES_TTL_MS, GainRelay, gainRoom, parseGain, teamGainTileIds, type GainClient } from '../src/lib/push/gain.ts';
import { signTicket, ticketKey, verifyTicket, type PushScope } from '../src/lib/push/ticket.ts';

function harness(tiles: Record<string, number[] | null> = { '3:12': [100, 101] }) {
  let now = 0;
  const asked: string[] = [];
  const relay = new GainRelay({
    tiles: async (e, t) => {
      asked.push(`${e}:${t}`);
      return tiles[`${e}:${t}`] ?? [];
    },
    now: () => now,
  });
  const client = (scope: Partial<PushScope>) => {
    const got: unknown[] = [];
    const c: GainClient & { got: unknown[] } = {
      scope: { userId: 1, eventIds: [3], teamId: 12, gain: true, ...scope },
      send: (m) => got.push(JSON.parse(m)),
      got,
    };
    relay.add(c);
    return c;
  };
  return { relay, client, asked, tiles, tick: (ms: number) => (now += ms) };
}

const gain = (i = 100, n = 1, e = 3) => ({ t: 'gain', e, i, n });

test('a gain goes to the rest of the team, not back to the sender, with the team from the ticket', async () => {
  const h = harness();
  const me = h.client({ userId: 1 });
  const mate = h.client({ userId: 2 });
  const other = h.client({ userId: 3, teamId: 13 });
  assert.equal(await h.relay.receive(me, { ...gain(100, 4), teamId: 99, eventId: 77 }), null);
  assert.deepEqual(mate.got, [{ t: 'gain', eventId: 3, teamId: 12, tileId: 100, n: 4 }]);
  assert.deepEqual(me.got, []);
  assert.deepEqual(other.got, []);
});

test("the sender's other socket on the same team hears it (another character, another client)", async () => {
  const h = harness();
  const a = h.client({ userId: 1 });
  const b = h.client({ userId: 1 });
  await h.relay.receive(a, gain());
  assert.equal(b.got.length, 1);
});

test('a plugin without the gain flag (1.17.3) may send but is never sent one', async () => {
  const h = harness();
  const old = h.client({ userId: 1, gain: undefined });
  const fresh = h.client({ userId: 2 });
  assert.equal(await h.relay.receive(old, gain()), null);
  assert.equal(fresh.got.length, 1);
  await h.relay.receive(fresh, gain());
  assert.deepEqual(old.got, []);
});

test('only the seat board: another event in the ticket, or a teamless or browser socket, is dropped', async () => {
  const h = harness({ '3:12': [100], '5:12': [100] });
  const me = h.client({ eventIds: [3, 5] });
  const mate = h.client({ userId: 2 });
  assert.equal(await h.relay.receive(me, gain(100, 1, 5)), 'scope');
  const teamless = h.client({ userId: 4, teamId: null });
  assert.equal(await h.relay.receive(teamless, gain()), 'no-team');
  const web = h.client({ userId: 5, web: true });
  assert.equal(await h.relay.receive(web, gain()), 'no-team');
  assert.deepEqual(mate.got, []);
  assert.equal(gainRoom({ userId: 1, eventIds: [], teamId: 12 }), null);
});

test('a tile not on the team list (individual, hidden, another board) is dropped', async () => {
  const h = harness();
  const me = h.client({});
  const mate = h.client({ userId: 2 });
  assert.equal(await h.relay.receive(me, gain(555)), 'tile');
  assert.deepEqual(mate.got, []);
});

test('malformed gains are dropped and never echoed', async () => {
  const h = harness();
  const me = h.client({});
  const mate = h.client({ userId: 2 });
  for (const bad of [null, 'gain', { t: 'gain' }, gain(100, 0), gain(100, 10_001), gain(100, 1.5), { t: 'gain', e: '3', i: 100, n: 1 }, gain(-1), { t: 'say', e: 3, i: 100, n: 1 }]) {
    assert.equal(await h.relay.receive(me, bad), 'bad', JSON.stringify(bad));
  }
  assert.deepEqual(me.got, []);
  assert.deepEqual(mate.got, []);
  assert.deepEqual(parseGain(gain(100, 10_000)), { e: 3, i: 100, n: 10_000 });
});

test('the tile list is asked once per team, shared by picks in flight, and kept a minute', async () => {
  const h = harness();
  const me = h.client({});
  h.client({ userId: 2 });
  await Promise.all([h.relay.receive(me, gain()), h.relay.receive(me, gain(101)), h.relay.receive(me, gain())]);
  assert.deepEqual(h.asked, ['3:12']);
  h.tick(GAIN_TILES_TTL_MS - 1);
  await h.relay.receive(me, gain());
  assert.equal(h.asked.length, 1);
  h.tick(1);
  await h.relay.receive(me, gain());
  assert.equal(h.asked.length, 2);
});

test('a tile that just opened is picked up on a miss, but a miss asks again at most every few seconds', async () => {
  const h = harness();
  const me = h.client({});
  const mate = h.client({ userId: 2 });
  await h.relay.receive(me, gain());
  assert.equal(await h.relay.receive(me, gain(102)), 'tile');
  assert.equal(h.asked.length, 1, 'fresh list: no second ask');
  h.tiles['3:12'] = [100, 101, 102];
  h.tick(GAIN_MISS_GAP_MS);
  assert.equal(await h.relay.receive(me, gain(102)), null);
  assert.equal(h.asked.length, 2);
  assert.equal(mate.got.length, 2);
});

test('a site that fails is not trusted and not hammered', async () => {
  const h = harness({ '3:12': null });
  const me = h.client({});
  assert.equal(await h.relay.receive(me, gain()), 'tile');
  assert.equal(await h.relay.receive(me, gain()), 'tile');
  assert.equal(h.asked.length, 1);
});

test('rate limit: a burst, then GAIN_RATE a second, past it dropped', async () => {
  const h = harness();
  const me = h.client({});
  const mate = h.client({ userId: 2 });
  const why: (string | null)[] = [];
  for (let k = 0; k < GAIN_BURST + 5; k++) why.push(await h.relay.receive(me, gain()));
  assert.equal(why.filter((w) => w == null).length, GAIN_BURST);
  assert.equal(why.filter((w) => w === 'rate').length, 5);
  h.tick(1000);
  why.length = 0;
  for (let k = 0; k < GAIN_RATE + 3; k++) why.push(await h.relay.receive(me, gain()));
  assert.equal(why.filter((w) => w == null).length, GAIN_RATE);
  assert.equal(mate.got.length, GAIN_BURST + GAIN_RATE);
  // Per socket: a teammate's own bucket is full.
  assert.equal(await h.relay.receive(mate, gain()), null);
});

test('a closed socket leaves its room', async () => {
  const h = harness();
  const me = h.client({});
  let got = 0;
  const leave = h.relay.add({ scope: { userId: 2, eventIds: [3], teamId: 12, gain: true }, send: () => got++ });
  await h.relay.receive(me, gain());
  leave();
  await h.relay.receive(me, gain());
  assert.equal(got, 1);
  assert.equal(h.relay.size, 1);
});

test('the ticket carries the gain flag only when set', () => {
  const key = ticketKey('secret');
  const on = verifyTicket(signTicket({ userId: 7, eventIds: [3], teamId: 12, gain: true }, key, 0).ticket, key, 1);
  assert.equal(on?.gain, true);
  const off = verifyTicket(signTicket({ userId: 7, eventIds: [3], teamId: 12 }, key, 0).ticket, key, 1);
  assert.equal(off?.gain, undefined);
});

test('the team list keeps team gain tiles only', () => {
  assert.deepEqual(
    teamGainTileIds([
      { tileId: 1, trackingMode: 'team' },
      { tileId: 2, trackingMode: 'individual' },
      { tileId: 3, trackingMode: 'solo' },
      { tileId: 4 },
      { tileId: 'x' },
      null,
    ]),
    [1, 4],
  );
  assert.deepEqual(teamGainTileIds(undefined), []);
});
