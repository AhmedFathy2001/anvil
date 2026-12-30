// Repeating weekly competitions — storage and the roll-over the weekly cron runs.
//
// Stored in the clan's `settings` rows rather than new columns, keyed by competition:
//   weekly_repeat:<id>       {"rotation":[…]|null}   this competition repeats
//   weekly_repeat_next:<id>  "<successor id>"         its successor exists (makes the roll idempotent);
//                            "claim:<ms>" while a roll is making it (lib/weeklyRepeatPlan)
//   weekly_repeat_quiet:<id> {"at","rotation"}: the series stopped itself here, after QUIET_RUNS runs nobody
//                            scored in. Turned back on by hand, the count starts over from here.
// Turning repeat off on the current competition stops the series: the successor is made from the
// latest one, and only when it still says repeat.

import { parsePrizeCurrency } from '@/lib/competitionGame';
import { huntStat, parseHunt, serializeHunt } from '@/lib/itemHunt';
import { and, eq, isNull, like } from 'drizzle-orm';

import { db } from '@/db';
import { settings, weeklyCompetitions } from '@/db/schema';
import { getSetting, invalidateSettings, setSetting } from '@/lib/settings';
import { setWeeklyPool } from '@/lib/coffer';
import { enrollAllPlayers } from '@/lib/weekly';
import { startDueWeeklies } from '@/lib/weeklyStart';
import { competitionMode } from '@/lib/competitionTeams';
import { autoBalanceTeams, carryOverSelectedEntrants, carryOverTeamSetup } from '@/lib/competitionTeamsDb';
import { parseWeeklyPrizes, totalPrizeGp } from '@/lib/weeklyPrizes';
import { finalStandings } from '@/lib/weeklyFinish';
import { huntStandings } from '@/lib/itemHuntDb';
import { tellRepeatStopped } from '@/lib/weeklyRepeatNotice';
import { QUIET_RUNS, againWindow, defaultWeeklyTitle, nextMetric, nextWindow, parseRepeat, repeatEvery, successorClaim, successorMarkerState, type RepeatConfig } from '@/lib/weeklyRepeatPlan';
import { log } from '@/lib/logger';

const repeatKey = (id: number) => `weekly_repeat:${id}`;
const NEXT = 'weekly_repeat_next:';
const nextKey = (id: number) => `${NEXT}${id}`;
const quietKey = (id: number) => `weekly_repeat_quiet:${id}`;

export async function getWeeklyRepeat(clanId: number, competitionId: number): Promise<RepeatConfig | null> {
  return parseRepeat(await getSetting(clanId, repeatKey(competitionId)));
}

export async function setWeeklyRepeat(clanId: number, competitionId: number, cfg: RepeatConfig | null): Promise<void> {
  await setSetting(clanId, repeatKey(competitionId), cfg ? JSON.stringify({ rotation: cfg.rotation }) : null);
}

type Comp = typeof weeklyCompetitions.$inferSelect;

export interface RepeatState {
  /** The newest run of the series. Only its switch counts: the next run is made from it. */
  latestId: number;
  on: boolean;
  /** "every day" */
  every: string;
  /** It stopped itself: nobody scored in the last few runs. */
  quiet: boolean;
  /** What it rotates through, or did when it stopped itself: for turning it back on. */
  rotation: string[] | null;
}

/** Every "this run was followed by that one" of a clan, finished claims only. */
async function successors(clanId: number): Promise<Map<number, number>> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(and(eq(settings.clanId, clanId), like(settings.key, `${NEXT}%`)));
  const out = new Map<number, number>();
  for (const r of rows) {
    const from = Number(r.key.slice(NEXT.length));
    const to = Number(r.value);
    if (Number.isInteger(from) && Number.isInteger(to) && to > 0) out.set(from, to);
  }
  return out;
}

/** What a run's page says about repeating, whichever run of the series it is. */
export async function repeatState(comp: Pick<Comp, 'id' | 'clanId' | 'startDate' | 'endDate' | 'hunt' | 'type'>): Promise<RepeatState> {
  const next = await successors(comp.clanId);
  let latestId = comp.id;
  const seen = new Set<number>();
  while (next.has(latestId) && !seen.has(latestId)) {
    seen.add(latestId);
    latestId = next.get(latestId)!;
  }
  const [cfg, quiet] = await Promise.all([getWeeklyRepeat(comp.clanId, latestId), getSetting(comp.clanId, quietKey(latestId))]);
  const hunt = comp.type === 'hunt' ? parseHunt(comp.hunt) : null;
  return { latestId, on: !!cfg, every: repeatEvery(comp.startDate, hunt?.plannedEnd ?? comp.endDate), quiet: !cfg && !!quiet, rotation: (cfg ?? parseRepeat(quiet))?.rotation ?? null };
}

/** Did anyone get anywhere? True when it cannot be known, so a series is never stopped on a guess. */
async function anyoneScored(comp: Comp): Promise<boolean> {
  if (comp.type !== 'hunt') return (await finalStandings(comp)).some((r) => r.gained > 0);
  const hunt = await huntStandings(comp);
  if (!hunt) return true;
  // "Any pet", with no kills or XP beside it: weeks without a drop are normal, and nothing shows whether people played.
  if (hunt.config.rule !== 'rush' && !huntStat(hunt.config)) return true;
  return hunt.rows.some((r) => r.count > 0 || r.drops.length > 0 || (r.statGain ?? 0) > 0 || (r.events?.length ?? 0) > 0);
}

/** This run and the ones before it, QUIET_RUNS in a row, all without a score. */
async function wentQuiet(last: Comp): Promise<boolean> {
  let comp: Comp | undefined = last;
  let before: Map<number, number> | null = null;
  for (let n = 1; comp; n++) {
    // Staff turned it back on here after it stopped: only what came after counts.
    if (await getSetting(last.clanId, quietKey(comp.id))) return false;
    if (await anyoneScored(comp)) return false;
    if (n >= QUIET_RUNS) return true;
    before ??= new Map([...(await successors(last.clanId))].map(([from, to]) => [to, from]));
    const prevId = before.get(comp.id);
    comp = prevId
      ? await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, prevId), eq(weeklyCompetitions.clanId, last.clanId)) })
      : undefined;
  }
  return false;
}

/** Turn a series off because nobody scores in it, and tell staff. One caller per run does it. */
async function stopQuiet(comp: Comp, cfg: RepeatConfig): Promise<void> {
  const [mine] = await db
    .insert(settings)
    .values({ clanId: comp.clanId, key: quietKey(comp.id), value: JSON.stringify({ at: new Date().toISOString(), rotation: cfg.rotation }) })
    .onConflictDoNothing()
    .returning({ key: settings.key });
  invalidateSettings(comp.clanId);
  if (!mine) return;
  await setWeeklyRepeat(comp.clanId, comp.id, null);
  log.info('weekly.repeat.quiet', { clanId: comp.clanId, competitionId: comp.id });
  await tellRepeatStopped(comp).catch((err) => log.warn('weekly.repeat.quiet-notice-fail', { competitionId: comp.id }, err));
}

/** The row for another run of a competition: everything about it except its dates, metric and name. */
function copyOf(prev: Comp, next: { metric: string; title: string; startDate: string; endDate: string; createdById?: number | null }): typeof weeklyCompetitions.$inferInsert {
  // An item hunt that ended on its first drop is copied without the end it was cut short from.
  const hunt = prev.type === 'hunt' ? parseHunt(prev.hunt) : null;
  return {
    clanId: prev.clanId,
    type: prev.type,
    metric: next.metric,
    // A hunt keeps its name and its rules: there is no metric to rotate through.
    title: next.title,
    hunt: hunt ? serializeHunt({ ...hunt, plannedEnd: null }) : null,
    // Counting waves carries over while the week is on the same boss; a rotation onto another boss counts kills.
    runCount: next.metric === prev.metric ? prev.runCount : null,
    startDate: next.startDate,
    endDate: next.endDate,
    createdById: next.createdById === undefined ? prev.createdById : next.createdById,
    // Never born 'active': lib/weeklyStart reads everybody's starting stats and starts it.
    status: 'upcoming',
    includeGuests: prev.includeGuests,
    prizes: prev.prizes,
    mode: prev.mode,
    teamLateJoin: prev.teamLateJoin,
    // "Selected people" stays selected: without this the next week went back to sweeping
    // the whole roster in, and the organiser's list lasted exactly one week.
    hostEntrants: prev.hostEntrants,
    // A sign-up competition stays one, at the same fee; each week is entered (and paid) afresh.
    selfSignup: prev.selfSignup,
    entryFee: prev.entryFee,
    feesToPrizes: prev.feesToPrizes,
    feeGatesPrize: prev.feeGatesPrize,
    // Which game counts and what it pays in carry over: a Hardcore Worlds week stays one.
    countsOn: prev.countsOn,
    prizeCurrency: prev.prizeCurrency,
    // The same posts, and the same role pinged, each week.
    pingRoleId: prev.pingRoleId,
    pingOnStart: prev.pingOnStart,
    pingOnEnd: prev.pingOnEnd,
    postOnStart: prev.postOnStart,
    postOnEnd: prev.postOnEnd,
  };
}

/** What the old run hands to the new one besides its row: the prize money, the teams and the people. */
async function carryInto(prev: Comp, comp: Comp, userId: number | null = null): Promise<void> {
  // The same prize ladder, held again — or recorded as a promise when the coffer can't cover it,
  // exactly as creating it by hand does.
  const total = prev.prizes ? totalPrizeGp(parseWeeklyPrizes(prev.prizes)) : 0;
  if (total > 0) {
    const currency = parsePrizeCurrency(prev.prizeCurrency);
    const held = await setWeeklyPool({ clanId: prev.clanId, competitionId: comp.id, amount: total, hold: true, userId, currency });
    if (!held.ok) await setWeeklyPool({ clanId: prev.clanId, competitionId: comp.id, amount: total, hold: false, userId, currency });
  }

  // Same format as last week: teams carried over (then re-balanced), clans re-invited.
  await carryOverTeamSetup(prev, comp);
  // ...and with the same selected people, where the organiser picked them (a no-op otherwise).
  await carryOverSelectedEntrants(prev, comp);
  await enrollAllPlayers(comp.id);
  if (competitionMode(comp.mode) === 'teams') await autoBalanceTeams(comp).catch(() => null);
}

/** The competition as if it had been played for nothing. */
function withoutMoney(comp: Comp): Comp {
  const hunt = comp.type === 'hunt' ? parseHunt(comp.hunt) : null;
  return {
    ...comp,
    prizes: null,
    entryFee: null,
    feesToPrizes: false,
    hunt: hunt ? serializeHunt({ ...hunt, items: hunt.items.map(({ bounty: _bounty, ...item }) => item) }) : comp.hunt,
  };
}

/**
 * "Run it again" on a finished competition: a copy with the same settings, prizes and people, starting
 * at the same time of day at least twelve hours from now (lib/weeklyRepeatPlan againWindow), so there
 * is time to change anything. It does not repeat by itself.
 */
export async function runWeeklyAgain(
  prev: Comp,
  opts: {
    userId: number | null;
    now?: number;
    /** These dates instead (a poll's result). */
    window?: { startDate: string; endDate: string };
    /** False: without its prizes, bounties and entry fee, which only a treasurer or admin may promise again. */
    money?: boolean;
    /** Called as soon as the competition exists, before its people and prizes are carried over. */
    onMade?: (id: number) => void;
  },
): Promise<Comp> {
  if (opts.money === false) prev = withoutMoney(prev);
  const hunt = prev.type === 'hunt' ? parseHunt(prev.hunt) : null;
  const win = opts.window ?? againWindow({ startDate: prev.startDate, endDate: hunt?.plannedEnd ?? prev.endDate }, opts.now ?? Date.now());
  const [comp] = await db
    .insert(weeklyCompetitions)
    .values(copyOf(prev, { metric: prev.metric, title: prev.title, ...win, createdById: opts.userId }))
    .returning();
  opts.onMade?.(comp.id);
  await carryInto(prev, comp, opts.userId);
  return comp;
}

/**
 * For every finished competition that repeats and has no successor yet, start the next one.
 * Called by the weekly cron after its status pass. Safe to run any number of times.
 */
export async function rollWeeklySeries(now: number = Date.now()): Promise<number> {
  // clan-scope: global -- the lifecycle tick runs over every clan, like the status pass it follows.
  const rows = await db
    .select({ clanId: settings.clanId, key: settings.key, value: settings.value })
    .from(settings)
    .where(like(settings.key, 'weekly_repeat:%'));

  let started = 0;
  for (const row of rows) {
    const cfg = parseRepeat(row.value);
    const id = Number(row.key.slice('weekly_repeat:'.length));
    if (!cfg || !Number.isInteger(id)) continue;
    const marker = await getSetting(row.clanId, nextKey(id));
    const markerState = successorMarkerState(marker, now);
    if (markerState === 'taken') continue;

    const prev = await db.query.weeklyCompetitions.findFirst({
      where: and(eq(weeklyCompetitions.id, id), eq(weeklyCompetitions.clanId, row.clanId)),
    });
    // Its results first: a successor never opens while the old week is still waiting on final reads.
    if (!prev || prev.status !== 'completed' || !prev.resultsPostedAt) continue;

    // Nobody has scored for a few runs: stop here instead of filling the clan's results with empty ones.
    // A failure to tell never stops a series.
    if (await wentQuiet(prev).catch(() => false)) {
      await stopQuiet(prev, cfg);
      continue;
    }

    // CLAIM THE SUCCESSOR SLOT FIRST, in the database, so two overlapping cron ticks cannot both
    // make one (and hold the prize pool twice). The marker used to be written after the insert,
    // which left exactly that gap. Insert-if-absent, or a compare-and-swap over a claim a dead run
    // left behind: either way only one caller gets a row back.
    const claim = successorClaim(now);
    const mine = and(eq(settings.clanId, prev.clanId), eq(settings.key, nextKey(prev.id)));
    const claimed =
      markerState === 'stale' && marker
        ? await db.update(settings).set({ value: claim }).where(and(mine, eq(settings.value, marker))).returning({ key: settings.key })
        : await db
            .insert(settings)
            .values({ clanId: prev.clanId, key: nextKey(prev.id), value: claim })
            // A row left holding null is still nobody's: take it. Anything else is someone's claim.
            .onConflictDoUpdate({ target: [settings.clanId, settings.key], set: { value: claim }, setWhere: isNull(settings.value) })
            .returning({ key: settings.key });
    invalidateSettings(prev.clanId);
    if (claimed.length === 0) continue;

    try {
      const metric = nextMetric(prev.metric, cfg);
      // An item hunt that ended on its first drop repeats from the end it was planned to have.
      const hunt = prev.type === 'hunt' ? parseHunt(prev.hunt) : null;
      const win = nextWindow({ startDate: prev.startDate, endDate: hunt?.plannedEnd ?? prev.endDate }, now);
      const nowIso = new Date(now).toISOString();
      // The competition and the marker naming it land together or not at all, so a claim that is
      // still a claim always means "no successor yet" and is safe to take over.
      const comp = await db
        .transaction(async (tx) => {
          const [made] = await tx
            .insert(weeklyCompetitions)
            .values(copyOf(prev, { metric, title: prev.type === 'hunt' ? prev.title : defaultWeeklyTitle(prev.type, metric), ...win }))
            .returning();
          const kept = await tx
            .update(settings)
            .set({ value: String(made.id) })
            .where(and(mine, eq(settings.value, claim)))
            .returning({ key: settings.key });
          if (kept.length === 0) throw new Error('weekly repeat: successor claim was lost');
          return made;
        })
        .catch(async (err) => {
          // Nothing was made: give the slot back so the next tick can try again.
          await db.delete(settings).where(and(mine, eq(settings.value, claim))).catch(() => {});
          throw err;
        })
        .finally(() => invalidateSettings(prev.clanId));
      await setWeeklyRepeat(prev.clanId, comp.id, cfg);

      await carryInto(prev, comp);
      if (win.startDate <= nowIso) await startDueWeeklies().catch(() => null);
      started += 1;
      log.info('weekly.repeat.started', { clanId: prev.clanId, from: prev.id, to: comp.id, metric });
    } catch (err) {
      log.warn('weekly.repeat.fail', { clanId: prev.clanId, competitionId: prev.id }, err);
    }
  }
  return started;
}
