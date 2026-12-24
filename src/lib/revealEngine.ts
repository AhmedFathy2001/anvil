import { isBlankMission } from '@/lib/blankMission';
import { db } from '@/db';
import { eventBoardTiles, primaryCredit, syncPartRevealState } from '@/lib/comboSql';
import { events, tiles, completions, eventParticipants, submissions } from '@/db/schema';
import { and, eq, inArray, isNull, isNotNull } from 'drizzle-orm';
import {
  parseEventRules,
  hasRevealPolicy,
  nextRevealAt,
  intervalDrawsDue,
  missionDrawsDue,
  parseTileMissionRules,
  serializeTileMissionRules,
  missionClaimCap,
  missionPrizeSummary,
  type MissionRules,
  type EventRules,
  type RevealOrder,
} from '@/lib/eventRules';
import { settleMissionAwards } from '@/lib/missionAwards';
import { dueSlotCount } from '@/lib/missionSchedule';
import { dayKeyFields, localDayKey } from '@/lib/zonedTime';
import { notifyTilesRevealed, notifyBountyClaim, notifyMissionPrize } from '@/lib/discord';
import { log } from '@/lib/logger';
import { captureCloseStats, captureRevealStats } from '@/lib/revealStatsCapture';
import { pushReveals } from '@/lib/revealPush';
import { missionPool } from '@/lib/missionRamp';
import { getTierBands } from '@/lib/pluginConfig';

// The reveal engine — flips tiles live on reveal-policy events (see lib/eventRules.ts).
// Runs from the every-minute lifecycle tick (flush-notifications cron; the stats cron backstops),
// so a scheduled reveal is at most ~a minute late. Also invoked directly by the completion paths
// on bounty events so the next tile appears immediately after a claim, not on the next tick.
//
// Concurrency: two ticks can overlap (per-minute cron + stats cron). Every flip is a conditional
// UPDATE … WHERE revealed_at IS NULL, and only ACTUALLY flipped rows are announced, so a tile can
// never double-post. An overlapping interval draw could in theory pick two different random tiles
// for the same slot; both stamp the same draw time, so the clock carries on from it and the board
// is at most one race's worth ahead.

type EventRow = typeof events.$inferSelect;
type TileRow = typeof tiles.$inferSelect;

/** Which hidden tiles a draw picks: board order, or a shuffle. */
function draw(pool: TileRow[], n: number, order: RevealOrder): TileRow[] {
  if (n >= pool.length) return [...pool];
  if (order === 'sequential') {
    return [...pool].sort((a, b) => a.position - b.position).slice(0, n);
  }
  const arr = [...pool];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

/** True while the event is live (started, not ended/force-ended) AND the host has armed the board. */
function engineActive(event: EventRow, now: string): boolean {
  if (!event.tilesRevealed) return false;
  if (!event.startDate || event.startDate > now) return false;
  if (event.forceEndedAt) return false;
  if (event.endDate && event.endDate < now) return false;
  return true;
}

/**
 * One engine pass over a single event. Reconciles bounty closes, computes what's due, flips it
 * (conditionally), and announces the batch. Safe to call from the cron tick AND inline from a
 * bounty completion — every step is idempotent.
 */
async function revealForEvent(event: EventRow, rules: EventRules, now: string): Promise<void> {
  // Board cells only: a combo's parts (lib/combo) are never drawn — they follow their combo, copied
  // over at the end of the pass (syncPartRevealState).
  const eventTiles = await db.select().from(tiles).where(eventBoardTiles(event.id));
  if (eventTiles.length === 0) return;
  try {
    await revealPass(event, rules, now, eventTiles);
  } finally {
    await syncPartRevealState(event.id).catch(() => {});
  }
}

async function revealPass(event: EventRow, rules: EventRules, now: string, eventTiles: TileRow[]): Promise<void> {

  // Bounty reconcile: a revealed-open tile that already has a completion is claimed — close it.
  // The completion paths close inline (handleBountyClaim); this catches admin manual completions
  // or any path that raced past the hook, so the rotation can never wedge on a "completed but
  // still open" tile.
  if (rules.revealPolicy === 'bounty') {
    const open = eventTiles.filter((t) => t.revealedAt != null && t.closedAt == null);
    if (open.length > 0) {
      const comps = await db
        .select({ tileId: completions.tileId, completedAt: completions.completedAt })
        .from(completions)
        .where(inArray(completions.tileId, open.map((t) => t.id)));
      const claimedAt = new Map<number, string>();
      for (const c of comps) {
        const prev = claimedAt.get(c.tileId);
        if (!prev || c.completedAt < prev) claimedAt.set(c.tileId, c.completedAt);
      }
      for (const t of open) {
        const at = claimedAt.get(t.id);
        if (!at) continue;
        await db
          .update(tiles)
          .set({ closedAt: at })
          .where(and(eq(tiles.id, t.id), isNull(tiles.closedAt)));
        t.closedAt = at; // keep the in-memory pass consistent
        // From here the tile counts nothing more for the teams that did not take it.
        await captureCloseStats([t.id]);
      }
    }
  }

  const hidden = eventTiles.filter((t) => t.revealedAt == null);
  if (hidden.length === 0) return;

  let toReveal: TileRow[] = [];
  if (rules.revealPolicy === 'scheduled') {
    // Only tiles the host actually scheduled flip automatically; unscheduled ones stay hidden
    // until they get a time (or the host reveals them by setting one in the past).
    toReveal = hidden.filter((t) => t.revealAt != null && t.revealAt <= now);
  } else if (rules.revealPolicy === 'interval' || rules.revealPolicy === 'rotating') {
    // One batch at start, then one per interval after the previous draw (lib/eventRules
    // drawClock — the same clock the countdowns read). Missed ticks catch up a batch per interval.
    const need = intervalDrawsDue(event, rules, eventTiles, Date.parse(now));
    if (need > 0) toReveal = draw(hidden, need, rules.revealOrder);
  } else if (rules.revealPolicy === 'bounty') {
    const anyOpen = eventTiles.some((t) => t.revealedAt != null && t.closedAt == null);
    if (!anyOpen) toReveal = draw(hidden, 1, rules.revealOrder);
  }

  // Conditional flip — only rows still hidden actually turn, and only those get announced.
  if (toReveal.length > 0) {
    const flipped = await db
      .update(tiles)
      .set({ revealedAt: now })
      .where(and(inArray(tiles.id, toReveal.map((t) => t.id)), isNull(tiles.revealedAt)))
      .returning({ id: tiles.id, label: tiles.label, points: tiles.points, icon: tiles.icon });
    if (flipped.length > 0) {
      log.info('reveal-engine.reveal', {
        eventId: event.id,
        policy: rules.revealPolicy,
        count: flipped.length,
        hiddenLeft: hidden.length - flipped.length,
      });
      // Recompute against the post-flip state so the countdown points at the NEXT batch rather than
      // the one that just landed.
      const after = eventTiles.map((t) =>
        flipped.some((f) => f.id === t.id) ? { ...t, revealedAt: now } : t,
      );
      notifyTilesRevealed({
          clanId: event.clanId,
        eventName: event.name,
        tiles: flipped.map((t) => ({ label: t.label, points: t.points, icon: t.icon })),
        pointsMode: event.scoringMode === 'points',
        hiddenRemaining: hidden.length - flipped.length,
        bounty: rules.revealPolicy === 'bounty',
        eventId: event.id,
        nextRevealAt: nextRevealAt(event, rules, after),
      }).catch(() => {});
      void pushReveals(event, flipped.map((f) => f.id));
    }
  }

  // Rotating window: after any fresh draw, EXPIRE the oldest still-open tiles so at most
  // revealWindowSize stay live. Fresh reveals are newest (this tick's `now`), so they survive; the
  // oldest close via `closedAt` — the same close-out bounty uses, so the completion gate already
  // refuses an expired task. A no-op between draws / once the window is at size.
  if (rules.revealPolicy === 'rotating') {
    const openNow = await db
      .select({ id: tiles.id, revealedAt: tiles.revealedAt })
      .from(tiles)
      .where(and(eventBoardTiles(event.id), isNotNull(tiles.revealedAt), isNull(tiles.closedAt)));
    const excess = openNow.length - rules.revealWindowSize;
    if (excess > 0) {
      const oldest = openNow
        .sort((a, b) => String(a.revealedAt).localeCompare(String(b.revealedAt)))
        .slice(0, excess);
      await db
        .update(tiles)
        .set({ closedAt: now })
        .where(and(inArray(tiles.id, oldest.map((t) => t.id)), isNull(tiles.closedAt)));
      await captureCloseStats(oldest.map((t) => t.id));
      log.info('reveal-engine.rotate-expire', {
        eventId: event.id,
        expired: oldest.length,
        windowSize: rules.revealWindowSize,
      });
    }
  }
}

// ---- Missions — a parallel announce track over the mission-flagged tile subset ------------------
// Independent of the board's revealPolicy: a classic bingo can drop missions while its normal tiles
// stay visible. Announcing a mission stamps `revealedAt` (its decay anchor); each mission carries its
// own scoring (tiles.rules) and can auto-expire. Reuses the same draw()/flip/notify primitives.

/**
 * One mission pass over a single event: announce due missions (interval / scheduled), then close
 * expired (past their per-mission window) and claimed (lockout) missions. Manual mode announces
 * nothing here — the admin drives it via {@link announceNextMission}. Idempotent.
 */
async function announceMissionsForEvent(event: EventRow, rules: EventRules, now: string): Promise<void> {
  const eventTiles = await db.select().from(tiles).where(eventBoardTiles(event.id));
  const missionTiles = eventTiles.filter((t) => t.mission);
  if (missionTiles.length === 0) return;

  const cfg = rules.mission;
  const announceMode = cfg?.announceMode ?? 'manual';
  const order: RevealOrder = cfg?.order ?? 'random';

  const hidden = missionTiles.filter((t) => t.revealedAt == null && !isBlankMission(t));

  let toReveal: TileRow[] = [];
  // 1x unless a daily schedule says today is worth more; every other announce mode is plain.
  let dailyBoost = { points: 1, prize: 1 };
  if (announceMode === 'scheduled') {
    // Per-tile times are the host saying exactly when each one lands; a difficulty curve would be
    // second-guessing them, so the ramp stays out of this mode entirely.
    toReveal = hidden.filter((t) => t.revealAt != null && t.revealAt <= now);
  } else if (announceMode === 'interval' && hidden.length > 0) {
    // One mission at start, then one an interval after the last drop (lib/eventRules
    // missionDrawsDue — the same clock as the countdown); missed ticks catch up one per interval.
    const need = missionDrawsDue(event, rules, eventTiles, Date.parse(now));
    if (need > 0) {
      // Draw from the phase in force rather than the whole hidden set (lib/missionRamp): easy
      // early, the hard ones near the end. No ramp configured = the whole set, as before.
      const choice = missionPool(hidden, cfg?.tierRamp ?? [], event, Date.parse(now), await getTierBands(event.clanId));
      if (choice.fellBack) {
        log.info('reveal-engine.mission-ramp-exhausted', { eventId: event.id, wanted: choice.tiers });
      }
      toReveal = draw(choice.pool, need, order);
    }
  } else if (announceMode === 'daily' && cfg?.daily && hidden.length > 0) {
    // Today's schedule against today's drops. Counting only TODAY is what keeps a missed tick
    // self-healing without ever catching up on a day that has already passed — nobody wants
    // Monday's mission landing on Wednesday because the box was down.
    const nowMs = Date.parse(now);
    const startMs = Date.parse(event.startDate!);
    const due = dueSlotCount({
      cfg: cfg.daily,
      nowMs,
      startMs: Number.isFinite(startMs) ? startMs : null,
      seed: event.id,
    });
    const dayKey = localDayKey(nowMs, cfg.daily.timezone);
    const announcedToday = missionTiles.filter(
      (t) => t.revealedAt != null && localDayKey(Date.parse(t.revealedAt), cfg.daily!.timezone) === dayKey,
    ).length;
    const need = Math.min(hidden.length, due - announcedToday);
    // Today's multiplier, read from the LOCAL weekday — a Saturday in Sydney is not a Saturday in
    // UTC, and "double on weekends" means the clan's weekend.
    const weekday = dayKeyFields(dayKey).weekday;
    const dayMult = cfg.daily.multiplier[weekday] ?? 1;
    dailyBoost = { points: dayMult, prize: cfg.daily.multiplyPrizes ? dayMult : 1 };
    if (need > 0) {
      const choice = missionPool(hidden, cfg?.tierRamp ?? [], event, nowMs, await getTierBands(event.clanId));
      if (choice.fellBack) {
        log.info('reveal-engine.mission-ramp-exhausted', { eventId: event.id, wanted: choice.tiers });
      }
      toReveal = draw(choice.pool, need, order);
    }
  }
  await flipAndAnnounceMissions(event, toReveal, hidden.length, dailyBoost);
  // Money before the close-out: settling decides what each claim actually won, and the prize post
  // reads as the answer to the claim rather than a correction filed after it.
  const paid = await settleAndAnnounceAwards(event, missionTiles);
  await closeExpiredAndClaimedMissions(event, missionTiles, now, paid);
}

/**
 * Reserve the gp every fresh mission claim is owed, and post what each winner got.
 *
 * Returns the tiles whose prize was announced this tick, so the close-out doesn't also post its
 * "mission claimed" line for them — the prize post already names the finisher, and two messages for
 * one moment is how a Discord channel starts getting muted.
 */
async function settleAndAnnounceAwards(event: EventRow, missionTiles: TileRow[]): Promise<Set<number>> {
  const announced = new Set<number>();
  try {
    const settled = await settleMissionAwards(event, missionTiles);
    for (const a of settled) {
      announced.add(a.tileId);
      void notifyMissionPrize({
        clanId: event.clanId,
        eventName: event.name,
        tileLabel: a.tileLabel,
        rsn: a.rsn ?? 'Someone',
        place: a.place,
        offeredGp: a.offeredGp,
        funded: a.funded,
        points: a.points,
        eventId: event.id,
      }).catch(() => {});
    }
  } catch (err) {
    // A coffer that can't be read must not stop missions closing on time.
    log.warn('reveal-engine.mission-award-fail', { eventId: event.id, err: String(err) });
  }
  return announced;
}

/** Conditionally flip the drawn missions live and announce the batch to Discord (mission wording). */
async function flipAndAnnounceMissions(
  event: EventRow,
  toReveal: TileRow[],
  hiddenCount: number,
  /**
   * A double-value day, from the daily schedule. STAMPED onto the missions as they drop rather than
   * consulted when somebody finishes: a Saturday mission claimed on Monday is still a Saturday
   * mission, and the tile has to be able to say so on its own long after the weekend.
   */
  boost: { points: number; prize: number } = { points: 1, prize: 1 },
): Promise<number> {
  if (toReveal.length === 0) return 0;
  const now = new Date().toISOString();
  const flipped = await db
    .update(tiles)
    .set({ revealedAt: now })
    .where(and(inArray(tiles.id, toReveal.map((t) => t.id)), isNull(tiles.revealedAt)))
    .returning({ id: tiles.id, label: tiles.label, points: tiles.points, icon: tiles.icon });
  // Missions count from the announce: capture everyone's standing before anything else can move it.
  await captureRevealStats(flipped.map((f) => f.id));
  if (flipped.length > 0) {
    log.info('reveal-engine.mission-announce', {
      eventId: event.id,
      count: flipped.length,
      ...(boost.points !== 1 || boost.prize !== 1 ? { boost } : {}),
    });
    // Stamp the day's multiplier onto exactly the tiles that actually turned — after the flip, so a
    // mission that lost the race to another tick never carries a boost it was not announced with.
    const boosted = new Map<number, MissionRules>();
    if (boost.points !== 1 || boost.prize !== 1) {
      for (const t of flipped.map((f) => toReveal.find((r) => r.id === f.id)!).filter(Boolean)) {
        const rules: MissionRules = {
          ...parseTileMissionRules(t.rules),
          multiplier: boost.points,
          prizeMultiplier: boost.prize,
        };
        boosted.set(t.id, rules);
        await db
          .update(tiles)
          .set({ rules: serializeTileMissionRules(rules) })
          .where(eq(tiles.id, t.id));
      }
    }
    // What each one pays, so the drop post says what is on the line rather than leaving the money
    // to be discovered by whoever wins it. Read off the tiles we drew, which carry their own rules.
    const prizeByTile = new Map(
      toReveal.map((t) => [
        t.id,
        missionPrizeSummary(boosted.get(t.id) ?? parseTileMissionRules(t.rules))[0]?.gp ?? 0,
      ]),
    );
    notifyTilesRevealed({
          clanId: event.clanId,
      eventName: event.name,
      tiles: flipped.map((t) => ({
        label: t.label,
        points: t.points,
        icon: t.icon,
        prizeGp: Math.round((prizeByTile.get(t.id) ?? 0) * boost.prize) || undefined,
      })),
      pointsMode: event.scoringMode === 'points',
      hiddenRemaining: Math.max(0, hiddenCount - flipped.length),
      mission: true,
      eventId: event.id,
      multiplier: boost.points,
    }).catch(() => {});
    void pushReveals(event, flipped.map((f) => f.id));
  }
  return flipped.length;
}

/**
 * Close announced-open missions that are done: a lockout mission with a completion is CLAIMED (close at
 * the claim time + announce the finisher), and any mission past its `expiryHours` window is EXPIRED.
 * Mirrors the bounty reconcile + rotating-window trim, scoped to missions, with no next-tile draw.
 */
async function closeExpiredAndClaimedMissions(
  event: EventRow,
  missionTiles: TileRow[],
  now: string,
  prizeAnnounced: Set<number> = new Set(),
): Promise<void> {
  const open = missionTiles.filter((t) => t.revealedAt != null && t.closedAt == null);
  if (open.length === 0) return;

  const comps = await db
    .select({ tileId: completions.tileId, completedAt: completions.completedAt })
    .from(completions)
    .where(inArray(completions.tileId, open.map((t) => t.id)));
  // Claims per mission, in finishing order — a ladder can pay several places, so "is it claimed?"
  // is now "how many of its places are gone?" and the close happens on the LAST one.
  const claimsByTile = new Map<number, string[]>();
  for (const c of comps) {
    const list = claimsByTile.get(c.tileId) ?? [];
    list.push(c.completedAt);
    claimsByTile.set(c.tileId, list);
  }
  for (const list of claimsByTile.values()) list.sort();

  const nowMs = Date.parse(now);
  for (const t of open) {
    const m = parseTileMissionRules(t.rules);
    const cap = missionClaimCap(m);
    const claims = claimsByTile.get(t.id) ?? [];
    let closeAt: string | null = null;
    let claimed = false;
    if (cap != null && claims.length >= cap) {
      closeAt = claims[cap - 1]; // the claim that took the last place → close at that moment
      claimed = true;
    } else if (m.expiryHours != null && t.revealedAt) {
      const revealedMs = Date.parse(t.revealedAt);
      if (Number.isFinite(revealedMs) && nowMs - revealedMs >= m.expiryHours * 3_600_000) closeAt = now;
    }
    if (!closeAt) continue;
    const done = await db
      .update(tiles)
      .set({ closedAt: closeAt })
      .where(and(eq(tiles.id, t.id), isNull(tiles.closedAt)))
      .returning({ id: tiles.id });
    if (done.length > 0) await captureCloseStats([t.id]);
    if (done.length > 0 && claimed && !prizeAnnounced.has(t.id)) {
      void announceBountyClaim(event.clanId, event.id, event.name, { id: t.id, label: t.label, points: t.points }, t.id);
    }
  }
}

/**
 * Manual "Announce next mission" — draw ONE hidden mission (by the configured order) and flip it live.
 * Returns how many were announced (0 when the pool is empty). Admin-triggered from the event route.
 */
export async function announceNextMission(eventId: number): Promise<{ announced: number }> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { announced: 0 };
  const rules = parseEventRules(event.rules);
  const now = new Date().toISOString();
  if (!engineActive(event, now)) return { announced: 0 };
  const eventTiles = await db.select().from(tiles).where(eventBoardTiles(eventId));
  const hidden = eventTiles.filter((t) => t.mission && t.revealedAt == null && !isBlankMission(t));
  if (hidden.length === 0) return { announced: 0 };
  const order: RevealOrder = rules.mission?.order ?? 'random';
  // Manual drops follow the same curve: the host pressing "announce next" on day one should get an
  // early-phase mission, not whatever the shuffle turned up.
  const choice = missionPool(hidden, rules.mission?.tierRamp ?? [], event, Date.parse(now), await getTierBands(event.clanId));
  const count = await flipAndAnnounceMissions(event, draw(choice.pool, 1, order), hidden.length);
  return { announced: count };
}

/**
 * Announce ONE named hidden mission now — the same flip, reveal-stats capture and drop post as a
 * drawn one, without the draw. Used by the tile lab's mission controls; 0 when the tile is not a
 * hidden mission on this event or the board is not running.
 */
export async function announceMissionTile(eventId: number, tileId: number): Promise<{ announced: number }> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan (the lab route pins it to a lab board).
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { announced: 0 };
  if (!engineActive(event, new Date().toISOString())) return { announced: 0 };
  const eventTiles = await db.select().from(tiles).where(eventBoardTiles(eventId));
  const hidden = eventTiles.filter((t) => t.mission && t.revealedAt == null);
  const tile = hidden.find((t) => t.id === tileId);
  if (!tile) return { announced: 0 };
  return { announced: await flipAndAnnounceMissions(event, [tile], hidden.length) };
}

/**
 * Close ONE announced mission now, as its expiry would: settle any prizes its claims are owed first
 * (the same order as the cron pass), then stamp `closedAt`. True when it closed.
 */
export async function closeMissionTileNow(eventId: number, tileId: number): Promise<boolean> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan (the lab route pins it to a lab board).
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return false;
  const eventTiles = await db.select().from(tiles).where(eventBoardTiles(eventId));
  const missionTiles = eventTiles.filter((t) => t.mission);
  const tile = missionTiles.find((t) => t.id === tileId && t.revealedAt != null && t.closedAt == null);
  if (!tile) return false;
  await settleAndAnnounceAwards(event, missionTiles);
  const done = await db
    .update(tiles)
    .set({ closedAt: new Date().toISOString() })
    .where(and(eq(tiles.id, tile.id), isNull(tiles.closedAt)))
    .returning({ id: tiles.id });
  if (done.length > 0) await captureCloseStats([tile.id]);
  return done.length > 0;
}

/** Cron pass: run the board reveal engine and the mission announce track over every live event. */
export async function processTileReveals(): Promise<void> {
  const now = new Date().toISOString();
  // clan-scope: global -- one engine pass covers every clan's live boards; each event is then
  // handled on its own clanId.
  const [allEvents, missionRows] = await Promise.all([
    db.select().from(events),
    // Missions are on wherever a mission tile is: nothing to switch. No saved timing = dropped by hand.
    // clan-scope: global -- which events hold a mission still hidden or live, across the same pass.
    db.selectDistinct({ eventId: tiles.eventId }).from(tiles).where(and(eq(tiles.mission, 1), isNull(tiles.closedAt))),
  ]);
  const withMissions = new Set(missionRows.map((r) => r.eventId));
  for (const event of allEvents) {
    const rules = parseEventRules(event.rules);
    const revealMode = hasRevealPolicy(rules);
    const missions = withMissions.has(event.id);
    if (!revealMode && !missions) continue;
    if (!engineActive(event, now)) continue;
    try {
      if (revealMode) await revealForEvent(event, rules, now);
      if (missions) await announceMissionsForEvent(event, rules, now);
    } catch (err) {
      log.warn('reveal-engine.fail', { eventId: event.id, err: String(err) });
    }
  }
}

/**
 * Bounty accelerator, called fire-and-forget from every completion path after a completion row
 * lands on a bounty event: closes the claimed tile at the completion moment and immediately draws
 * the next one. The cron pass would do both within a minute anyway — this just makes the rotation
 * feel instant in game.
 */
export async function handleBountyClaim(eventId: number, tileId: number): Promise<void> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return;
  const rules = parseEventRules(event.rules);
  if (rules.revealPolicy !== 'bounty') return;
  const now = new Date().toISOString();
  // Only the call that ACTUALLY closes the tile announces it, so a claim posts to Discord exactly once
  // even though every completion path calls this fire-and-forget.
  const closed = await db
    .update(tiles)
    .set({ closedAt: now })
    .where(and(eq(tiles.id, tileId), isNull(tiles.closedAt)))
    .returning({ id: tiles.id, label: tiles.label, points: tiles.points });
  if (closed.length > 0) {
    await captureCloseStats([tileId]);
    await syncPartRevealState(event.id).catch(() => {});
    void announceBountyClaim(event.clanId, event.id, event.name, closed[0], tileId);
  }
  if (!engineActive(event, now)) return;
  await revealForEvent(event, rules, now);
}

// Resolve who claimed a bounty tile and post it to the clan channel. Finisher = the crediting player
// of the first (claiming) completion — stat tiles carry creditPlayerId, submission-backed tiles
// resolve it from the latest submission on the tile. Fire-and-forget; failures never block rotation.
async function announceBountyClaim(
  clanId: number,
  eventId: number,
  eventName: string,
  tile: { id: number; label: string; points: number | null },
  tileId: number,
): Promise<void> {
  try {
    const claim = await db
      .select({ teamId: completions.teamId, creditPlayerId: completions.creditPlayerId, awardedPoints: completions.awardedPoints })
      .from(completions)
      .where(eq(completions.tileId, tileId))
      .orderBy(completions.completedAt)
      .limit(1);
    if (claim.length === 0) return;
    const { teamId, creditPlayerId, awardedPoints } = claim[0];

    let rsn: string | null = null;
    if (creditPlayerId != null) {
      const p = await db.select({ name: eventParticipants.name }).from(eventParticipants).where(eq(eventParticipants.id, creditPlayerId)).limit(1);
      rsn = p[0]?.name ?? null;
    }
    if (!rsn) {
      const subs = await db
        .select({ name: eventParticipants.name })
        .from(submissions)
        .leftJoin(eventParticipants, eq(submissions.creditPlayerId, eventParticipants.id))
        .where(and(eq(submissions.teamId, teamId), eq(submissions.tileId, tileId), primaryCredit()))
        .orderBy(submissions.createdAt); // ascending → last write is the finishing hand
      rsn = subs.length > 0 ? subs[subs.length - 1].name ?? null : null;
    }

    await notifyBountyClaim({
      clanId,
      eventName,
      tileLabel: tile.label,
      points: awardedPoints ?? tile.points,
      rsn: rsn ?? 'Someone',
      eventId,
    });
  } catch (err) {
    log.info('reveal-engine.bounty-claim-notify-failed', { tileId, err: String(err) });
  }
}

/**
 * Claim pull-back: when a completion is REMOVED on a bounty event (admin reverting a false
 * credit, or an auto-credit un-completing after its submissions were deleted), reopen the tile —
 * but only if no other team's completion still claims it. The next bounty the claim triggered
 * stays live; the board briefly runs two open tiles rather than silently losing one, and the
 * cron reconcile re-closes this tile the moment any completion lands on it again.
 */
export async function reopenBountyTileIfUnclaimed(eventId: number, tileId: number): Promise<void> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return;
  const rules = parseEventRules(event.rules);
  if (rules.revealPolicy !== 'bounty') return;
  const remaining = await db
    .select({ id: completions.id })
    .from(completions)
    .where(eq(completions.tileId, tileId))
    .limit(1);
  if (remaining.length > 0) return; // someone else's completion still claims it
  const reopened = await db
    .update(tiles)
    .set({ closedAt: null })
    .where(and(eq(tiles.id, tileId), isNotNull(tiles.closedAt)))
    .returning({ id: tiles.id });
  if (reopened.length > 0) {
    await syncPartRevealState(eventId).catch(() => {});
    log.info('reveal-engine.bounty-reopen', { eventId, tileId });
  }
}
