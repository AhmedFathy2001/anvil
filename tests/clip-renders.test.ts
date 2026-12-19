// Replay videos (lib/clipRenderRules): the window drawn, which job the worker gets, the OBS clip or the
// replay video on Discord (never both), the OBS grace, and the size the file is aimed at.
//
// Pure: no database. Run: npx tsx --test --test-concurrency=4 tests/clip-renders.test.ts

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  claimable,
  clipPostPlan,
  lateObsKeeps,
  OBS_GRACE_MS,
  pickRenderJob,
  renderEncodeArgs,
  renderFileName,
  renderGivenUp,
  renderObjectKeys,
  renderVideoKbps,
  renderWindow,
  RENDER_AFTER_MS,
  RENDER_AUDIO_KBPS,
  RENDER_BEFORE_MS,
  RENDER_CAP_BYTES,
  RENDER_CLAIM_TTL_MS,
  RENDER_MAX_AGE_MS,
  RENDER_MAX_ATTEMPTS,
  RENDER_MAX_KBPS,
  RENDER_QUEUE_ON,
  POST_MAX_AGE_MS,
  type ClipPostState,
  type RenderJobRow,
} from '../src/lib/clipRenderRules.ts';
import { CLIP_FIT_BYTES } from '../src/lib/clipArchiveRules.ts';
import { CLIP_PENDING_GRACE_MS } from '../src/lib/clipRules.ts';

const NOW = 1_800_000_000_000;

// ── The window ──────────────────────────────────────────────────────────────────────────────────

test('the window is 12 s before the moment to 3 s after', () => {
  assert.deepEqual(renderWindow(30_000, 60_000), { fromMs: 30_000 - RENDER_BEFORE_MS, toMs: 30_000 + RENDER_AFTER_MS });
  assert.equal(RENDER_BEFORE_MS + RENDER_AFTER_MS, 15_000);
});

test('the window slides to stay inside the tape', () => {
  assert.deepEqual(renderWindow(2_000, 60_000), { fromMs: 0, toMs: 15_000 });
  assert.deepEqual(renderWindow(59_000, 60_000), { fromMs: 45_000, toMs: 60_000 });
  // A moment past the tape's end (clock drift): the tape's last 15 s.
  assert.deepEqual(renderWindow(90_000, 60_000), { fromMs: 45_000, toMs: 60_000 });
  assert.deepEqual(renderWindow(-5_000, 60_000), { fromMs: 0, toMs: 15_000 });
});

test('a tape shorter than the window is drawn whole; no moment means its end', () => {
  assert.deepEqual(renderWindow(4_000, 9_000), { fromMs: 0, toMs: 9_000 });
  assert.deepEqual(renderWindow(null, 40_000), { fromMs: 40_000 - RENDER_AFTER_MS - RENDER_BEFORE_MS, toMs: 40_000 - RENDER_AFTER_MS + RENDER_AFTER_MS });
  assert.deepEqual(renderWindow(Number.NaN, 40_000), renderWindow(null, 40_000));
});

// ── Job selection ───────────────────────────────────────────────────────────────────────────────

const job = (o: Partial<RenderJobRow> & { id: number }): RenderJobRow => ({ status: 'queued', priority: 1, attempts: 0, createdAt: NOW - 60_000, claimedAt: null, ...o });

test('a Discord post waiting comes first, then the oldest', () => {
  const jobs = [job({ id: 1, priority: 1, createdAt: NOW - 50_000 }), job({ id: 2, priority: 0, createdAt: NOW - 10_000 }), job({ id: 3, priority: 0, createdAt: NOW - 20_000 })];
  assert.equal(pickRenderJob(jobs, NOW)?.id, 3);
  assert.equal(pickRenderJob(jobs.filter((j) => j.priority === 1), NOW)?.id, 1);
  // Same age: the lower id.
  assert.equal(pickRenderJob([job({ id: 9 }), job({ id: 4 })], NOW)?.id, 4);
});

test('a job held by a live worker is skipped; one gone quiet past the claim TTL is taken again', () => {
  const live = job({ id: 1, status: 'rendering', priority: 0, claimedAt: NOW - 60_000, attempts: 1 });
  const dead = job({ id: 2, status: 'rendering', priority: 0, claimedAt: NOW - RENDER_CLAIM_TTL_MS - 1, attempts: 1 });
  assert.equal(claimable(live, NOW), false);
  assert.equal(claimable(dead, NOW), true);
  assert.equal(pickRenderJob([live, dead], NOW)?.id, 2);
});

test('done, failed, out of tries or too old: never picked', () => {
  const jobs = [
    job({ id: 1, status: 'done' }),
    job({ id: 2, status: 'failed' }),
    job({ id: 3, attempts: RENDER_MAX_ATTEMPTS }),
    job({ id: 4, createdAt: NOW - RENDER_MAX_AGE_MS - 1 }),
  ];
  assert.equal(pickRenderJob(jobs, NOW), null);
  assert.equal(pickRenderJob([], NOW), null);
});

test('given up: out of tries once no live claim holds it, or too old', () => {
  assert.equal(renderGivenUp(job({ id: 1, attempts: RENDER_MAX_ATTEMPTS }), NOW), 'attempts');
  // Its last try is still running: not yet.
  assert.equal(renderGivenUp(job({ id: 1, status: 'rendering', attempts: RENDER_MAX_ATTEMPTS, claimedAt: NOW - 1000 }), NOW), null);
  assert.equal(renderGivenUp(job({ id: 1, status: 'rendering', attempts: RENDER_MAX_ATTEMPTS, claimedAt: NOW - RENDER_CLAIM_TTL_MS - 1 }), NOW), 'attempts');
  assert.equal(renderGivenUp(job({ id: 1, createdAt: NOW - RENDER_MAX_AGE_MS - 1 }), NOW), 'stale');
  assert.equal(renderGivenUp(job({ id: 1 }), NOW), null);
  assert.equal(renderGivenUp(job({ id: 1, status: 'done', attempts: 9 }), NOW), null);
});

// ── The OBS clip or the replay video ─────────────────────────────────────────────────────────────

const clip = (o: Partial<ClipPostState>): ClipPostState => ({ status: 'pending', postVia: null, createdAt: NOW - 10_000, hasTape: true, render: null, poster: null, hasMessage: false, ...o });

test('the OBS grace is the OBS flow’s own window for an upload that hasn’t come', () => {
  assert.equal(OBS_GRACE_MS, CLIP_PENDING_GRACE_MS);
});

test('OBS on: wait out the grace for the OBS clip, then post without it', () => {
  assert.equal(clipPostPlan(clip({ createdAt: NOW - 1_000 }), NOW), 'wait');
  assert.equal(clipPostPlan(clip({ createdAt: NOW - OBS_GRACE_MS + 1 }), NOW), 'wait');
  assert.equal(clipPostPlan(clip({ createdAt: NOW - OBS_GRACE_MS }), NOW), 'post');
  // Nothing to show without the scene replay: no post (as before replay videos).
  assert.equal(clipPostPlan(clip({ createdAt: NOW - OBS_GRACE_MS, hasTape: false }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ createdAt: NOW - 1_000, hasTape: false }), NOW), 'wait');
});

test('a post without OBS never waits on a replay video: no job, a queued one, a failed one or a done one', () => {
  assert.equal(RENDER_QUEUE_ON, false);
  for (const render of [null, { done: false, attached: false }, { done: false, attached: false, failed: true }, { done: true, attached: false }]) {
    assert.equal(clipPostPlan(clip({ createdAt: NOW - OBS_GRACE_MS, render }), NOW), 'post');
    assert.equal(clipPostPlan(clip({ status: 'replay', render }), NOW), 'post');
  }
  // With or without its poster yet.
  assert.equal(clipPostPlan(clip({ status: 'replay', poster: { sent: false } }), NOW), 'post');
});

test('an OBS upload in flight or posted owns the moment: never a second post', () => {
  assert.equal(clipPostPlan(clip({ status: 'posting', createdAt: NOW - OBS_GRACE_MS * 3 }), NOW), 'wait');
  assert.equal(clipPostPlan(clip({ status: 'posted', postVia: 'obs', render: { done: true, attached: false }, hasMessage: true }), NOW), 'none');
  // Posted before replay videos existed (post_via null): the OBS clip's.
  assert.equal(clipPostPlan(clip({ status: 'posted', postVia: null, render: { done: true, attached: false }, hasMessage: true }), NOW), 'none');
});

test('OBS off: post at once when the scene replay is in, once', () => {
  assert.equal(clipPostPlan(clip({ status: 'replay', createdAt: NOW - 1_000 }), NOW), 'post');
  assert.equal(clipPostPlan(clip({ status: 'replay', hasTape: false }), NOW), 'none');
  // Tried already (nowhere to post, or Discord refused): not again.
  assert.equal(clipPostPlan(clip({ status: 'replay', postVia: 'none' }), NOW), 'none');
});

test('OBS on with nowhere to post: tried once, then it only waits for its OBS upload (kept on the profile)', () => {
  assert.equal(clipPostPlan(clip({ createdAt: NOW - OBS_GRACE_MS, postVia: 'none' }), NOW), 'none');
});

test('posted without its poster: edit it in when it comes, once', () => {
  const base = { status: 'posted', postVia: 'render', hasMessage: true } as const;
  assert.equal(clipPostPlan(clip({ ...base, poster: null }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ ...base, poster: { sent: false } }), NOW), 'poster');
  assert.equal(clipPostPlan(clip({ ...base, poster: { sent: true } }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ ...base, hasMessage: false, poster: { sent: false } }), NOW), 'none');
  // The OBS clip's post is never edited.
  assert.equal(clipPostPlan(clip({ ...base, postVia: 'obs', poster: { sent: false } }), NOW), 'none');
  // A replay video drawn before renders stopped goes in first.
  assert.equal(clipPostPlan(clip({ ...base, poster: { sent: false }, render: { done: true, attached: false } }), NOW), 'attach');
});

test('posted without its video: a video drawn before renders stopped is edited in once', () => {
  const base = { status: 'posted', postVia: 'render', hasMessage: true } as const;
  assert.equal(clipPostPlan(clip({ ...base, render: { done: false, attached: false } }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ ...base, render: null }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ ...base, render: { done: true, attached: false } }), NOW), 'attach');
  assert.equal(clipPostPlan(clip({ ...base, render: { done: true, attached: true } }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ ...base, hasMessage: false, render: { done: true, attached: false } }), NOW), 'none');
});

test('never posted late: a clip ordered past the post window stays off Discord', () => {
  assert.equal(clipPostPlan(clip({ createdAt: NOW - POST_MAX_AGE_MS }), NOW), 'post');
  assert.equal(clipPostPlan(clip({ createdAt: NOW - POST_MAX_AGE_MS - 1 }), NOW), 'none');
  assert.equal(clipPostPlan(clip({ status: 'replay', createdAt: NOW - POST_MAX_AGE_MS - 1 }), NOW), 'none');
  // A late poster still goes into a post that went out in time.
  assert.equal(clipPostPlan(clip({ status: 'posted', postVia: 'render', hasMessage: true, createdAt: NOW - POST_MAX_AGE_MS * 2, poster: { sent: false } }), NOW), 'poster');
});

test('clips that never go to Discord stay off it', () => {
  for (const status of ['kept', 'local', 'failed', 'duplicate', 'session']) assert.equal(clipPostPlan(clip({ status, createdAt: NOW - OBS_GRACE_MS * 2 }), NOW), 'none', status);
});

test('a late OBS clip is kept on the site only after the replay video posted, once', () => {
  assert.equal(lateObsKeeps({ status: 'posted', postVia: 'render', videoKey: null, fileHash: null }), true);
  assert.equal(lateObsKeeps({ status: 'posted', postVia: 'render', videoKey: 'clips/1/x.mp4', fileHash: null }), false);
  assert.equal(lateObsKeeps({ status: 'posted', postVia: 'render', videoKey: null, fileHash: 'abc' }), false);
  assert.equal(lateObsKeeps({ status: 'posted', postVia: 'obs', videoKey: null, fileHash: null }), false);
  assert.equal(lateObsKeeps({ status: 'posting', postVia: 'render', videoKey: null, fileHash: null }), false);
});

// ── Size ────────────────────────────────────────────────────────────────────────────────────────

test('the file is aimed under the same Discord cap as an OBS clip', () => {
  assert.equal(RENDER_CAP_BYTES, CLIP_FIT_BYTES);
});

test('15 s runs at the bitrate ceiling, well under the cap', () => {
  const kbps = renderVideoKbps(15)!;
  assert.equal(kbps, RENDER_MAX_KBPS);
  const bytes = ((kbps + RENDER_AUDIO_KBPS) * 1000 * 15) / 8;
  assert.ok(bytes < RENDER_CAP_BYTES * 0.5, `${bytes}`);
});

test('a long stretch is given less, still under the cap; too long to watch is refused', () => {
  for (const s of [60, 120, 240]) {
    const kbps = renderVideoKbps(s)!;
    assert.ok(kbps < RENDER_MAX_KBPS);
    assert.ok(((kbps + RENDER_AUDIO_KBPS) * 1000 * s) / 8 < RENDER_CAP_BYTES, `${s}s`);
  }
  assert.equal(renderVideoKbps(3600), null);
  assert.equal(renderVideoKbps(0), null);
  assert.equal(renderVideoKbps(Number.NaN), null);
  // A smaller cap (a server that takes less) lowers it.
  assert.ok(renderVideoKbps(60, 5 * 1024 * 1024)! < renderVideoKbps(60)!);
});

test('the final encode: H.264 + AAC, faststart, local files, at most two threads', () => {
  const a = renderEncodeArgs('/tmp/in.mp4', '/tmp/out.mp4', 3000, 8);
  assert.deepEqual(a.slice(a.indexOf('-protocol_whitelist'), a.indexOf('-protocol_whitelist') + 2), ['-protocol_whitelist', 'file']);
  assert.equal(a[a.indexOf('-c:v') + 1], 'libx264');
  assert.equal(a[a.indexOf('-c:a') + 1], 'aac');
  assert.equal(a[a.indexOf('-b:v') + 1], '3000k');
  assert.equal(a[a.indexOf('-threads') + 1], '2');
  assert.equal(a[a.indexOf('-movflags') + 1], '+faststart');
  assert.equal(a[a.length - 1], '/tmp/out.mp4');
});

// ── Keys and names ──────────────────────────────────────────────────────────────────────────────

test('object keys sit in the owner’s folder and can’t climb out', () => {
  assert.deepEqual(renderObjectKeys(42, 'abcDEF_123-x'), { video: 'clips/42/r-abcDEF_123-x.mp4', poster: 'clips/42/r-abcDEF_123-x.jpg' });
  assert.equal(renderObjectKeys(42, '../../etc').video, 'clips/42/r-etc.mp4');
});

test('download names come from the moment, safely', () => {
  assert.equal(renderFileName(7, 'Twisted bow from Chambers of Xeric'), 'Twisted-bow-from-Chambers-of-Xeric.mp4');
  assert.equal(renderFileName(7, '../"evil"\nname'), 'evil-name.mp4');
  assert.equal(renderFileName(7, ''), 'anvil-replay-7.mp4');
  assert.equal(renderFileName(7, null), 'anvil-replay-7.mp4');
  assert.ok(renderFileName(7, 'x'.repeat(300)).length <= 64);
});
