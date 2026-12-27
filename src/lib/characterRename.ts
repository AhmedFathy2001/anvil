// Renaming a CHARACTER — one OSRS account whose in-game name changed — wherever the rename is noticed.
//
// THE SPLIT THIS EXISTS TO UNDO. Rosters arrive as names. After a rename, the next clan sync sees
// "Bob left, Bobby joined" and seats Bobby as a brand-new account: no event entry, no baseline, no
// owner — while the real character keeps the dead name, so its stat tiles poll a 404 for the rest of
// the event. Every path that later learns the truth (the player's plugin proving it by account hash,
// the sync matching the pair by XP, Anvil staff approving a rename request) used to give up the
// moment the new name was already taken, which after a sync it always is.
//
// So a rename ABSORBS the duplicate holding the new name, when that duplicate is plainly the same
// character seen twice: unclaimed (or claimed by the same person), and not anchored to a different
// account hash. Its seats fold into ours (lib/mergeSeats carries event entries, sign-ups, weekly rows
// and the roster rank across), anything left moves onto our account, and our account takes the name.
// The roster seat ends up on the real character, so the next sync matches it by the new name and
// tracking carries on against the original baseline. A duplicate that is somebody ELSE's character
// is refused — that is a dispute, not a rename.

import { and, eq, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanAuditLog, clanMemberships, eventParticipants, events, teams } from '@/db/schema';
import { soloTeamName } from '@/lib/teamPlacement';
import { normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { mergeSeats } from '@/lib/mergeSeats';
import { carryAccountStats } from '@/lib/accountStatsMerge';
import { deleteTape, tapeKeysOfAccounts } from '@/lib/replayTape';
import { memberSeatElsewhere } from '@/lib/guestAdmission';
import { clanSeat } from '@/lib/seatScope';
import { isEventSeat } from '@/lib/seatKinds';

export type RenameVia = 'plugin' | 'plugin-hash' | 'roster' | 'staff';

export type RenameOutcome =
  | { ok: true; changed: boolean; absorbed: number }
  | {
      ok: false;
      reason: 'invalid' | 'not_found' | 'owned_by_other' | 'different_account' | 'needs_review';
      error: string;
    };

/**
 * When a rename may ABSORB an existing account that holds the new name.
 *
 *  - 'staff': a human at Anvil looked at it.
 *  - 'split': only with ROSTER-SPLIT evidence — in some clan, this character's seat logged `left` and
 *    the holder's seat logged `joined` within one sync (rosterSplitEvidence). That is the only shape a
 *    genuine rename leaves behind; without it, "absorb whoever holds the name" is a way to take over
 *    an unclaimed roster entry by claiming its name from a modified client.
 *  - 'hash': the plugin proved the character by the account hash stored on it before (lib/characterRenameRules).
 *    The holder still has to be unclaimed or the same person's, and carry no hash or the same one.
 */
export type AbsorbPolicy = 'staff' | 'split' | 'hash';

const SPLIT_WINDOW_MS = 10 * 60 * 1000;

/** Did one sync, in one clan, report this character leaving and the holder joining? */
export async function rosterSplitEvidence(accountId: number, holderAccountId: number): Promise<boolean> {
  // clan-scope: global -- one character's seats in every clan, compared pairwise within each clan below.
  const seats = await db
    .select({ id: clanMemberships.id, clanId: clanMemberships.clanId, accountId: clanMemberships.accountId })
    .from(clanMemberships)
    // Roster seats only: an event player's seat is no evidence of an in-game roster split.
    .where(and(inArray(clanMemberships.accountId, [accountId, holderAccountId]), clanSeat()));
  const ours = seats.filter((x) => x.accountId === accountId);
  const theirs = seats.filter((x) => x.accountId === holderAccountId);
  if (ours.length === 0 || theirs.length === 0) return false;
  const rows = await db
    .select({ seat: clanAuditLog.clanMemberId, clanId: clanAuditLog.clanId, type: clanAuditLog.eventType, at: clanAuditLog.occurredAt })
    .from(clanAuditLog)
    .where(and(inArray(clanAuditLog.clanMemberId, seats.map((x) => x.id)), inArray(clanAuditLog.eventType, ['left', 'joined'])));
  for (const o of ours) {
    for (const t of theirs.filter((x) => x.clanId === o.clanId)) {
      const lefts = rows.filter((r) => r.seat === o.id && r.type === 'left');
      const joins = rows.filter((r) => r.seat === t.id && r.type === 'joined');
      for (const l of lefts) {
        for (const j of joins) {
          if (Math.abs(Date.parse(l.at) - Date.parse(j.at)) <= SPLIT_WINDOW_MS) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Do the hiscores agree that `newRsn` is this character? Its overall XP must line up with what the
 * character last had (lib/renameDetection xpVerdict — never less, not much more).
 *
 * The plugin reports the name it is logged in as, and a modified client can report any name. A name
 * cannot fake someone else's hiscores, so this is what stops "rename" from being a way to claim a
 * stronger player's name (their gains on our stat tiles) or an unclaimed member's (their seats).
 *   'ok' — they match · 'mismatch' — a different account · 'unknown' — can't tell yet.
 */
export async function corroborateRename(accountId: number, newRsn: string): Promise<'ok' | 'mismatch' | 'unknown'> {
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { statsOverallXp: true } });
  const lastXp = account?.statsOverallXp ?? null;
  if (lastXp == null || lastXp <= 0) return 'unknown';
  const { fetchSnapshotWithRetry } = await import('@/lib/hiscores');
  const { xpVerdict } = await import('@/lib/renameDetection');
  const res = await fetchSnapshotWithRetry(newRsn);
  if (res.kind !== 'value') return 'unknown';
  const verdict = xpVerdict(lastXp, res.snapshot.skills?.overall?.xp ?? undefined);
  if (!verdict) return 'unknown';
  return verdict.ok ? 'ok' : 'mismatch';
}

/**
 * The new name's own say for a hash-proven rename: 'ok' when its hiscores XP matches this character's,
 * 'absent' when the name is not on the hiscores at all (unranked: nothing to take), 'mismatch' when it
 * is a different account's, 'unknown' when it can't be told (no XP on record to compare, a lookup error).
 */
async function newNameProof(accountId: number, newRsn: string): Promise<'ok' | 'absent' | 'mismatch' | 'unknown'> {
  const { fetchSnapshotWithRetry } = await import('@/lib/hiscores');
  const res = await fetchSnapshotWithRetry(newRsn);
  if (res.kind === 'unranked') return 'absent';
  if (res.kind !== 'value') return 'unknown';
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { statsOverallXp: true } });
  const lastXp = account?.statsOverallXp ?? null;
  if (lastXp == null || lastXp <= 0) return 'unknown';
  const { xpVerdict } = await import('@/lib/renameDetection');
  const verdict = xpVerdict(lastXp, res.snapshot.skills?.overall?.xp ?? undefined);
  if (!verdict) return 'unknown';
  return verdict.ok ? 'ok' : 'mismatch';
}

function parsePrevious(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Rename `accountId` to `newRsnRaw`, absorbing a duplicate that already holds the new name when it is
 * the same character seen twice. Idempotent: renaming to the current name is a no-op.
 */
export async function renameCharacter(
  accountId: number,
  newRsnRaw: string,
  opts: {
    actorUserId: number | null;
    via: RenameVia;
    note?: string | null;
    absorb: AbsorbPolicy;
    /** The hash the PLUGIN reported for this play — the identity of the account actually logged in. */
    reportingHash?: string | null;
  },
): Promise<RenameOutcome> {
  const newRsn = sanitizeRsn(newRsnRaw);
  const newNorm = normalizeRsn(newRsn);
  if (!newRsn || !newNorm) return { ok: false, reason: 'invalid', error: 'That is not a valid RuneScape name.' };

  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId) });
  if (!account) return { ok: false, reason: 'not_found', error: 'No such character.' };
  const oldRsn = account.rsn;

  // ── The duplicate holding the new name, if any ───────────────────────────────────────────────
  let absorbed = 0;
  const holder = await db.query.accounts.findFirst({
    where: and(eq(accounts.rsnNormalized, newNorm), ne(accounts.id, accountId)),
  });
  if (holder) {
    // Somebody else's character: not a duplicate, a dispute. Same person (their plugin minted a copy
    // before the rename was known) is fine to fold.
    if (holder.claimedAt && (!account.claimedAt || holder.playerId !== account.playerId)) {
      return { ok: false, reason: 'owned_by_other', error: `${holder.rsn} belongs to another player on Anvil.` };
    }
    // Two different account hashes are two different Jagex accounts, whatever their names say — ours
    // as stored, or (when ours has none yet) the one the plugin is reporting for this very play.
    const ourHash = account.accountHash ?? opts.reportingHash ?? null;
    if (holder.accountHash && (!ourHash || holder.accountHash !== ourHash)) {
      if (!ourHash && opts.via !== 'staff') {
        return {
          ok: false,
          reason: 'needs_review',
          error: `${holder.rsn} is anchored to an account hash and this character has none to compare — Anvil staff will look at it.`,
        };
      }
    }
    if (holder.accountHash && ourHash && holder.accountHash !== ourHash) {
      return { ok: false, reason: 'different_account', error: `${holder.rsn} is a different account (its hash differs).` };
    }
    // Absorbing is taking an account's seats and event entries. Only with the evidence a real rename
    // leaves, or a human's say-so (AbsorbPolicy).
    if (opts.absorb === 'split' && !(await rosterSplitEvidence(accountId, holder.id))) {
      return {
        ok: false,
        reason: 'needs_review',
        error: `${holder.rsn} is already on a roster and nothing shows it was this character renamed — Anvil staff will look at it.`,
      };
    }

    // Fold each of the holder's seats into ours. Same clan → mergeSeats (moves event entries,
    // sign-ups, weekly rows, audit, and takes the roster's rank/presence if the holder is the side
    // the in-game roster lists). Another clan → the seat simply moves onto our account.
    const holderSeats = await db
      .select({
        id: clanMemberships.id,
        clanId: clanMemberships.clanId,
        kind: clanMemberships.kind,
        rank: clanMemberships.rank,
        source: clanMemberships.source,
        leftAt: clanMemberships.leftAt,
        lastSeenInClan: clanMemberships.lastSeenInClan,
        eventId: clanMemberships.eventId,
      })
      .from(clanMemberships)
      .where(eq(clanMemberships.accountId, holder.id));
    for (const seat of holderSeats) {
      // Its counterpart on our account: the clan seat for a clan seat; for an event player's seat, our
      // seat in the SAME event (one per account per event — the unique indexes in drizzle/0205).
      const [ours] = await db
        .select({ id: clanMemberships.id })
        .from(clanMemberships)
        .where(
          and(
            eq(clanMemberships.accountId, accountId),
            eq(clanMemberships.clanId, seat.clanId),
            isEventSeat(seat)
              ? and(eq(clanMemberships.kind, 'event'), seat.eventId == null ? isNull(clanMemberships.eventId) : eq(clanMemberships.eventId, seat.eventId))
              : clanSeat(),
          ),
        )
        .limit(1);
      if (ours) {
        const res = await mergeSeats({
          clanId: seat.clanId,
          sourceId: seat.id,
          targetId: ours.id,
          actorUserId: opts.actorUserId,
          note: `rename ${oldRsn} → ${newRsn} (${opts.via})`,
        });
        if (!res.ok) return { ok: false, reason: 'different_account', error: res.error };
        // THE ROSTER'S VIEW COMES FROM THE STRANGER. It is the seat the in-game roster just listed
        // (under the new name); ours was the one it dropped — often kept live as a guest, which
        // mergeSeats reads as "current" and would keep. Take the listed side's membership and rank.
        if (seat.leftAt == null) {
          const kind =
            seat.kind === 'member' && (await memberSeatElsewhere(seat.clanId, accountId)) != null ? 'guest' : seat.kind;
          await db
            .update(clanMemberships)
            .set({ kind, rank: seat.rank, source: seat.source, leftAt: null, lastSeenInClan: seat.lastSeenInClan })
            .where(eq(clanMemberships.id, ours.id));
        }
      } else {
        // One member seat per account: a member seat that would collide with ours elsewhere arrives
        // as a guest (lib/guestAdmission — a membership never moves between clans on its own).
        const kind = seat.kind === 'member' && (await memberSeatElsewhere(seat.clanId, accountId)) != null ? 'guest' : seat.kind;
        await db.update(clanMemberships).set({ accountId, kind }).where(eq(clanMemberships.id, seat.id));
      }
      absorbed++;
    }

    // Whatever still points at the holder account moves to ours, then the empty duplicate goes —
    // it holds the name our account is about to take (rsn_normalized is unique).
    const stillThere = await db.query.accounts.findFirst({ where: eq(accounts.id, holder.id), columns: { id: true } });
    if (stillThere) {
      await db.update(eventParticipants).set({ accountId }).where(eq(eventParticipants.accountId, holder.id));
      // Its hiscores, history, log, bests and progress are this character's too — often the newer
      // half, polled under the new name. Deleting it used to cascade all of that away.
      await carryAccountStats(holder.id, accountId);
      // Its recorded sessions go with it (ON DELETE CASCADE); their tape in the private bucket too.
      const tape = await tapeKeysOfAccounts(db, [holder.id]);
      await db.delete(accounts).where(eq(accounts.id, holder.id));
      await deleteTape(tape);
    }
  }

  // ── Our account takes the name ────────────────────────────────────────────────────────────────
  // mergeSeats may already have given it the new name (when the holder's seat was the roster's
  // current one); re-read rather than assume.
  const now = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId) });
  if (!now) return { ok: false, reason: 'not_found', error: 'No such character.' };
  const changed = now.rsnNormalized !== newNorm || now.rsn !== newRsn || normalizeRsn(oldRsn) !== newNorm;

  // Never list the name it now has among the names it used to have (mergeSeats may have added it).
  const previous = parsePrevious(now.previousRsns).filter((p) => normalizeRsn(p) !== newNorm);
  for (const name of [oldRsn, now.rsn]) {
    if (name && normalizeRsn(name) !== newNorm && !previous.some((p) => normalizeRsn(p) === normalizeRsn(name))) {
      previous.push(name);
    }
  }
  await db
    .update(accounts)
    .set({
      rsn: newRsn,
      rsnNormalized: newNorm,
      previousRsns: previous.length ? JSON.stringify(previous) : null,
      // The old name's hiscores 404 was this rename, not a ban — poll the new name again.
      status: now.status === 'unranked' ? 'active' : now.status,
      offHiscoresAt: null,
    })
    .where(eq(accounts.id, accountId));

  // ── Everything that displays or matches by name ──────────────────────────────────────────────
  const seats = await db
    .select({ id: clanMemberships.id, clanId: clanMemberships.clanId })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.accountId, accountId), isNull(clanMemberships.leftAt)));
  // clan-scope: global -- one character's seats in every clan; a rename is a fact about the character.
  const allSeatIds = (
    await db.select({ id: clanMemberships.id }).from(clanMemberships).where(eq(clanMemberships.accountId, accountId))
  ).map((s) => s.id);
  // Event rows carry a name of their own: boards, Discord posts and co-op matching (teammates report
  // the NEW name) all read it.
  await db.update(eventParticipants).set({ name: newRsn }).where(eq(eventParticipants.accountId, accountId));
  if (allSeatIds.length) {
    await db.update(eventParticipants).set({ name: newRsn }).where(inArray(eventParticipants.clanMemberId, allSeatIds));
  }
  await renameSoloTeams(accountId, newRsn, previous);
  if (normalizeRsn(oldRsn) !== newNorm) {
    const { applyRenameToActiveWeeklyParticipants } = await import('@/lib/weekly');
    for (const seat of seats) {
      await applyRenameToActiveWeeklyParticipants(seat.id, oldRsn, newRsn).catch(() => {});
    }
  }

  if (changed) {
    await db
      .insert(clanAuditLog)
      .values(
        (seats.length ? seats : [{ id: null as number | null, clanId: null as number | null }]).map((s) => ({
          clanId: s.clanId,
          clanMemberId: s.id,
          eventType: 'renamed',
          oldValue: JSON.stringify({ rsn: oldRsn }),
          newValue: JSON.stringify({ rsn: newRsn, absorbed }),
          notes: opts.note ?? `via ${opts.via}`,
          actorUserId: opts.actorUserId,
        })),
      )
      .catch(() => {});
  }
  return { ok: true, changed, absorbed };
}

/**
 * On a board where everyone plays for themselves the team IS the player, named after them when they
 * signed up (lib/teamPlacement soloTeamName), so it follows the rename. A name they chose themselves stays.
 */
async function renameSoloTeams(accountId: number, newRsn: string, oldNames: string[]): Promise<void> {
  const old = new Set(oldNames.map(normalizeRsn));
  // clan-scope: global -- one character's own entries; a rename is a fact about the character.
  const mine = await db
    .select({ id: teams.id, name: teams.name, eventId: teams.eventId })
    .from(eventParticipants)
    .innerJoin(teams, eq(teams.id, eventParticipants.teamId))
    .innerJoin(events, eq(events.id, teams.eventId))
    .leftJoin(clanMemberships, eq(clanMemberships.id, eventParticipants.clanMemberId))
    .where(and(eq(events.teamPlacement, 'solo'), or(eq(eventParticipants.accountId, accountId), eq(clanMemberships.accountId, accountId))));
  for (const team of mine) {
    // "Name (2)" is what a second player of that name was given.
    if (!old.has(normalizeRsn(team.name)) && !old.has(normalizeRsn(team.name.replace(/ \(\d+\)$/, '')))) continue;
    const others = await db.select({ name: teams.name }).from(teams).where(and(eq(teams.eventId, team.eventId), ne(teams.id, team.id)));
    await db.update(teams).set({ name: soloTeamName(newRsn, others.map((t) => t.name)) }).where(eq(teams.id, team.id));
  }
}

/**
 * The character a player's plugin is really playing, when it shows up under a name they don't own
 * yet and no account carries its hash: one of their OWN characters, linked by the XP check or a mod
 * vouch (so never hash-anchored), renamed before their plugin first reported it.
 *
 * Without this the plugin mints a second account for the new name and the original — the one in the
 * event, with the baseline — sits on a dead name. The evidence has to rule out "it's a new alt":
 * exactly one hashless character of theirs, and its old name has gone from the hiscores (`unranked`).
 * A new alt does not make your main's name disappear. Anything less certain returns null and the
 * normal path runs; a rename request to Anvil staff covers the rest.
 */
export async function hashlessRenameCandidate(playerId: number, newNorm: string): Promise<number | null> {
  const hashless = await db
    .select({ id: accounts.id, rsnNormalized: accounts.rsnNormalized, status: accounts.status })
    .from(accounts)
    .where(and(eq(accounts.playerId, playerId), isNull(accounts.accountHash), isNotNull(accounts.claimedAt)));
  const gone = hashless.filter((a) => a.rsnNormalized !== newNorm && a.status === 'unranked');
  return gone.length === 1 ? gone[0].id : null;
}

/** Hiscores checks for plugin-reported renames, at most one per (account, name) per hour per process. */
const recentChecks = new Map<string, number>();
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * A rename the PLUGIN reported — the name it says it is logged in as, against a character it proved
 * by account hash (or, for a never-anchored one, by hashlessRenameCandidate). The client is not
 * trusted for the NAME: a modified one can send any. So:
 *   1. the hiscores must agree the new name is this character (corroborateRename);
 *   2. an account already holding the name is absorbed only with roster-split evidence, and never
 *      when it is anchored to a different hash than the one being reported;
 *   3. anything that can't be shown goes to Anvil staff as a rename report, with what was found.
 * Returns true when the character now has the new name.
 */
export async function renameFromPlugin(
  accountId: number,
  newRsnRaw: string,
  opts: { userId: number; reportingHash: string | null; clanId: number | null; note: string },
): Promise<boolean> {
  const newRsn = sanitizeRsn(newRsnRaw);
  const newNorm = normalizeRsn(newRsn);
  if (!newNorm) return false;
  const key = `${accountId}:${newNorm}`;
  const last = recentChecks.get(key);
  if (last != null && Date.now() - last < CHECK_EVERY_MS) return false;
  recentChecks.set(key, Date.now());
  if (recentChecks.size > 5000) recentChecks.clear();

  const account = await db.query.accounts.findFirst({
    where: eq(accounts.id, accountId),
    columns: { rsn: true, accountHash: true, claimedAt: true, playerId: true },
  });
  if (!account) return false;

  // HASH PROOF (lib/characterRenameRules): the hash stored on this character, by an earlier play, is the
  // one this play reports, and the character is this person's. That is the same Jagex account, so the
  // rename applies without the hiscores, which cannot vouch for an unranked or new account.
  const proven = await renameByHash(accountId, account, newRsn, newNorm, opts);
  if (proven != null) return proven;

  // PROOF OR NOTHING. A character with no XP on record cannot be compared, and that is not a pass:
  // renaming a never-polled account to a stronger player's name would make that player's gains this
  // character's on every stat tile. It waits for the sweep to record its XP, or for staff.
  const proof = await corroborateRename(accountId, newRsn);
  if (proof === 'ok') {
    const res = await renameCharacter(accountId, newRsn, {
      actorUserId: opts.userId,
      via: 'plugin',
      note: opts.note,
      absorb: 'split',
      reportingHash: opts.reportingHash,
    });
    if (res.ok) return true;
    await raise(accountId, opts, newRsn, `The plugin reports ${account.rsn} is now ${newRsn}, but it could not be applied: ${res.error}`);
    return false;
  }
  await raise(
    accountId,
    opts,
    newRsn,
    proof === 'mismatch'
      ? `The plugin reports ${account.rsn} is now ${newRsn}, but ${newRsn}'s hiscores XP does not match ${account.rsn}'s — likely a different account. Not applied.`
      : `The plugin reports ${account.rsn} is now ${newRsn}; the hiscores could not confirm it yet. Not applied automatically.`,
  );
  return false;
}

/**
 * The hash-proven rename, or null when the hash proves nothing here (the hiscores path decides then).
 * Logged twice: the clan audit entries renameCharacter writes (note: auto-approved), and a platform row
 * (`platform_rename_auto`) on /staff/audit with old name, new name, account, login and what was absorbed.
 */
async function renameByHash(
  accountId: number,
  account: { rsn: string; accountHash: string | null; claimedAt: string | null; playerId: number | null },
  newRsn: string,
  newNorm: string,
  opts: { userId: number; reportingHash: string | null; clanId: number | null; note: string },
): Promise<boolean | null> {
  const { hashRenameVerdict, HASH_RENAME_NOTE, HASH_RENAME_RESOLUTION } = await import('@/lib/characterRenameRules');
  const { personOf } = await import('@/lib/roster');
  const holder = await db.query.accounts.findFirst({
    where: and(eq(accounts.rsnNormalized, newNorm), ne(accounts.id, accountId)),
    columns: { claimedAt: true, playerId: true, accountHash: true },
  });
  const verdict = hashRenameVerdict({
    account: { storedHash: account.accountHash, claimed: account.claimedAt != null, playerId: account.playerId },
    reportingHash: opts.reportingHash,
    me: await personOf(opts.userId),
    holder: holder ? { claimed: holder.claimedAt != null, playerId: holder.playerId, accountHash: holder.accountHash } : null,
  });
  if (verdict.kind === 'old') return null;
  // The hash proves WHICH character this is; it says nothing about the new name, which the client
  // reports. So the new name still has to agree: its hiscores match this character's XP, or it has no
  // hiscores at all (an unranked name has no gains to take). Anything else is the old path.
  const proof = await newNameProof(accountId, newRsn);
  if (proof === 'mismatch') {
    await raise(accountId, opts, newRsn, `The plugin proved by account hash which character this is, but ${newRsn}'s hiscores XP does not match ${account.rsn}'s. Not applied.`);
    return false;
  }
  if (proof === 'unknown') return null;
  // Absorbing another account's seats needs more than our own hash: the holder must carry the SAME
  // hash, or the roster-split evidence the old path asks for.
  const absorb: AbsorbPolicy = holder?.accountHash && holder.accountHash === opts.reportingHash ? 'hash' : 'split';
  if (verdict.kind === 'refuse') {
    await raise(
      accountId,
      opts,
      newRsn,
      verdict.why === 'owned_by_other'
        ? `The plugin proved by account hash that ${account.rsn} is now ${newRsn}, but ${newRsn} belongs to another player on Anvil. Not applied.`
        : `The plugin proved by account hash that ${account.rsn} is now ${newRsn}, but ${newRsn} is anchored to a different account hash. Not applied.`,
    );
    return false;
  }
  const res = await renameCharacter(accountId, newRsn, {
    actorUserId: opts.userId,
    via: 'plugin-hash',
    note: `${opts.note} (${HASH_RENAME_NOTE})`,
    absorb,
    reportingHash: opts.reportingHash,
  });
  if (!res.ok) {
    await raise(accountId, opts, newRsn, `The plugin proved by account hash that ${account.rsn} is now ${newRsn}, but it could not be applied: ${res.error}`);
    return false;
  }
  if (!res.changed) return true;
  const { settleRenameRequests } = await import('@/lib/characterReports');
  await settleRenameRequests(accountId, newRsn, 'approved', HASH_RENAME_RESOLUTION).catch(() => {});
  await settleRenameReports(accountId, newRsn, HASH_RENAME_RESOLUTION).catch(() => {});
  await db
    .insert(clanAuditLog)
    .values({
      clanId: null,
      eventType: 'platform_rename_auto',
      oldValue: JSON.stringify({ rsn: account.rsn, accountId }),
      newValue: JSON.stringify({ rsn: newRsn, accountId, absorbed: res.absorbed, reportedInClanId: opts.clanId }),
      notes: HASH_RENAME_NOTE,
      actorUserId: opts.userId,
    })
    .catch(() => {});
  return true;
}

/** Open staff 'rename' reports for this character and name: answered by the plugin's proof. */
async function settleRenameReports(accountId: number, newRsn: string, resolution: string): Promise<void> {
  const { characterReports } = await import('@/db/schema');
  const open = await db
    .select({ id: characterReports.id, requested: characterReports.requestedRsn })
    .from(characterReports)
    .where(and(eq(characterReports.accountId, accountId), eq(characterReports.kind, 'rename'), eq(characterReports.status, 'open')));
  const norm = normalizeRsn(newRsn);
  const ids = open.filter((r) => r.requested && normalizeRsn(r.requested) === norm).map((r) => r.id);
  if (ids.length === 0) return;
  await db
    .update(characterReports)
    .set({ status: 'applied', resolution, resolvedAt: new Date().toISOString() })
    .where(inArray(characterReports.id, ids));
}

async function raise(accountId: number, opts: { userId: number; clanId: number | null }, newRsn: string, body: string) {
  const { fileCharacterReport } = await import('@/lib/characterReports');
  await fileCharacterReport({ accountId, clanId: opts.clanId, reportedByUserId: opts.userId, kind: 'rename', requestedRsn: newRsn, body }).catch(() => {});
}
