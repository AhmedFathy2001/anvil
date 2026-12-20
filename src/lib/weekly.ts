import { db } from '@/db';
import { competitionMayEnter } from '@/lib/hiscoresMembers';
import { hiscoresSwitches } from '@/lib/hiscoresMembersDb';
import { getSetting } from '@/lib/settings';
import { accounts, clanMemberships, clanRoster, pendingRenames, playerSnapshots, weeklyCompetitionClans, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { findRosterSeat, updateAccountOfSeat } from '@/lib/roster';
import { rosterClanSeat } from '@/lib/seatScope';
import { sweepSeatsSql } from '@/lib/weeklyGuests';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { fetchHiscoresOnce, fetchSnapshotWithRetry, type HiscoresSnapshot } from '@/lib/hiscores';
import { normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { checkRateSpike, describeRateSpike } from '@/lib/gainsValidation';
import { log } from '@/lib/logger';

// Re-exported for callers that still reference the type via '@/lib/weekly'.
export type { HiscoresSnapshot };

// Legacy clan-wide "include guests" toggle. Enrollment no longer reads it — each competition
// carries its own `includeGuests` flag (set on the create form, default on) — but it still seeds
// that form's initial state for clans that set it, so an admin who deliberately excluded guests
// doesn't get them back by surprise on the next comp they create.
const WEEKLY_TRACK_GUESTS_KEY = 'weekly_track_guests';

export async function defaultIncludeGuests(clanId: number): Promise<boolean> {
  const value = await getSetting(clanId, WEEKLY_TRACK_GUESTS_KEY);
  // Only an explicit "off" opts out; unset means include, which is the new default.
  return !(value === 'false' || value === '0');
}

/**
 * Enroll every active clan member into a competition. The pool comes from the
 * plugin-synced clan roster (`clan_members` with `left_at IS NULL`). Discord
 * login is NOT required — weekly comps are clan-wide by design, so nobody has
 * to opt in: the roster IS the entry list.
 *
 * Guests (`is_guest = 1`) come along when the competition's own `includeGuests`
 * flag is set, which is the default for new comps. Turn it off at creation for
 * a members-only comp; either way an admin can still add or remove individuals
 * through the participants endpoint.
 */
export async function enrollAllPlayers(competitionId: number) {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const comp = await db.query.weeklyCompetitions.findFirst({
    where: eq(weeklyCompetitions.id, competitionId),
    columns: { includeGuests: true, clanId: true, hostEntrants: true },
  });
  // A comp that vanished between scheduling and this call has nobody to enroll.
  if (!comp) return 0;
  // 'selected': the host enters only the people an admin adds — no roster sweep for the host side.
  if (comp.hostEntrants === 'selected') {
    try {
      const teams = await import('@/lib/competitionTeamsDb');
      const n = await teams.enrollPartnerClans(competitionId);
      await teams.placeLateJoiners(competitionId);
      return n;
    } catch (err) {
      log.warn('weekly.team-enroll-fail', { competitionId }, err);
      return 0;
    }
  }
  // Skip unranked/banned/archived members — re-enrolling them just re-creates rows the
  // cron will immediately quarantine. They become eligible again when a re-probe job
  // (or manual mod action) flips status back to 'active'.
  // WHOSE roster. This read had a blanket "the caller already settled the clan" suppression on it,
  // which is true of the COMPETITION and says nothing about the roster: the query below names no
  // clan, so on one database holding many it enrolled every active seat on the platform into one
  // clan's competition. It put 272 of LFL's members onto The AFK Spot's Boss of the Week within
  // seconds of the two clans sharing a database, and the standings read as if that were the truth.
  const baseClause = and(
    eq(clanRoster.clanId, comp.clanId),
    isNull(clanRoster.leftAt),
    eq(clanRoster.status, 'active'),
    // An event player's seat is not on the roster, guests included or not: never enrolled.
    rosterClanSeat(),
  );
  // Members always; guests by the competition's setting — all of them, only members' alts, or none
  // (lib/weeklyGuests).
  const whereClause = and(baseClause, sweepSeatsSql(comp.includeGuests));

  // The clan predicate is spelled out HERE rather than only inside whereClause, so the rule that
  // exists to catch an unscoped roster read can actually see it. It was hidden in a variable, and a
  // blanket suppression stood in its place — which is how this query came to enrol every seat on the
  // platform into one clan's competition. Repeating one condition is a cheap price for the check
  // being real.
  const seats = await db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn, claimedAt: clanRoster.claimedAt, optOut: accounts.hiscoresOptOutAt })
    .from(clanRoster)
    .innerJoin(accounts, eq(accounts.id, clanRoster.accountId))
    .where(and(eq(clanRoster.clanId, comp.clanId), whereClause));
  // Names not on Anvil count from their hiscores readings only while the clan allows it, and never
  // once they asked to be left out (lib/hiscoresMembers).
  const switches = await hiscoresSwitches(comp.clanId);
  const activeMembers = seats.filter((m) =>
    competitionMayEnter({ claimed: m.claimedAt != null, clanReads: switches.reads, clanCompetitions: switches.competitions, optedOut: m.optOut != null }),
  );

  // Count only rows actually inserted (not conflicts that hit the unique index) so
  // callers can tell "did anyone new join this comp on this run". .returning() yields
  // an empty array when onConflictDoNothing suppresses the insert.
  let enrolled = 0;
  for (const m of activeMembers) {
    try {
      const inserted = await db
        .insert(weeklyParticipants)
        .values({
          competitionId,
          clanMemberId: m.id,
          rsn: m.rsn,
          rsnNormalized: normalizeRsn(m.rsn),
        })
        .onConflictDoNothing()
        .returning({ id: weeklyParticipants.id });
      if (inserted.length > 0) enrolled++;
    } catch {
      // Skip on conflict/error — keep counting what we could add
    }
  }
  // Team competitions (lib/competitionTeamsDb): clan vs clan enrols the partner clans' rosters too,
  // and a teams competition drops late joiners into the smallest team. Both no-op in solo mode.
  // Imported lazily — that module reads countsTowardLeaderboard from this one.
  try {
    const teams = await import('@/lib/competitionTeamsDb');
    enrolled += await teams.enrollPartnerClans(competitionId);
    await teams.placeLateJoiners(competitionId);
  } catch (err) {
    log.warn('weekly.team-enroll-fail', { competitionId }, err);
  }
  return enrolled;
}

/**
 * Light-weight reachability probe — used by the cron's re-probe pass to lift
 * `unranked` members back to `active` when they reappear on hiscores. Reuses the
 * shared snapshot fetch (osrs-json-hiscores doesn't expose a HEAD-like check) but
 * doesn't read any metric, so callers can ignore the parsed payload.
 */
export async function probeRsnReachable(rsn: string): Promise<'reachable' | 'unranked' | 'transient'> {
  const result = await fetchSnapshotWithRetry(rsn);
  return result.kind === 'value' ? 'reachable' : result.kind;
}

/**
 * The same probe, for an account we already know: 'different' when the name answers with LESS overall
 * XP than the account last had — XP never goes down, so the name now belongs to someone else (its
 * player renamed and a stranger took it). Reviving on 'reachable' alone put the stranger's stats
 * back into the original character's events.
 */
export async function probeRsnForAccount(
  rsn: string,
  lastKnownXp: number | null,
): Promise<'reachable' | 'unranked' | 'transient' | 'different'> {
  const result = await fetchSnapshotWithRetry(rsn);
  if (result.kind !== 'value') return result.kind;
  const xp = result.snapshot.skills?.overall?.xp;
  if (typeof lastKnownXp === 'number' && lastKnownXp > 0 && typeof xp === 'number' && xp > 0 && xp < lastKnownXp) {
    return 'different';
  }
  return 'reachable';
}

/**
 * Tagged result for a weekly metric read. The value/unranked/error separation lets the caller react
 * differently to "the account isn't on hiscores" (terminal — flip status to unranked,
 * stop wasting future cron slots) vs "the call broke transiently" (retry next tick).
 *
 * `snapshot` is the full hiscores response — included on success so callers can
 * persist a player_snapshots row in the same trip (no second hiscores call needed).
 *
 * These three moved to `lib/weeklyMetric`, which is pure, so the hiscores' -1 "unranked" convention
 * could be pinned by a test instead of by every caller remembering to floor it. Re-exported here
 * because this is where all thirteen call sites already look for them.
 */
import { readMetricFromSnapshot } from '@/lib/weeklyMetric';
import { ADJUSTED_CURRENT } from '@/lib/weeklyGain';
import type { CompetitionType, FetchResult } from '@/lib/weeklyMetric';

export { readMetricFromSnapshot };
export type { CompetitionType, FetchResult };

/**
 * Fetch a participant's stat value from OSRS Hiscores. Bounded with a timeout and one
 * retry — distinguishes terminal (`unranked`) from transient failures so the cron can
 * stop chasing dead RSNs. Thin wrapper: one shared fetch, then extract the metric.
 */
export async function fetchParticipantStat(
  rsn: string,
  type: CompetitionType,
  metric: string,
): Promise<FetchResult> {
  const result = await fetchSnapshotWithRetry(rsn);
  if (result.kind !== 'value') return result;
  return readMetricFromSnapshot(result.snapshot, type, metric);
}

export interface WeeklyValueUpdate {
  participantId: number;
  /** An item hunt / Boss Rush seat: its gains are logged with their time (value_log). */
  hunt?: boolean;
  /** The split read off the hiscores alone (no live overlay), kept apart for the rush's kill check. */
  hiscoresParts?: Record<string, number> | null;
  type: CompetitionType;
  metric: string;
  /** Freshly observed ABSOLUTE value: effective max(hiscores, live) from the sweep, or the pushed live value. */
  value: number;
  baselineValue: number | null;
  currentValue: number | null;
  lastUpdated: string | null;
  /**
   * true (sweep) captures a first baseline when none exists — set to `value`, which the sweep passes as
   * max(hiscores, live) so a mid-session logout flush is absorbed into the baseline (gain starts at 0).
   * false (live push) skips a baseline-less row entirely: the first big push before any hiscores read
   * must NOT become the baseline (it would zero out the whole session), so the sweep sets it instead.
   */
  allowFirstCapture: boolean;
  /** Competition start — the elapsed-time anchor for the implausible-gain check (cumulative gain
   *  over comp time, not the sweep interval). Null skips the check. */
  competitionStartIso?: string | null;
  now?: string;
  /** Each key's count behind `value`, for a metric over several bosses or skills (lib/weeklyMetric effectiveMetricParts). */
  parts?: Record<string, number> | null;
}

export type WeeklyValueOutcome =
  | 'first-captured'
  | 'updated'
  | 'negative-ignored'
  | 'skipped-no-baseline'
  | 'unchanged';

/**
 * Apply one freshly-observed absolute stat value to a weekly participant. The single definition of
 * "credit a weekly gain", shared by the unified hiscores sweep AND the real-time plugin live-push, so
 * both move SOTW/BOTW identically: negative-gain guard (never overwrite a higher value with a lower —
 * post-rename takeover), stale-baseline spike flag (flag, never clamp), and a monotonic currentValue
 * written with an atomic MAX so a concurrent sweep/push can't lose an update. Does NOT write
 * player_snapshots — the sweep does that separately when it holds the full snapshot.
 */
export async function applyWeeklyValue(u: WeeklyValueUpdate): Promise<{ outcome: WeeklyValueOutcome; flagged: boolean }> {
  const nowIso = u.now ?? new Date().toISOString();

  if (u.baselineValue === null) {
    // No baseline yet. The sweep captures baseline = current = value (max(hiscores, live)); the live
    // push refuses (would zero the session) and defers to the sweep.
    if (!u.allowFirstCapture) return { outcome: 'skipped-no-baseline', flagged: false };
    await db
      .update(weeklyParticipants)
      .set({ baselineValue: u.value, currentValue: u.value, lastUpdated: nowIso, ...(u.parts ? { baselineParts: u.parts, currentParts: u.parts } : {}) })
      .where(eq(weeklyParticipants.id, u.participantId));
    return { outcome: 'first-captured', flagged: false };
  }

  // A LIVE PUSH that moves nothing writes nothing. The plugin re-sends what it already sent on every
  // debounce cycle, and each one rewrote the row just to bump lastUpdated — the sweep's queue order,
  // which a push has no business advancing (the sweep's own visits still do, below).
  if (!u.allowFirstCapture && u.currentValue !== null && u.value <= u.currentValue) {
    return { outcome: 'unchanged', flagged: false };
  }

  // Negative-gains guard: a lower fetched value than stored almost always means a different account
  // now holds this RSN (post-rename takeover) — bump lastUpdated to advance the queue, keep prior progress.
  if (u.currentValue !== null && u.value < u.currentValue) {
    await db.update(weeklyParticipants).set({ lastUpdated: nowIso }).where(eq(weeklyParticipants.id, u.participantId));
    return { outcome: 'negative-ignored', flagged: false };
  }

  const updates: Record<string, unknown> = {
    // Atomic monotonic max — race-safe when a sweep and a live push write between each other's read/write.
    // GREATEST, not max(): max() is an AGGREGATE in Postgres and would not take two scalars.
    currentValue: sql`greatest(coalesce(${weeklyParticipants.currentValue}, 0), ${u.value})`,
    lastUpdated: nowIso,
    // The split behind the new sum. Written with it, so the two never describe different moments.
    ...(u.parts ? { currentParts: u.parts } : {}),
    // A row captured before the split was kept (or whose start staff set by hand) has no per-key
    // start. While nothing has been gained yet the split now IS the start, so it is adopted; a row
    // already ahead of its start stays without one rather than guess.
    ...(u.parts && u.baselineValue !== null && u.value === u.baselineValue
      ? { baselineParts: sql`coalesce(${weeklyParticipants.baselineParts}, ${JSON.stringify(u.parts)}::jsonb)` }
      : {}),
  };
  // The gain moved: stamp when, for the team/clan "who reached the total first" tie-break
  // (lib/competitionTeams). A re-read of the same value leaves it alone.
  if (u.currentValue === null || u.value > u.currentValue) updates.gainAt = nowIso;
  // A hunt (a Boss Rush) keeps WHEN each gain was seen: a rush scores in time order. The gain is
  // read off the row as it stands (old value in SET), so a sweep and a push seeing one rise log it once.
  if (u.hiscoresParts) updates.hiscoresParts = u.hiscoresParts;
  if (u.hunt) {
    const at = Date.parse(nowIso);
    updates.valueLog = sql`case when ${u.value} > coalesce(${weeklyParticipants.currentValue}, 0) then coalesce(${weeklyParticipants.valueLog}, '[]'::jsonb) || jsonb_build_array(jsonb_build_array(${at}::bigint, ${u.value} - coalesce(${weeklyParticipants.currentValue}, 0))) else ${weeklyParticipants.valueLog} end`;
  }

  // Flag an implausible CUMULATIVE gain — one that couldn't be earned in the elapsed comp time (a
  // stale baseline that swept pre-event XP into the gain). Measured over the comp, NOT the sweep
  // interval, so an honest logout flush isn't false-flagged. Flag — never clamp — so an admin
  // corrects the baseline by hand. Only set, never clear here.
  let flagged = false;
  if (u.baselineValue !== null) {
    const spike = checkRateSpike({
      type: u.type,
      metric: u.metric,
      gained: u.value - u.baselineValue,
      sinceIso: u.competitionStartIso ?? null,
      toIso: nowIso,
    });
    if (spike.flagged) {
      updates.flagged = 1;
      updates.flagReason = describeRateSpike(u.type, spike);
      flagged = true;
    }
  }
  await db.update(weeklyParticipants).set(updates).where(eq(weeklyParticipants.id, u.participantId));
  return { outcome: 'updated', flagged };
}

/**
 * Persist a player's stats for one competition. We keep exactly two rows per
 * (member, competition):
 *   - 'baseline': inserted once on the member's first tick in the competition, then frozen.
 *   - 'current':  upserted every tick — overwritten with the latest stats until the event ends.
 *
 * This bounds player_snapshots at 2 rows per member per competition (the unbounded
 * append-per-tick model is what ballooned the table to 260k rows / 1.2GB). Best-effort:
 * callers don't fail the surrounding fetch loop when this errors. `overallXp` is denormalized
 * out of the JSON payload for cheap ORDER BY and the rename detector's "latest XP" probe.
 */
export async function writePlayerSnapshot(
  accountId: number,
  weeklyCompetitionId: number,
  snapshot: HiscoresSnapshot,
): Promise<void> {
  const rawOverall = snapshot.skills?.overall?.xp;
  const overallXp = typeof rawOverall === 'number' ? rawOverall : null;
  const payload = JSON.stringify(snapshot);
  try {
    // Baseline: write once, never touch again (ON CONFLICT DO NOTHING freezes it).
    await db
      .insert(playerSnapshots)
      .values({ accountId, weeklyCompetitionId, kind: 'baseline', payload, overallXp })
      .onConflictDoNothing();

    // Current: one row per (member, competition), overwritten each tick. The setWhere guard
    // skips the write entirely when the stats are byte-identical to what's already stored, so
    // an idle player costs nothing.
    await db
      .insert(playerSnapshots)
      .values({ accountId, weeklyCompetitionId, kind: 'current', payload, overallXp })
      .onConflictDoUpdate({
        target: [playerSnapshots.accountId, playerSnapshots.weeklyCompetitionId, playerSnapshots.kind],
        set: { payload, overallXp, capturedAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` },
        setWhere: ne(playerSnapshots.payload, payload),
      });
  } catch (err) {
    log.warn('player-snapshots.write-fail', { accountId, weeklyCompetitionId }, err);
  }
}

export interface LeaderboardEntry {
  rsn: string;
  baselineValue: number | null;
  currentValue: number | null;
  gained: number;
  /** Staff corrected the gain (lib/weeklyCorrections): the board says so. */
  adjusted?: boolean;
}

/**
 * Propagate an in-game rename into active weekly_participants. Without this, an old RSN
 * stays enrolled (and the hiscores lookup 404s forever), while the next plugin enroll under
 * the new RSN inserts a second row — leaving the clan_member tracked twice with neither
 * row accumulating progress.
 *
 * If both old and new rows exist in a comp, the new row wins; any baseline from the old
 * row is transferred only when the new row hasn't fetched yet. The old row is then deleted.
 * If only the old row exists, we rename it in place.
 */
export async function applyRenameToActiveWeeklyParticipants(
  clanMemberId: number,
  oldRsn: string,
  newRsn: string,
): Promise<void> {
  const oldNorm = normalizeRsn(oldRsn);
  const newNorm = normalizeRsn(newRsn);
  if (oldNorm === newNorm) return;

  // THE SEAT'S OWN CLAN ONLY. This used to walk every active competition on the platform and move
  // any row carrying the old name onto this seat — so a rename in one clan re-pointed another clan's
  // row at a seat that clan does not have, and its prize could then be reserved for that stranger.
  // A character seated in two clans is renamed once per seat (lib/characterRename), each call
  // touching its own clan's rows.
  const [seat] = await db
    .select({ clanId: clanMemberships.clanId })
    .from(clanMemberships)
    .where(eq(clanMemberships.id, clanMemberId))
    .limit(1);
  if (!seat) return;

  // Competitions this clan runs, plus clan-vs-clan ones it accepted a place in.
  const partnered = db
    .select({ id: weeklyCompetitionClans.competitionId })
    .from(weeklyCompetitionClans)
    .where(and(eq(weeklyCompetitionClans.clanId, seat.clanId), eq(weeklyCompetitionClans.status, 'accepted')));
  const activeComps = await db
    .select({ id: weeklyCompetitions.id, clanId: weeklyCompetitions.clanId })
    .from(weeklyCompetitions)
    .where(
      and(
        eq(weeklyCompetitions.status, 'active'),
        or(eq(weeklyCompetitions.clanId, seat.clanId), inArray(weeklyCompetitions.id, partnered)),
      ),
    );

  for (const comp of activeComps) {
    // And inside a shared competition, only this clan's side of it. A row's clan is its own
    // `clanId`, or the host's when that is null (db/schema weeklyParticipants.clanId).
    const ourSide =
      comp.clanId === seat.clanId
        ? or(isNull(weeklyParticipants.clanId), eq(weeklyParticipants.clanId, seat.clanId))
        : eq(weeklyParticipants.clanId, seat.clanId);
    const oldRow = await db.query.weeklyParticipants.findFirst({
      where: and(
        eq(weeklyParticipants.competitionId, comp.id),
        eq(weeklyParticipants.rsnNormalized, oldNorm),
        ourSide,
      ),
    });
    if (!oldRow) continue;

    const newRow = await db.query.weeklyParticipants.findFirst({
      where: and(
        eq(weeklyParticipants.competitionId, comp.id),
        eq(weeklyParticipants.rsnNormalized, newNorm),
        ourSide,
      ),
    });

    if (newRow) {
      if (newRow.baselineValue === null && oldRow.baselineValue !== null) {
        await db
          .update(weeklyParticipants)
          .set({
            baselineValue: oldRow.baselineValue,
            currentValue: oldRow.currentValue,
            lastUpdated: oldRow.lastUpdated,
            clanMemberId,
          })
          .where(eq(weeklyParticipants.id, newRow.id));
      } else if (newRow.clanMemberId !== clanMemberId) {
        await db
          .update(weeklyParticipants)
          .set({ clanMemberId })
          .where(eq(weeklyParticipants.id, newRow.id));
      }
      await db.delete(weeklyParticipants).where(eq(weeklyParticipants.id, oldRow.id));
    } else {
      await db
        .update(weeklyParticipants)
        .set({ rsn: newRsn, rsnNormalized: newNorm, clanMemberId })
        .where(eq(weeklyParticipants.id, oldRow.id));
    }
  }
}

// =============================================================================
// Rename request flow
// =============================================================================
//
// User submits "I renamed in-game" → we capture an old-name snapshot at submit
// time and queue the request. The hourly cron's reviewer pass picks a few off
// the queue, fetches the new name, runs the negative-gains heuristic, and
// auto-approves or denies. Approval propagates the rename into clan_members
// and any active weekly_participants via applyRenameToActiveWeeklyParticipants.
//
// This covers the gap where the RuneLite plugin's accountHash-based detection
// never fires (user renamed and didn't re-open the plugin) — without it, the
// clan_members row 404s every cron tick forever and the user silently falls
// off leaderboards.

export interface SubmitRenameInput {
  clanMemberId: number;
  newRsn: string;
  submittedByUserId: number | null;
}

export type SubmitRenameResult =
  | { ok: true; id: number }
  | { ok: false; reason: string };

export async function submitRenameRequest(input: SubmitRenameInput): Promise<SubmitRenameResult> {
  const newRsn = sanitizeRsn(input.newRsn);
  if (!newRsn) return { ok: false, reason: 'new RSN is required' };
  if (newRsn.length > 12) return { ok: false, reason: 'RSN must be 12 characters or fewer' };

  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const cm = await findRosterSeat(eq(clanRoster.id, input.clanMemberId));
  if (!cm) return { ok: false, reason: 'clan member not found' };

  const newRsnNormalized = normalizeRsn(newRsn);
  if (newRsnNormalized === cm.rsnNormalized) {
    return { ok: false, reason: 'new RSN matches the current one — nothing to change' };
  }

  // Refuse duplicate pending row for the same (member, new-name) — the existing
  // submission will move through the reviewer on its own.
  const duplicate = await db.query.pendingRenames.findFirst({
    where: and(
      eq(pendingRenames.clanMemberId, input.clanMemberId),
      eq(pendingRenames.newRsnNormalized, newRsnNormalized),
      eq(pendingRenames.status, 'pending'),
    ),
  });
  if (duplicate) return { ok: false, reason: 'a pending request for this rename already exists' };

  // Snapshot the OLD name's hiscores at submission time. If the old name 404s
  // already (rename happened a while back), we still accept the submission —
  // the reviewer just won't have a gains-check baseline and will fall back to
  // the lighter heuristic (new name reachable + no conflicting clan_member).
  let oldSnapshotJson = '{}';
  try {
    const stats = await fetchHiscoresOnce(cm.rsn);
    oldSnapshotJson = JSON.stringify(stats);
  } catch {
    // intentional — see comment above
  }

  const inserted = await db
    .insert(pendingRenames)
    .values({
      clanMemberId: input.clanMemberId,
      oldRsn: cm.rsn,
      newRsn,
      oldRsnNormalized: cm.rsnNormalized,
      newRsnNormalized,
      oldSnapshot: oldSnapshotJson,
      submittedByUserId: input.submittedByUserId,
    })
    .returning({ id: pendingRenames.id });

  // ANVIL DECIDES. A rename changes the character in every clan it plays in, so it goes to platform
  // staff (/staff/reports) with the evidence attached — not to an automatic reviewer, and not to a
  // clan. Approving it there renames the character and absorbs any duplicate a roster sync made
  // under the new name (lib/characterRename), then answers this row.
  const evidence: string[] = [];
  try {
    const now = await fetchHiscoresOnce(newRsn);
    const oldStats = JSON.parse(oldSnapshotJson) as HiscoresSnapshot | Record<string, never>;
    const oldXp = (oldStats as HiscoresSnapshot).skills?.overall?.xp ?? cm.statsOverallXp ?? null;
    const newXp = now.skills?.overall?.xp ?? null;
    evidence.push(`${newRsn} is on the hiscores${typeof newXp === 'number' ? ` with ${newXp.toLocaleString()} XP` : ''}.`);
    if (typeof oldXp === 'number' && typeof newXp === 'number') {
      evidence.push(newXp >= oldXp ? `That is at least the ${oldXp.toLocaleString()} XP last seen on ${cm.rsn} — consistent with a rename.` : `That is LESS than the ${oldXp.toLocaleString()} XP last seen on ${cm.rsn} — probably a different account.`);
    }
    if (detectNegativeGains(oldStats, now)) evidence.push('Some skills went DOWN versus the old name — likely a different account.');
  } catch {
    evidence.push(`${newRsn} could not be found on the hiscores (yet).`);
  }
  const { fileCharacterReport } = await import('@/lib/characterReports');
  await fileCharacterReport({
    accountId: cm.accountId,
    clanId: cm.clanId,
    reportedByUserId: input.submittedByUserId,
    kind: 'rename',
    requestedRsn: newRsn,
    body: `The player says ${cm.rsn} is now ${newRsn}. ${evidence.join(' ')}`,
  });

  return { ok: true, id: inserted[0].id };
}

interface HiscoresSkillEntry {
  rank: number;
  level: number;
  xp: number;
}

/**
 * Per-skill negative-gain check. If any skill XP on the new name is *lower* than
 * what we captured for the old name at submission time, a different account has
 * almost certainly taken the old name — block the rename.
 *
 * Tolerates skills that exist in one snapshot but not the other (hiscores
 * occasionally drops sub-rank-2M players from listings, mostly slayer/farming
 * at very low levels).
 */
function detectNegativeGains(
  oldSnapshot: HiscoresSnapshot | Record<string, never>,
  newStats: HiscoresSnapshot,
): boolean {
  const oldSkills = (oldSnapshot as HiscoresSnapshot).skills;
  if (!oldSkills || typeof oldSkills !== 'object') return false;
  for (const [name, raw] of Object.entries(oldSkills)) {
    const oldXp = (raw as HiscoresSkillEntry)?.xp;
    const newXp = newStats.skills?.[name]?.xp;
    if (typeof oldXp !== 'number' || typeof newXp !== 'number') continue;
    if (newXp < oldXp) return true;
  }
  return false;
}

// The automatic reviewer that lived here (reviewPendingRenames / approveRename) is gone: renames are
// decided by Anvil staff from /staff/reports (see submitRenameRequest), and the confident
// roster-split ones are healed by the cron (lib/renameDetection applyConfidentRenames). Its approval
// step had never worked — it UPDATEd accounts filtered on a clan_memberships column.

/**
 * SQL predicate for "this participant still counts": no clan link (a manually-added guest),
 * or their clan_member hasn't left, or an admin set keepIfLeft to force-include them. Shared by
 * every leaderboard/headcount surface so the plugin, website, and public pages agree on who's in.
 */
export const countsTowardLeaderboard = () =>
  and(
    // Opted out of this competition (lib/competitionTeamsDb setOptOut): off every board.
    eq(weeklyParticipants.optedOut, false),
    or(
      isNull(weeklyParticipants.clanMemberId),
      isNull(clanRoster.leftAt),
      eq(weeklyParticipants.keepIfLeft, 1),
    ),
  )!;

/**
 * Participants whose standings should count for a competition — everyone enrolled minus those
 * whose clan_member has left the CC (unless overridden). Drives the leaderboard and the headcount.
 */
export async function getEffectiveParticipants(competitionId: number) {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  return db
    .select({
      id: weeklyParticipants.id,
      rsn: weeklyParticipants.rsn,
      baselineValue: weeklyParticipants.baselineValue,
      currentValue: ADJUSTED_CURRENT,
      // Staff gain corrections (lib/weeklyCorrections), already inside currentValue: boards mark the row.
      gainAdjust: weeklyParticipants.gainAdjust,
      // The split of a sum over several bosses or skills (lib/weeklyMetric gainParts); null otherwise.
      baselineParts: weeklyParticipants.baselineParts,
      currentParts: weeklyParticipants.currentParts,
      // An item hunt's per-row stats at the start and now (lib/huntRowStats); null otherwise.
      huntBaseline: weeklyParticipants.huntBaseline,
      huntCurrent: weeklyParticipants.huntCurrent,
      // Carried so a board can join a participant to their daily history and mark a stale baseline.
      // computeLeaderboard ignores the extra columns.
      clanMemberId: weeklyParticipants.clanMemberId,
      // The ACCOUNT behind the seat — the key every history table uses. clanMemberId is the SEAT, so
      // a board that read member_daily_stats/_milestones by clanMemberId matched nothing; it must
      // filter by this instead. Null only for a participant whose seat has since gone.
      accountId: clanRoster.accountId,
      // Null for a name not on Anvil: boards mark it as counted from the hiscores (lib/hiscoresMembers).
      claimedAt: clanRoster.claimedAt,
      flagged: weeklyParticipants.flagged,
      flagReason: weeklyParticipants.flagReason,
      // Which hiscores a character is scored from (null = the main game's) and whether a Hardcore
      // Worlds character died mid-way, so boards and posts can tag it (lib/competitionGame).
      hiscoresTable: weeklyParticipants.hiscoresTable,
      stoppedAt: weeklyParticipants.stoppedAt,
    })
    .from(weeklyParticipants)
    .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
    .where(and(eq(weeklyParticipants.competitionId, competitionId), countsTowardLeaderboard()));
}

/**
 * Compute a sorted leaderboard from participants.
 *
 * Ties break by name. A boss week's top is regularly a tie — 4, 4, 1, 1 — and with only the gain to
 * sort on, two identical numbers keep whatever order the rows arrived in, so the same board can
 * name a different leader on the next load. Alphabetical isn't fairer than any other rule, but it
 * is the same every time, which is what a leaderboard has to be.
 */
export function computeLeaderboard(
  participants: { rsn: string; baselineValue: number | null; currentValue: number | null; gainAdjust?: number | null }[],
): LeaderboardEntry[] {
  return participants
    .map((p) => ({
      rsn: p.rsn,
      baselineValue: p.baselineValue,
      currentValue: p.currentValue,
      gained: (p.currentValue ?? 0) - (p.baselineValue ?? 0),
      ...((p.gainAdjust ?? 0) !== 0 ? { adjusted: true } : {}),
    }))
    .sort((a, b) => b.gained - a.gained || a.rsn.localeCompare(b.rsn));
}
