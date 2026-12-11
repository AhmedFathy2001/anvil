// The prefetch plan covers every animation playback asks for: the ticks' actions and poses, and the poses
// drawn from each client frame (`mv` for the player, `af` for everyone else), which the ticks may never
// carry. The synthetic check always runs; whole recorded sessions run when given (REPLAY_PLAN_SESSIONS: a
// comma list of chunks.json files from scripts/replay-compare/fetch.mts) and skip otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { actorStateAt, buildTimeline } from '../src/lib/replay3d/actors.ts';
import { motionTracks, othersTracks, ownAt } from '../src/lib/replay3d/gameView.ts';
import { framePoses, replayNeedsAll, type PlannerFrame } from '../src/lib/replay3d/planner.ts';
import { assembleWindow, type LooseReplay } from '../src/lib/replaySessionRules.ts';

/** Every seq playback draws over the replay, sampled every 20 ms: the actors' actions and poses, and the per-frame poses. */
function seqsPlaybackDraws(frames: PlannerFrame[]): Set<number> {
  const tl = buildTimeline(frames, () => 600, () => 600, { timing: () => undefined, spotTiming: () => undefined, turnSpeed: () => 32, size: () => 1 });
  const own = motionTracks(frames, tl.times).own;
  const others = othersTracks(frames, tl.times);
  const out = new Set<number>();
  const end = tl.times[tl.times.length - 1] ?? 0;
  for (let ms = tl.times[0] ?? 0; ms <= end; ms += 20) {
    for (const track of tl.tracks.values()) {
      const s = actorStateAt(tl, track, ms, () => undefined);
      if (!s) continue;
      for (const q of [s.seq, s.pose]) if (q >= 0) out.add(q);
      const o = ownAt(s.key === 'me' ? own : (others.get(s.key) ?? []), ms);
      if (o?.pose !== undefined && o.pose >= 0) out.add(o.pose);
    }
  }
  return out;
}

const actor = (key: string, anim: number, pose: number) => [key, -1, 6400, 6400, 0, anim, pose, -1, -1, -1];

test('the plan covers poses seen only between ticks (the player from mv, others from af)', () => {
  const mv = (ms: number, pose: number) => [0, 0, 0, 0, 0, 0, 100, 100, ms, 6400, 6400, 0, pose, 0];
  const frames = [
    [0, 0, [actor('me', -1, 808), actor('p1', -1, 808)], [], [], null, 0],
    // The frame after a tick carries what the client drew between them.
    [600, 0, [actor('me', -1, 808), actor('p1', -1, 808)], [], [], { mv: [mv(100, 808), mv(300, 15313)], af: [[200, [1, 6400, 6400, 0, 1209, 0, 0]]] }, 30],
  ] as unknown as PlannerFrame[];
  assert.deepEqual(framePoses(frames).sort((a, b) => a - b), [808, 1209, 15313]);
  const plan = new Set(replayNeedsAll(frames, {}).seqIds);
  for (const s of [808, 15313, 1209]) assert.ok(plan.has(s), `seq ${s} planned`);
});

const sessions = (process.env.REPLAY_PLAN_SESSIONS ?? '').split(',').filter((p) => p && existsSync(p));
test('whole sessions: every seq playback draws is in the plan', { skip: !sessions.length && 'no session given (REPLAY_PLAN_SESSIONS)' }, () => {
  for (const p of sessions) {
    const chunks = JSON.parse(readFileSync(p, 'utf8')) as { replay?: LooseReplay }[];
    const replay = assembleWindow(chunks.map((c) => (c.replay ?? c) as LooseReplay), -Infinity, Infinity)!;
    const all = replay.frames as unknown as PlannerFrame[];
    // The whole session, and the stretches the session player loads one at a time (about 3 minutes).
    const parts = [all];
    for (let i = 0; i < all.length; i += 300) parts.push(all.slice(i, i + 300));
    for (const frames of parts) {
      const plan = new Set(replayNeedsAll(frames, replay.looks as Record<string, number[]>).seqIds);
      const missing = [...seqsPlaybackDraws(frames)].filter((s) => !plan.has(s));
      assert.deepEqual(missing, [], `${p} from ${frames[0]?.[0]}: seqs drawn but not planned`);
    }
  }
});

test('a file the plan missed is fetched on demand: the read throws once, then the group lands and listeners hear it', async () => {
  const { FlatStore, MissingGroupError } = await import('../src/lib/replay3d/flatStore.ts');
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    asked.push(url);
    return new Response(new Uint8Array([1, 2, 3]));
  }) as unknown as typeof fetch;
  const store = new FlatStore({ fetchImpl, batchSize: 0 });
  let heard = 0;
  const arrived = new Promise<void>((done) => store.onLate(() => (heard++, done())));
  assert.throws(() => store.read(0, 15056), MissingGroupError);
  // Read again before it lands: asked for once.
  assert.throws(() => store.read(0, 15056), MissingGroupError);
  await arrived;
  assert.equal(heard, 1);
  assert.equal(asked.filter((u) => u.endsWith('/0/15056.dat')).length, 1);
  assert.deepEqual([...store.read(0, 15056)], [1, 2, 3]);
});
