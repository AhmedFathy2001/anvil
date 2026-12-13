// Event broadcast mode (/events/<id>/broadcast, /weekly/<id>/broadcast): every team's streams side by
// side and the board beside them. The rules, with no database (lib/broadcast reads and writes).
//
// THE DELAY RULE. A streamer's picture runs their delay behind the game (lib/liveStreamRules liveGate).
// A board that showed a tile done the moment the server credited it would tell viewers what the
// picture hasn't shown yet. So each team's results are held to THAT team's stream delay: the longest
// delay among its streams still playing (a stream that stopped keeps holding until it has played out).
// A team with no stream is shown at the event's own pace (its normal reveal rules, nothing added).
//
// Why the credit time is safe to hold from: a completion is credited AFTER the moment it happened in
// the game (a plugin push lands after the tick, a hiscores read later still), so "credited at + delay"
// is never earlier than "happened at + delay". The stamp is stored to the second, and the plugin's
// tick clock may run a little ahead of ours, hence HOLD_SLACK_MS on top whenever a hold applies.

/** How often the broadcast page asks for the board again. Nothing tells the page when a held result is due: that itself would say one is coming. */
export const BROADCAST_POLL_MS = 5_000;
/** Added to every non-zero hold: the stamp's whole seconds and a plugin clock a little ahead. */
export const HOLD_SLACK_MS = 2_000;
/** A moment's stretch: this long before the completion, and after it (never past what the picture may show). */
export const MOMENT_BEFORE_MS = 20_000;
export const MOMENT_AFTER_MS = 8_000;
/** Samples kept for a held leaderboard: the longest delay (5 min) with room to spare. */
export const SAMPLE_KEEP_MS = 10 * 60_000;

export interface HoldStream {
  /** The team the streamer plays on (null: not placed on a team, holds nothing). */
  teamId: number | null;
  delayMs: number;
  /** Stopped and played out (lib/liveStreamRules streamOver): its picture can't run behind any more. */
  over: boolean;
}

/** Each team's hold (ms): the longest delay of its streams still playing. Teams with none are absent (hold 0). */
export function teamHolds(streams: readonly HoldStream[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const s of streams) {
    if (s.teamId == null || s.over) continue;
    const d = Math.max(0, s.delayMs);
    out.set(s.teamId, Math.max(out.get(s.teamId) ?? 0, d));
  }
  return out;
}

/** The hold a team gets for a stream this viewer may not see: the longest delay there is, whatever that stream's own. */
export const HIDDEN_HOLD_MS = 300_000;

/**
 * A viewer's holds. `release` times results: the longest delay of the team's streams this viewer may
 * see, or HIDDEN_HOLD_MS whenever a stream they may not see is playing (so the wait never tells that
 * stream's delay). `display` is what the page may say: from the streams it shows only, so nothing on
 * the page tells that a hidden stream exists.
 */
export function viewerHolds(streams: readonly (HoldStream & { visible: boolean })[]): { release: Map<number, number>; display: Map<number, number> } {
  const display = teamHolds(streams.filter((s) => s.visible));
  const release = new Map(display);
  for (const s of streams) if (!s.visible && !s.over && s.teamId != null) release.set(s.teamId, Math.max(release.get(s.teamId) ?? 0, HIDDEN_HOLD_MS));
  return { release, display };
}

/** When a result credited at `atMs` may show, under a hold of `holdMs`. */
export function releaseAt(atMs: number, holdMs: number): number {
  return holdMs > 0 ? atMs + holdMs + HOLD_SLACK_MS : atMs;
}

/** The results that may show now: each held to its own team's hold. A row with no time is held while its team has one. */
export function releasedNow<T extends { teamId: number; atMs: number | null }>(rows: readonly T[], holds: ReadonlyMap<number, number>, now: number): T[] {
  return rows.filter((r) => {
    const hold = holds.get(r.teamId) ?? 0;
    if (hold <= 0) return true;
    return r.atMs != null && releaseAt(r.atMs, hold) <= now;
  });
}

// ── A leaderboard held to the delay ────────────────────────────────────────────────────────────────
//
// A boss-of-the-week count has no per-kill time to hold from, only "the value now". So the server
// keeps a sample each time it sees a value change (lib/broadcast heldValues), stamped when it was
// SEEN, which is never earlier than when it changed. A held row shows the newest value seen at least
// its hold ago; when nothing that old is known yet (just after the stream started, or the server
// started), it shows nothing rather than guess.

export interface Sample {
  value: number;
  seenAtMs: number;
}

/** The value to show under a hold, from samples in any order; null when none is old enough. */
export function heldSample(samples: readonly Sample[], holdMs: number, now: number): number | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => b.seenAtMs - a.seenAtMs);
  if (holdMs <= 0) return sorted[0].value;
  const cut = now - holdMs - HOLD_SLACK_MS;
  const hit = sorted.find((s) => s.seenAtMs <= cut);
  return hit ? hit.value : null;
}

/** Whether a new sample is worth writing: the value changed from the newest one held (or none is). */
export function sampleNeeded(newest: Sample | null | undefined, value: number): boolean {
  return !newest || newest.value !== value;
}

/** Samples a subject may drop: older than the keep window, but never the newest one at or before it (it is still the answer for a long hold). */
export function samplesToDrop<T extends Sample>(samples: readonly T[], now: number): T[] {
  const cut = now - SAMPLE_KEEP_MS;
  const old = samples.filter((s) => s.seenAtMs < cut).sort((a, b) => b.seenAtMs - a.seenAtMs);
  return old.slice(1);
}

// ── Which streams go on the page ───────────────────────────────────────────────────────────────────

export interface BroadcastStreamFacts {
  visibility: 'public' | 'clan' | 'link';
  clanId: number | null;
  /** The streamer is banned or erased, or staff took the stream off the lists. */
  ownerHidden: boolean;
  hiddenByStaff: boolean;
}

/**
 * Whether a stream shows on a broadcast page. Never a link-only stream (found only by its key), nor a
 * hidden streamer's. A clan-only stream stays off a PUBLIC event's page, and shows on any other only
 * to people inside that clan (lib/liveStreamRules listable says the same for Live now).
 */
export function streamShown(s: BroadcastStreamFacts, ctx: { eventPublic: boolean; insiderOf: ReadonlySet<number> }): boolean {
  if (s.ownerHidden || s.hiddenByStaff || s.visibility === 'link') return false;
  if (s.visibility === 'public') return true;
  return !ctx.eventPublic && s.clanId != null && ctx.insiderOf.has(s.clanId);
}

// ── A moment's stretch ─────────────────────────────────────────────────────────────────────────────

/** The stretch (epoch ms) to replay a result credited at `atMs`, never past `gateMs` (what the picture may show now). Null when nothing is showable. */
export function momentStretch(atMs: number, gateMs: number): { from: number; to: number } | null {
  const from = atMs - MOMENT_BEFORE_MS;
  const to = Math.min(atMs + MOMENT_AFTER_MS, gateMs);
  return to > from ? { from, to } : null;
}

// ── Words ──────────────────────────────────────────────────────────────────────────────────────────

/** The header's note on the hold: one delay for everyone, or each team's own. Null when no team is held. */
export function holdNote(holds: ReadonlyMap<number, number>): string | null {
  const vals = [...holds.values()].filter((v) => v > 0);
  if (!vals.length) return null;
  const first = vals[0];
  if (vals.every((v) => v === first)) return `Board follows the ${Math.round(first / 1000)} s delay`;
  return 'Board follows each team’s stream delay';
}

/** "4 teams, 6 streams". */
export function countLine(teams: number, streams: number): string {
  const t = teams === 1 ? '1 team' : `${teams} teams`;
  const s = streams === 1 ? '1 stream' : `${streams} streams`;
  return `${t}, ${s}`;
}

/** "41:12 into the stream" from the stream's first tick and the moment. */
export function intoStream(startMs: number, atMs: number): string {
  const s = Math.max(0, Math.floor((atMs - startMs) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')} into the stream`;
}

/** Of two board answers, the results that are new in the second (for the toast and the tile flash). */
export function newlyDone<T extends { id: number }>(before: readonly T[] | null, after: readonly T[]): T[] {
  if (!before) return [];
  const had = new Set(before.map((r) => r.id));
  return after.filter((r) => !had.has(r.id));
}
