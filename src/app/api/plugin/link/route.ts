import { NextResponse } from 'next/server';
import { db } from '@/db';
import { resolvePluginClan } from '@/lib/auth';
import { noClanForPlugin } from '@/lib/pluginNoClan';
import { accounts, clanAuditLog, clanMemberships, clanRoster, pluginLinkCodes, users } from '@/db/schema';
import { findRosterSeat, personOf, personOfOrCreate } from '@/lib/roster';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { mintDeviceToken, normalizeRsn, sanitizeRsn } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { applyPendingRole } from '@/lib/pending-role';
import { applyRenameToActiveWeeklyParticipants } from '@/lib/weekly';
import { syncRolesForClanMemberFireAndForget } from '@/lib/discord-roles';
import { atLeast } from '@/lib/clanRoles';
import { admit, leftAtOnClaim } from '@/lib/guestAdmission';
import { autoClaimAllowed, nameOnlyClaimRefused } from '@/lib/auth';
import { claimAccountForPerson } from '@/lib/accountClaim';
import { track } from '@/lib/analytics';
import { rosterClanSeat } from '@/lib/seatScope';
import { isEventSeat } from '@/lib/seatKinds';

// Plugin exchanges {code, rsn, accountHash} for a confirmed account link.
// The RSN comes from Client.getLocalPlayer().getName() inside RuneLite — we trust that value
// because the plugin is our client. accountHash (from client.getAccountHash()) is the stable
// Jagex identifier; passing it lets us detect renames and survive RSN changes.
//
// Admin issuers additionally receive a long-lived pluginLinks token that the plugin
// uses for clan-sync and other admin actions.
export async function POST(request: Request) {
  // Unauthenticated, so the Host is the only thing that names the clan being written to.
  // See lib/pluginNoClan.
  const clan = await resolvePluginClan(request);
  if (!clan) return noClanForPlugin();
  const rl = await rateLimit(request, 'plugin-link', { limit: 20, windowMs: 5 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: rateLimitHeaders(rl) },
    );
  }

  let body: { code?: string; rsn?: string; accountHash?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const code = (body.code || '').trim().toUpperCase();
  const rsn = sanitizeRsn(body.rsn || '');
  const accountHash = typeof body.accountHash === 'string' ? body.accountHash.trim() : '';
  if (!code || code.length !== 6 || !rsn) {
    return NextResponse.json({ error: 'A 6-character code and rsn are required' }, { status: 400 });
  }

  const nowIso = new Date().toISOString();

  // Atomic consume — only one request flips consumedAt from null → now.
  const consumed = await db
    .update(pluginLinkCodes)
    .set({ consumedAt: nowIso })
    .where(
      and(
        eq(pluginLinkCodes.code, code),
        isNull(pluginLinkCodes.consumedAt),
        sql`${pluginLinkCodes.expiresAt} > ${nowIso}`,
      ),
    )
    .returning();

  const codeRow = consumed[0];
  if (!codeRow) {
    return NextResponse.json(
      { error: 'Invalid, already-used, or expired code' },
      { status: 400 },
    );
  }

  const issuingUser = await db.query.users.findFirst({ where: eq(users.id, codeRow.userId) });
  if (!issuingUser) {
    return NextResponse.json({ error: 'Issuer user no longer exists' }, { status: 403 });
  }

  const rsnNormalized = normalizeRsn(rsn);

  // Pick the existing clanMember row that this link should attach to:
  //   1) accountHash match — strongest, survives renames
  //   2) rsnNormalized match — for ghosts or members imported via sync
  // Clan seats first: the gate below reads `kind`, and an event player's seat must not stand in for one.
  let existing = accountHash
    // clan-scope: global -- identity is global — one row per OSRS account however many clans it turns up in; the write below lands on `accounts`, not on anything clan-scoped.
    ? (await findRosterSeat(and(eq(clanRoster.accountHash, accountHash), rosterClanSeat()))) ??
      (await findRosterSeat(eq(clanRoster.accountHash, accountHash)))
    : null;
  if (!existing) {
    // clan-scope: global -- identity is global — one row per OSRS account however many clans it turns up in; the write below lands on `accounts`, not on anything clan-scoped.
    existing =
      (await findRosterSeat(and(eq(clanRoster.rsnNormalized, rsnNormalized), rosterClanSeat()))) ??
      (await findRosterSeat(eq(clanRoster.rsnNormalized, rsnNormalized))) ??
      null;
  }

  // Detect rename: accountHash matches a row whose RSN no longer matches what the plugin reports.
  const renamed =
    existing && accountHash && existing.accountHash === accountHash && existing.rsnNormalized !== rsnNormalized;
  // Ghost being claimed: a row exists but has no user attached yet.
  const claimingGhost = existing && existing.claimedAt == null;

  // THE SAME GATE as every other claim path. This route claimed an established member on an RSN
  // match with no check at all — the takeover, one more time — and it is only not live because
  // nothing currently mints the link `code` it consumes. Gated here so re-adding code generation
  // cannot silently reopen it. Proof is a hash already anchored to the row; a public RSN is not.
  const matchedByHash = !!(accountHash && existing && existing.accountHash === accountHash);
  if (existing && claimingGhost && !autoClaimAllowed(existing, matchedByHash)) {
    return NextResponse.json(
      {
        error:
          'This account is already on a clan roster. Link it from the plugin while logged into it, ' +
          'or verify by XP — a name alone is not enough.',
      },
      { status: 409 },
    );
  }

  let clanMemberId: number;

  if (existing) {
    const previousRsns: string[] = (() => {
      if (!existing!.previousRsns) return [];
      try {
        const parsed = JSON.parse(existing!.previousRsns);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })();
    if (renamed && existing.rsn) previousRsns.push(existing.rsn);

    // If another user already owns this clanMember, refuse to overwrite — the link
    // belongs to whoever first claimed it. The site can offer a transfer flow elsewhere.
    if (existing.claimedAt && existing.playerId !== (await personOf(issuingUser.id))) {
      return NextResponse.json(
        {
          error:
            'Someone else on Anvil has already linked this character. If it’s yours, press “This is my account” in the Anvil panel, or “This is my character” on your profile on the website.',
        },
        { status: 409 },
      );
    }

    const claimant = await personOfOrCreate(issuingUser.id);
    // The row above is one of its seats; a name alone has to pass in every clan it is in.
    if (claimingGhost && !matchedByHash && (await nameOnlyClaimRefused({ id: existing.accountId, verifiedAt: existing.verifiedAt }, claimant, clan.id))) {
      return NextResponse.json({ error: 'A name alone is not enough to link this character. Verify it by XP on your profile.' }, { status: 409 });
    }
    const claim = await claimAccountForPerson({
      playerId: claimant,
      rsn,
      rsnNormalized,
      accountHash: accountHash || null,
      method: 'plugin',
      actorUserId: issuingUser.id,
    });
    if (!claim.ok) {
      return NextResponse.json({ error: claim.error }, { status: 409 });
    }

    // The name and rename history are account facts too. The claim above handles ownership,
    // verification, primary selection and folding the old roster placeholder in one transaction.
    await db
      .update(accounts)
      .set({
        rsn: renamed ? rsn : existing.rsn,
        rsnNormalized: renamed ? rsnNormalized : existing.rsnNormalized,
        previousRsns: previousRsns.length ? JSON.stringify(previousRsns) : existing.previousRsns,
      })
      .where(eq(accounts.id, claim.accountId));
    await db
      .update(clanMemberships)
      .set({
        // If this seat was previously soft-deleted (left clan) and is now linking, treat them as
        // returned. Admin removals stay marked-left, and so does a seat ended on purpose (`manual`:
        // staff said "not our member", or the person left): nothing automatic puts it back.
        // An event player's seat closes with its event; linking never reopens it.
        leftAt: isEventSeat(existing) ? existing.leftAt : await leftAtOnClaim(existing, claimant, nowIso),
        lastSeenInClan: nowIso,
      })
      .where(eq(clanMemberships.id, existing.id));

    clanMemberId = existing.id;

    if (renamed) {
      db.insert(clanAuditLog)
        .values({
          clanMemberId,
          eventType: 'renamed',
          oldValue: JSON.stringify({ rsn: existing.rsn }),
          newValue: JSON.stringify({ rsn }),
          actorUserId: issuingUser.id,
          notes: 'Detected via plugin link (accountHash matched)',
        })
        .catch(() => {});
      if (existing.rsn) {
        applyRenameToActiveWeeklyParticipants(clanMemberId, existing.rsn, rsn).catch(() => {});
      }
    }
    if (claimingGhost) {
      db.insert(clanAuditLog)
        .values({
          clanMemberId,
          eventType: 'claimed',
          newValue: JSON.stringify({ userId: issuingUser.id, rsn }),
          actorUserId: issuingUser.id,
        })
        .catch(() => {});
    }
    db.insert(clanAuditLog)
      .values({
        clanMemberId,
        eventType: 'verified',
        newValue: JSON.stringify({ method: 'plugin', hadHash: !!accountHash }),
        actorUserId: issuingUser.id,
      })
      .catch(() => {});
  } else {
    const claim = await claimAccountForPerson({
      playerId: await personOfOrCreate(issuingUser.id),
      rsn,
      rsnNormalized,
      accountHash: accountHash || null,
      method: 'plugin',
      actorUserId: issuingUser.id,
    });
    if (!claim.ok) return NextResponse.json({ error: claim.error }, { status: 409 });
    // Linking a plugin proves account ownership, not clan membership. Only the in-game roster sync
    // promotes a seat to 'member'.
    // Linking a character is a claim about WHO YOU ARE, not a claim on this clan's roster. Under
    // the default policy this raises a request instead of seating them; the account is still linked
    // to them either way, which is what they actually asked for.
    const admission = await admit({ clanId: clan.id, accountId: claim.accountId });
    if (admission.outcome !== 'seated') {
      return NextResponse.json(
        {
          error:
            admission.outcome === 'refused'
              ? 'This clan is not taking guests.'
              : 'Sent to this clan’s staff — you’ll appear once they accept.',
          admission: admission.outcome,
        },
        { status: admission.outcome === 'refused' ? 403 : 202 },
      );
    }
    clanMemberId = admission.seatId;
    await db
      .update(clanMemberships)
      .set({ lastSeenInClan: nowIso })
      .where(eq(clanMemberships.id, clanMemberId));

    db.insert(clanAuditLog)
      .values({
        clanMemberId,
        eventType: 'verified',
        newValue: JSON.stringify({ method: 'plugin', hadHash: !!accountHash, rsn }),
        actorUserId: issuingUser.id,
      })
      .catch(() => {});
  }

  // Apply any pre-assigned pending role. Plugin-verified claims are high-trust so we
  // promote immediately. Won't downgrade — if the user already has a higher role
  // (e.g. existing admin claiming a "moderator"-tagged member) we skip.
  await applyPendingRole(clanMemberId, issuingUser.id, 'plugin');

  // Admins additionally get a long-lived pluginLinks token for clan-sync etc.
  // One active token per admin user — reused across in-game characters.
  let adminToken: string | null = null;
  if (atLeast(issuingUser.role, 'admin')) {
    // A fresh one per link: a stored token is only a hash now, so an existing one cannot be read back.
    adminToken = await mintDeviceToken(issuingUser.id);
  }

  // Now that this clan_member is linked to a Discord-authenticated user, we have
  // a high-confidence Discord id for role sync. Fire-and-forget — the response to
  // the plugin should not block on Discord round-trips.
  syncRolesForClanMemberFireAndForget(clanMemberId);

  track('plugin.linked', { clanId: clan.id, userId: issuingUser.id, props: { via: 'code' } });

  return NextResponse.json({
    success: true,
    userId: issuingUser.id,
    username: issuingUser.username ?? issuingUser.discordUsername ?? null,
    displayName: issuingUser.displayName,
    role: issuingUser.role,
    rsn,
    clanMemberId,
    isAdmin: atLeast(issuingUser.role, 'admin'),
    adminToken,
  });
}
