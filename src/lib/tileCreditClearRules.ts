// Clearing a tile's credits in one go (lib/tileCreditClear does the reads and writes), the pure half.
// No database import, so the rules are testable without Postgres.
//
// WHY. A tile changed from one kind to another keeps every credit it had: a gathering tile turned
// into "Yama Unique" still held its 859 gain credits (no item, 7,673 items between them), read as
// thousands of uniques, and two teams were given the tile off them. An admin needs one action that
// takes a tile's credits away (all of them, one team's, or all but a few picked to keep), and the
// tile editor needs to ask, when a save changes what the tile tracks while credits are on it.

/** One credit as the picker lists it. */
export interface ClearableCredit {
  id: number;
  teamId: number;
  /** The player it counts for (credit player, else who filed it), by enrolment id. */
  playerId: number | null;
  playerName: string | null;
  amount: number;
  itemId: number | null;
  itemName?: string | null;
  createdAt: string;
  imageUrl: string | null;
}

export interface ClearRequest {
  /** One team only, or null for every team. */
  teamId: number | null;
  /** Credits in scope that stay. */
  keepIds: number[];
  /** Platform staff on a finished event: they said they mean to override the lock. */
  overrideLock: boolean;
}

export type ParsedClear = { ok: true; value: ClearRequest } | { ok: false; error: string };

/** A tile can hold thousands of credits; a keep list longer than this is not a pick, it is a mistake. */
export const KEEP_MAX = 5000;

function positiveInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** The request body for POST …/tiles/<id>/credits, or why it is not one. */
export function parseClearRequest(body: unknown): ParsedClear {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Bad body' };
  const b = body as Record<string, unknown>;
  let teamId: number | null = null;
  if (b.teamId != null) {
    teamId = positiveInt(b.teamId);
    if (!teamId) return { ok: false, error: 'teamId must be a team id' };
  }
  const rawKeep = b.keepIds ?? [];
  if (!Array.isArray(rawKeep)) return { ok: false, error: 'keepIds must be a list of credit ids' };
  if (rawKeep.length > KEEP_MAX) return { ok: false, error: `Keep at most ${KEEP_MAX} credits` };
  const keep = new Set<number>();
  for (const v of rawKeep) {
    const id = positiveInt(v);
    if (!id) return { ok: false, error: 'keepIds must be a list of credit ids' };
    keep.add(id);
  }
  return { ok: true, value: { teamId, keepIds: [...keep], overrideLock: b.overrideLock === true } };
}

/**
 * Split the credits in scope into what goes and what stays. A kept id that is not one of them (another
 * tile's, another team's, gone already) makes the whole request wrong: the caller refuses it rather
 * than guess what was meant.
 */
export function partitionCredits(inScope: number[], keepIds: number[]): { remove: number[]; keep: number[]; foreign: number[] } {
  const scope = new Set(inScope);
  const keepSet = new Set(keepIds);
  return {
    remove: inScope.filter((id) => !keepSet.has(id)),
    keep: inScope.filter((id) => keepSet.has(id)),
    foreign: keepIds.filter((id) => !scope.has(id)),
  };
}

/** Would the shared recount (lib/submissions syncDropTileCompletion) touch this tile's completions? */
export function recountsCompletions(tile: { autoTrackDisabled?: number | boolean | null; compete?: string | null }): boolean {
  // A manual tile's completion is staff's mark, and a competitive tile is settled at the end: the
  // recount leaves both alone, so clearing credits never takes those completions away.
  return !tile.autoTrackDisabled && !tile.compete;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * The confirm question, saying exactly what goes:
 *   "Remove all 859 credits on Yama Unique (all teams) and the 2 completions they gave?"
 *   "Remove 857 credits on Yama Unique, keep 2, and the completions that no longer hold?"
 * `completions` is how many completions sit on the cleared teams (null when the tile's completions
 * are not worked out from credits, so nothing about them is said).
 */
export function clearQuestion(opts: { tileLabel: string; remove: number; keep: number; teamName: string | null; completions: number | null }): string {
  const scope = opts.teamName ? `for ${opts.teamName}` : '(all teams)';
  const where = `on ${opts.tileLabel} ${scope}`;
  if (opts.keep === 0) {
    const what = opts.remove === 1 ? `the only credit ${where}` : `all ${plural(opts.remove, 'credit')} ${where}`;
    if (!opts.completions) return `Remove ${what}?`;
    return `Remove ${what} and the ${opts.completions === 1 ? 'completion it gave' : `${plural(opts.completions, 'completion')} they gave`}?`;
  }
  const head = `Remove ${plural(opts.remove, 'credit')} ${where}, keep ${opts.keep.toLocaleString('en-US')}`;
  return opts.completions ? `${head}, and the completions that no longer hold?` : `${head}?`;
}

/** What was done, in one line, for the audit notes and the staff log. */
export function clearLine(opts: { tileLabel: string; teamName: string | null; removed: number; kept: number; completionsRemoved: number }): string {
  const scope = opts.teamName ? `for ${opts.teamName}` : 'for all teams';
  const kept = opts.kept > 0 ? `, kept ${opts.kept.toLocaleString('en-US')}` : '';
  return `Tile ${opts.tileLabel}: cleared ${plural(opts.removed, 'credit')} ${scope}${kept}, ${plural(opts.completionsRemoved, 'completion')} removed`;
}

// ── Quick keep picks in the picker ───────────────────────────────────────────────────────────────

export type KeepPick =
  | { kind: 'with-item' }
  | { kind: 'after'; at: string }
  | { kind: 'player'; playerId: number }
  | { kind: 'with-proof' };

/** The ids a quick pick ticks to keep, among the credits shown. */
export function idsForPick(credits: ClearableCredit[], pick: KeepPick): number[] {
  switch (pick.kind) {
    case 'with-item':
      return credits.filter((c) => c.itemId != null).map((c) => c.id);
    case 'with-proof':
      return credits.filter((c) => !!c.imageUrl).map((c) => c.id);
    case 'player':
      return credits.filter((c) => c.playerId === pick.playerId).map((c) => c.id);
    case 'after': {
      const at = Date.parse(pick.at);
      if (Number.isNaN(at)) return [];
      return credits.filter((c) => stampMs(c.createdAt) > at).map((c) => c.id);
    }
  }
}

/** A stored stamp in either format the tables use ("YYYY-MM-DD HH:MM:SS" UTC, or ISO). */
export function stampMs(s: string): number {
  const t = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? 0 : ms;
}

// ── The tile editor's guard on a change of kind ──────────────────────────────────────────────────

type Payload = Record<string, unknown>;

function sortedList(v: unknown, pick?: (x: unknown) => unknown): string | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  return JSON.stringify(
    v
      .map((x) => (pick ? pick(x) : x))
      .map((x) => (typeof x === 'string' ? x.trim().toLowerCase() : x))
      .sort((a, b) => String(a).localeCompare(String(b))),
  );
}

function scalar(v: unknown): unknown {
  return v === undefined || v === '' ? null : v;
}

/**
 * Does this save change WHAT the tile counts (its kind, the stat, the items, the targets)? Compares the
 * editor's payload as it opened with the payload being saved. Names, points and goals are not a change
 * of kind: the old credits still mean what they meant.
 */
export function trackingChanged(before: Payload, after: Payload): boolean {
  const itemIdOf = (x: unknown) => (x && typeof x === 'object' ? (x as { itemId?: unknown }).itemId ?? null : x);
  const checks: [unknown, unknown][] = [
    [scalar(before.tileType) ?? 'standard', scalar(after.tileType) ?? 'standard'],
    [scalar(before.statType), scalar(after.statType)],
    [scalar(before.trackedStat), scalar(after.trackedStat)],
    [scalar(before.timedActivity), scalar(after.timedActivity)],
    [sortedList(before.trackedItemIds), sortedList(after.trackedItemIds)],
    [sortedList(before.itemRequirements, itemIdOf), sortedList(after.itemRequirements, itemIdOf)],
    [sortedList(before.targetNpcs), sortedList(after.targetNpcs)],
    [sortedList(before.sourceNpcs), sortedList(after.sourceNpcs)],
  ];
  return checks.some(([a, b]) => a !== b);
}

/** Ask "keep them, or clear them?" only when what the tile tracks changed AND it holds credits. */
export function shouldAskAboutCredits(before: Payload | null, after: Payload, creditCount: number): boolean {
  if (!before || creditCount <= 0) return false;
  return trackingChanged(before, after);
}

/** The guard's question. */
export function kindChangeQuestion(creditCount: number): string {
  return `This tile has ${plural(creditCount, 'credit')} from before the change. Keep them, or clear them?`;
}
