// How well the client movement rules (src/lib/replay3d/motion.ts) predict where other actors were
// drawn in real replays: from each tick's drawn spot and the true tiles so far, the drawn spot one and
// two ticks on, against the recorded one (1/128 tile, the larger axis). Prints the median and 90th
// percentile over ticks where the actor moved, per replay and pooled, beside two baselines (standing
// still, and repeating the last tick's move).
//
// Run: npx tsx scripts/replay-motion-score.mts replay1.json,replay2.json ['{"queueLag":0}'] [others|me|players|npc]

import fs from 'node:fs';
import { DEFAULT_RULES, scoreTrack, spread, type MotionRules, type MotionSample } from '../src/lib/replay3d/motion.ts';

const files = (process.argv[2] ?? '').split(',').filter(Boolean);
if (!files.length) throw new Error('Pass replay JSON files, comma separated');
const rules: MotionRules = { ...DEFAULT_RULES, ...(JSON.parse(process.argv[3] ?? '{}') as Partial<MotionRules>) };
const who = process.argv[4] ?? 'others';

type Actor = [string, number, number, number, number, number, ...unknown[]];
const fmt = (v: number[]) => {
  const s = spread(v);
  return `${s.median.toFixed(0)}/${s.p90.toFixed(0)}`.padEnd(8);
};
const pooled = { k1: [] as number[], k2: [] as number[] };
for (const file of files) {
  const frames = (JSON.parse(fs.readFileSync(file, 'utf8')) as { frames: [number, number, Actor[], ...unknown[]][] }).frames;
  const tracks = new Map<string, { i: number; npc: number; s: MotionSample }[]>();
  frames.forEach((f, i) => {
    const cycle = typeof f[6] === 'number' ? f[6] : i * 30;
    for (const a of f[2]) {
      const tile = a[11];
      if (typeof tile !== 'number') continue;
      const me = a[0] === 'me';
      if ((who === 'others' && me) || (who === 'me' && !me) || (who === 'npc' && a[1] < 0) || (who === 'players' && (a[1] >= 0 || me))) continue;
      const r = tracks.get(a[0]) ?? [];
      tracks.set(a[0], r);
      r.push({ i, npc: a[1], s: { cycle, x: a[2] & 0x7fffffff, y: a[3], orientation: a[4] & 2047, tileX: tile >>> 16, tileY: tile & 0xffff, acting: a[5] >= 0 } });
    }
  });
  const k1: number[] = [];
  const k2: number[] = [];
  const hold: number[] = [];
  const repeat: number[] = [];
  for (const r of tracks.values()) {
    // An npc's size from a tick it stands on its tile: drawn at the tile's corner plus size * 64.
    let size = 1;
    for (let j = 1; j < r.length && r[0].npc >= 0; j++) {
      const a = r[j - 1].s;
      const b = r[j].s;
      const z = Math.round((b.x - b.tileX * 128) / 64);
      if (a.x === b.x && a.y === b.y && z >= 1 && z <= 5 && b.y - b.tileY * 128 === z * 64) {
        size = z;
        break;
      }
    }
    const samples = r.map((e) => e.s);
    const follows = r.map((e, j) => j + 1 < r.length && r[j + 1].i === e.i + 1);
    for (const t of scoreTrack(samples, { size, turnSpeed: 32 }, rules, follows)) {
      if (!t.moving) continue;
      k1.push(t.err1);
      k2.push(t.err2);
      const a = samples[t.from];
      const b = samples[t.from + 1];
      hold.push(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
      const p = t.from > 0 && follows[t.from - 1] ? samples[t.from - 1] : a;
      repeat.push(Math.max(Math.abs(2 * a.x - p.x - b.x), Math.abs(2 * a.y - p.y - b.y)));
    }
  }
  pooled.k1.push(...k1);
  pooled.k2.push(...k2);
  console.log(`${file.split('/').pop()!.padEnd(16)} moving ${String(k1.length).padStart(5)}  k+1 ${fmt(k1)} k+2 ${fmt(k2)}| standing still ${fmt(hold)} last move again ${fmt(repeat)}`);
}
console.log(`${'pooled'.padEnd(16)} moving ${String(pooled.k1.length).padStart(5)}  k+1 ${fmt(pooled.k1)} k+2 ${fmt(pooled.k2)}`);
