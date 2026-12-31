import type { PrizeCurrency } from '@/lib/competitionGame';
import { db } from '@/db';
import { cofferEntries, clanRoster, type CofferEntry } from '@/db/schema';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { foldBalance, foldMoneyOut, type CofferBalance, type CofferMoneyOut } from '@/lib/cofferMath';
import { announceCofferMovement } from '@/lib/cofferFeed';

/**
 * Tell the coffer channel, without making the ledger wait for Discord.
 *
 * Deliberately not awaited by its callers: the row is already written and committed, and a slow or
 * dead webhook must not hold up the request that filed a donation. `announceCofferMovement` never
 * throws, so there is nothing here for an unhandled rejection to catch.
 */
export function announce(clanId: number, row: CofferEntry | null | undefined): void {
  if (!row) return;
  void getCofferBalance(clanId)
    .then((b) => announceCofferMovement(clanId, row, b.available))
    .catch(() => {});
}

// The clan coffer's database side. The arithmetic — what counts as money and what a balance MEANS —
// lives in lib/cofferMath so a page can render a balance without importing the database.
export * from '@/lib/cofferMath';

/**
 * The clan's balance, summed in the database. Called on every mission claim and on every coffer
 * surface, so it is one grouped query rather than a table scan in JS.
 */
export async function getCofferBalance(clanId: number, currency: PrizeCurrency = 'gp'): Promise<CofferBalance> {
  // clan-scope: takes the clan id its caller already settled.
  const rows = await db
    .select({
      kind: cofferEntries.kind,
      status: cofferEntries.status,
      total: sql<number>`coalesce(sum(${cofferEntries.amount}), 0)`,
    })
    .from(cofferEntries)
    // One pot at a time: the main game's gp and a Hardcore Worlds coffer never add up.
    .where(and(eq(cofferEntries.clanId, clanId), eq(cofferEntries.currency, currency)))
    .groupBy(cofferEntries.kind, cofferEntries.status);
  return foldBalance(rows.map((r) => ({ kind: r.kind, status: r.status, total: Number(r.total) })));
}

// ---- Writes ------------------------------------------------------------------------------------

/**
 * A member reporting gp they handed over. Lands 'pending': it is evidence, not money, until staff
 * approve it. `amount` is trusted only as far as the approver's eyes — the proof screenshot and the
 * name on the row are what they check.
 */
export async function fileDonation(args: {
  clanId: number;
  amount: number;
  clanMemberId: number | null;
  rsn: string | null;
  createdByUserId: number | null;
  proofBlobUrl?: string | null;
  note?: string | null;
  /** Which pot it went into (a Hardcore Worlds donation is HCW gp). */
  currency?: PrizeCurrency;
}): Promise<CofferEntry> {
  const amount = Math.max(1, Math.floor(args.amount));
  const [row] = await db
    .insert(cofferEntries)
    .values({
      clanId: args.clanId,
      kind: 'donation',
      amount,
      status: 'pending',
      clanMemberId: args.clanMemberId,
      rsn: args.rsn,
      createdByUserId: args.createdByUserId,
      proofBlobUrl: args.proofBlobUrl ?? null,
      note: args.note ?? null,
      currency: args.currency ?? 'gp',
    })
    .returning();
  announce(args.clanId, row);
  return row;
}

/**
 * Staff resolving a pending donation. Conditional on it still being pending, so two approvers
 * clicking at once credit the coffer once.
 */
export async function settleDonation(args: {
  clanId: number;
  entryId: number;
  approve: boolean;
  userId: number | null;
}): Promise<CofferEntry | null> {
  const [row] = await db
    .update(cofferEntries)
    .set({
      status: args.approve ? 'approved' : 'rejected',
      settledByUserId: args.userId,
      settledAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(cofferEntries.id, args.entryId),
        eq(cofferEntries.clanId, args.clanId),
        eq(cofferEntries.kind, 'donation'),
        eq(cofferEntries.status, 'pending'),
      ),
    )
    .returning();
  announce(args.clanId, row);
  return row ?? null;
}

/**
 * A donation staff are RECORDING rather than approving, credited to one member or several.
 *
 * Two things it is not. It is not `fileDonation`, which is a member's claim about their own gift and
 * waits for somebody to believe it — a treasurer typing this IS the approval, so the rows land
 * approved. And it is not an adjustment, which belongs to nobody: the whole point of naming the
 * donors is that the coffer page's top-donor list is the only thanks most of them get, and gp that
 * arrived as "the clan" thanks nobody.
 *
 * Several people is ONE ROW EACH, not one row with a list. A donation from three people is three
 * donations that happened to arrive together — it is what the ledger already means by a donation,
 * what the top-donor sum already counts, and it survives one of them later being disputed.
 */
export async function recordDonations(args: {
  clanId: number;
  donors: { clanMemberId: number | null; rsn: string | null; amount: number }[];
  userId: number | null;
  note?: string | null;
  currency?: PrizeCurrency;
}): Promise<CofferEntry[]> {
  const donors = args.donors
    .map((d) => ({ ...d, amount: Math.floor(d.amount) }))
    .filter((d) => d.amount > 0);
  if (donors.length === 0) return [];

  const now = new Date().toISOString();
  const shared = donors.length > 1 ? `${args.note ? `${args.note} — ` : ''}part of a ${donors.length}-way donation` : args.note;
  const rows = await db
    .insert(cofferEntries)
    .values(
      donors.map((d) => ({
        clanId: args.clanId,
        kind: 'donation',
        amount: d.amount,
        status: 'approved',
        clanMemberId: d.clanMemberId,
        rsn: d.rsn,
        createdByUserId: args.userId,
        settledByUserId: args.userId,
        settledAt: now,
        note: shared ?? null,
        currency: args.currency ?? 'gp',
      })),
    )
    .returning();
  for (const row of rows) announce(args.clanId, row);
  return rows;
}

export type AdjustmentResult =
  | { ok: true; entry: CofferEntry }
  | { ok: false; error: string; wouldLeave: number };

/**
 * A staff correction: seed the pot, write off gp spent elsewhere, fix a fat-fingered donation.
 *
 * IT MAY NOT TAKE THE POT BELOW ZERO. A clan cannot spend gp it does not have, and a ledger that
 * lets it says something untrue about the real pile of coins somebody is holding. The floor is
 * `available` rather than `confirmed`, because gp already promised to a live board or an unpaid
 * winner is spoken for: spending past it would fund a prize twice, which is the failure the three
 * numbers exist to prevent. Writing off more than that is a decision about those promises first —
 * cancel or pay them, and the gp they hold comes back here.
 *
 * `force` is the way past it, and it exists because the ledger's job is to match reality rather than
 * to argue with it: gp really can leave in game before anyone writes it down. The caller has to ask
 * for it deliberately — the refusal carries the resulting balance so a treasurer confirms the number
 * they are about to create rather than a shrug.
 */
export async function recordAdjustment(args: {
  clanId: number;
  amount: number;
  userId: number | null;
  note?: string | null;
  /** Record it even though it takes the coffer below zero. See the note above. */
  force?: boolean;
  currency?: PrizeCurrency;
}): Promise<AdjustmentResult> {
  const amount = Math.trunc(args.amount);
  const currency = args.currency ?? 'gp';
  if (amount < 0 && !args.force) {
    const balance = await getCofferBalance(args.clanId, currency);
    const pot = currency === 'hcw' ? 'Hardcore Worlds coffer' : 'coffer';
    if (-amount > balance.available) {
      return {
        ok: false,
        wouldLeave: balance.available + amount,
        error:
          balance.reserved > 0
            ? `The ${pot} has ${balance.available.toLocaleString()} gp free to spend — the rest of the ${balance.confirmed.toLocaleString()} is already promised. Cancel or pay those first.`
            : `The ${pot} only has ${balance.available.toLocaleString()} gp. It cannot go below zero.`,
      };
    }
  }
  const [row] = await db
    .insert(cofferEntries)
    .values({
      clanId: args.clanId,
      kind: 'adjustment',
      amount,
      status: 'approved',
      createdByUserId: args.userId,
      settledByUserId: args.userId,
      settledAt: new Date().toISOString(),
      note: args.note ?? null,
      currency,
    })
    .returning();
  announce(args.clanId, row);
  return { ok: true, entry: row };
}

/**
 * Reserve a prize against the coffer, or don't.
 *
 * Returns the award row when the money was there, null when it wasn't — and the caller treats null
 * as "unfunded", which is a legitimate outcome, not an error: a dry coffer does not stop missions
 * dropping, it just means the winner takes points instead of gp.
 *
 * The idempotency key is `completionId`: the settle pass re-runs over the same open missions every
 * minute and must not mint a second award for a claim it already paid for. The insert is guarded by
 * a unique index, so a duplicate loses the race in the database rather than in a check-then-write
 * window. The funds check reads the balance immediately before inserting; two claims landing in the
 * same millisecond can still over-reserve by one prize, which the treasurer sees as a negative
 * available balance rather than as silent nonsense.
 */
export async function reserveAward(args: {
  clanId: number;
  amount: number;
  eventId: number;
  tileId: number;
  completionId: number;
  place: number;
  clanMemberId: number | null;
  rsn: string | null;
  note?: string | null;
}): Promise<CofferEntry | null> {
  const amount = Math.max(0, Math.floor(args.amount));
  if (amount <= 0) return null;
  const existing = await findAwardForCompletion(args.completionId);
  if (existing) return existing.status === 'cancelled' ? null : existing;
  const balance = await getCofferBalance(args.clanId);
  if (balance.available < amount) return null;
  try {
    const [row] = await db
      .insert(cofferEntries)
      .values({
        clanId: args.clanId,
        kind: 'award',
        amount: -amount,
        status: 'reserved',
        eventId: args.eventId,
        tileId: args.tileId,
        completionId: args.completionId,
        place: args.place,
        clanMemberId: args.clanMemberId,
        rsn: args.rsn,
        note: args.note ?? null,
      })
      .returning();
    announce(args.clanId, row);
    return row;
  } catch {
    // Lost the unique-index race: somebody else's insert for this completion won. Theirs stands.
    return findAwardForCompletion(args.completionId);
  }
}

/**
 * Record a prize that could NOT be paid, so the ledger can answer the first question the winner
 * asks. It holds no money (status 'unfunded' never counts toward the balance) and is never retried:
 * the funding decision belongs to the moment the mission was claimed, and a donation that arrives an
 * hour later does not retroactively change what somebody won. Same idempotency key as a real award.
 */
/**
 * Reserve a Skill/Boss of the Week prize against the coffer.
 *
 * Same movement as a mission award — gp leaves as `reserved` and a treasurer sends it — but keyed
 * on (competition, place) because a weekly has no completion row to be idempotent against. The
 * unique index is what actually enforces that; the pre-check just avoids the noisy insert.
 *
 * A place the pot cannot cover is still written, as `unfunded` — see below. Null means only that
 * the amount was nothing, or that another pass already owns this place.
 */
export async function reserveWeeklyAward(args: {
  clanId: number;
  amount: number;
  weeklyCompetitionId: number;
  /** The finishing place it pays; null for an item hunt bounty, which `bounty` keys instead. */
  place: number | null;
  /** An item hunt bounty (lib/itemHunt huntBountyClaims): the item, and which player to get it this pays. */
  bounty?: { itemId: number; itemPlace: number };
  clanMemberId: number | null;
  rsn: string | null;
  note?: string | null;
  /** The pot the competition pays from (weekly_competitions.prize_currency). */
  currency?: PrizeCurrency;
}): Promise<CofferEntry | null> {
  const amount = Math.max(0, Math.floor(args.amount));
  if (amount <= 0) return null;
  if (!args.bounty && args.place == null) return null;
  const currency = args.currency ?? 'gp';
  // The slot this award fills: (competition, place), or a bounty's (competition, item, item place).
  // Each has its own unique index, so a second settle pass finds the row instead of paying twice.
  const slot = args.bounty
    ? and(
        eq(cofferEntries.weeklyCompetitionId, args.weeklyCompetitionId),
        eq(cofferEntries.itemId, args.bounty.itemId),
        eq(cofferEntries.itemPlace, args.bounty.itemPlace),
      )
    : and(eq(cofferEntries.weeklyCompetitionId, args.weeklyCompetitionId), eq(cofferEntries.place, args.place!));
  const existing = await db.query.cofferEntries.findFirst({ where: slot });
  if (existing) return existing.status === 'cancelled' ? null : existing;
  // Short pot: the row is still written, as `unfunded`. A clan that promised gp and could not pay
  // should carry that on its ledger — dropping the row instead would leave the winner with nothing
  // and no record that anything was ever owed.
  const balance = await getCofferBalance(args.clanId, currency);
  const funded = balance.available >= amount;
  try {
    const [row] = await db
      .insert(cofferEntries)
      .values({
        clanId: args.clanId,
        kind: 'award',
        amount: -amount,
        status: funded ? 'reserved' : 'unfunded',
        weeklyCompetitionId: args.weeklyCompetitionId,
        place: args.bounty ? null : args.place,
        itemId: args.bounty?.itemId ?? null,
        itemPlace: args.bounty?.itemPlace ?? null,
        clanMemberId: args.clanMemberId,
        rsn: args.rsn,
        note: args.note ?? null,
        currency,
      })
      .returning();
    announce(args.clanId, row);
    return row;
  } catch {
    // Lost the unique-index race with a concurrent settle pass. Theirs stands.
    return (await db.query.cofferEntries.findFirst({ where: slot })) ?? null;
  }
}

export async function recordUnfundedAward(args: {
  clanId: number;
  amount: number;
  eventId: number;
  tileId: number;
  completionId: number;
  place: number;
  clanMemberId: number | null;
  rsn: string | null;
}): Promise<CofferEntry | null> {
  const existing = await findAwardForCompletion(args.completionId);
  if (existing) return existing;
  try {
    const [row] = await db
      .insert(cofferEntries)
      .values({
        clanId: args.clanId,
        kind: 'award',
        amount: -Math.max(0, Math.floor(args.amount)),
        status: 'unfunded',
        eventId: args.eventId,
        tileId: args.tileId,
        completionId: args.completionId,
        place: args.place,
        clanMemberId: args.clanMemberId,
        rsn: args.rsn,
        note: 'Coffer was empty when this was claimed',
      })
      .returning();
    announce(args.clanId, row);
    return row;
  } catch {
    return findAwardForCompletion(args.completionId);
  }
}

export async function findAwardForCompletion(completionId: number): Promise<CofferEntry | null> {
  // clan-scope: global -- keyed by a completion id whose event the caller has already settled.
  const row = await db.query.cofferEntries.findFirst({
    where: and(eq(cofferEntries.completionId, completionId), eq(cofferEntries.kind, 'award')),
  });
  return row ?? null;
}

// ---- Event prize pools -------------------------------------------------------------------------
//
// A board pays its own prizes: entry fees plus whatever the host adds, split across placements by
// lib/payouts. What it could not do was take that money out of the CLAN'S coffer — a host funding a
// bingo out of clan funds moved the gp by hand and the ledger never heard about it.
//
// So this is deliberately the dumbest movement in the file. One row per event, no places, no
// winners, no idempotency key beyond "one pool per event": the coffer commits an amount to a board
// and stops there, because the board already knows how to divide it.
//
// HELD OR NOT. A pool is a promise, and the gp has not moved yet — so the host says which kind of
// promise it is. `reserved` HOLDS it: the amount leaves the available balance immediately, so no
// other board and no mission can promise the same gp. `planned` does not: the pool is advertised on
// the event and recorded here, but the coffer stays spendable until somebody actually pays it. The
// first is right for a board running now; the second is right for one in six weeks, where freezing
// half the pot until then is its own kind of wrong. Both are advertised the same to players — the
// difference is only whether the clan's own money is committed yet.

/** Every status a pool row can hold and still be this event's pool. */
const LIVE_POOL_STATUSES = ['planned', 'reserved', 'paid'] as const;

/** The pool row for an event, if it has one. Cancelled rows read as no pool. */
export async function getEventPool(eventId: number): Promise<CofferEntry | null> {
  // clan-scope: global -- keyed by an event id whose clan the caller has already settled.
  const row = await db.query.cofferEntries.findFirst({
    where: and(
      eq(cofferEntries.eventId, eventId),
      eq(cofferEntries.kind, 'pool'),
      // A challenge tile's prize hold (getTilePool) names the event too; it is marked place 0.
      isNull(cofferEntries.place),
      inArray(cofferEntries.status, [...LIVE_POOL_STATUSES]),
    ),
  });
  return row ?? null;
}

/** What an event's pool is worth, as a positive number. 0 when it has none. */
export async function eventPoolGp(eventId: number): Promise<number> {
  const row = await getEventPool(eventId);
  return row ? Math.abs(row.amount) : 0;
}

export type SetPoolResult =
  | { ok: true; entry: CofferEntry | null }
  | { ok: false; error: string };

/**
 * Set (or clear) what an event takes from the coffer.
 *
 * Editing means editing the SAME row rather than stacking a second one, so a host who types 500m,
 * thinks better of it and types 300m has committed 300m — not 800m, and not two lines on the ledger
 * arguing about which is current. Clearing it cancels the row: the gp was never sent, so it comes
 * straight back to available rather than leaving a refund to be reconciled.
 *
 * Once a treasurer has marked it PAID the amount is history and this refuses. The money is gone; a
 * change of mind then is an adjustment, which is a different sentence about a different fact.
 */
export async function setEventPool(args: {
  clanId: number;
  eventId: number;
  amount: number;
  /** Hold the gp now (reserved) or merely record the promise (planned). See the note above. */
  hold: boolean;
  userId: number | null;
  note?: string | null;
}): Promise<SetPoolResult> {
  const amount = Math.max(0, Math.floor(args.amount));
  const existing = await getEventPool(args.eventId);
  if (existing?.status === 'paid') {
    return { ok: false, error: 'That prize money has already been paid out. Record a change as an adjustment instead.' };
  }
  const status = args.hold ? 'reserved' : 'planned';
  // What this pool is holding TODAY, which is nothing at all when it was only planned.
  const held = existing?.status === 'reserved' ? Math.abs(existing.amount) : 0;
  const current = existing ? Math.abs(existing.amount) : 0;
  if (amount === current && existing?.status === status) return { ok: true, entry: existing };

  // Only what the coffer is being asked to hold ON TOP of what this pool already holds has to be
  // affordable. Its own gp is not competing with itself, a host trimming an over-promise is never
  // blocked for having made it, and turning a hold OFF asks the coffer for nothing.
  if (args.hold && amount > held) {
    const balance = await getCofferBalance(args.clanId);
    if (balance.available < amount - held) {
      return {
        ok: false,
        error: `The coffer only has ${balance.available.toLocaleString()} gp available. Record it without holding if you mean to fund it later.`,
      };
    }
  }

  const editable = and(eq(cofferEntries.id, existing?.id ?? -1), inArray(cofferEntries.status, ['planned', 'reserved']));

  if (amount === 0) {
    if (!existing) return { ok: true, entry: null };
    const [row] = await db
      .update(cofferEntries)
      .set({ status: 'cancelled', settledByUserId: args.userId, settledAt: new Date().toISOString() })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: null };
  }

  if (existing) {
    const [row] = await db
      .update(cofferEntries)
      .set({ amount: -amount, status, note: args.note ?? existing.note })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: row ?? existing };
  }

  const [row] = await db
    .insert(cofferEntries)
    .values({
      clanId: args.clanId,
      kind: 'pool',
      amount: -amount,
      status,
      eventId: args.eventId,
      createdByUserId: args.userId,
      note: args.note ?? null,
    })
    .returning();
  announce(args.clanId, row);
  return { ok: true, entry: row };
}

/**
 * The gp a weekly competition's prize ladder is holding, if any.
 *
 * A POOL row, not an award: a ladder promises places, and which person wins each one is not known
 * until the week ends. The hold is the promise; the awards that replace it at settlement are the
 * payments. Keyed on the competition, with no `place`, which is what tells the two apart.
 */
export async function getWeeklyPool(competitionId: number): Promise<CofferEntry | null> {
  // clan-scope: global -- keyed by a competition id whose clan the caller has already settled.
  const row = await db.query.cofferEntries.findFirst({
    where: and(
      eq(cofferEntries.weeklyCompetitionId, competitionId),
      eq(cofferEntries.kind, 'pool'),
      isNull(cofferEntries.place),
      inArray(cofferEntries.status, [...LIVE_POOL_STATUSES]),
    ),
  });
  return row ?? null;
}

/**
 * Set (or clear) what a weekly competition's ladder takes from the coffer.
 *
 * WHY A HOLD AT ALL. Before this, a ladder reserved nothing until the week ended, so "available for
 * prizes" counted gp three live competitions had each already promised. They all read as funded, and
 * whichever settled last found the pot empty and recorded a winner it could not pay. The promise now
 * costs the pot the moment it is made, which is the only version of the number a host can plan with.
 *
 * `hold` false records the promise without locking the gp — same choice an event's pool offers, for
 * the clan that means to fund it from somewhere else.
 *
 * The same row is edited rather than stacked, so a host who types 5m, thinks better of it and types
 * 3m has promised 3m. Clearing cancels it and the gp goes straight back: nothing was ever sent.
 */
export async function setWeeklyPool(args: {
  clanId: number;
  competitionId: number;
  amount: number;
  hold: boolean;
  userId: number | null;
  note?: string | null;
  /** The pot the ladder is held in (weekly_competitions.prize_currency). */
  currency?: PrizeCurrency;
}): Promise<SetPoolResult> {
  const amount = Math.max(0, Math.floor(args.amount));
  const currency = args.currency ?? 'gp';
  let existing = await getWeeklyPool(args.competitionId);
  // The ladder moved to the other pot (main gp ↔ HCW gp): the old hold goes back where it came from,
  // and the new one is made in the right pot below.
  if (existing && existing.currency !== currency && existing.status !== 'paid') {
    await releaseWeeklyPool(args.competitionId, args.userId);
    existing = null;
  }
  if (existing?.status === 'paid') {
    return { ok: false, error: 'That prize money has already been paid out. Record a change as an adjustment instead.' };
  }
  const status = args.hold ? 'reserved' : 'planned';
  const held = existing?.status === 'reserved' ? Math.abs(existing.amount) : 0;
  const current = existing ? Math.abs(existing.amount) : 0;
  if (amount === current && existing?.status === status) return { ok: true, entry: existing };

  // Only the gp this hold is asking for ON TOP of what it already holds has to be affordable — its
  // own money is not competing with itself. See setEventPool, which this mirrors deliberately.
  if (args.hold && amount > held) {
    const balance = await getCofferBalance(args.clanId, currency);
    if (balance.available < amount - held) {
      return {
        ok: false,
        error: `The ${currency === 'hcw' ? 'Hardcore Worlds coffer' : 'coffer'} only has ${balance.available.toLocaleString()} gp available. Save it without holding if you mean to fund it later.`,
      };
    }
  }

  const editable = and(eq(cofferEntries.id, existing?.id ?? -1), inArray(cofferEntries.status, ['planned', 'reserved']));

  if (amount === 0) {
    if (!existing) return { ok: true, entry: null };
    const [row] = await db
      .update(cofferEntries)
      .set({ status: 'cancelled', settledByUserId: args.userId, settledAt: new Date().toISOString() })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: null };
  }

  if (existing) {
    const [row] = await db
      .update(cofferEntries)
      .set({ amount: -amount, status, note: args.note ?? existing.note })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: row ?? existing };
  }

  const [row] = await db
    .insert(cofferEntries)
    .values({
      clanId: args.clanId,
      kind: 'pool',
      amount: -amount,
      status,
      weeklyCompetitionId: args.competitionId,
      createdByUserId: args.userId,
      note: args.note ?? null,
      currency,
    })
    .returning();
  announce(args.clanId, row);
  return { ok: true, entry: row };
}

/**
 * Let the hold go.
 *
 * Called at settlement BEFORE the winners' awards are written, and when a competition is deleted.
 * Both are the same sentence: this money is no longer promised to a board. At settlement the awards
 * take it straight back for the places that were actually won — and whatever nobody won, or nobody
 * entered for, simply stays in the pot, which is the release the clan sees.
 *
 * Never touches a PAID row: that gp is gone, and pretending otherwise would hand it back twice.
 */
export async function releaseWeeklyPool(competitionId: number, userId: number | null = null): Promise<void> {
  const row = await getWeeklyPool(competitionId);
  if (!row || row.status === 'paid') return;
  await db
    .update(cofferEntries)
    .set({ status: 'cancelled', settledByUserId: userId, settledAt: new Date().toISOString() })
    .where(and(eq(cofferEntries.id, row.id), inArray(cofferEntries.status, ['planned', 'reserved'])));
}

// ---- Challenge tile prizes -----------------------------------------------------------------------
//
// A competitive tile on a challenge board may pay gp per place (lib/challengePrizes). The ladder is a
// promise until the event ends, so it is held the way a weekly ladder is: one POOL row for the tile,
// marked place 0 (the whole ladder, no single place), edited in place and cancelled at settle. The
// awards that replace it name the completion each placed team was given, so the completion's unique
// index is what makes a second settle pass a no-op.

/** A challenge tile's prize hold, if it has one. Cancelled rows read as none. */
export async function getTilePool(tileId: number): Promise<CofferEntry | null> {
  // clan-scope: global -- keyed by a tile id whose event and clan the caller has already settled.
  const row = await db.query.cofferEntries.findFirst({
    where: and(
      eq(cofferEntries.tileId, tileId),
      eq(cofferEntries.kind, 'pool'),
      eq(cofferEntries.place, 0),
      inArray(cofferEntries.status, [...LIVE_POOL_STATUSES]),
    ),
  });
  return row ?? null;
}

/**
 * Set (or clear) what a challenge tile's prize ladder holds in the coffer. Mirrors setWeeklyPool:
 * the same row is edited, only gp asked for ON TOP of what it already holds must be available, and
 * an amount of 0 cancels it.
 */
export async function setTilePool(args: {
  clanId: number;
  eventId: number;
  tileId: number;
  amount: number;
  hold: boolean;
  userId: number | null;
  note?: string | null;
}): Promise<SetPoolResult> {
  const amount = Math.max(0, Math.floor(args.amount));
  const existing = await getTilePool(args.tileId);
  if (existing?.status === 'paid') {
    return { ok: false, error: 'That prize money has already been paid out. Record a change as an adjustment instead.' };
  }
  const status = args.hold ? 'reserved' : 'planned';
  const held = existing?.status === 'reserved' ? Math.abs(existing.amount) : 0;
  const current = existing ? Math.abs(existing.amount) : 0;
  if (amount === current && existing?.status === status) return { ok: true, entry: existing };

  if (args.hold && amount > held) {
    const balance = await getCofferBalance(args.clanId);
    if (balance.available < amount - held) {
      return {
        ok: false,
        error: `The coffer only has ${balance.available.toLocaleString()} gp available to hold. Save the prizes without holding if you mean to fund them later.`,
      };
    }
  }

  const editable = and(eq(cofferEntries.id, existing?.id ?? -1), inArray(cofferEntries.status, ['planned', 'reserved']));

  if (amount === 0) {
    if (!existing) return { ok: true, entry: null };
    const [row] = await db
      .update(cofferEntries)
      .set({ status: 'cancelled', settledByUserId: args.userId, settledAt: new Date().toISOString() })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: null };
  }

  if (existing) {
    const [row] = await db
      .update(cofferEntries)
      .set({ amount: -amount, status, note: args.note ?? existing.note })
      .where(editable)
      .returning();
    announce(args.clanId, row);
    return { ok: true, entry: row ?? existing };
  }

  const [row] = await db
    .insert(cofferEntries)
    .values({
      clanId: args.clanId,
      kind: 'pool',
      amount: -amount,
      status,
      eventId: args.eventId,
      tileId: args.tileId,
      place: 0,
      createdByUserId: args.userId,
      note: args.note ?? null,
    })
    .returning();
  announce(args.clanId, row);
  return { ok: true, entry: row };
}

/** Let a tile's prize hold go: at settle (before the awards), or when the tile is deleted. Never a paid row. */
export async function releaseTilePool(tileId: number, userId: number | null = null): Promise<void> {
  const row = await getTilePool(tileId);
  if (!row || row.status === 'paid') return;
  // clan-scope: global -- the row was just found by the tile id the caller settled.
  await db
    .update(cofferEntries)
    .set({ status: 'cancelled', settledByUserId: userId, settledAt: new Date().toISOString() })
    .where(and(eq(cofferEntries.id, row.id), inArray(cofferEntries.status, ['planned', 'reserved'])));
}

/**
 * Coffer money hangs on this tile: a live prize hold, or award rows from a settle. Deleting such a tile
 * moves gp (the hold goes back, awards lose their tile), so only a treasurer may (tileDeleteNeedsTreasurer).
 */
export async function tileCofferMoney(tileId: number): Promise<{ pool: boolean; awards: number }> {
  const pool = (await getTilePool(tileId)) != null;
  // clan-scope: global -- keyed by a tile id whose event and clan the caller has already settled.
  const awards = await db
    .select({ id: cofferEntries.id })
    .from(cofferEntries)
    .where(and(eq(cofferEntries.tileId, tileId), eq(cofferEntries.kind, 'award'), inArray(cofferEntries.status, ['planned', 'reserved', 'paid'])));
  return { pool, awards: awards.length };
}

/**
 * tileCofferMoney for many tiles at once: the ones with money on them. Pass the transaction that has
 * those tile rows locked and the answer holds until it ends, because a new entry has to lock its tile too.
 */
export async function tilesWithCofferMoney(tileIds: readonly number[], exec: Pick<typeof db, 'select'> = db): Promise<Set<number>> {
  if (tileIds.length === 0) return new Set();
  // clan-scope: global -- keyed by tile ids whose event and clan the caller has already settled.
  const rows = await exec
    .select({ tileId: cofferEntries.tileId })
    .from(cofferEntries)
    .where(and(
      inArray(cofferEntries.tileId, [...tileIds]),
      or(
        and(eq(cofferEntries.kind, 'pool'), eq(cofferEntries.place, 0), inArray(cofferEntries.status, [...LIVE_POOL_STATUSES])),
        and(eq(cofferEntries.kind, 'award'), inArray(cofferEntries.status, ['planned', 'reserved', 'paid'])),
      ),
    ));
  return new Set(rows.flatMap((r) => (r.tileId != null ? [r.tileId] : [])));
}

/** Every tile prize hold on an event goes back: the board is being rebuilt or deleted. Never a paid row. */
export async function releaseEventTilePools(eventId: number, userId: number | null = null, exec: Pick<typeof db, 'update'> = db): Promise<void> {
  // clan-scope: global -- keyed by an event id whose clan the caller has already settled.
  await exec
    .update(cofferEntries)
    .set({ status: 'cancelled', settledByUserId: userId, settledAt: new Date().toISOString() })
    .where(and(eq(cofferEntries.eventId, eventId), eq(cofferEntries.kind, 'pool'), eq(cofferEntries.place, 0), inArray(cofferEntries.status, ['planned', 'reserved'])));
}

/**
 * Take a challenge tile's awards off completions that are about to be deleted (a reopened event, or
 * a team that lost its place on a re-settle). The completion's foreign key would cascade the award
 * row away, and with it the ledger's record of a prize. An award not yet sent is cancelled (its gp
 * goes back); a paid one stays paid and is only unhooked, so a later settle won't pay that place twice
 * (see paidTilePlaces).
 */
export async function detachTileAwards(completionIds: number[], userId: number | null = null): Promise<void> {
  if (completionIds.length === 0) return;
  // clan-scope: global -- keyed by completion ids of an event the caller has already settled.
  const mine = and(inArray(cofferEntries.completionId, completionIds), eq(cofferEntries.kind, 'award'));
  await db.update(cofferEntries).set({ completionId: null }).where(and(mine, eq(cofferEntries.status, 'paid')));
  await db
    .update(cofferEntries)
    .set({ completionId: null, status: 'cancelled', settledByUserId: userId, settledAt: new Date().toISOString() })
    .where(and(mine, inArray(cofferEntries.status, ['reserved', 'planned', 'unfunded'])));
}

/** The places of a tile already paid out by an earlier settle (unhooked from their completion by a reopen). */
export async function paidTilePlaces(tileId: number): Promise<Set<number>> {
  // clan-scope: global -- keyed by a tile id whose event the caller has already settled.
  const rows = await db
    .select({ place: cofferEntries.place })
    .from(cofferEntries)
    .where(and(eq(cofferEntries.tileId, tileId), eq(cofferEntries.kind, 'award'), eq(cofferEntries.status, 'paid'), isNull(cofferEntries.completionId)));
  return new Set(rows.map((r) => r.place).filter((p): p is number => p != null));
}

/** The coin prizes a settled event's tiles awarded and can pay (reserved or sent), per tile, best place first. */
export async function tileAwards(eventId: number, tileIds: number[]): Promise<Map<number, { place: number; rsn: string | null; gp: number }[]>> {
  const out = new Map<number, { place: number; rsn: string | null; gp: number }[]>();
  if (tileIds.length === 0) return out;
  // clan-scope: global -- keyed by an event id whose clan the caller has already settled.
  const rows = await db
    .select({ tileId: cofferEntries.tileId, place: cofferEntries.place, rsn: cofferEntries.rsn, amount: cofferEntries.amount })
    .from(cofferEntries)
    .where(and(eq(cofferEntries.eventId, eventId), inArray(cofferEntries.tileId, tileIds), eq(cofferEntries.kind, 'award'), inArray(cofferEntries.status, ['reserved', 'paid'])));
  for (const r of rows) {
    if (r.tileId == null || r.place == null) continue;
    const list = out.get(r.tileId) ?? [];
    list.push({ place: r.place, rsn: r.rsn, gp: Math.abs(r.amount) });
    out.set(r.tileId, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.place - b.place);
  return out;
}

/** Treasurer sent the gp (or took it back). Conditional on the row still being in the state it left. */
export async function settleAward(args: {
  clanId: number;
  entryId: number;
  paid: boolean;
  userId: number | null;
}): Promise<CofferEntry | null> {
  const [row] = await db
    .update(cofferEntries)
    .set({
      status: args.paid ? 'paid' : 'cancelled',
      settledByUserId: args.userId,
      settledAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(cofferEntries.id, args.entryId),
        eq(cofferEntries.clanId, args.clanId),
        // Pools settle the same way an award does — a treasurer sends the gp and says so. The only
        // difference is who receives it, and that is the board's business rather than the ledger's.
        inArray(cofferEntries.kind, ['award', 'pool']),
        // A PLANNED pool can be paid straight out: it was never held, and paying it is exactly the
        // moment the gp leaves. Only a paid row can be walked back, and only to cancelled.
        inArray(cofferEntries.status, args.paid ? ['reserved', 'planned'] : ['reserved', 'planned', 'paid']),
      ),
    )
    .returning();
  announce(args.clanId, row);
  return row ?? null;
}

// ---- Reads -------------------------------------------------------------------------------------

export interface CofferLedgerRow extends CofferEntry {
  /** Roster name for the member the row is about, when they still hold a seat. */
  memberName: string | null;
}

/**
 * The ledger, newest first. `kinds`/`statuses` narrow it for the queue views.
 *
 * `all` drops the limit. For the queues only (rows still waiting on a person): a queue cut at the
 * newest N rows loses its OLDEST entries first, which are the ones that have waited longest.
 */
export async function listCofferEntries(args: {
  clanId: number;
  kinds?: string[];
  statuses?: string[];
  limit?: number;
  all?: boolean;
  /** Which pot's rows (main game gp unless asked). */
  currency?: PrizeCurrency;
}): Promise<CofferLedgerRow[]> {
  const where = [eq(cofferEntries.clanId, args.clanId), eq(cofferEntries.currency, args.currency ?? 'gp')];
  if (args.kinds?.length) where.push(inArray(cofferEntries.kind, args.kinds));
  if (args.statuses?.length) where.push(inArray(cofferEntries.status, args.statuses));
  // clan-scope: global -- the ledger rows are already this clan's (filtered below); the roster join
  // only puts a name on a seat one of them names, and a seat can only belong to the clan that owns
  // the row pointing at it.
  const query = db
    .select({ entry: cofferEntries, memberName: clanRoster.rsn })
    .from(cofferEntries)
    .leftJoin(clanRoster, eq(cofferEntries.clanMemberId, clanRoster.id))
    .where(and(...where))
    .orderBy(desc(cofferEntries.id));
  const rows = await (args.all ? query : query.limit(Math.min(500, Math.max(1, args.limit ?? 100))));
  return rows.map((r) => ({ ...r.entry, memberName: r.memberName ?? null }));
}

/** Still owed and paid out, summed in the database over every row (lib/cofferMath foldMoneyOut). */
export async function getCofferMoneyOut(clanId: number, currency: PrizeCurrency = 'gp'): Promise<CofferMoneyOut> {
  // clan-scope: takes the clan id its caller already settled.
  const rows = await db
    .select({
      kind: cofferEntries.kind,
      status: cofferEntries.status,
      total: sql<number>`coalesce(sum(abs(${cofferEntries.amount})), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(cofferEntries)
    .where(
      and(
        eq(cofferEntries.clanId, clanId),
        eq(cofferEntries.currency, currency),
        or(inArray(cofferEntries.kind, ['award', 'pool']), and(eq(cofferEntries.kind, 'adjustment'), lt(cofferEntries.amount, 0))),
      ),
    )
    .groupBy(cofferEntries.kind, cofferEntries.status);
  return foldMoneyOut(rows.map((r) => ({ kind: r.kind, status: r.status, total: Number(r.total), count: Number(r.count) })));
}

/** Who has put the most in. Approved donations only — a pending claim is not a contribution yet. */
export async function topDonors(clanId: number, limit = 10, currency: PrizeCurrency = 'gp'): Promise<{ rsn: string; total: number }[]> {
  // clan-scope: global -- as above: the donations are filtered to this clan, and the join only
  // resolves the name of a seat one of them already names.
  const rows = await db
    .select({
      rsn: sql<string>`coalesce(${clanRoster.rsn}, ${cofferEntries.rsn}, 'Anonymous')`,
      total: sql<number>`coalesce(sum(${cofferEntries.amount}), 0)`,
    })
    .from(cofferEntries)
    .leftJoin(clanRoster, eq(cofferEntries.clanMemberId, clanRoster.id))
    .where(and(eq(cofferEntries.clanId, clanId), eq(cofferEntries.currency, currency), eq(cofferEntries.kind, 'donation'), eq(cofferEntries.status, 'approved')))
    .groupBy(sql`coalesce(${clanRoster.rsn}, ${cofferEntries.rsn}, 'Anonymous')`)
    .orderBy(sql`sum(${cofferEntries.amount}) desc`)
    .limit(Math.min(50, Math.max(1, limit)));
  return rows.map((r) => ({ rsn: r.rsn, total: Number(r.total) }));
}

/**
 * Does this clan keep a coffer at all?
 *
 * Asked by the site nav, which only advertises the page once there is something on it — most clans
 * will never run a prize mission, and a link to an empty pot is not navigation. One indexed row
 * lookup, not a sum: existence is the whole question.
 */
export async function clanHasCoffer(clanId: number): Promise<boolean> {
  const row = await db
    .select({ id: cofferEntries.id })
    .from(cofferEntries)
    .where(eq(cofferEntries.clanId, clanId))
    .limit(1);
  return row.length > 0;
}

/** One prize a finished competition reserved: who, which place, how much, and whether it was sent. */
export interface WeeklyWinner {
  entryId: number;
  place: number | null;
  rsn: string | null;
  gp: number;
  status: 'reserved' | 'paid' | 'planned' | 'unfunded';
}

/** A finished competition's prizes as the coffer holds them, best place first (cancelled ones left out). */
export async function weeklyWinners(clanId: number, competitionId: number): Promise<WeeklyWinner[]> {
  // clan-scope: this clan -- its own ledger rows for one of its competitions.
  const rows = await db
    .select({ id: cofferEntries.id, place: cofferEntries.place, rsn: cofferEntries.rsn, amount: cofferEntries.amount, status: cofferEntries.status })
    .from(cofferEntries)
    .where(and(eq(cofferEntries.clanId, clanId), eq(cofferEntries.weeklyCompetitionId, competitionId), eq(cofferEntries.kind, 'award')));
  return rows
    .filter((r) => r.status === 'reserved' || r.status === 'paid' || r.status === 'planned' || r.status === 'unfunded')
    .map((r) => ({ entryId: r.id, place: r.place, rsn: r.rsn, gp: Math.abs(r.amount), status: r.status as WeeklyWinner['status'] }))
    .sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
}
