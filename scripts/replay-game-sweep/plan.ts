/**
 * Replay planning against recorded instances: runs the planner (sceneAreas, sceneInstanceByTick) over a
 * recorded replay's frames, as the viewer does, and checks per stretch of ticks (per room when a
 * replay-compare survey.json names them) that the map built there holds the instance in force: no
 * chunk of it outside the area's bounds, the player inside the bounds, the instance drawn being the
 * one in force. Needs a recording: a replay-compare chunks.json (read only, from its out/<session>/).
 *
 *   npx tsx scripts/replay-game-sweep/plan.ts --chunks <dir>/chunks.json [--survey <dir>/survey.json] [--name cox]
 */
import { readFileSync } from 'node:fs';

import { INSTANCE_CHUNKS, instancesByTick } from '../../src/lib/replay3d/instance.ts';
import { sceneAreas, type PlannerFrame } from '../../src/lib/replay3d/planner.ts';
import { Findings, opt } from './common.ts';

const argv = process.argv.slice(2);
const chunksFile = opt(argv, '--chunks');
if (!chunksFile) throw new Error('--chunks <chunks.json> needed');
const name = opt(argv, '--name') ?? 'replay';
const chunks = JSON.parse(readFileSync(chunksFile, 'utf8')) as { frames: PlannerFrame[]; looks?: Record<string, number[]> }[];
const frames = chunks.flatMap((c) => c.frames).sort((a, b) => (a[0] as number) - (b[0] as number));
const looks = Object.assign({}, ...chunks.map((c) => c.looks ?? {}));
const surveyFile = opt(argv, '--survey');
type Room = { room: number; from: number; to: number; name: string };
const rooms: Room[] = surveyFile
  ? (JSON.parse(readFileSync(surveyFile, 'utf8')).rooms as Room[])
  : [{ room: 0, from: -Infinity, to: Infinity, name: 'whole replay' }];

const f = new Findings(`plan-${name}`);
const { areas, byTick, capped } = sceneAreas(frames, looks);
const standing = instancesByTick(frames);
f.total('ticks', frames.length);
f.total('areas', areas.length);
f.total('ticks without a map (area cap)', capped);
for (const r of rooms) {
  const ticks = frames.map((fr, i) => [fr[0] as number, i]).filter(([t]) => t >= r.from && t <= r.to).map(([, i]) => i);
  const label = `${name} room ${r.room} ${r.name}`;
  let other = 0;
  let worstOut = 0;
  let playerOut = 0;
  const used = new Set<number>();
  for (const i of ticks) {
    // Past the area cap a tick has no map (never another place's): nothing to check.
    if (byTick[i] < 0) continue;
    const a = areas[byTick[i]];
    used.add(byTick[i]);
    const own = standing[i];
    if ((own?.key ?? null) !== (a.instances[i]?.key ?? null)) other++;
    if (own) {
      let out = 0;
      for (let cx = 0; cx < INSTANCE_CHUNKS; cx++)
        for (let cy = 0; cy < INSTANCE_CHUNKS; cy++) {
          if (!own.chunks.some((p) => p[cx * INSTANCE_CHUNKS + cy] !== -1)) continue;
          const x0 = own.baseX + cx * 8;
          const y0 = own.baseY + cy * 8;
          if (x0 < a.bounds.baseX - 1 || y0 < a.bounds.baseY - 1 || x0 + 8 > a.bounds.baseX + a.bounds.sizeX + 1 || y0 + 8 > a.bounds.baseY + a.bounds.sizeY + 1) out++;
        }
      worstOut = Math.max(worstOut, out);
    }
    const me = (frames[i][2] as unknown[][] | undefined)?.find((x) => x[0] === 'me') as number[] | undefined;
    if (me && me[2] >= 0) {
      const x = me[2] >> 7;
      const y = me[3] >> 7;
      if (x < a.bounds.baseX || y < a.bounds.baseY || x >= a.bounds.baseX + a.bounds.sizeX || y >= a.bounds.baseY + a.bounds.sizeY) playerOut++;
    }
  }
  const where = [...used].map((k) => `area ${k} ${JSON.stringify(areas[k].bounds)}`).join('; ');
  if (worstOut) f.add('plan: chunks of the instance in force lie outside the map built for those ticks', label, `${worstOut} chunks outside; ${where}`);
  if (playerOut) f.add('plan: the player stands outside the map built for those ticks', label, `${playerOut} of ${ticks.length} ticks; ${where}`);
  if (other) f.add('plan: the map shows another instance than the one in force', label, `${other} of ${ticks.length} ticks`);
  console.error(`${label.padEnd(50)} ticks ${ticks.length} ${where} | chunks outside ${worstOut} | player outside ${playerOut} | other instance ${other}`);
}
const file = f.write(`plan-${name}`, { argv });
console.error(`wrote ${file}: ${[...f.counts.values()].reduce((a, b) => a + b, 0)} findings in ${f.counts.size} classes`);
