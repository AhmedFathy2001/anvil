// The live layer's pure rules (lib/liveLayer): the stats engine never counts past the delayed playhead
// and counts only the streamer's own hits, deaths and loot; the video sync never runs the layer ahead
// of the video; the embed URLs are built only from checked ids; Catch me up and inspect never name
// another player.
//
// Run: npx tsx --test tests/live-layer.test.ts

import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

import { computeStatsPart, framesUpTo, mergeParts, ownLootLabel, runningFight, summarize, clock, signedClock, activityKey, PHASE_GAP_TICKS } from '../src/lib/liveLayer/stats.ts';
import { clampNudge, layerHeadMs, nudgeLabel, readNudge, syncReading, videoLatencyMs, writeNudge, PLATFORM_SYNC, NUDGE_MAX_MS } from '../src/lib/liveLayer/sync.ts';
import { embedUrlFor, kickEmbedUrl, LIVE_FRAME_SRC, orderChannels, pickChannel, twitchEmbedUrl, twitchParents, youTubeLiveEmbedUrl, youTubeVideoIdFrom, type StreamChannel } from '../src/lib/liveLayer/embed.ts';
import { catchUpLines, jumpWhere, showCatchUpOnJoin, CATCH_UP_MAX, CATCH_UP_MIN_AGE_MS } from '../src/lib/liveLayer/catchUp.ts';
import { bonusLines, npcsOnScreen, playersOnScreen, readIds, streamerKit, weakStyles } from '../src/lib/liveLayer/inspect.ts';
import { LiveTapeStore } from '../src/lib/liveLayer/tape.ts';

const T0 = 1_800_000_000_000;
const TILE = 128;
type Frame = [number, number, unknown[], unknown[], unknown[], Record<string, unknown>?];

/** me at (3200, 3200); `n1` (Vorkath, 8061) with a health bar; ticks of 600 ms. */
function fight(opts: { kills?: number; ticksPerKill?: number; meDiesAt?: number; teleportAt?: number; otherHits?: boolean } = {}): Frame[] {
  const frames: Frame[] = [];
  const per = opts.ticksPerKill ?? 10;
  let t = 0;
  for (let k = 0; k < (opts.kills ?? 1); k++) {
    for (let j = 0; j < per; j++, t++) {
      const hp = Math.max(0, 30 - Math.round((30 * (j + 1)) / per));
      const actors: unknown[] = [
        ['me', -1, 3200 * TILE + (opts.teleportAt === t ? 100 * TILE : 0), 3200 * TILE, 0, -1, -1, -1, -1, -1],
        [`n${k + 1}`, 8061, 3203 * TILE, 3200 * TILE, 0, -1, -1, -1, hp, 30],
        ['p7', -1, 3201 * TILE, 3201 * TILE, 0, -1, -1, -1, -1, -1, 'p7'],
      ];
      const hits: unknown[] = [[`n${k + 1}`, j % 3 === 2 ? 0 : 20, j % 3 === 2 ? 12 : 16, t]];
      if (opts.otherHits) hits.push([`n${k + 1}`, 50, 17, t]);
      const ui: Record<string, unknown> = { xp: [4, 80, 3, 26] };
      if (opts.meDiesAt === t) ui.chat = [[0, '', 'Oh dear, you are dead!']];
      frames.push([T0 + t * 600, 0, actors, hits, [], ui]);
    }
  }
  return frames;
}

test('framesUpTo cuts at the playhead, inclusive', () => {
  const f = fight({ ticksPerKill: 5 });
  assert.equal(framesUpTo(f, T0 + 1200).length, 3);
  assert.equal(framesUpTo(f, T0 - 1).length, 0);
  assert.equal(framesUpTo(f, T0 + 99_999).length, 5);
});

test('stats count kills, hits, xp and never a tick past the delayed playhead', () => {
  const frames = fight({ kills: 3, ticksPerKill: 10 });
  const all = computeStatsPart(frames, { toMs: T0 + 30 * 600 });
  assert.equal(all.kills.length, 3);
  assert.equal(all.kills[0].npcId, 8061);
  assert.equal(all.kills[0].ms, 9 * 600);
  assert.ok(all.hits.landed > 0 && all.hits.missed > 0);
  assert.equal(all.xp[4], 80 * 30);
  // The playhead part way into the second kill: one kill, and only the xp of the ticks shown.
  const half = computeStatsPart(frames, { toMs: T0 + 14 * 600 });
  assert.equal(half.kills.length, 1);
  assert.equal(half.xp[4], 80 * 15);
  assert.ok(half.hits.landed < all.hits.landed);
  // Splits: 75%, 50%, 25% reached, then the kill.
  assert.equal(all.kills[0].splits.length, 4);
  assert.ok(all.kills[0].splits.every((s) => s != null));
});

test('only the streamer’s own hits count, never another player’s', () => {
  const mine = computeStatsPart(fight({ kills: 1 }), { toMs: T0 + 99_999 });
  const withOthers = computeStatsPart(fight({ kills: 1, otherHits: true }), { toMs: T0 + 99_999 });
  assert.deepEqual(withOthers.hits, mine.hits);
});

test('fromMs counts only part of the frames (a history page with its lead-in)', () => {
  const frames = fight({ kills: 2, ticksPerKill: 10 });
  const p = computeStatsPart(frames, { fromMs: T0 + 10 * 600, toMs: T0 + 99_999 });
  assert.equal(p.kills.length, 1);
  assert.equal(p.xp[4], 80 * 10);
});

test('deaths and trips: their death ends a trip; a teleport after kills ends one', () => {
  const p = computeStatsPart(fight({ kills: 2, ticksPerKill: 10, meDiesAt: 15 }), { toMs: T0 + 99_999 });
  assert.equal(p.deaths.length, 1);
  assert.equal(p.tripEnds.length, 1);
  const tp = computeStatsPart(fight({ kills: 2, ticksPerKill: 10, teleportAt: 12 }), { toMs: T0 + 99_999 });
  assert.ok(tp.tripEnds.length >= 1);
});

test('parts merge, and summarize gives PB, splits against the best kill, rates', () => {
  const frames = fight({ kills: 3, ticksPerKill: 10 });
  const a = computeStatsPart(frames.slice(0, 10), { toMs: T0 + 99_999 });
  const b = computeStatsPart(frames, { fromMs: T0 + 10 * 600, toMs: T0 + 99_999 });
  const m = mergeParts([b, a]);
  assert.equal(m.kills.length, 3);
  const s = summarize(m, { startMs: T0, headMs: T0 + 30 * 600, pbs: [{ activity: 'vorkath', ms: 5_000 }] });
  assert.equal(s.kills, 3);
  // No names from the cache in this test: the kill's name is null, so no PB matches it.
  assert.equal(s.focus?.pbMs, null);
  const named = summarize({ ...m, kills: m.kills.map((k) => ({ ...k, name: 'Vorkath' })) }, { startMs: T0, headMs: T0 + 5 * 60_000, pbs: [{ activity: 'vorkath', ms: 5_000 }] });
  assert.equal(named.focus?.pbMs, 5_000);
  assert.equal(named.focus?.splits.length, 4);
  assert.ok(named.accuracy! > 0.5 && named.accuracy! < 1);
  assert.ok(named.dps! > 0);
  assert.equal(named.xpRates[0].skill, 4);
  assert.ok(named.xpRates[0].perHour > 0);
});

test('runningFight: the fight on screen at the playhead, with the bar as drawn', () => {
  const frames = fight({ kills: 1, ticksPerKill: 10 });
  const r = runningFight(frames, T0 + 4 * 600);
  assert.equal(r?.npcId, 8061);
  assert.equal(r?.startMs, T0);
  assert.ok(r!.hp! > 0 && r!.hp! < 1);
  // After the kill: no fight running.
  assert.equal(runningFight(frames, T0 + 9 * 600), null);
});

test('loot: a raid line naming someone else is not the streamer’s', () => {
  assert.equal(ownLootLabel('Twisted bow', 'Tavi'), 'Twisted bow');
  assert.equal(ownLootLabel('Tavi found Twisted bow', 'Tavi'), 'Twisted bow');
  assert.equal(ownLootLabel('Rando found Twisted bow', 'Tavi'), null);
  assert.equal(ownLootLabel('Rando found Twisted bow', null), null);
});

test('clock words', () => {
  assert.equal(clock(84_000), '1:24');
  assert.equal(clock(3_729_000), '1:02:09');
  assert.equal(signedClock(-4_000), '-0:04');
  assert.equal(signedClock(2_000), '+0:02');
  assert.equal(signedClock(200), '0:00');
  assert.equal(activityKey('<col=ff>Vorkath</col>'), 'vorkath');
});

// ── Sync ─────────────────────────────────────────────────────────────────────────────────────────

test('the layer never runs ahead of the picture, the video or what is held', () => {
  assert.equal(layerHeadMs({ pictureMs: 100, videoMs: 90, newestMs: 200 }), 90);
  assert.equal(layerHeadMs({ pictureMs: 100, videoMs: 150, newestMs: 200 }), 100);
  assert.equal(layerHeadMs({ pictureMs: 100, videoMs: null, newestMs: 80 }), 80);
  assert.equal(layerHeadMs({ pictureMs: null, videoMs: 90 }), null);
  // Their video on the stage, no 3D picture drawn: the video is the clock, never past what is held.
  assert.equal(layerHeadMs({ pictureMs: null, videoMs: 90, newestMs: 200, pictureShown: false }), 90);
  assert.equal(layerHeadMs({ pictureMs: 500, videoMs: 300, newestMs: 200, pictureShown: false }), 200);
  assert.equal(layerHeadMs({ pictureMs: 50, videoMs: null, newestMs: 200, pictureShown: false }), null);
});

test('video latency: Twitch auto from its reading; Kick and YouTube by hand; never under the floor', () => {
  assert.equal(videoLatencyMs({ platform: 'twitch', readingMs: 4_200, auto: true, nudgeMs: 9_000 }), 4_200);
  // By hand on Twitch: the last reading moved by the nudge.
  assert.equal(videoLatencyMs({ platform: 'twitch', readingMs: 4_200, auto: false, nudgeMs: 1_000 }), 5_200);
  assert.equal(videoLatencyMs({ platform: 'kick', readingMs: 4_200, auto: true, nudgeMs: 0 }), PLATFORM_SYNC.kick.defaultMs);
  assert.equal(videoLatencyMs({ platform: 'kick', readingMs: null, auto: true, nudgeMs: 1_500 }), PLATFORM_SYNC.kick.defaultMs + 1_500);
  // A big negative nudge can't pull the layer ahead of the fastest the platform ever delivers.
  assert.equal(videoLatencyMs({ platform: 'youtube', readingMs: null, auto: false, nudgeMs: -60_000 }), PLATFORM_SYNC.youtube.minMs);
  assert.equal(videoLatencyMs({ platform: 'twitch', readingMs: 100, auto: true, nudgeMs: 0 }), PLATFORM_SYNC.twitch.minMs);
});

test('nudge: half-second steps, clamped, saved per streamer and platform', () => {
  assert.equal(clampNudge(740), 500);
  assert.equal(clampNudge(-760), -1000);
  assert.equal(clampNudge(10 ** 9), NUDGE_MAX_MS);
  assert.equal(clampNudge(Number.NaN), 0);
  assert.equal(nudgeLabel(500), '+0.5 s');
  assert.equal(nudgeLabel(-1000), '−1.0 s');
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  writeNudge(store, 'Iron Tavi', 'kick', 1_500);
  assert.equal(readNudge(store, 'iron-tavi', 'kick'), 1_500);
  assert.equal(readNudge(store, 'Iron Tavi', 'youtube'), 0);
  assert.equal(readNudge(store, 'Other', 'kick'), 0);
  writeNudge(store, 'Iron Tavi', 'kick', 0);
  assert.equal(m.size, 0);
});

test('sync reading: synced within 1.5 s, else how far our data trails', () => {
  assert.equal(syncReading({ platform: 'twitch', auto: true, videoMs: 1000, layerMs: 0 }).state, 'synced');
  const behind = syncReading({ platform: 'twitch', auto: true, videoMs: 60_000, layerMs: 0 });
  assert.equal(behind.state, 'behind');
  assert.equal(behind.behindMs, 60_000);
  assert.equal(syncReading({ platform: 'kick', auto: true, videoMs: 0, layerMs: 0 }).state, 'manual');
});

// ── Embeds ───────────────────────────────────────────────────────────────────────────────────────

test('embed URLs: only from checked ids, Twitch with the page’s own parent hosts', () => {
  assert.equal(twitchEmbedUrl('Iron_Tavi', ['anvilosrs.com', 'beta.anvilosrs.com:443']), 'https://player.twitch.tv/?channel=iron_tavi&autoplay=true&muted=false&parent=anvilosrs.com&parent=beta.anvilosrs.com');
  assert.equal(twitchEmbedUrl('bad login!', ['anvilosrs.com']), null);
  assert.equal(twitchEmbedUrl('tavi', []), null);
  assert.deepEqual(twitchParents(['evil.com/x', 'a.b', 'A.B', '']), ['a.b']);
  assert.equal(kickEmbedUrl('iron-tavi'), 'https://player.kick.com/iron-tavi?autoplay=true');
  assert.equal(kickEmbedUrl('../x'), null);
  assert.equal(youTubeLiveEmbedUrl('dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1');
  assert.equal(youTubeLiveEmbedUrl('"><script>'), null);
  assert.equal(embedUrlFor({ platform: 'youtube', embedId: null }, ['a.b']), null);
});

test('a pasted YouTube link becomes its video id, nothing else', () => {
  assert.equal(youTubeVideoIdFrom('https://www.youtube.com/live/dQw4w9WgXcQ?si=x'), 'dQw4w9WgXcQ');
  assert.equal(youTubeVideoIdFrom('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youTubeVideoIdFrom('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youTubeVideoIdFrom('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(youTubeVideoIdFrom(42), null);
});

test('channels: live and playable first, Twitch before Kick before YouTube; the pick keeps the viewer’s choice', () => {
  const ch = (platform: StreamChannel['platform'], live: boolean, embedId: string | null): StreamChannel => ({ platform, handle: platform, live, embedId, url: null });
  const list = [ch('youtube', false, null), ch('kick', true, 'k'), ch('twitch', true, 't')];
  assert.deepEqual(orderChannels(list).map((c) => c.platform), ['twitch', 'kick', 'youtube']);
  assert.equal(pickChannel(list)?.platform, 'twitch');
  assert.equal(pickChannel(list, 'kick')?.platform, 'kick');
  assert.equal(pickChannel(list, 'youtube')?.platform, 'twitch');
  assert.equal(pickChannel([ch('twitch', false, null)]), null);
});

test('the live pages’ CSP frames only the players', () => {
  assert.match(LIVE_FRAME_SRC, /^frame-src 'self' /);
  for (const h of ['https://player.twitch.tv', 'https://www.youtube-nocookie.com', 'https://player.kick.com']) assert.ok(LIVE_FRAME_SRC.includes(h), h);
  assert.ok(!LIVE_FRAME_SRC.includes('*'));
  // next.config.ts can't import the module: its copy must be the same.
  const cfg = readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
  assert.ok(cfg.includes(`const LIVE_FRAME_SRC = "${LIVE_FRAME_SRC}";`), 'next.config.ts LIVE_FRAME_SRC matches');
  assert.match(cfg, /source: '\/live\/:path\*',\s*headers: LIVE_HEADERS/);
});

// ── Catch me up ──────────────────────────────────────────────────────────────────────────────────

test('catch me up: folds kills, keeps rare drops, caps lines, and jumps only where it can', () => {
  const frames = fight({ kills: 4, ticksPerKill: 10, meDiesAt: 25 });
  const part = computeStatsPart(frames, { toMs: T0 + 99_999, npcName: () => 'Vorkath' });
  part.loot.push({ ms: T0 + 5000, label: 'Draconic visage', value: 3_400_000, rare: true });
  part.loot.push({ ms: T0 + 6000, label: 'Blue dragonhide', value: 2_000, rare: false });
  const stats = summarize(part, { startMs: T0, headMs: T0 + 40 * 600 });
  const lines = catchUpLines({ part, stats });
  assert.ok(lines.length <= CATCH_UP_MAX);
  assert.equal(lines[0].title, 'Draconic visage');
  assert.ok(lines.some((l) => /^\d+ Vorkath kills$/.test(l.title)));
  assert.ok(lines.some((l) => l.kind === 'death'));
  assert.ok(!lines.some((l) => l.title.includes('dragonhide')));
  assert.equal(jumpWhere(T0 + 10, { firstMs: T0, headMs: T0 + 100 }, false), 'buffer');
  assert.equal(jumpWhere(T0 + 500, { firstMs: T0, headMs: T0 + 100 }, false), 'none', 'never past the playhead');
  assert.equal(jumpWhere(T0 - 500, { firstMs: T0, headMs: T0 + 100 }, true), 'recording');
  assert.equal(jumpWhere(T0 - 500, { firstMs: T0, headMs: T0 + 100 }, false), 'none');
  assert.equal(showCatchUpOnJoin({ streamStartMs: T0, headMs: T0 + CATCH_UP_MIN_AGE_MS, dismissed: false, lines: 2 }), true);
  assert.equal(showCatchUpOnJoin({ streamStartMs: T0, headMs: T0 + CATCH_UP_MIN_AGE_MS - 1, dismissed: false, lines: 2 }), false);
  assert.equal(showCatchUpOnJoin({ streamStartMs: T0, headMs: T0 + CATCH_UP_MIN_AGE_MS, dismissed: true, lines: 2 }), false);
});

// ── Inspect ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Verzik (n1): P1 (8370), the move to P2 (8371, no bar), P2 (8372), the move to P3, P3 (8374), 20 ticks a phase,
 * the bar emptying at each phase's end; `ph` marks each phase as Reel does when `marks`. Then quiet ticks.
 */
function verzik(marks: boolean, p2Ticks = 20): Frame[] {
  const frames: Frame[] = [];
  const phases = [
    [8370, 0, 20],
    [8371, 20, 23],
    [8372, 23, 23 + p2Ticks],
    [8373, 23 + p2Ticks, 26 + p2Ticks],
    [8374, 26 + p2Ticks, 46 + p2Ticks],
  ];
  for (let t = 0; t < 80 + p2Ticks; t++) {
    const p = phases.find(([, a, b]) => t >= a && t < b);
    const actors: unknown[] = [['me', -1, 3200 * TILE, 3200 * TILE, 0, -1, -1, -1, -1, -1]];
    const hits: unknown[] = [];
    const ui: Record<string, unknown> = {};
    if (p) {
      const [id, a, b] = p;
      const fighting = id === 8370 || id === 8372 || id === 8374;
      const hp = fighting ? Math.max(0, 30 - Math.round((30 * (t - a + 1)) / (b - a))) : -1;
      actors.push(['n1', id, 3203 * TILE, 3200 * TILE, 0, -1, -1, -1, hp, fighting ? 30 : -1]);
      if (fighting) hits.push(['n1', 20, 16, t]);
      if (marks && fighting && t === a) ui.ph = [['n1', id, id === 8370 ? 1 : id === 8372 ? 2 : 3]];
    }
    frames.push([T0 + t * 600, 0, actors, hits, [], ui]);
  }
  return frames;
}

test('stats split a boss by its real phases when the tape marks them: one kill, Phase 2, Phase 3, Kill', () => {
  const part = computeStatsPart(verzik(true), { toMs: T0 + 999_999 });
  assert.equal(part.kills.length, 1, 'the bar emptying between phases is not a kill');
  const k = part.kills[0];
  assert.equal(k.npcId, 8374);
  assert.equal(k.startMs, T0);
  assert.deepEqual(k.phases, [T0 + 23 * 600, T0 + 46 * 600]);
  // Against a faster kill (a shorter P2): the rows are the phases, each against the best's.
  const fast = computeStatsPart(verzik(true, 14), { toMs: T0 + 999_999 }).kills[0];
  const s = summarize({ ...part, kills: [fast, k] }, { startMs: T0, headMs: T0 + 999_999 });
  assert.deepEqual(
    s.focus?.splits.map((r) => r.label),
    ['Phase 2', 'Phase 3', 'Kill'],
  );
  assert.equal(s.focus?.splits[0].diff, 0, 'P2 began at the same time');
  assert.equal(s.focus?.splits[1].diff, 6 * 600, 'six ticks slower through P2');
});

test('a tape without phase marks keeps the HP splits (older tapes, other NPCs)', () => {
  const part = computeStatsPart(fight({ kills: 1 }), { toMs: T0 + 99_999 });
  assert.equal(part.kills[0].phases, undefined);
  const s = summarize(part, { startMs: T0, headMs: T0 + 99_999 });
  assert.deepEqual(
    s.focus?.splits.map((r) => r.label),
    ['To 75%', 'To 50%', 'To 25%', 'Kill'],
  );
  // The same Verzik with no marks counts as before: by its bar.
  const old = computeStatsPart(verzik(false), { toMs: T0 + 999_999 });
  assert.ok(old.kills.every((k) => k.phases === undefined));
  // Unknown HUD fields and malformed marks are ignored.
  const odd = verzik(true);
  odd[3][5] = { ...odd[3][5], zz: 1, ph: [['n1', 8370, 'x'], 'junk', [5, 1, 2]] };
  assert.equal(computeStatsPart(odd, { toMs: T0 + 999_999 }).kills.length, 1);
});

test('a phased boss whose bar empties at the very end of what is shown is still counted', () => {
  const frames = verzik(true).slice(0, 46 + 20 + 2);
  const part = computeStatsPart(frames, { toMs: T0 + 999_999 });
  assert.equal(part.kills.length, 1);
  assert.ok(PHASE_GAP_TICKS > 3);
});

test('inspect: every key frame names the worn container, so ammo and ring show without a gear change', () => {
  // A live window starting at a key frame: eq whole there (ammo slot 13 with 120 arrows, ring slot 12), never again.
  const frames = fight({ kills: 1, ticksPerKill: 8 });
  const eq = Array.from({ length: 14 }, (_, i) => [i === 3 ? 4151 : i === 12 ? 11773 : i === 13 ? 11212 : -1, i === 13 ? 120 : 1]).flat();
  frames[0][5] = { ...frames[0][5], eq };
  const kit = streamerKit(frames, T0 + 7 * 600);
  assert.ok(kit.worn.some((x) => x.slot === 'Ammo' && x.id === 11212 && x.qty === 120));
  assert.ok(kit.worn.some((x) => x.slot === 'Ring' && x.id === 11773));
  // No eq in the window (an older tape): the drawn look stands in, with no ammo or ring.
  const looks = { me: [0, 0, 0, 2048 + 4151, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const bare = fight({ kills: 1, ticksPerKill: 8 }).map((f) => [f[0], f[1], (f[2] as unknown[][]).map((a) => (a[0] === 'me' ? [...a.slice(0, 10), 'me'] : a)), f[3], f[4], f[5]] as Frame);
  const drawn = streamerKit(bare, T0 + 7 * 600, looks);
  assert.ok(!drawn.worn.some((x) => x.slot === 'Ammo' || x.slot === 'Ring'));
});

test('inspect: a picture behind the first tick held still shows the kit (no empty tab at a scene change)', () => {
  const frames = fight({ kills: 1, ticksPerKill: 8 });
  const eq = Array.from({ length: 14 }, (_, i) => [i === 3 ? 4151 : -1, 1]).flat();
  frames[0][5] = { ...frames[0][5], eq };
  const kit = streamerKit(frames, T0 - 5_000);
  assert.ok(kit.worn.some((x) => x.slot === 'Weapon' && x.id === 4151));
});

test('inspect: the streamer’s kit at the playhead; other players only as drawn, numbered, never named', () => {
  const frames = fight({ kills: 1, ticksPerKill: 6 });
  frames[0][5] = { ...frames[0][5], eq: [1, 1, 2, 1, 3, 1, 9185, 1, 4, 1, 5, 1, 6, 1, 7, 1, 8, 1, 9, 1, 10, 1, 11, 1, 12, 1, 13, 1], inv: [2444, 3, -1, 0] };
  frames[4][5] = { ...frames[4][5], eq: [99, 1] };
  const early = streamerKit(frames, T0 + 600);
  assert.ok(early.worn.some((x) => x.slot === 'Weapon' && x.id === 9185));
  assert.deepEqual(early.pack, [{ id: 2444, qty: 3, slot: 'Pack' }]);
  // The gear change at tick 4 isn't shown before the picture reaches it.
  assert.ok(!early.worn.some((x) => x.id === 99));
  assert.ok(streamerKit(frames, T0 + 4 * 600).worn.some((x) => x.id === 99));
  const looks = { p7: [2048 + 1163, 0, 0, 2048 + 4151, 2048 + 1127, 0, 256 + 26, 2048 + 1079, 256 + 3, 0, 2048 + 4131, 256 + 10, 0, 1, 2, 3, 4, 5] };
  const others = playersOnScreen(frames, looks, T0 + 600);
  assert.equal(others.length, 1);
  assert.equal(others[0].n, 1);
  assert.deepEqual(others[0].worn.map((w) => w.id).sort(), [1079, 1127, 1163, 4131, 4151].sort());
  assert.ok(!('key' in others[0]) && !('name' in others[0]));
  const npcs = npcsOnScreen(frames, T0 + 600, 'n1');
  assert.equal(npcs[0].npcId, 8061);
});

test('inspect facts: bonus words, weak styles, lookup ids', () => {
  assert.deepEqual(bonusLines([0, 0, 0, 0, 100, 0, 0, 0, 1]), ['Ranged attack +100', 'Prayer +1']);
  assert.deepEqual(weakStyles([150, 150, 150, 240, 26, 26, 26]), ['Ranged']);
  assert.deepEqual(readIds('4151, 11840,abc,-1,4151,9999999'), [4151, 11840]);
  assert.equal(readIds(Array.from({ length: 100 }, (_, i) => i).join(',')).length, 40);
});

test('the tape store hands the source to whoever reads, and lets it go', () => {
  const store = new LiveTapeStore();
  let n = 0;
  store.subscribe(() => n++);
  const src = { frames: () => [], looks: () => undefined, headMs: () => null, seek: () => undefined, npcName: () => null };
  const off = store.attach(src);
  assert.equal(store.get(), src);
  off();
  assert.equal(store.get(), null);
  assert.equal(n, 2);
});

test('their video on the stage silences the 3D game sound for the page, and gives the setting back', async () => {
  const { getSoundPrefs, setSoundPrefs, silenceGameSound, subscribeSoundPrefs } = await import('../src/lib/replay3d/audio/prefs.ts');
  setSoundPrefs({ muted: false, master: 0.5 });
  const seen: boolean[] = [];
  const stop = subscribeSoundPrefs((p) => seen.push(p.muted));
  silenceGameSound(true);
  assert.equal(getSoundPrefs().muted, true);
  assert.equal(getSoundPrefs(), getSoundPrefs(), 'one snapshot while nothing changes (useSyncExternalStore)');
  assert.equal(getSoundPrefs().master, 0.5);
  silenceGameSound(false);
  assert.equal(getSoundPrefs().muted, false, 'back to what the viewer had');
  // A viewer who had muted stays muted after.
  setSoundPrefs({ muted: true });
  silenceGameSound(true);
  silenceGameSound(false);
  assert.equal(getSoundPrefs().muted, true);
  stop();
  assert.deepEqual(seen, [true, false, true, true, true]);
});
