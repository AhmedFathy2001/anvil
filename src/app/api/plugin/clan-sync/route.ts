import { NextResponse } from 'next/server';
import { trackOnce } from '@/lib/analytics';
import { rosterSyncSay } from '@/lib/rosterSyncLines';
import { findOrCreateAccount, seatAccount, updateAccountOfSeat } from '@/lib/roster';
import { isBannedFromClan } from '@/lib/clanBans';
import { memberSeatElsewhere } from '@/lib/guestAdmission';
import { claimFromRoster, confirmOwnerTier, isOwnerTierRank, verificationOf } from '@/lib/clanVerification';
import { db } from '@/db';
import { getSetting, setSetting } from '@/lib/settings';
import { resolvePluginClan } from '@/lib/auth';
import { noClanForPlugin } from '@/lib/pluginNoClan';
import { accounts, clanAuditLog, clanMemberships, clanRoster, users } from '@/db/schema';
import { and, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { refuseForeignCharacter } from '@/lib/pluginForeign';
import { isPlausibleRsn, normalizeRsn, pluginClanAuthority, pluginTokenPerson, sanitizeRsn } from '@/lib/auth';
import { sendRosterWebhook } from '@/lib/discord';
import { EMBED_COLOR } from '@/lib/discordEmbeds';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { applyRenameToActiveWeeklyParticipants } from '@/lib/weekly';
import { syncRolesForClanMemberFireAndForget } from '@/lib/discord-roles';
import { capMessage, newMemberAllowance, syncCapGrace } from '@/lib/member-cap';
import { getInGameClanName } from '@/lib/pluginConfig';
import { log } from '@/lib/logger';
import { recordJoinDates } from '@/lib/rosterJoinDates';
import { RANKS_COMPLETE_KEY, RANK_NUMBERS_KEY, parseRankNumbers, syncedRanks } from '@/lib/rankRules';
import { applyRankStaffRules } from '@/lib/rankStaffApply';
import { accountChanged, seatChanged, departureFor, lastSeenIsFresh, returnFields, rosterReadVerdict } from '@/lib/rosterSync';
import { clanKindOf } from '@/lib/creatorSpaces';
import { rosterClanSeat } from '@/lib/seatScope';
import { LEAVER_KEY, parseLeaverPolicy } from '@/lib/guestRules';

interface IncomingMember {
  rsn: string;
  rank?: string | null;
  /** The in-game rank number (newer plugins); see lib/rankRules RANK_NUMBERS_KEY. */
  rankNum?: number | null;
  joinedDays?: number | null;
  // Only present for the locally-logged-in player. Used for stable identity / rename detection.
  accountHash?: string | null;
}

interface ChangeRecord {
  type: 'joined' | 'left' | 'returned' | 'renamed' | 'rank_changed';
  rsn: string;
  oldRsn?: string;
  oldRank?: string | null;
  newRank?: string | null;
  memberId: number;
}

/**
 * How stale a member's `last_seen_in_clan` may get before a sync refreshes it.
 *
 * The plugin pushes a roster automatically whenever an admin's clan channel loads, so on a busy
 * clan this runs many times a day and almost never carries a change. An hour's resolution on a
 * "last seen" date is invisible to every reader of it, and it is the difference between one write
 * per member per sync and one per member per hour.
 */
const LAST_SEEN_REFRESH_MS = 60 * 60 * 1000;


// POST — admin plugin pushes the current in-game clan roster.
//
// Reconciliation strategy:
//   1) Pre-fetch every clan_members row once (one SELECT)
//   2) Build maps by accountHash + rsnNormalized for O(1) lookup
//   3) Categorize each incoming row in memory (no per-member queries)
//   4) Bulk-insert new members in one statement
//   5) Apply per-row updates sequentially (drizzle has no batch UPDATE-with-different-values)
//   6) Bulk-insert audit entries in one statement
//   7) Soft-delete missing-from-roster rows in one UPDATE
//
// On a 100+ member roster, the previous per-member SELECT-then-INSERT-or-UPDATE pattern
// produced 300-500 sequential round-trips and reliably exceeded plugin read timeouts.
// This pass keeps it bounded to a small constant of round-trips regardless of clan size.
export async function POST(request: Request) {
  const rl = await rateLimit(request, 'plugin-clan-sync', { limit: 12, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });

  // WHO, before the body is read. WHAT they may do is asked below, once the body has named the clan.
  const auth = await pluginTokenPerson(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { clanName?: string; members?: IncomingMember[]; /** Every rank the clan has set up, held or not (newer plugins). */ ranks?: unknown; force?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const clanName = (body.clanName || '').trim();
  const members = Array.isArray(body.members) ? body.members : null;
  if (!members) return NextResponse.json({ error: 'members[] required' }, { status: 400 });

  // The roster is read through the character logged in — the one entry carrying an account hash.
  // When that character belongs to somebody else (or this login let it go), nothing is synced
  // through it (lib/pluginForeign). Authority itself still comes only from this login's own
  // characters, below.
  const local = members.find((m) => typeof m?.accountHash === 'string' && m.accountHash.trim() && typeof m.rsn === 'string');
  if (local) {
    const foreign = await refuseForeignCharacter(request, { rsn: local.rsn, accountHash: local.accountHash, allowUnclaimed: true });
    if (foreign) return foreign;
  }

  // The roster belongs to the clan the address named, or — on the apex, which names none — to the
  // one of this person's seats whose IN-GAME name matches the roster they just sent. Resolved after
  // the body precisely so that name is available: it is an exact answer where the fallbacks are
  // guesses, and this is a write.
  //
  // NOT KNOWING THE CLAN IS AN ANSWER HERE TOO, and a more meaningful one than elsewhere: a roster
  // push that names an in-game clan we hold no seat in is a client pointed at the wrong site, or a
  // clan nobody has created yet. See lib/pluginNoClan.
  const clan = await resolvePluginClan(request, null, { inGameClanName: clanName });
  if (!clan) return noClanForPlugin();

  // A creator space has no in-game clan, so it has no roster to sync — and a push here would seat a
  // real clan's members in a streamer's space. Refused before anything is written (lib/creatorSpaces).
  // A friends host (lib/friendEventRules) has no roster either.
  if (clanKindOf(clan.kind) !== 'clan') {
    return NextResponse.json(
      {
        error: 'creatorSpace',
        message: `${clan.name} is a creator space, not an in-game clan, so it has no member list to sync.`,
      },
      { status: 400 },
    );
  }

  // ── May THIS person write THIS clan's roster? ──────────────────────────────────────────────
  //
  // Asked here rather than at the top because the clan was not known up there. Authority is per
  // clan: being an admin of one confers nothing in another, which is the single most important
  // thing for a deployment that serves all of them to get right.
  if (!(await pluginClanAuthority(clan.id, auth.userId, 'admin'))) {
    // The server log, NOT the clan's audit log: a request can address any clan by its URL, so this
    // caller may have no relationship with it, and must not be able to write into its record.
    log.info('clan-sync.refused', { clanId: clan.id, userId: auth.userId, reason: 'notClanAdmin' });
    return NextResponse.json(
      {
        error: 'notClanAdmin',
        message: `You are not an admin of ${clan.name} on Anvil, so you cannot sync its roster. Ask an owner to give you the Admin role on the site.`,
      },
      { status: 403 },
    );
  }

  // ── Is this clan the clan it says it is? ───────────────────────────────────────────────────
  //
  // The roster payload is self-attesting: the plugin reads the member list out of the game, and the
  // person pushing it is IN that list with their rank. So the server can ask a question only a real
  // member passes — "are you in the roster you just sent?" (any rank; an owner-tier rank also
  // outranks a lower-rank verification elsewhere when the holder's own roster corroborates it, see
  // lib/clanVerification) — using nothing the client did not already have.
  //
  // The pusher is identified by their TOKEN, which names a person, and matched against the roster by
  // their accounts. The payload does not carry the local player's account hash today; when the
  // plugin sends it, that becomes the stronger match.
  const verification = await verificationOf(clan.id);

  if (verification.verified) {
    // An owner-tier sync CONFIRMS a verification a lower rank made, so the name stops being open to
    // an owner-tier takeover from another Anvil clan (lib/clanVerification). Cheap and idempotent:
    // it writes only the first time an owner or deputy owner syncs a lower-rank-verified clan.
    const byRsn = new Map(members.map((m) => [normalizeRsn(m.rsn ?? ''), m.rank ?? null]));
    const mine = await db
      .select({ rsnNormalized: accounts.rsnNormalized, id: accounts.id, verifiedAt: accounts.verifiedAt })
      .from(accounts)
      .innerJoin(users, eq(users.playerId, accounts.playerId))
      .where(eq(users.id, auth.userId));
    const owner = mine.find((a) => a.verifiedAt && isOwnerTierRank(byRsn.get(a.rsnNormalized)));
    if (owner) await confirmOwnerTier(clan.id, byRsn.get(owner.rsnNormalized) ?? null, owner.id).catch(() => {});
  } else {
    // VERIFIED ACCOUNTS ONLY may claim a clan name.
    //
    // The proof here is practical, not cryptographic — a modified client can send any roster it
    // likes, and the file that implements it says so. What that means is that prevention is bounded
    // and ATTRIBUTION is the thing worth buying: whoever claims a name should be somebody who has
    // proved they control the character they claimed it with.
    //
    // Unfiltered, they did not have to be. An account nobody had verified could be the claiming
    // identity, so a squatted name led back to a row anyone could have created. Requiring
    // verification costs a legitimate owner nothing — an admin pushing a roster is a linked, playing
    // account that verified long ago — and turns anonymous squatting into squatting by a proven
    // Jagex account, which is a thing the platform can act on.
    const mine = await db
      .select({ rsnNormalized: accounts.rsnNormalized, id: accounts.id, verifiedAt: accounts.verifiedAt })
      .from(accounts)
      .innerJoin(users, eq(users.playerId, accounts.playerId))
      .where(eq(users.id, auth.userId));

    const byRsn = new Map(members.map((m) => [normalizeRsn(m.rsn ?? ''), m.rank ?? null]));
    // The match first, the verification second — so the refusal can tell "you are not in this roster"
    // from "you are, on a character nobody has proved is yours". Those want opposite next moves, and
    // filtering unverified accounts out of the lookup would have reported the first for the second.
    const anyMatch = mine.find((a) => byRsn.has(a.rsnNormalized));
    const pusher = anyMatch?.verifiedAt ? anyMatch : undefined;
    const matchedButUnverified = anyMatch != null && !anyMatch.verifiedAt;

    const claim = await claimFromRoster({
      clanId: clan.id,
      reportedClanName: clanName,
      pusherRsnNormalized: pusher?.rsnNormalized ?? null,
      pusherAccountId: pusher?.id ?? null,
      roster: members.map((m) => ({ rsnNormalized: normalizeRsn(m.rsn ?? ''), rank: m.rank ?? null })),
    });

    if (claim.outcome !== 'verified' && claim.outcome !== 'already') {
      // Refused rather than synced. An unverified clan can run boards, guests and events — what it
      // cannot do is build a roster, because a roster IS the claim to be a real clan. Every refusal
      // says what would fix it, since the person reading it is usually the one who can.
      // The profile link is absolute and on the canonical site: the person reading this is in the
      // RuneLite panel, with no page to be relative to.
      const { absoluteUrl } = await import('@/lib/seo');
      const profileUrl = absoluteUrl('/profile');
      const detail =
        claim.outcome === 'taken'
          ? {
              error: 'ingameNameTaken',
              message: `"${clanName}" is already claimed by another clan on Anvil. If that's wrong, contact Anvil support and we'll sort it out.`,
              byClanSlug: claim.byClanSlug,
            }
          : matchedButUnverified
              ? {
                  error: 'accountNotVerified',
                  message: `You're on the ${clanName} member list, but your character isn't verified on Anvil yet. Verify it at ${profileUrl}, then sync again.`,
                }
              : mine.length === 0
                // NOTHING LINKED, which is not the same as "not in the list". The match runs on the
                // characters linked to this login, so with none linked every roster misses — and
                // this used to say "you do not appear in the member list" to owners who were
                // standing in it. Linking is what fixes it, so that is what it says.
                ? {
                    error: 'noCharacterLinked',
                    message: `Your Anvil account has no character linked yet, so we can't find you on the ${clanName} member list. Link the character you're logged in on at ${profileUrl}, then sync again.`,
                  }
                : {
                    error: 'notInRoster',
                    message: `None of your linked characters (${mine
                      .map((a) => a.rsnNormalized)
                      .slice(0, 5)
                      .join(', ')}) is on the ${clanName} member list. Sync while logged in on a character that's in the clan, or link it at ${profileUrl} first.`,
                  };
      // 'taken' is already on record — claimFromRoster writes it, for the platform to arbitrate.
      if (claim.outcome !== 'taken') await recordRefusal(clan.id, auth.userId, detail.error, clanName);
      return NextResponse.json(detail, { status: 403 });
    }
  }

  // Gate on the IN-GAME clan name, never the display name — those two are allowed to differ, and a
  // site rename must not start rejecting the roster sync.
  const expectedClanName = await getInGameClanName(clan.id);
  if (expectedClanName && clanName.toLowerCase() !== expectedClanName.toLowerCase()) {
    await recordRefusal(clan.id, auth.userId, 'clanMismatch', clanName);
    return NextResponse.json(
      { error: 'clanMismatch', serverClanName: expectedClanName, reportedClanName: clanName },
      { status: 409 },
    );
  }

  const now = new Date().toISOString();
  const changes: ChangeRecord[] = [];

  // ── 1) Pre-fetch this clan's existing rows ────────────────────────────────
  // Scoped to the clan: unscoped, the diff below would treat every OTHER clan's members as missing
  // from this roster and soft-delete them.
  //
  // NAMED COLUMNS, not `select()`. The roster view carries every account's stat blobs — a live
  // snapshot, an activity map, the sweep's bookkeeping — none of which a name-and-rank diff reads.
  // Hauling them made a 500-member sync move about a megabyte to compare two strings per row.
  const existingRows = await db
    .select({
      id: clanRoster.id,
      accountId: clanRoster.accountId,
      rsn: clanRoster.rsn,
      rsnNormalized: clanRoster.rsnNormalized,
      accountHash: clanRoster.accountHash,
      previousRsns: clanRoster.previousRsns,
      kind: clanRoster.kind,
      rank: clanRoster.rank,
      source: clanRoster.source,
      leftAt: clanRoster.leftAt,
      lastSeenInClan: clanRoster.lastSeenInClan,
    })
    .from(clanRoster)
    // Member and guest seats only. An event player's seat is never matched, promoted or departed by
    // the in-game roster: an account listed here with only an event seat gets a clan seat of its own.
    .where(and(eq(clanRoster.clanId, clan.id), rosterClanSeat()));
  // By RSN only. A by-hash index existed to match members across renames, but clan-sync no longer
  // reads any incoming hash (a roster cannot honestly assert other people's account hashes), so
  // there is nothing to look up by hash here.
  const byRsn = new Map<string, typeof existingRows[number]>();
  for (const r of existingRows) {
    byRsn.set(r.rsnNormalized, r);
  }

  // ── 2) Categorize incoming rows ──────────────────────────────────────────
  type ToUpdate = {
    id: number;
    setRsn: string;
    // Carried so the exclusivity rule can be applied before the update — the seat id alone does not
    // say which ACCOUNT is being promoted, and that is what may be a member elsewhere.
    accountId: number;
    setRsnNormalized: string;
    setRank: string | null;
    setAccountHash: string | null;
    setSource: 'roster' | 'admin' | 'application';
    setLeftAt: string | null;
    setKind: 'member' | 'guest';
    setPreviousRsns: string | null;
    renamed: boolean;
    oldRsn?: string;
    returning: boolean;
    rankChanged: boolean;
    oldRank: string | null;
    newRank: string | null;
    // A guest (event-only, isGuest=1) that now appears in the ranked roster, i.e. they
    // actually joined the clan. Forces a Discord role re-sync even when no rank was
    // reported, so they stop being treated as a guest on the Discord side.
    becameMember: boolean;
    /** Nothing about the ACCOUNT differs — skip its update. */
    accountUnchanged: boolean;
    /** Nothing about the SEAT differs and its last-seen stamp is still fresh — skip its update too. */
    seatUnchanged: boolean;
  };
  const toInsert: { rsn: string; rsnNormalized: string; rank: string | null; accountHash: string | null }[] = [];
  const toUpdate: ToUpdate[] = [];
  const incomingNormalized = new Set<string>();
  const seenIncoming = new Set<string>();
  let skippedNames = 0;

  for (const m of members) {
    if (!m || typeof m.rsn !== 'string') continue;
    // sanitizeRsn (NBSP → ASCII space) so the stored display RSN is what the OSRS
    // Hiscores library accepts. Raw plugin payloads ship in-game names with U+00A0.
    const rsn = sanitizeRsn(m.rsn);
    if (!rsn) continue;
    // RuneLite reports unresolvable clan members as placeholders like "#Player1404". They can never
    // be found on the hiscores, so admitting them just fills the roster with rows that will never
    // have a stat — skip them and count them, rather than storing a member who doesn't exist.
    if (!isPlausibleRsn(rsn)) {
      skippedNames++;
      continue;
    }
    const rsnNormalized = normalizeRsn(rsn);
    if (seenIncoming.has(rsnNormalized)) continue; // de-dupe duplicate names in payload
    seenIncoming.add(rsnNormalized);
    incomingNormalized.add(rsnNormalized);

    const rank = typeof m.rank === 'string' ? m.rank.trim().toLowerCase() : null;
    // DELIBERATELY NOT READ from the payload — see the note above the loop. A roster sync asserts who
    // is in the clan and at what rank; it does not, and cannot honestly, assert account hashes for
    // other people. Kept null so nothing downstream anchors a caller-supplied hash to a member row.
    const incomingHash: string | null = null;

    const existing = byRsn.get(rsnNormalized) || null;

    if (!existing) {
      toInsert.push({ rsn, rsnNormalized, rank, accountHash: incomingHash });
      continue;
    }

    const renamed =
      incomingHash != null &&
      existing.accountHash === incomingHash &&
      existing.rsnNormalized !== rsnNormalized;
    const returning = existing.leftAt != null && existing.source !== 'manual';
    const preserveLeftAt = Boolean(existing.leftAt && existing.source === 'admin');
    // A null existing.rank (a guest or never-ranked row) counts as a change to their
    // first rank — so a guest the roster now reports with a rank ("imp") produces a
    // rank_changed audit + Discord role sync instead of silently flipping isGuest.
    const rankChanged = rank != null && rank !== existing.rank;
    // Guest → real member: the ranked roster includes them, so they're no longer a
    // guest. preserveLeftAt guards the manual-left case (don't resurrect those).
    const becameMember = existing.kind === 'guest' && !preserveLeftAt;

    let previousRsns: string[] = [];
    if (existing.previousRsns) {
      try {
        const parsed = JSON.parse(existing.previousRsns);
        if (Array.isArray(parsed)) previousRsns = parsed;
      } catch { /* keep empty */ }
    }
    if (renamed && existing.rsn) previousRsns.push(existing.rsn);

    const setRsnNormalized = renamed ? rsnNormalized : existing.rsnNormalized;
    const setRank = rank ?? existing.rank;
    const setAccountHash = incomingHash ?? existing.accountHash;
    // An admin's decision outranks the roster; anything else the roster now confirms.
    const setSource = existing.source === 'admin' ? ('admin' as const) : ('roster' as const);
    const setLeftAt = preserveLeftAt ? existing.leftAt : null;
    const setKind = preserveLeftAt ? (existing.kind as 'member' | 'guest') : ('member' as const);
    const setPreviousRsns = renamed ? JSON.stringify(previousRsns) : existing.previousRsns;

    // A ROSTER THAT SAYS WHAT THE ROSTER ALREADY SAID IS NOT A WRITE — see lib/rosterSync for the
    // rule and why it exists. Ranks change on promotion, names on a rename, presence when somebody
    // joins or leaves; on an ordinary sync none of those happened and both rows are already right.
    const next = {
      rsn,
      rsnNormalized: setRsnNormalized,
      accountHash: setAccountHash,
      previousRsns: setPreviousRsns,
      rank: setRank,
      kind: setKind,
      source: setSource,
      leftAt: setLeftAt,
    };

    toUpdate.push({
      id: existing.id,
      accountId: existing.accountId,
      setRsn: rsn,
      setRsnNormalized,
      setRank,
      setAccountHash,
      setSource,
      setLeftAt,
      setKind,
      setPreviousRsns,
      renamed,
      oldRsn: renamed ? existing.rsn : undefined,
      returning: returning && !preserveLeftAt,
      rankChanged,
      oldRank: rankChanged ? existing.rank : null,
      newRank: rankChanged ? rank : null,
      becameMember,
      accountUnchanged: !accountChanged(existing, next),
      seatUnchanged:
        !seatChanged(existing, next) && lastSeenIsFresh(existing.lastSeenInClan, now, LAST_SEEN_REFRESH_MS),
    });
  }

  // ── 2.5) Refuse a roster read that clearly failed ────────────────────────
  //
  // AHEAD OF THE FIRST WRITE, not at step 5 where the removal happens: by then the inserts and
  // updates would already have been applied, and a refusal that half-syncs is its own bug. The rule
  // itself is in lib/rosterSync, pure and unit-tested, because "should this push be believed" is a
  // decision worth stating once rather than inlining in a route nothing can call.
  const activeMemberRows = existingRows.filter(
    (r) => r.leftAt == null && r.source !== 'admin' && r.kind === 'member',
  );
  const wouldDepart = activeMemberRows.filter((r) => !incomingNormalized.has(r.rsnNormalized)).length;
  const refusal = rosterReadVerdict({
    sent: members.length,
    resolved: incomingNormalized.size,
    skippedNames,
    activeMembers: activeMemberRows.length,
    wouldDepart,
    force: body.force === true,
  });

  if (refusal) {
    log.warn('clan-sync.refused', {
      clan: clan.slug,
      reason: refusal.kind,
      sent: members.length,
      resolved: incomingNormalized.size,
      skippedNames,
      active: activeMemberRows.length,
      wouldDepart,
    });
    // Every message ends by saying the roster is untouched. The person reading it is mid-panic about
    // a clan that just appeared to empty itself, and "nothing was changed" is the fact they need
    // first — before any instruction about which tab to open.
    const message =
      refusal.kind === 'empty'
        ? `Not syncing: the member list came through with no usable names (${members.length} sent, ` +
          `${skippedNames} unreadable). Open the clan tab in game and let it finish loading, then sync again. ` +
          `${clan.name} still has its ${activeMemberRows.length} members — nothing was changed.`
        : refusal.kind === 'mostly-unreadable'
          ? `Not syncing: only ${incomingNormalized.size} of ${members.length} names were readable ` +
            `(${skippedNames} unreadable), which is a half-loaded member list rather than ` +
            `${wouldDepart} people leaving. Nothing was changed.`
          : `Not syncing: this would remove ${wouldDepart} of ${activeMemberRows.length} members, and the ` +
            `member list only carried ${incomingNormalized.size} names. If that many really did leave, ` +
            `confirm to sync anyway; otherwise open the clan tab in game and let the full list load. ` +
            `Nothing was changed.`;

    return NextResponse.json(
      {
        error: refusal.kind === 'shrink' ? 'rosterShrinkRefused' : 'rosterReadIncomplete',
        message,
        sent: members.length,
        resolved: incomingNormalized.size,
        skippedNames,
        activeMembers: activeMemberRows.length,
        wouldDepart,
        // Only the shrink ceiling can be answered by re-sending. The other two describe a client
        // that did not read the clan, which confirming cannot make truer.
        ...(refusal.kind === 'shrink' ? { retryWithForce: true } : {}),
      },
      // 422, NOT 409. The plugin maps every 409 on this route to ClanMismatchException and reads
      // only `serverClanName` off it, so a 409 here surfaced in game as "clan name doesn't match
      // site config ((not set))" — a wrong diagnosis pointing at a setting that was fine. Jars
      // already in the wild cannot be told otherwise, and one of them is the ported client this
      // guard exists to stop, so the status has to route around the handler rather than argue with
      // it: anything the client does not special-case falls to its generic branch, which prints the
      // body, which is where `message` already says exactly what happened.
      { status: 422 },
    );
  }

  // ── 2.6) The clan's title → rank-number map ───────────────────────────────
  // One settings row per clan, written only when it changes: the members page sorts Rank by it, in
  // the game's own order (custom titles included). Newer plugins send every rank the clan has set up,
  // which replaces the map; older ones only add what members hold, and the oldest send no numbers.
  {
    const stored = parseRankNumbers(await getSetting(clan.id, RANK_NUMBERS_KEY));
    const { numbers, complete } = syncedRanks(stored, members, body.ranks);
    if (JSON.stringify(numbers) !== JSON.stringify(stored)) await setSetting(clan.id, RANK_NUMBERS_KEY, JSON.stringify(numbers));
    if (complete && (await getSetting(clan.id, RANKS_COMPLETE_KEY)) !== 'true') await setSetting(clan.id, RANKS_COMPLETE_KEY, 'true');
  }

  // ── 3) Bulk insert new members ───────────────────────────────────────────
  // WHOSE log. Every row here used to be written without a clanId, which put the whole of a clan's
  // roster history in the one place it did not belong: `/admin/clan/audit` filters by clan and so
  // showed the clan nothing, while the operator log treats a clan-less row as a platform action and
  // so showed joins and rank changes to platform staff. The schema comment beside the column has
  // said "every writer sets it" the whole time; this writer did not.
  const auditPayload: {
    clanId: number;
    clanMemberId: number;
    eventType: string;
    oldValue?: string | null;
    newValue?: string | null;
    notes?: string | null;
  }[] = [];

  // Plan limit. This insert is the ONLY place billable members are created (guests are free and
  // made elsewhere), so the cap is enforced here or nowhere. syncCapGrace also maintains the grace
  // clock — this sweep is what observes the roster changing size.
  //
  // Growth is all that ever stops. Existing members keep syncing — renames, rank changes, leaves,
  // returns — because a clan discovering it outgrew its plan shouldn't find its board half-broken.
  const roster = await syncCapGrace(clan.id);
  const refusedNewMembers: string[] = [];
  if (newMemberAllowance(roster) === 0 && toInsert.length > 0) {
    refusedNewMembers.push(...toInsert.map((row) => row.rsn));
    toInsert.length = 0;
    log.warn('member-cap.blocked-new-members', {
      active: roster.active,
      cap: roster.cap,
      refused: refusedNewMembers.length,
    });
  }

  const refusedBanned: string[] = [];
  // Listed by this roster but a member of another clan on Anvil — seated as guests, never moved.
  const memberElsewhere: string[] = [];

  if (toInsert.length > 0) {
    // THE grant. Membership is never assumed anywhere else in the codebase — this sweep is the
    // in-game roster itself, so it is the one writer allowed to seat someone as a member.
    const insertedRows: { id: number; rsn: string; rank: string | null }[] = [];
    const seatsAtStart = new Set(existingRows.map((r) => r.id));
    for (const row of toInsert) {
      const account = await findOrCreateAccount({
        rsn: row.rsn,
        rsnNormalized: row.rsnNormalized,
        accountHash: row.accountHash,
      });

      // A clan ban outranks the in-game roster HERE, and only here. If the two disagree — they are
      // still in the in-game clan but this clan's staff barred them from the site — the staff
      // decision is the one about the site, and the roster must not quietly undo it every sync.
      // Reported back so it looks like a decision rather than a member who mysteriously never
      // appears.
      if (await isBannedFromClan(clan.id, account.playerId)) {
        refusedBanned.push(row.rsn);
        continue;
      }

      // An account is a member of ONE clan, and a sync never takes that membership from another
      // clan (lib/guestAdmission memberSeatElsewhere). Listed here but a member elsewhere → a GUEST
      // seat here, promoted by a later sync once they have left the other clan.
      const heldBy = await memberSeatElsewhere(clan.id, account.id);
      const kind = heldBy == null ? ('member' as const) : ('guest' as const);
      if (heldBy != null) memberElsewhere.push(row.rsn);

      // Two clanmates' plugins can push the same roster in the same second. Whoever seats the new
      // member reports the join; the other must not log and announce it again.
      const { id: seatId, created } = await seatAccount(clan.id, account.id, { kind, source: 'roster' });
      if (!created && !seatsAtStart.has(seatId)) continue;
      await db
        .update(clanMemberships)
        .set({ kind, source: 'roster', rank: row.rank, lastSeenInClan: now, leftAt: null })
        .where(eq(clanMemberships.id, seatId));
      insertedRows.push({ id: seatId, rsn: row.rsn, rank: row.rank });
    }

    for (const ins of insertedRows) {
      changes.push({ type: 'joined', rsn: ins.rsn, memberId: ins.id });
      auditPayload.push({
        clanId: clan.id,
        clanMemberId: ins.id,
        eventType: 'joined',
        newValue: JSON.stringify({ rsn: ins.rsn, rank: ins.rank }),
        notes: 'Detected via clan-sync',
      });
      // Brand-new join → assign default + rank roles in Discord. Best-effort; the
      // user might not exist on the guild side yet (in which case the sync is a
      // no-op until a future trigger).
      syncRolesForClanMemberFireAndForget(ins.id);
    }
  }

  // ── 4) Apply per-member updates ──────────────────────────────────────────
  // Sequential because each row has different values; drizzle doesn't have a portable
  // batch UPDATE form. Each statement is a single round-trip keyed on PK — which is exactly why
  // the unchanged rows below are skipped rather than written: on a steady roster there are none.
  let accountsWritten = 0;
  let seatsWritten = 0;
  let touched = 0;
  for (const u of toUpdate) {
    if (!u.accountUnchanged || !u.seatUnchanged) touched++;
    // The name and the hash describe the account, so a rename spotted by one clan's sync is a
    // rename everywhere. Rank, presence and membership describe this seat and stop here.
    if (!u.accountUnchanged) {
      accountsWritten++;
      await updateAccountOfSeat(u.id, {
        rsn: u.setRsn,
        rsnNormalized: u.setRsnNormalized,
        previousRsns: u.setPreviousRsns,
        accountHash: u.setAccountHash,
      });
    }
    // The other half of the exclusivity rule. This path promotes an EXISTING seat — usually a guest
    // who has now joined in game — and the insert path above is not the only way to become a member.
    // Missing it here would let the index reject the update instead.
    //
    // Only on the promotion itself. A seat that was already this clan's member has nothing to claim:
    // the exclusivity index has held since the last time it was claimed, and asking again cost a
    // query per member per sync to learn that.
    if (u.setKind === 'member' && !u.setLeftAt && (u.becameMember || u.returning)) {
      // Never by taking it from another clan: still a member there → stays (or becomes) a guest here.
      if ((await memberSeatElsewhere(clan.id, u.accountId)) != null) {
        u.setKind = 'guest';
        u.becameMember = false;
        u.seatUnchanged = false;
        memberElsewhere.push(u.setRsn);
      }
    }

    if (!u.seatUnchanged) {
      seatsWritten++;
      await db
        .update(clanMemberships)
        .set({
          rank: u.setRank,
          lastSeenInClan: now,
          leftAt: u.setLeftAt,
          kind: u.setKind,
          source: u.setSource,
        })
        .where(eq(clanMemberships.id, u.id));
    }

    if (u.renamed) {
      changes.push({ type: 'renamed', rsn: u.setRsn, oldRsn: u.oldRsn, memberId: u.id });
      auditPayload.push({
        clanId: clan.id,
        clanMemberId: u.id,
        eventType: 'renamed',
        oldValue: JSON.stringify({ rsn: u.oldRsn ?? null }),
        newValue: JSON.stringify({ rsn: u.setRsn }),
        notes: 'Detected via clan-sync (accountHash matched)',
      });
      if (u.oldRsn) {
        await applyRenameToActiveWeeklyParticipants(u.id, u.oldRsn, u.setRsn).catch(() => {});
      }
    }
    if (u.returning) {
      changes.push({ type: 'returned', rsn: u.setRsn, memberId: u.id });
      auditPayload.push({
        clanId: clan.id,
        clanMemberId: u.id,
        eventType: 'returned',
        newValue: JSON.stringify({ rsn: u.setRsn }),
        notes: 'Detected via clan-sync',
      });
    }
    if (u.rankChanged) {
      changes.push({
        type: 'rank_changed',
        rsn: u.setRsn,
        oldRank: u.oldRank,
        newRank: u.newRank,
        memberId: u.id,
      });
      auditPayload.push({
        clanId: clan.id,
        clanMemberId: u.id,
        eventType: 'rank_changed',
        oldValue: JSON.stringify({ rank: u.oldRank }),
        newValue: JSON.stringify({ rank: u.newRank }),
        notes: 'Detected via clan-sync',
      });
    }
    // Trigger a role re-sync on any signal that could change the target role set:
    // rename, return-from-left, rank change, or a guest being promoted to a real
    // member. Each is a fire-and-forget HTTP call; the sync function diff-applies so
    // back-to-back triggers for the same member are cheap (just a GET of current
    // roles, then no-op writes).
    if (u.renamed || u.returning || u.rankChanged || u.becameMember) {
      syncRolesForClanMemberFireAndForget(u.id);
    }
  }

  // What the sync actually cost, so "the roster push is slow" is answerable without a profiler:
  // `members` is what the plugin sent, the two written counts are what reached the database.
  log.info('clan-sync.applied', {
    clan: clan.slug,
    members: toUpdate.length + toInsert.length,
    accountsWritten,
    seatsWritten,
    unchanged: toUpdate.length - touched,
  });

  // ── 5) Soft-delete missing ───────────────────────────────────────────────
  const incomingList = Array.from(incomingNormalized);
  // Chosen through the view and applied to the seats: the RSN this filters on belongs to the
  // account now, so filter and target no longer live on one table.
  //
  // `source != 'admin'` is the guard that matters. An admin put those seats here by hand, and the
  // in-game roster not listing them is not evidence they left — it is usually evidence they were
  // never in the clan in game, which is what a guest IS.
  const departing = await db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn, claimedAt: clanRoster.claimedAt })
    .from(clanRoster)
    .where(
      and(
        eq(clanRoster.clanId, clan.id),
        isNull(clanRoster.leftAt),
        ne(clanRoster.source, 'admin'),
        eq(clanRoster.kind, 'member'),
        incomingList.length > 0
          ? notInArray(clanRoster.rsnNormalized, incomingList)
          : eq(clanRoster.source, 'roster'),
      ),
    );
  // WHO IS BEHIND THE SEAT DECIDES WHAT LEAVING MEANS — an unclaimed name departs; a claimed one
  // follows the clan's leaver setting (lib/guestRules): kept as a guest, left for staff to decide
  // ("Left in game"), or removed. The rule, and why, is in lib/rosterSync.departureFor.
  const leaverPolicy = parseLeaverPolicy(await getSetting(clan.id, LEAVER_KEY));
  const outcome = new Map(departing.map((d) => [d.id, departureFor({ claimed: d.claimedAt != null }, leaverPolicy)]));
  const becomingGuests = departing.filter((d) => outcome.get(d.id) === 'guest');
  // 'pending' and 'removed' seats end like any departure; 'removed' is then marked below.
  const trulyDeparting = departing.filter((d) => outcome.get(d.id) !== 'guest');
  const removedIds = departing.filter((d) => outcome.get(d.id) === 'removed').map((d) => d.id);

  const guestResult = becomingGuests.length
    ? await db
        .update(clanMemberships)
        .set({ kind: 'guest' })
        .where(inArray(clanMemberships.id, becomingGuests.map((d) => d.id)))
        .returning({ id: clanMemberships.id })
        .then((rows) => {
          const byId = new Map(becomingGuests.map((d) => [d.id, d.rsn]));
          return rows.map((r) => ({ id: r.id, rsn: byId.get(r.id)! }));
        })
    : [];

  const leftResult = trulyDeparting.length
    ? await db
        .update(clanMemberships)
        .set({ leftAt: now })
        .where(inArray(clanMemberships.id, trulyDeparting.map((d) => d.id)))
        .returning({ id: clanMemberships.id })
        .then((rows) => {
          const byId = new Map(trulyDeparting.map((d) => [d.id, d.rsn]));
          return rows.map((r) => ({ id: r.id, rsn: byId.get(r.id)! }));
        })
    : [];

  // 'remove': ended as a decision. `manual` is the mark nothing automatic undoes (a plugin play, a
  // link); rejoining in game still makes them a member again, as it does for anyone.
  if (removedIds.length > 0) {
    await db.update(clanMemberships).set({ source: 'manual' }).where(inArray(clanMemberships.id, removedIds));
  }

  // Both are announced as having left, because that is the fact: they are off the in-game roster.
  // The difference is what the site did with the seat, which the clan's own history records.
  for (const guest of guestResult) {
    changes.push({ type: 'left', rsn: guest.rsn, memberId: guest.id });
    auditPayload.push({
      clanId: clan.id,
      clanMemberId: guest.id,
      eventType: 'left',
      oldValue: JSON.stringify({ rsn: guest.rsn }),
      notes: 'Missing from the in-game roster — kept as a guest, because somebody on the site plays this character',
    });
  }

  for (const left of leftResult) {
    changes.push({ type: 'left', rsn: left.rsn, memberId: left.id });
    auditPayload.push({
      clanId: clan.id,
      clanMemberId: left.id,
      eventType: 'left',
      oldValue: JSON.stringify({ rsn: left.rsn }),
      // The mark "Left in game" lists by (lib/guestRulesDb leftInGame): this departure waits for staff.
      newValue: outcome.get(left.id) === 'pending' ? JSON.stringify({ waiting: true }) : null,
      notes:
        outcome.get(left.id) === 'pending'
          ? 'Missing from the in-game roster — waiting for staff under Left in game'
          : outcome.get(left.id) === 'removed'
            ? 'Missing from the in-game roster — removed, as the clan’s leaver setting says'
            : 'Detected via clan-sync (missing from roster)',
    });
  }

  // ── 6) Bulk insert audit entries ─────────────────────────────────────────
  if (auditPayload.length > 0) {
    // Fire-and-forget — audit failures shouldn't sink an otherwise-successful sync.
    db.insert(clanAuditLog).values(auditPayload).catch(() => {});
  }

  // Always stamp the last-sync timestamp in settings so the plugin can show
  // "Last sync: X ago" even when a sync produced zero changes (the audit log only
  // records actual diffs, so a clean sync would otherwise leave no trace).
  const lastSyncSettingValue = JSON.stringify({
    at: now,
    summary: {
      added: toInsert.length,
      markedLeft: leftResult.length,
      returned: changes.filter((c) => c.type === 'returned').length,
      renamed: changes.filter((c) => c.type === 'renamed').length,
    },
  });
  await setSetting(clan.id, 'last_clan_sync', lastSyncSettingValue);

  // Site access from in-game rank (lib/rankStaffApply): automatic rank rules, after the roster is in.
  void applyRankStaffRules(clan.id).catch(() => 0);

  // ── 7) Discord summary (async, never blocks the response) ────────────────
  if (changes.length > 0) {
    const joined = changes.filter((c) => c.type === 'joined');
    const left = changes.filter((c) => c.type === 'left');
    const renamed = changes.filter((c) => c.type === 'renamed');
    const returned = changes.filter((c) => c.type === 'returned');

    const fields: { name: string; value: string }[] = [];
    if (joined.length) fields.push({ name: `Joined (${joined.length})`, value: joined.map((c) => c.rsn).join(', ').slice(0, 1024) });
    if (left.length) fields.push({ name: `Left (${left.length})`, value: left.map((c) => c.rsn).join(', ').slice(0, 1024) });
    // Rejoined-and-re-ranked members are folded into Returned (lib/rosterSync returnFields).
    const { returnedField, rankChanged } = returnFields(returned, changes.filter((c) => c.type === 'rank_changed'));
    if (returnedField) fields.push(returnedField);
    if (renamed.length) fields.push({
      name: `Renamed (${renamed.length})`,
      value: renamed.map((c) => `${c.oldRsn ?? '?'} → ${c.rsn}`).join('\n').slice(0, 1024),
    });
    if (rankChanged.length) fields.push({
      name: `Rank changed (${rankChanged.length})`,
      value: rankChanged.map((c) => `${c.rsn}: ${c.oldRank ?? '—'} → ${c.newRank ?? '—'}`).join('\n').slice(0, 1024),
    });

    sendRosterWebhook(clan.id, {
      embeds: [
        {
          author: { name: clanName || 'Clan roster' },
          title: '🔄 Roster synced',
          description: `${members.length} members in the clan.`,
          color: EMBED_COLOR.blue,
          fields,
          timestamp: now,
        },
      ],
    }).catch(() => {});
  }

  // In-game join dates (lib/clanJoinDate). Only seats whose date is new or really moved are written,
  // in one statement, so a steady roster costs one read here and no writes.
  await recordJoinDates(clan.id, members, now).catch((err) => log.warn('clan-sync.join-dates-failed', { err: String(err) }));

  // The sync itself is never rejected — breaking a paying clan's plugin mid-event would be worse
  // than an overage. Only new-member growth stops, and only after the grace window (see above).
  if (roster.overLimit) {
    log.warn('member-cap.over-limit', {
      active: roster.active,
      cap: roster.cap,
      state: roster.state,
      graceDaysLeft: roster.graceDaysLeft,
    });
  }

  // The funnel's "roster synced" step: once a day per clan is plenty, the plugin pushes all day.
  trackOnce('roster.synced', clan.id, { clanId: clan.id, userId: null });
  // Detailed change list for the plugin to render as in-game chat lines (one per
  // event), in addition to the count summary it has always returned.
  return NextResponse.json({
    added: toInsert.length,
    // Rows this sync actually WROTE, not rows it looked at. A steady roster reports 0, which is the
    // honest answer and the point of the diff above.
    updated: touched,
    markedLeft: leftResult.length,
    renamed: changes.filter((c) => c.type === 'renamed').length,
    returned: changes.filter((c) => c.type === 'returned').length,
    // Names RuneLite couldn't resolve ("#Player1404") and we therefore didn't store. Reported so a
    // roster that syncs 48 of 52 members isn't silently short.
    skippedNames,
    syncedAt: now,
    // { cap, active, overLimit, remaining, state, overSince, graceEndsAt, graceDaysLeft }.
    // cap=null means unlimited. `capNotice` is a ready-to-show line for the plugin/admin UI, and
    // `refusedNewMembers` names anyone the plan limit kept off the roster this sweep.
    roster,
    capNotice: capMessage(roster),
    refusedNewMembers,
    // Anyone the in-game roster listed whom this clan has banned from the SITE. Named rather than
    // dropped, so a roster that syncs 51 of 52 says which one and why.
    refusedBanned,
    // In this roster, but a member of another clan on Anvil. Seated as guests: a sync never moves a
    // membership between clans — they become members here once they leave the other one.
    memberElsewhere,
    changes: changes.map((c) => ({
      type: c.type,
      rsn: c.rsn,
      oldRsn: c.oldRsn ?? null,
      oldRank: c.oldRank ?? null,
      newRank: c.newRank ?? null,
    })),
    // The chat lines, ready to print (lib/rosterSyncLines); a plugin that reads `say` composes nothing.
    say: rosterSyncSay({
      added: toInsert.length,
      updated: touched,
      markedLeft: leftResult.length,
      returned: changes.filter((c) => c.type === 'returned').length,
      renamed: changes.filter((c) => c.type === 'renamed').length,
      changes,
      refusedNewMembers,
    }),
  });
}

// GET — what's the latest sync state for this clan? The plugin calls this on startup
// so its panel can show "Last sync: X minutes ago" without performing a fresh roster
// post. Reads from settings (always stamped) rather than clan_audit_log (only stamped
// when there were actual diffs), so a clean sync still surfaces.
export async function GET(request: Request) {
  const clan = await resolvePluginClan(request);
  if (!clan) return noClanForPlugin();
  const auth = await pluginTokenPerson(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // The address named the clan here, so both questions land together. Same 401 either way: this is
  // a staff read, and telling a stranger which of the two they failed tells them nothing useful.
  if (!(await pluginClanAuthority(clan.id, auth.userId, 'admin'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const stored = await getSetting(clan.id, 'last_clan_sync');
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as {
        at?: string;
        summary?: { added?: number; markedLeft?: number; returned?: number; renamed?: number };
      };
      if (parsed.at) {
        return NextResponse.json({
          lastSyncAt: parsed.at,
          summary: parsed.summary
            ? {
                added: parsed.summary.added ?? 0,
                markedLeft: parsed.summary.markedLeft ?? 0,
                returned: parsed.summary.returned ?? 0,
                renamed: parsed.summary.renamed ?? 0,
              }
            : null,
        });
      }
    } catch {
      /* fall through to audit-log fallback */
    }
  }

  // Fallback: no setting yet (first deploy, or never synced since the setting was added).
  // Reconstruct from clan_audit_log so users with prior sync history still see "Last sync"
  // in the panel without having to perform a fresh sync to seed the setting.
  const SYNC_EVENT_TYPES = ['joined', 'left', 'returned', 'renamed'];
  const recent = await db
    .select({
      eventType: clanAuditLog.eventType,
      occurredAt: clanAuditLog.occurredAt,
    })
    .from(clanAuditLog)
    // THIS clan's log. Unfiltered, the fallback reported whichever clan synced last platform-wide.
    .where(and(eq(clanAuditLog.clanId, clan.id), inArray(clanAuditLog.eventType, SYNC_EVENT_TYPES)))
    .orderBy(desc(clanAuditLog.occurredAt))
    .limit(200);

  if (recent.length === 0) {
    return NextResponse.json({ lastSyncAt: null, summary: null });
  }
  const lastSyncAt = recent[0].occurredAt;
  const lastTs = new Date(lastSyncAt).getTime();
  const sameSync = recent.filter((r) => Math.abs(new Date(r.occurredAt).getTime() - lastTs) <= 2000);
  const tally = sameSync.reduce<Record<string, number>>((acc, r) => {
    acc[r.eventType] = (acc[r.eventType] ?? 0) + 1;
    return acc;
  }, {});

  return NextResponse.json({
    lastSyncAt,
    summary: {
      added: tally.joined ?? 0,
      markedLeft: tally.left ?? 0,
      returned: tally.returned ?? 0,
      renamed: tally.renamed ?? 0,
    },
  });
}

/**
 * A refused sync, on the clan's record.
 *
 * Only 'taken' used to leave a trace. Every other refusal was a 403 to the plugin and nothing else,
 * and the automatic sync on login is silent in game, so an owner could be refused on every login
 * for weeks while the data said only "never synced". Written to the clan's audit log, where its
 * admins see it in the activity feed and the operator can count it.
 *
 * Only ever called once the caller is an admin of this clan, so nobody writes into a clan they do
 * not run. At most once an hour per person and reason: the plugin retries, and the record is for the fact
 * of the refusal, not every repeat. Best-effort: recording it must never change the answer.
 */
async function recordRefusal(clanId: number, userId: number, reason: string, reportedClanName: string): Promise<void> {
  try {
    // Same text format as the column default writes, so the comparison is like for like (lib/dbTime).
    const recent = await db
      .select({ id: clanAuditLog.id })
      .from(clanAuditLog)
      .where(
        and(
          eq(clanAuditLog.clanId, clanId),
          eq(clanAuditLog.eventType, 'roster_sync_refused'),
          eq(clanAuditLog.actorUserId, userId),
          eq(clanAuditLog.oldValue, reason),
          sql`${clanAuditLog.occurredAt} >= to_char(now() at time zone 'utc' - interval '1 hour', 'YYYY-MM-DD HH24:MI:SS')`,
        ),
      )
      .limit(1);
    if (recent.length > 0) return;
    await db.insert(clanAuditLog).values({
      clanId,
      eventType: 'roster_sync_refused',
      oldValue: reason,
      // Client-supplied: control characters out, capped well past any real OSRS clan name (12).
      newValue: JSON.stringify({ reason, reportedClanName: reportedClanName.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40) }),
      actorUserId: userId,
      notes: REFUSAL_NOTE[reason] ?? `Roster sync refused (${reason}).`,
    });
  } catch (err) {
    log.warn('clan-sync.refusal-record-failed', { clanId, reason, error: err instanceof Error ? err.message : String(err) });
  }
}

const REFUSAL_NOTE: Record<string, string> = {
  noCharacterLinked: 'Roster sync refused: the person syncing has no RuneScape character linked to their Anvil account.',
  accountNotVerified: 'Roster sync refused: the syncing character is in the clan but not verified on Anvil.',
  notInRoster: 'Roster sync refused: none of the syncing person\'s characters are in the in-game member list.',
  clanMismatch: 'Roster sync refused: the in-game clan name does not match the one set on Anvil.',
};
