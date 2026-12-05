// Boss stats the GAME keeps but neither the hiscores nor the collection-log sync hand us: Doom of
// Mokhaiotl's per-level delves and best times, the Fortis Colosseum's waves, glory and run times (the whole run,
// waves 1 to Sol). All of them are player vars the client already holds.
//
// SITE-DRIVEN, like lib/gameCounters: /api/plugin/config ships `gameValues` ([{ key, source }]), the
// plugin reads each var on its half-minute account-progress sample and pushes the ones that moved to
// /api/plugin/progress, which stores them as member_progress rows (lib/memberProgress). Adding a boss
// later is an entry here, not a plugin release. A site without the list: the plugin reads nothing
// extra. A plugin without it: nothing arrives, nothing breaks.
//
// PER-WAVE CLEARS are the other half. The game keeps no lifetime count per wave for the Colosseum, so
// those are counted here, from each run the plugin reports
// (`runs` on the same push), and only from the day this started. Every number of that kind is
// labelled "since tracking began" wherever it is shown — it is never the account's lifetime. (The
// Inferno, the Fight Caves and TzHaar-Ket-Rak's challenges were dropped as irrelevant; their stored
// rows are left alone and simply no longer shown.)
//
// LOG-PAGE TIMES are the third. A collection-log page can print a time ("Personal Best: 9:32" on
// Doom, the whole run, levels 1 to 8) that no var holds. The plugin reads it off the opened page and
// the clog route stores it here as a `logTime|<page>|<label>` row in centiseconds (logTimeKey),
// shown on that page and marked as read off the log.
//
// Pure (no db): tests/game-values.test.ts runs it under plain node.

import type { GameValueSource } from './gameCounters.ts';

/**
 * How a stored value follows the game.
 *   max:    a lifetime count or record, never goes down — a lower read is a half-loaded client.
 *   min:    a best time, lower is better; 0 means "none yet" and is never stored over a real time.
 *   latest: whatever the game says now (the latest kill time); 0 is ignored for the same reason.
 */
export type GameValueKeep = 'max' | 'min' | 'latest';

export interface GameValue {
  key: string;
  /** The collection-log page it is shown on. */
  page: string;
  label: string;
  source: GameValueSource;
  keep: GameValueKeep;
  /** Anything above is refused (a client reporting nonsense). */
  ceiling: number;
  /** 'ticks': a game-tick duration (0.6s each), shown as a time. */
  unit?: 'ticks';
  /** A log-page counter line that, when the page carries it, says this better: ours is then hidden. */
  supersededBy?: string;
  /**
   * Added to the stored value when shown (the stored value is the game var's, untouched); with it set,
   * a stored 0 or less shows nothing.
   */
  shownOffset?: number;
}

export const DOOM_PAGE = 'Doom of Mokhaiotl';
export const COLOSSEUM_PAGE = 'Fortis Colosseum';

const varbit = (id: number): GameValueSource => ({ type: 'varbit', id });
const varp = (id: number): GameValueSource => ({ type: 'varp', id });

const COUNT_CEILING = 10_000_000;
// A tick duration: 1,000,000 ticks is a week of game time, far past any real run.
const TIME_CEILING = 1_000_000;

/** Doom levels as the game names them: 1 to 8, then "8+" (every delve past level 8). */
export const DOOM_LEVELS = ['1', '2', '3', '4', '5', '6', '7', '8', '8+'] as const;
const doomKey = (level: string) => (level === '8+' ? '8Plus' : level);

// Ids from RuneLite's gameval (runelite-api 1.13.9: VarPlayerID / VarbitID), checked with javap.
export const GAME_VALUES: GameValue[] = [
  // DOM_DEEPEST_LEVEL, TOTAL_DOM_LEVELS. The varp counts one below the log's "Deepest delve", which is
  // the deepest level cleared (verified on prod: varp 9, log 10, the player's deepest clear is 10). So
  // it is stored as read and shown + 1 as "Deepest delve", and hidden where the page's own line is held.
  {
    key: 'doomDeepest', page: DOOM_PAGE, label: 'Deepest delve', source: varp(4806), keep: 'max', ceiling: 100_000,
    supersededBy: 'Deepest delve', shownOffset: 1,
  },
  { key: 'doomDelves', page: DOOM_PAGE, label: 'Total delves', source: varp(4807), keep: 'max', ceiling: COUNT_CEILING },
  // DOM_LEVEL_1..8_COMPLETIONS (4808..4815), DOM_LEVEL_8_PLUS_COMPLETIONS (4816): completions of level
  // 8 itself, and of every level past it. The log's "Deep delves" is the two together (21 + 11 = 32 on
  // the owner's account), not the 8+ count alone.
  ...DOOM_LEVELS.map((level, i): GameValue => ({
    key: `doomLevel${doomKey(level)}`, page: DOOM_PAGE, label: `Level ${level} completions`,
    source: varp(4808 + i), keep: 'max', ceiling: COUNT_CEILING,
  })),
  // DOM_LEVEL_1..8_BEST_TIME (17759..17766), DOM_LEVEL_8_PLUS_BEST_TIME (17767). In ticks.
  ...DOOM_LEVELS.map((level, i): GameValue => ({
    key: `doomBest${doomKey(level)}`, page: DOOM_PAGE, label: `Level ${level} best time`,
    source: varbit(17759 + i), keep: 'min', ceiling: TIME_CEILING, unit: 'ticks',
  })),
  // COLOSSEUM_HIGHEST_WAVE, TOTAL_COLOSSEUM_WAVES_COMPLETED, COLOSSEUM_KILLTIME_BEST / _LATEST (ticks),
  // COLOSSEUM_GLORY (the best glory; the in-run tally is COLOSSEUM_CURRENT_GLORY). Sol failures
  // (COLOSSEUM_SOL_FAILURES) are deliberately NOT collected.
  { key: 'colosseumHighestWave', page: COLOSSEUM_PAGE, label: 'Highest wave', source: varbit(11410), keep: 'max', ceiling: 12 },
  { key: 'colosseumWaves', page: COLOSSEUM_PAGE, label: 'Waves completed', source: varp(4131), keep: 'max', ceiling: COUNT_CEILING },
  { key: 'colosseumBestKill', page: COLOSSEUM_PAGE, label: 'Best run time', source: varbit(9811), keep: 'min', ceiling: TIME_CEILING, unit: 'ticks' },
  { key: 'colosseumLatestKill', page: COLOSSEUM_PAGE, label: 'Latest run time', source: varbit(9812), keep: 'latest', ceiling: TIME_CEILING, unit: 'ticks' },
  { key: 'colosseumGlory', page: COLOSSEUM_PAGE, label: 'Highest glory', source: varp(4130), keep: 'max', ceiling: COUNT_CEILING },
];

const BY_KEY = new Map(GAME_VALUES.map((v) => [v.key, v]));

export function gameValue(key: string): GameValue | null {
  return BY_KEY.get(key) ?? null;
}

/** What /api/plugin/config ships (`gameValues`): only what the plugin reads. */
export function pluginGameValues(): { key: string; source: GameValueSource }[] {
  return GAME_VALUES.map((v) => ({ key: v.key, source: v.source }));
}

/**
 * Whether a pushed value should replace the stored one, by the value's keep rule. Null `stored` is
 * "nothing yet".
 */
export function gameValueMoves(keep: GameValueKeep, stored: number | null | undefined, value: number): boolean {
  if (keep === 'max') return stored == null || value > stored;
  // A best or latest time of 0 is the game saying "none yet" (or a client not loaded yet): never news.
  if (value <= 0) return false;
  if (keep === 'min') return stored == null || stored <= 0 || value < stored;
  return stored !== value;
}

// ── Per-wave clears, from now on ────────────────────────────────────────────────────────────────

export interface WaveActivity {
  id: string;
  /** The run name the plugin reports (its depth-run tracker's own names). */
  run: string;
  page: string;
  waves: number;
  /** The game's own lifetime total to show beside it, when there is one. */
  lifetimeKey?: string;
}

export const WAVE_ACTIVITIES: WaveActivity[] = [
  { id: 'colosseum', run: 'fortis colosseum', page: COLOSSEUM_PAGE, waves: 12, lifetimeKey: 'colosseumWaves' },
];

/** member_progress key of one wave's clear count. */
export const waveKey = (activity: string, wave: number) => `wave.${activity}.${wave}`;
/** member_progress key holding the start (epoch seconds) of the last run counted, per activity. */
export const waveRunKey = (activity: string) => `waveRun.${activity}`;
/** member_progress key: when per-wave counting began for this member (epoch seconds). */
export const WAVE_SINCE_KEY = 'waveSince';

/** Every key the per-wave counting writes; none of them is accepted from a `progress` row. */
export function isWaveKey(key: string): boolean {
  return key === WAVE_SINCE_KEY || key.startsWith('wave.') || key.startsWith('waveRun.');
}

export interface WaveRun {
  activity: WaveActivity;
  /** First and last wave this run cleared. */
  from: number;
  to: number;
  /** When the run began, epoch seconds: the run's identity, so a retried push counts once. */
  at: number;
}

// Nothing was counted before this feature existed; an older stamp is a broken clock.
const EARLIEST_RUN = Date.UTC(2026, 0, 1) / 1000;

/**
 * The runs of a push we are willing to count: a known activity, waves inside its range, a start
 * time that is neither before 2026 nor in the future. One push carries a handful at most.
 */
export function cleanRuns(raw: unknown, nowMs: number = Date.now()): WaveRun[] {
  if (!Array.isArray(raw)) return [];
  const out: WaveRun[] = [];
  for (const r of raw.slice(0, 10)) {
    if (!r || typeof r !== 'object') continue;
    const { a, from, to, at } = r as { a?: unknown; from?: unknown; to?: unknown; at?: unknown };
    const activity = typeof a === 'string' ? WAVE_ACTIVITIES.find((w) => w.run === a.trim().toLowerCase()) : undefined;
    if (!activity) continue;
    if (!Number.isInteger(from) || !Number.isInteger(to) || typeof at !== 'number' || !Number.isFinite(at)) continue;
    const f = from as number;
    const t = to as number;
    if (f < 1 || t < f || t > activity.waves) continue;
    const sec = Math.floor(at / 1000);
    if (sec < EARLIEST_RUN || sec > nowMs / 1000 + 86_400) continue;
    out.push({ activity, from: f, to: t, at: sec });
  }
  return out;
}

// ── Times read off a log page ──────────────────────────────────────────────────────────────────

/** The plugin marks a header line holding a time with this before its label; the value is centiseconds. */
export const LOG_TIME_MARK = 'cs:';
const LOG_TIME_PREFIX = 'logTime|';
// 100 hours: past any run the log could print.
const LOG_TIME_CEILING = 36_000_000;

/** member_progress key of a time line read off a log page. Page names hold colons, never a pipe. */
export const logTimeKey = (page: string, label: string) => `${LOG_TIME_PREFIX}${page}|${label}`;

/**
 * A page push's counter lines split in two: kill counts, and the time lines (label without the mark,
 * centiseconds), each time inside the ceiling. A time the plugin could not have read is dropped.
 */
/** The only log-page time lines we keep. Anything else a client sends is dropped, so the rows per page stay bounded. */
export const LOG_TIME_LABELS: ReadonlySet<string> = new Set(['personal best']);

export function splitLogTimes(counts: Record<string, unknown>): { counts: Record<string, unknown>; times: { label: string; centis: number }[] } {
  const rest: Record<string, unknown> = {};
  const times: { label: string; centis: number }[] = [];
  for (const [raw, value] of Object.entries(counts)) {
    if (!raw.startsWith(LOG_TIME_MARK)) {
      rest[raw] = value;
      continue;
    }
    const label = raw.slice(LOG_TIME_MARK.length).trim().slice(0, 80);
    if (LOG_TIME_LABELS.has(label.toLowerCase()) && Number.isInteger(value) && (value as number) > 0 && (value as number) <= LOG_TIME_CEILING) {
      times.push({ label, centis: value as number });
    }
  }
  return { counts: rest, times: times.slice(0, 4) };
}

/** Centiseconds as the log prints them: m:ss, h:mm:ss past the hour, hundredths only when there are any. */
export function formatLogTime(centis: number): string {
  const s = Math.floor(centis / 100);
  const c = centis % 100;
  const two = (n: number) => String(n).padStart(2, '0');
  const clock = s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
  return c > 0 ? `${clock}.${two(c)}` : clock;
}

// ── What a collection-log page shows ────────────────────────────────────────────────────────────

/** A tick duration as the game prints it: m:ss.cc, or h:mm:ss.cc past the hour. */
export function formatTicks(ticks: number): string {
  const centis = Math.round(ticks * 60);
  const h = Math.floor(centis / 360_000);
  const m = Math.floor((centis % 360_000) / 6000);
  const s = Math.floor((centis % 6000) / 100);
  const c = centis % 100;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}.${two(c)}` : `${m}:${two(s)}.${two(c)}`;
}

export interface PageFact {
  label: string;
  value: string;
  /** The page's own counter line that supersedes this one when it is held (see GameValue). */
  supersededBy?: string;
  /** 'log': read off the opened collection-log page rather than a game var. */
  from?: 'log';
}

export interface PageGameStats {
  /** Headline numbers from the game itself (lifetime). */
  facts: PageFact[];
  /** Doom's per-level breakdown: lifetime completions and best time per level. */
  levels?: { level: string; clears: number | null; best: string | null }[];
  /** Per-wave clears since tracking began. Never lifetime. */
  waves?: {
    /** ISO date counting began. */
    since: string | null;
    /** The game's own lifetime total beside it, when it keeps one. */
    lifetime: { label: string; value: number } | null;
    cells: { wave: number; clears: number }[];
  };
}

/**
 * Fold a member's stored rows into what each log page shows. Pages with nothing stored are absent,
 * and so is any single number we don't hold — a zero would read as a claim about the account.
 */
export function gameStatsByPage(rows: { key: string; value: number }[]): Record<string, PageGameStats> {
  const held = new Map(rows.map((r) => [r.key, r.value]));
  const out: Record<string, PageGameStats> = {};
  const page = (name: string) => (out[name] ??= { facts: [] });
  const shown = (v: GameValue, value: number) => (v.unit === 'ticks' ? formatTicks(value) : value.toLocaleString('en-US'));

  for (const v of GAME_VALUES) {
    const value = held.get(v.key);
    if (value == null) continue;
    // Doom's per-level rows go in the table below, not the headline.
    if (v.key.startsWith('doomLevel') || v.key.startsWith('doomBest')) continue;
    if ((v.unit === 'ticks' || v.shownOffset != null) && value <= 0) continue;
    page(v.page).facts.push({ label: v.label, value: shown(v, value + (v.shownOffset ?? 0)), ...(v.supersededBy ? { supersededBy: v.supersededBy } : {}) });
  }

  // "Deep delves" as the log counts them: level 8 completions and every level past it, together.
  const level8 = held.get('doomLevel8');
  const past8 = held.get('doomLevel8Plus');
  if (level8 != null && past8 != null) {
    page(DOOM_PAGE).facts.push({ label: 'Deep delves', value: (level8 + past8).toLocaleString('en-US') });
  }

  // Times read off the log pages themselves (the log's "Personal Best" line), in the order held.
  for (const r of rows) {
    if (!r.key.startsWith(LOG_TIME_PREFIX) || r.value <= 0) continue;
    const bar = r.key.indexOf('|', LOG_TIME_PREFIX.length);
    if (bar < 0) continue;
    const label = r.key.slice(bar + 1);
    page(r.key.slice(LOG_TIME_PREFIX.length, bar)).facts.push({
      label: label.charAt(0).toUpperCase() + label.slice(1).toLowerCase(),
      value: formatLogTime(r.value),
      from: 'log',
    });
  }
  const levels = DOOM_LEVELS.map((level) => {
    const clears = held.get(`doomLevel${doomKey(level)}`) ?? null;
    const best = held.get(`doomBest${doomKey(level)}`);
    return { level, clears, best: best != null && best > 0 ? formatTicks(best) : null };
  }).filter((l) => l.clears != null || l.best != null);
  if (levels.length > 0) page(DOOM_PAGE).levels = levels;

  const sinceSec = held.get(WAVE_SINCE_KEY);
  const since = sinceSec != null && sinceSec > 0 ? new Date(sinceSec * 1000).toISOString() : null;
  for (const a of WAVE_ACTIVITIES) {
    const cells: { wave: number; clears: number }[] = [];
    for (let w = 1; w <= a.waves; w++) {
      const clears = held.get(waveKey(a.id, w));
      if (clears != null && clears > 0) cells.push({ wave: w, clears });
    }
    if (cells.length === 0) continue;
    const lifetimeValue = a.lifetimeKey ? held.get(a.lifetimeKey) : undefined;
    page(a.page).waves = {
      since,
      lifetime: a.lifetimeKey && lifetimeValue != null ? { label: gameValue(a.lifetimeKey)!.label, value: lifetimeValue } : null,
      cells,
    };
  }

  for (const [name, stats] of Object.entries(out)) {
    if (stats.facts.length === 0 && !stats.levels && !stats.waves) delete out[name];
  }
  return out;
}
