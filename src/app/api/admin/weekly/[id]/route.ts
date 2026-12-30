import { getSetting } from '@/lib/settings';
import { GUEST_MODE_VALUE, type GuestMode } from '@/lib/weeklyGuests';
import { getWeeklyPool } from '@/lib/coffer';
import { setWeeklyPool } from '@/lib/coffer';
import { checkCountsOn, cleanPingRole, HCW_COFFER_SETTING_KEY, prizeCurrencyFor, type PrizeCurrency } from '@/lib/competitionGame';
import { cleanEntryFee } from '@/lib/weeklySignups';
import { retargetCompetition } from '@/lib/weeklyRetarget';
import { parseStamp } from '@/lib/dbTime';
import { NextResponse } from 'next/server';
import { parseCompetitionMode } from '@/lib/competitionTeams';
import { clearHostEntrants, competitionNotStarted, setCompetitionMode } from '@/lib/competitionTeamsDb';
import { enrollAllPlayers } from '@/lib/weekly';
import { paysMoney } from '@/lib/weeklyPrizes';
import { releaseWeeklyPool } from '@/lib/coffer';
import { competitionForRequest } from '@/lib/eventScope';
import { competitionHasProgress } from '@/lib/weeklyProgress';
import { verifyAdmin, verifyAdminOrModerator, verifyFeeCollector } from '@/lib/auth';
import { db } from '@/db';
import { playerSnapshots, weeklyCompetitions, weeklyParticipants, huntDrops } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getWeeklyRepeat, setWeeklyRepeat } from '@/lib/weeklyRepeat';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const compId = parseInt(id, 10);

  const comp = await competitionForRequest(request, compId).then((c) => (c ? [c] : []));
  if (comp.length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const participants = await db.select().from(weeklyParticipants).where(eq(weeklyParticipants.competitionId, compId));

  const participantCount = participants.length;

  const repeat = await getWeeklyRepeat(comp[0].clanId, compId);
  return NextResponse.json({ ...comp[0], participantCount, participants, repeat });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const compId = parseInt(id, 10);

  // WHOSE COMPETITION IS THIS? Ids are global and this one came from the URL. GET four lines up has
  // asked since the multi-clan conversion; this did not, so a moderator of any clan could rename or
  // re-date any other clan's week by guessing an id. The role check above is satisfied by being
  // staff SOMEWHERE, which is exactly the gap the scope guard closes.
  const scoped = await competitionForRequest(request, compId);
  if (!scoped) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const body = await request.json();
  // What it counts (the skills or bosses, or what a hunt hunts): only before it starts, and on its
  // own, so a refusal changes nothing else (lib/weeklyRetarget).
  if (body.target !== undefined) {
    const result = await retargetCompetition(scoped, (body.target ?? {}) as Record<string, unknown>, { userId: user.userId, canSetPrizes: !!(await verifyFeeCollector()) });
    return result.ok ? NextResponse.json(result.competition) : NextResponse.json({ error: result.error }, { status: 400 });
  }
  const { title, startDate, endDate, status, includeGuests, repeat } = body;

  // "Selected people" with `clearEntrants`: also take off the roster that was entered when the
  // competition was created, so the organiser picks from scratch. Only ever on an explicit ask, only
  // together with the switch itself, and only before the start — checked BEFORE anything is written
  // so a refusal changes nothing. Without the flag the switch keeps everyone, as it always has.
  const clearEntrants = body.clearEntrants === true;
  if (clearEntrants) {
    if (body.hostEntrants !== 'selected') {
      return NextResponse.json({ error: 'The list can only be cleared when switching to selected people.' }, { status: 400 });
    }
    if (!competitionNotStarted(scoped)) {
      return NextResponse.json(
        { error: 'This competition has already started, so the people in it stay. Take someone out on Participants.' },
        { status: 400 },
      );
    }
  }

  // Team competitions: mode (solo | teams | clans) and the teams-mode late-join switch.
  let modeChanged = false;
  if (body.mode !== undefined) {
    // An item hunt is everyone for themselves; it has no teams or clan sides to switch to.
    if (scoped.type === 'hunt' && body.mode !== 'solo') {
      return NextResponse.json({ error: 'An item hunt has no teams. Everyone on the roster hunts for themselves.' }, { status: 400 });
    }
    const mode = parseCompetitionMode(body.mode);
    if (!mode) return NextResponse.json({ error: 'Mode must be solo, teams or clans' }, { status: 400 });
    await setCompetitionMode(scoped, mode, typeof body.teamLateJoin === 'boolean' ? body.teamLateJoin : undefined);
    modeChanged = true;
  }

  // Repeat on (with an optional rotation) or off. Off on the current week stops the series: the cron
  // only ever makes the next one from a week that still says repeat.
  if (repeat !== undefined) {
    // A repeating competition with prizes (or an item hunt with bounties) commits the clan's coffer
    // again every week, so switching that on is a treasurer's decision, the same bar setting the
    // prizes sits behind. A moderator may still repeat one that pays nothing, and anyone may switch
    // repeat off.
    if (repeat && paysMoney(scoped) && !(await verifyFeeCollector())) {
      return NextResponse.json(
        { error: 'This competition pays prizes or bounties, so only a treasurer or admin can make it repeat — each new run promises that money again.' },
        { status: 403 },
      );
    }
    const rotation =
      repeat && Array.isArray(repeat.rotation)
        ? repeat.rotation.filter((m: unknown): m is string => typeof m === 'string' && m.length > 0).slice(0, 52)
        : null;
    await setWeeklyRepeat(scoped.clanId, compId, repeat ? { rotation: rotation && rotation.length > 0 ? rotation : null } : null);
  }

  const finalStart = parseStamp(startDate !== undefined ? startDate : scoped.startDate);
  const finalEnd = parseStamp(endDate !== undefined ? endDate : scoped.endDate);
  if ((startDate !== undefined || endDate !== undefined) && finalStart !== null && finalEnd !== null && finalEnd <= finalStart) {
    return NextResponse.json({ error: 'The end has to come after the start.' }, { status: 400 });
  }

  // "Completed" files it as finished and posts results. One that never started has none: call it off.
  if (status === 'completed' && scoped.status !== 'completed' && competitionNotStarted(scoped)) {
    return NextResponse.json({ error: 'It hasn’t started, so it can’t be completed. Call it off instead.' }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (title !== undefined) updates.title = title;
  if (startDate !== undefined) {
    updates.startDate = startDate;
    // A new start time is a new start: any hold for starting stats begins again from it (lib/weeklyStart).
    updates.startHeldFrom = null;
  }
  if (endDate !== undefined) updates.endDate = endDate;
  if (status !== undefined) updates.status = status;
  // Reversible after creation: turning it off stops the cron re-entering guests; it does not remove
  // the ones already entered (that is "Drop all guests"). Turning it on enters them on the next tick.
  if (typeof includeGuests === 'boolean') updates.includeGuests = includeGuests ? 1 : 0;
  // The three-way setting (lib/weeklyGuests): 'off' | 'all' | 'alts'.
  else if (includeGuests === 'off' || includeGuests === 'all' || includeGuests === 'alts') updates.includeGuests = GUEST_MODE_VALUE[includeGuests as GuestMode];
  if (!modeChanged && typeof body.teamLateJoin === 'boolean') updates.teamLateJoin = body.teamLateJoin;
  // Who from this clan races: 'all' (roster swept in) or 'selected' (only the people an admin adds).
  if (body.hostEntrants === 'all' || body.hostEntrants === 'selected') updates.hostEntrants = body.hostEntrants;
  // Sign-ups (lib/weeklySignups): members enter themselves, so nothing sweeps the roster in. Turning
  // them on makes it a "selected people" competition; the people already in stay in. A new fee is
  // owed by whoever signs up from now on; fees already recorded keep their amounts.
  if (typeof body.selfSignup === 'boolean') {
    updates.selfSignup = body.selfSignup;
    // Switching them off leaves the fee as it was: the amount is a treasurer's to change, and with
    // sign-ups off nobody new can owe it.
    if (body.selfSignup) updates.hostEntrants = 'selected';
  }
  if (body.entryFee !== undefined && (body.selfSignup === true || (body.selfSignup === undefined && scoped.selfSignup))) {
    if (!(await verifyFeeCollector())) return NextResponse.json({ error: 'Only a treasurer or admin can set an entry fee.' }, { status: 403 });
    updates.entryFee = cleanEntryFee(body.entryFee);
  }
  // Fees into the prizes: the clan's money again, so the same bar. It decides where fees settled
  // FROM NOW go; ones already in the coffer stay there until they are undone.
  if (typeof body.feesToPrizes === 'boolean' && body.feesToPrizes !== scoped.feesToPrizes) {
    if (!(await verifyFeeCollector())) return NextResponse.json({ error: 'Only a treasurer or admin can add entry fees to the prizes.' }, { status: 403 });
    updates.feesToPrizes = body.feesToPrizes;
  }
  // Whether an unpaid winner holds the prizes: what the coffer pays and when, so a treasurer's too.
  if (typeof body.feeGatesPrize === 'boolean' && body.feeGatesPrize !== scoped.feeGatesPrize) {
    if (!(await verifyFeeCollector())) return NextResponse.json({ error: 'Only a treasurer or admin can change when prizes are paid.' }, { status: 403 });
    updates.feeGatesPrize = body.feeGatesPrize;
  }

  // Which game counts (lib/competitionGame): only before it starts. Scores are read from the tables it
  // names, so changing it mid-race would compare one save's start with another's finish.
  if (body.countsOn !== undefined && body.countsOn !== scoped.countsOn) {
    if (parseStamp(scoped.startDate) !== null && (parseStamp(scoped.startDate) as number) <= Date.now()) {
      return NextResponse.json({ error: 'Which game counts can only change before the competition starts.' }, { status: 400 });
    }
    const counts = checkCountsOn(body.countsOn, scoped.type);
    if (!counts.ok) return NextResponse.json({ error: counts.error }, { status: 400 });
    updates.countsOn = counts.value;
  }
  // What the prizes are paid in: the clan's money, so a treasurer's; never once they are settled. A
  // competition that no longer counts Hardcore Worlds (or a clan without that coffer) pays main gp.
  // Only asked when this save is about the game or the currency: an unrelated edit (a title) never moves money.
  const nextCounts = (updates.countsOn as string | undefined) ?? scoped.countsOn;
  const aboutMoney = body.prizeCurrency !== undefined || updates.countsOn !== undefined;
  const hcwCoffer = aboutMoney && (await getSetting(scoped.clanId, HCW_COFFER_SETTING_KEY)) === '1';
  const nextCurrency = aboutMoney ? prizeCurrencyFor(body.prizeCurrency ?? scoped.prizeCurrency, nextCounts, hcwCoffer) : scoped.prizeCurrency;
  if (nextCurrency !== scoped.prizeCurrency) {
    if (scoped.prizesSettledAt) return NextResponse.json({ error: 'These prizes are already settled.' }, { status: 400 });
    if (!(await verifyFeeCollector())) return NextResponse.json({ error: 'Only a treasurer or admin can change what the prizes are paid in.' }, { status: 403 });
    updates.prizeCurrency = nextCurrency;
  }

  // The role its start/results posts ping: any time before that post goes out. Null clears it.
  if (body.pingRoleId !== undefined) updates.pingRoleId = cleanPingRole(body.pingRoleId);
  if (typeof body.pingOnStart === 'boolean') updates.pingOnStart = body.pingOnStart;
  if (typeof body.pingOnEnd === 'boolean') updates.pingOnEnd = body.pingOnEnd;
  if (typeof body.postOnStart === 'boolean') updates.postOnStart = body.postOnStart;
  if (typeof body.postOnEnd === 'boolean') updates.postOnEnd = body.postOnEnd;

  if (Object.keys(updates).length === 0 && modeChanged) {
    return NextResponse.json((await db.select().from(weeklyCompetitions).where(eq(weeklyCompetitions.id, compId)))[0]);
  }
  if (Object.keys(updates).length === 0) {
    if (repeat !== undefined) return NextResponse.json({ ok: true, repeat: await getWeeklyRepeat(scoped.clanId, compId) });
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  await db.update(weeklyCompetitions).set(updates).where(eq(weeklyCompetitions.id, compId));

  // The ladder's hold follows its currency into the other pot (or is recorded unheld there when that
  // pot can't cover it), exactly as setting the prizes does.
  if (updates.prizeCurrency) {
    const pool = await getWeeklyPool(compId);
    if (pool && pool.status !== 'paid') {
      const currency = updates.prizeCurrency as PrizeCurrency;
      const args = { clanId: scoped.clanId, competitionId: compId, amount: Math.abs(pool.amount), userId: user.userId > 0 ? user.userId : null, currency };
      const held = await setWeeklyPool({ ...args, hold: pool.status === 'reserved' });
      if (!held.ok) await setWeeklyPool({ ...args, hold: false });
    }
  }

  // The switch is saved; now make the list match what was asked.
  let clearedEntrants: number | undefined;
  let enrolled: number | undefined;
  if (clearEntrants) {
    clearedEntrants = (await clearHostEntrants(scoped)) ?? 0;
  } else if (updates.hostEntrants === 'all' && scoped.hostEntrants === 'selected' && scoped.status !== 'completed') {
    // Back to all members: enter the roster now rather than on the next cron tick (which only
    // visits running competitions), so the page shows what the setting says.
    enrolled = await enrollAllPlayers(compId);
  }

  const updated = await db.select().from(weeklyCompetitions).where(eq(weeklyCompetitions.id, compId));
  if (updated.length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ ...updated[0], ...(clearedEntrants !== undefined ? { clearedEntrants } : {}), ...(enrolled !== undefined ? { enrolled } : {}) });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const compId = parseInt(id, 10);

  // Same guard, and it matters more here: unscoped, this deleted another clan's competition along
  // with every participant row and player snapshot hanging off it.
  const comp = await competitionForRequest(request, compId);
  if (!comp) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Whoever runs competitions may call one off before it starts. After that, deleting throws away
  // people's standings, which is an admin's call; so is one whose dates were moved back after it ran.
  if ((!competitionNotStarted(comp) || (await competitionHasProgress(comp))) && !(await verifyAdmin())) {
    return NextResponse.json({ error: 'It has started, so only an admin can delete it. You can end it now instead.' }, { status: 403 });
  }

  // Delete children explicitly — the schema declares ON DELETE CASCADE, but the live
  // tables predate the squashed migration baseline and may not carry it, which made
  // this delete fail with a foreign-key error.
  try {
    // Give the ladder's hold back before the competition goes. The coffer row's competition link is
    // ON DELETE SET NULL, so a reserved pool would outlive the thing it was holding gp for and sit
    // on the ledger forever with nothing left to release it.
    await releaseWeeklyPool(compId, user.userId > 0 ? user.userId : null);
    await db.delete(playerSnapshots).where(eq(playerSnapshots.weeklyCompetitionId, compId));
    await db.delete(huntDrops).where(eq(huntDrops.competitionId, compId));
    await db.delete(weeklyParticipants).where(eq(weeklyParticipants.competitionId, compId));
    await db.delete(weeklyCompetitions).where(eq(weeklyCompetitions.id, compId));
  } catch (err) {
    return NextResponse.json({ error: `Delete failed: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
