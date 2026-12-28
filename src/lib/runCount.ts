/**
 * Counting runs by their waves instead of their kill count, for the run bosses (lib/runKinds): Doom of
 * Mokhaiotl (delves), Fortis Colosseum, Inferno and Fight Caves (waves).
 *
 *   by 'waves'  every wave (delve) cleared in a run adds one, only those from `from` to `upTo`
 *               ("waves 1 to 8": a run to wave 11 adds 8; "delves 9 and deeper": a run to 12 adds 4).
 *               With `deeper`, a wave is worth its own number instead of one: a run to delve 8 is 36,
 *               eight runs that stop at delve 1 are 8, so starting over at the first wave doesn't pay.
 *   by 'runs'   a run that reached wave `from` or deeper adds one, however deep it went.
 *
 * A boss of the week on one of these bosses can be scored this way (weekly_competitions.run_count),
 * read from the plugin's run reports rather than the hiscores, which only count finished runs. A
 * bingo run tile counts waves the same way (RaidPick.waves).
 *
 * Pure: no database.
 */
import { RUN_DEPTH, waveRangeWords, wavesInRange, type RunId, type WaveRange } from '@/lib/tileConditions';

export { waveRangeWords, wavesInRange, type WaveRange };

export type RunCount = ({ by: 'waves'; deeper?: boolean } & WaveRange) | { by: 'runs'; from: number };

/** The hiscores boss each run is: a boss of the week on it can count waves instead. */
export const RUN_BOSS_KEYS: Record<RunId, string> = {
  doom: 'doomOfMokhaiotl',
  colo: 'solHeredit',
  inferno: 'tzKalZuk',
  caves: 'tzTokJad',
};

/** The run behind a competition's metric: one boss only, and one of the run bosses. */
export function runOfMetric(type: string, metric: string): RunId | null {
  if (type !== 'boss') return null;
  const hit = (Object.entries(RUN_BOSS_KEYS) as [RunId, string][]).find(([, key]) => key === metric);
  return hit ? hit[0] : null;
}

/** Past this a deeper wave is no harder, so it is worth no more: Doom's delves are all the same from 8 on. */
export const DEEPER_TOP: Partial<Record<RunId, number>> = { doom: 8 };

/** The waves `from` to `to`, each worth its own number, none more than `top`. */
function deeperPoints(from: number, to: number, top = Infinity): number {
  let sum = 0;
  for (let w = from; w <= to; w++) sum += Math.min(w, top);
  return sum;
}

/** What one run, deepest wave `dl`, adds to a score counted by `rule`. */
export function runCountCredit(rule: RunCount, dl: number | null | undefined, run?: RunId): number {
  if (dl == null || !Number.isFinite(dl) || dl < 1) return 0;
  if (rule.by === 'runs') return dl >= rule.from ? 1 : 0;
  if (!rule.deeper) return wavesInRange(Math.floor(dl), rule);
  return deeperPoints(rule.from ?? 1, Math.min(Math.floor(dl), rule.upTo ?? Infinity), run && DEEPER_TOP[run]);
}

const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** A range checked against a run's depths, or the reason it can't be used. */
export function checkWaveRange(run: RunId, v: { from?: unknown; upTo?: unknown }): { ok: true; range: WaveRange } | { ok: false; error: string } {
  const d = RUN_DEPTH[run];
  const from = v.from == null || v.from === '' ? 1 : v.from;
  const upTo = v.upTo == null || v.upTo === '' ? null : v.upTo;
  if (!isWhole(from, d.min, d.max)) return { ok: false, error: `The first ${d.word} that counts must be a whole number from ${d.min} to ${d.max}.` };
  if (upTo != null && !isWhole(upTo, from, d.max)) return { ok: false, error: `The last ${d.word} that counts must be a whole number from ${from} to ${d.max}.` };
  return { ok: true, range: { ...(from > 1 ? { from } : {}), ...(upTo != null ? { upTo } : {}) } };
}

/** A competition's count rule from the form or the stored JSON; null = count kills as usual. */
export function runCountFromInput(run: RunId | null, input: unknown): { ok: true; value: RunCount | null } | { ok: false; error: string } {
  if (input == null || input === '' || (typeof input === 'object' && (input as { by?: unknown }).by === 'kc')) return { ok: true, value: null };
  let v = input;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return { ok: false, error: 'The wave counting rule could not be read.' };
    }
  }
  if (!v || typeof v !== 'object') return { ok: false, error: 'The wave counting rule could not be read.' };
  if (!run) return { ok: false, error: 'Only Doom of Mokhaiotl, Sol Heredit, TzKal-Zuk and TzTok-Jad (on their own) can count waves.' };
  const o = v as Record<string, unknown>;
  const d = RUN_DEPTH[run];
  if (o.by === 'runs') {
    if (!isWhole(o.from, d.min, d.max)) return { ok: false, error: `The ${d.word} a run must reach must be a whole number from ${d.min} to ${d.max}.` };
    return { ok: true, value: { by: 'runs', from: o.from } };
  }
  if (o.by === 'waves') {
    const r = checkWaveRange(run, o);
    return r.ok ? { ok: true, value: { by: 'waves', ...r.range, ...(o.deeper === true ? { deeper: true } : {}) } } : r;
  }
  return { ok: false, error: 'Count kills, waves or runs.' };
}

/** The stored rule for a competition, or null (unreadable or not a run boss: kills as usual). */
export function parseRunCount(stored: string | null | undefined, type: string, metric: string): RunCount | null {
  if (!stored) return null;
  const r = runCountFromInput(runOfMetric(type, metric), stored);
  return r.ok ? r.value : null;
}

/** What a competition counts, said once: "Waves cleared (waves 1 to 8 count)" / "Runs reaching wave 6". */
export function runCountWords(run: RunId, rule: RunCount): string {
  const w = RUN_DEPTH[run].word;
  if (rule.by === 'runs') return `Runs reaching ${w} ${rule.from}`;
  const range = waveRangeWords(run, rule);
  if (rule.deeper) return `Points for ${w}s cleared, deeper ones worth more${range === `every ${w}` ? '' : ` (${range} count)`}`;
  return range === `every ${w}` ? `${w[0].toUpperCase()}${w.slice(1)}s cleared` : `${w[0].toUpperCase()}${w.slice(1)}s cleared (${range} count)`;
}

/** The score's unit: "waves" / "delves" / "runs", or "points" when deeper waves are worth more. */
export function runCountUnit(run: RunId, rule: RunCount): string {
  return rule.by === 'runs' ? 'runs' : rule.deeper ? 'points' : `${RUN_DEPTH[run].word}s`;
}

/** A competition's wave rule with its run, or null when it counts kills. */
export function runCountOf(comp: { type: string; metric: string; runCount?: string | null }): { run: RunId; rule: RunCount } | null {
  const run = runOfMetric(comp.type, comp.metric);
  const rule = run ? parseRunCount(comp.runCount, comp.type, comp.metric) : null;
  return run && rule ? { run, rule } : null;
}

/**
 * The game's own lifetime counter of waves cleared, per run (lib/gameValues, stored in member_progress):
 * every wave or delve cleared adds one, so the waves a competition credits can't add up to more than it
 * rose. Inferno and the Fight Caves have none, so they go unchecked.
 */
export const RUN_COUNTERS: Partial<Record<RunId, string>> = { doom: 'doomDelves', colo: 'colosseumWaves' };

/** The counter's reading before a batch of runs: what it says now, less the batch's waves (it may already hold them). */
export function counterStart(now: number, batchWaves: number): number {
  return Math.max(0, now - batchWaves);
}

/**
 * A score against the counter: when the credited runs' waves (`raw`) add up to more than the counter
 * rose (`rose`), the score is cut by the same share. Null when it checks out.
 */
export function counterCut(score: number, raw: number, rose: number): { score: number; raw: number; rose: number } | null {
  if (raw <= 0 || rose >= raw) return null;
  return { score: Math.floor((score * Math.max(0, rose)) / raw), raw, rose: Math.max(0, rose) };
}
