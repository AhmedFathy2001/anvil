// The spreadsheet's `conditions` cell (lib/csvTiles): a tile's conditions (lib/tileConditions) in the
// words the raid box reads, so a board can be drafted with its raid and run tiles in one file:
//
//   tob trio under 15:30 or tob 5 man under 13:45      a raid tile, either bar counts
//   toa 300+ solo under 19:00                          ToA by raid level
//   doom delve 8 under 7:00                            a run: depth reached, within a time
//   colosseum wave 12, inferno under 58:00             any one of several runs
//   colosseum waves 1-8, doom delves 9+                every wave cleared counts one, in that range
//
// Raids go through the raid box's own reader (lib/raidQuery), so the cell and the box never disagree.
// Runs (lib/runKinds) are read here: the box is for raids, and teaching it run words would change what
// the task finder makes of "Inferno under 58:00". Anything words can't say (gear, invocations, a ToA
// level on a drop tile) is written as the stored JSON instead, which the cell reads back as it is.
//
// Pure: no database.
import { parseRaidQuery, raidQueryText, cleanPick, normalizeConditions } from '@/lib/raidQuery';
import { RUN_DEPTH, clockWords, isRunId, type RaidPick, type RunId, type TileConditions } from '@/lib/tileConditions';
import { validateConditions } from '@/lib/tileConditionsCheck';

export type ConditionsCell =
  | { ok: true; conditions: TileConditions | null; clears: number | null }
  | { ok: false; error: string };

const RUN_WORDS: [string[], RunId][] = [
  [['doom', 'of', 'mokhaiotl'], 'doom'],
  [['doom'], 'doom'],
  [['mokhaiotl'], 'doom'],
  [['fortis', 'colosseum'], 'colo'],
  [['colosseum'], 'colo'],
  [['colo'], 'colo'],
  [['inferno'], 'inferno'],
  [['fight', 'caves'], 'caves'],
  [['fight', 'cave'], 'caves'],
  [['caves'], 'caves'],
];

const RUN_PLACE: Record<RunId, string> = { doom: 'doom', colo: 'colosseum', inferno: 'inferno', caves: 'fight caves' };
const RUN_FILLER = new Set(['a', 'the', 'in', 'to', 'at', 'reach', 'reached', 'clear', 'cleared', 'run', 'one', 'level', 'lvl']);

const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').match(/\d+-\d+|\d+\+|\d+(?::\d{1,2}){0,2}|[a-z]+/g) ?? [];

function runAt(ws: string[], i: number): [string[], RunId] | undefined {
  return RUN_WORDS.find(([names]) => names.every((n, k) => ws[i + k] === n));
}

function seconds(raw: string, unit: string | undefined): number | null {
  if (raw.includes(':')) {
    const p = raw.split(':').map((x) => parseInt(x, 10));
    if (p.some((x) => !Number.isFinite(x))) return null;
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = unit ?? 'm';
  return u.startsWith('h') ? n * 3600 : u.startsWith('s') ? n : n * 60;
}

/** One run, "doom delve 8 under 7:00": its place, then a depth and a time in any order. */
function readRun(segment: string): { ok: true; pick: RaidPick } | { ok: false; error: string } {
  const ws = words(segment);
  const hit = runAt(ws, 0);
  if (!hit) return { ok: false, error: `“${segment.trim()}” doesn’t start with a run (doom, colosseum, inferno, fight caves).` };
  const id = hit[1];
  const d = RUN_DEPTH[id];
  const pick: RaidPick = { raid: id, modes: ['normal'] };
  let i = hit[0].length;
  while (i < ws.length) {
    const w = ws[i];
    if (w === 'delve' || w === 'delves' || w === 'wave' || w === 'waves') {
      const unit = w.startsWith('delve') ? 'delve' : 'wave';
      if (unit !== d.word) return { ok: false, error: `${RUN_PLACE[id]} goes by ${d.word}s, not ${unit}s.` };
      // "waves 1-8", "delves 9+", or "waves" alone: every wave cleared counts one (RaidPick.waves).
      const range = /^(\d+)(?:-(\d+)|\+)$/.exec(ws[i + 1] ?? '');
      if (w.endsWith('s') && (range || ws[i + 1] == null || !/^\d/.test(ws[i + 1]))) {
        const from = range ? parseInt(range[1], 10) : 1;
        const upTo = range?.[2] != null ? parseInt(range[2], 10) : null;
        if (from < d.min || from > d.max || (upTo != null && (upTo < from || upTo > d.max))) return { ok: false, error: `${RUN_PLACE[id]} ${d.word}s go from ${d.min} to ${d.max}.` };
        pick.waves = { from, upTo };
        i += range ? 2 : 1;
        continue;
      }
      let k = i + 1;
      while (ws[k] === 'level' || ws[k] === 'lvl') k++;
      const n = /^\d+$/.test(ws[k] ?? '') ? parseInt(ws[k], 10) : null;
      if (n == null) return { ok: false, error: `Say which ${d.word}: “${RUN_PLACE[id]} ${d.word} ${d.start}”.` };
      if (n < d.min || n > d.max) return { ok: false, error: `${RUN_PLACE[id]} ${d.word}s go from ${d.min} to ${d.max}.` };
      pick.depth = n;
      i = k + 1;
      continue;
    }
    if (w === 'under' || w === 'sub' || w === 'below' || w === 'within') {
      const raw = ws[i + 1];
      const unit = /^(m|min|mins|minutes?|s|secs?|seconds?|h|hrs?|hours?)$/.test(ws[i + 2] ?? '') ? ws[i + 2] : undefined;
      const sec = raw && /^\d+(?::\d{1,2}){0,2}$/.test(raw) ? seconds(raw, unit) : null;
      if (sec == null) return { ok: false, error: `That is not a time: try “${RUN_PLACE[id]} under 25:00”.` };
      pick.under = sec;
      i += unit ? 3 : 2;
      continue;
    }
    if (RUN_FILLER.has(w)) {
      i++;
      continue;
    }
    return { ok: false, error: `“${w}” isn’t a run word. Write it like “doom delve 8 under 7:00”.` };
  }
  return { ok: true, pick: cleanPick(pick) };
}

/** The words between picks, kept (capturing) so the raid part goes to the raid box as typed. */
const SPLIT = /(\s*(?:,|;|\bor\b)\s*)/i;

/** Read a `conditions` cell. Blank is no conditions. */
export function readConditionsCell(cell: string): ConditionsCell {
  const text = cell.trim();
  if (!text) return { ok: true, conditions: null, clears: null };
  if (text.startsWith('{')) {
    const checked = validateConditions(text);
    return checked.ok ? { ok: true, conditions: checked.value, clears: null } : { ok: false, error: checked.error };
  }
  // Pieces at even indexes, separators at odd. A piece that starts with a run is a run; everything
  // else is put back together, separators and all, for the raid box ("tob 4 or more" stays whole).
  const parts = text.split(SPLIT);
  const runs: RaidPick[] = [];
  let rest = '';
  for (let i = 0; i < parts.length; i += 2) {
    const piece = parts[i];
    if (piece && runAt(words(piece), 0)) {
      const r = readRun(piece);
      if (!r.ok) return r;
      runs.push(r.pick);
    } else if (piece) {
      rest += (rest ? parts[i - 1] ?? ', ' : '') + piece;
    }
  }
  let conditions: TileConditions = { v: 1 };
  let clears: number | null = null;
  if (rest.trim()) {
    const read = parseRaidQuery(rest);
    if (read.problems.length) return { ok: false, error: read.problems.map((p) => p.why).join(' ') };
    conditions = read.conditions;
    clears = read.clears;
  }
  if (runs.length) conditions = { ...conditions, raids: [...(conditions.raids ?? []), ...runs] };
  const checked = validateConditions(conditions);
  if (!checked.ok) return { ok: false, error: checked.error };
  return { ok: true, conditions: checked.value, clears };
}

function runText(p: RaidPick): string {
  const id = p.raid as RunId;
  const out = [RUN_PLACE[id]];
  if (p.waves) {
    const from = p.waves.from ?? 1;
    out.push(`${RUN_DEPTH[id].word}s${p.waves.upTo != null ? ` ${from}-${p.waves.upTo}` : from > 1 ? ` ${from}+` : ''}`);
  } else if (p.depth != null) out.push(`${RUN_DEPTH[id].word} ${p.depth}`);
  if (p.under != null) out.push(`under ${clockWords(p.under)}`);
  return out.join(' ');
}

/** The stored shape, every field kept and in one key order, so two of them compare as text. */
function canonical(c: TileConditions | null | undefined): TileConditions | null {
  if (!c) return null;
  const checked = validateConditions(c);
  return checked.ok ? checked.value : c;
}

/**
 * A tile's conditions as a cell: the words when they read back to exactly the same conditions,
 * the stored JSON otherwise. So a download uploaded again never changes a tile.
 */
export function conditionsCell(c: TileConditions | null | undefined): string {
  const want = canonical(c);
  if (!want) return '';
  const picks = want.raids ?? [];
  const raids = picks.filter((p) => !isRunId(p.raid));
  const runs = picks.filter((p) => isRunId(p.raid));
  // Raids first, runs after: the order the reader puts them back in.
  const raidPart = raidQueryText({ ...normalizeConditions(want), raids: raids.length ? raids : undefined }, null);
  const text = [...(raidPart ? [raidPart] : []), ...runs.map(runText)].join(', ');
  if (text) {
    const back = readConditionsCell(text);
    if (back.ok && back.clears == null && JSON.stringify(canonical(back.conditions)) === JSON.stringify(want)) return text;
  }
  return JSON.stringify(want);
}
