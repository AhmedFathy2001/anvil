// Prepared creator spaces: the database half (rules: lib/spaceHandoverRules, table: space_handovers).
//
//   1. PREPARE. Staff make a creator space with themselves as owner (createCreatorSpace, prepared) and
//      build its boards with the ordinary admin pages. It is unlisted like every new space.
//   2. LINK. Staff make a claim link (shown once, only its hash kept) and send it to the creator.
//   3. CLAIM. The creator opens it signed in. A verified link to the channel it was prepared for moves
//      the space at once; anything else waits on /staff/prepared for staff to approve the account.
//   4. MOVE. The claimant is seated, crowned through lib/clanOwnership, and the preparer's seat goes.

import { createHash, randomBytes } from 'node:crypto';

import { and, count, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanStaff, clans, spaceHandovers, userKickLinks, userTwitchLinks, userYoutubeLinks, users } from '@/db/schema';
import { createCreatorSpace, ownedCreatorSpaceCount } from '@/lib/clanCreate';
import { moveClanOwnership } from '@/lib/clanOwnership';
import {
  CLAIM_LINK_DAYS,
  claimVerdict,
  cleanChannel,
  isHandoverPlatform,
  type ClaimantLinks,
  type HandoverPlatform,
} from '@/lib/spaceHandoverRules';

type HandoverRow = typeof spaceHandovers.$inferSelect;

const nowIso = () => new Date().toISOString();

export function newClaimToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Only this is stored: a leaked database row cannot be turned back into a working link. */
export function hashClaimToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function audit(clanId: number, eventType: string, actorUserId: number | null, value: Record<string, unknown>, notes: string) {
  await db.insert(clanAuditLog).values({ clanId, eventType, actorUserId, newValue: JSON.stringify(value), notes }).catch(() => {});
}

export interface PrepareInput {
  staffUserId: number;
  name: string;
  slug: string;
  platform: unknown;
  channel: unknown;
  note: unknown;
}

export async function prepareSpace(input: PrepareInput): Promise<{ ok: true; id: number; clanId: number; slug: string } | { ok: false; error: string }> {
  let platform: HandoverPlatform | null = null;
  let channel: string | null = null;
  if (input.platform != null && input.platform !== '') {
    if (!isHandoverPlatform(input.platform)) return { ok: false, error: 'Pick Twitch, Kick or YouTube, or no channel.' };
    channel = cleanChannel(input.platform, String(input.channel ?? ''));
    if (!channel) return { ok: false, error: `That does not look like a ${input.platform} channel.` };
    platform = input.platform;
  }
  const made = await createCreatorSpace({ slug: input.slug, name: input.name, ownerUserId: input.staffUserId, prepared: true });
  if (!made.ok) return made;
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) || null : null;
  const [row] = await db
    .insert(spaceHandovers)
    .values({ clanId: made.clanId, preparedByUserId: input.staffUserId, platform, channel, note, status: 'open', createdAt: nowIso() })
    .returning({ id: spaceHandovers.id });
  await audit(made.clanId, 'platform_space_prepared', input.staffUserId, { handoverId: row.id, platform, channel }, 'Prepared by Anvil to hand over');
  return { ok: true, id: row.id, clanId: made.clanId, slug: made.slug };
}

/** A fresh claim link for an open handover; the old one stops working. The token is returned once. */
export async function issueClaimLink(id: number, staffUserId: number): Promise<{ ok: true; token: string; expiresAt: string } | { ok: false; error: string }> {
  const token = newClaimToken();
  const expiresAt = new Date(Date.now() + CLAIM_LINK_DAYS * 86_400_000).toISOString();
  const [row] = await db
    .update(spaceHandovers)
    .set({ tokenHash: hashClaimToken(token), expiresAt })
    .where(and(eq(spaceHandovers.id, id), eq(spaceHandovers.status, 'open')))
    .returning({ clanId: spaceHandovers.clanId });
  if (!row) return { ok: false, error: 'Only a space nobody has claimed yet gets a new link.' };
  await audit(row.clanId, 'platform_space_claim_link', staffUserId, { handoverId: id, expiresAt }, 'New claim link made');
  return { ok: true, token, expiresAt };
}

export interface HandoverView {
  id: number;
  clanId: number;
  clanName: string;
  clanSlug: string;
  platform: HandoverPlatform | null;
  channel: string | null;
  note: string | null;
  status: string;
  hasLink: boolean;
  expiresAt: string | null;
  preparedBy: string | null;
  claimant: { userId: number; name: string; discordUsername: string | null; links: ClaimantLinks } | null;
  claimedAt: string | null;
  createdAt: string;
}

async function linksOf(userIds: number[]): Promise<Map<number, ClaimantLinks>> {
  const out = new Map<number, ClaimantLinks>();
  if (!userIds.length) return out;
  const [tw, ki, yt] = await Promise.all([
    db.select({ u: userTwitchLinks.userId, v: userTwitchLinks.twitchLogin }).from(userTwitchLinks).where(inArray(userTwitchLinks.userId, userIds)),
    db.select({ u: userKickLinks.userId, v: userKickLinks.kickUsername }).from(userKickLinks).where(inArray(userKickLinks.userId, userIds)),
    db.select({ u: userYoutubeLinks.userId, v: userYoutubeLinks.youtubeChannelId }).from(userYoutubeLinks).where(inArray(userYoutubeLinks.userId, userIds)),
  ]);
  const at = (u: number) => out.get(u) ?? (out.set(u, {}), out.get(u)!);
  for (const r of tw) at(r.u).twitchLogin = r.v;
  for (const r of ki) at(r.u).kickUsername = r.v;
  for (const r of yt) at(r.u).youtubeChannelId = r.v;
  return out;
}

export async function listHandovers(): Promise<HandoverView[]> {
  // clan-scope: platform -- the staff page lists every prepared space across Anvil.
  const rows = await db
    .select({ h: spaceHandovers, clanName: clans.name, clanSlug: clans.slug })
    .from(spaceHandovers)
    .innerJoin(clans, eq(clans.id, spaceHandovers.clanId))
    .orderBy(desc(spaceHandovers.createdAt))
    .limit(200);
  const people = [...new Set(rows.flatMap((r) => [r.h.claimantUserId, r.h.preparedByUserId]).filter((x): x is number => x != null))];
  const named = people.length
    ? await db.select({ id: users.id, name: users.displayName, du: users.discordUsername }).from(users).where(inArray(users.id, people))
    : [];
  const byId = new Map(named.map((u) => [u.id, u]));
  const links = await linksOf(rows.map((r) => r.h.claimantUserId).filter((x): x is number => x != null));
  return rows.map(({ h, clanName, clanSlug }) => {
    const c = h.claimantUserId != null ? byId.get(h.claimantUserId) : undefined;
    const p = h.preparedByUserId != null ? byId.get(h.preparedByUserId) : undefined;
    return {
      id: h.id,
      clanId: h.clanId,
      clanName,
      clanSlug,
      platform: isHandoverPlatform(h.platform) ? h.platform : null,
      channel: h.channel,
      note: h.note,
      status: h.status,
      hasLink: h.tokenHash != null,
      expiresAt: h.expiresAt,
      preparedBy: p ? p.name ?? p.du ?? null : null,
      claimant: c && h.claimantUserId != null
        ? { userId: h.claimantUserId, name: c.name ?? c.du ?? `User ${c.id}`, discordUsername: c.du ?? null, links: links.get(h.claimantUserId) ?? {} }
        : null,
      claimedAt: h.claimedAt,
      createdAt: h.createdAt,
    };
  });
}

export async function pendingHandoverCount(): Promise<number> {
  // clan-scope: platform -- the staff queue counts claims across every prepared space.
  const [r] = await db.select({ n: count() }).from(spaceHandovers).where(eq(spaceHandovers.status, 'pending'));
  return Number(r?.n ?? 0);
}

/** The handover a claim link names, with its space, or null. */
export async function handoverForToken(token: string): Promise<{ h: HandoverRow; clanName: string; clanSlug: string } | null> {
  const [r] = await db
    .select({ h: spaceHandovers, clanName: clans.name, clanSlug: clans.slug })
    .from(spaceHandovers)
    .innerJoin(clans, eq(clans.id, spaceHandovers.clanId))
    .where(eq(spaceHandovers.tokenHash, hashClaimToken(token)))
    .limit(1);
  return r ?? null;
}

/** Seat the claimant, crown them, and take the preparer's seat away, marking the handover claimed. */
async function handOver(h: HandoverRow, toUserId: number, staffUserId: number | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const owner = await db.query.clanStaff.findFirst({ where: and(eq(clanStaff.clanId, h.clanId), eq(clanStaff.role, 'owner')), columns: { userId: true } });
  if (!owner) return { ok: false, error: 'This space has no owner to hand it over from.' };
  const had = await db.query.clanStaff.findFirst({ where: and(eq(clanStaff.clanId, h.clanId), eq(clanStaff.userId, toUserId)), columns: { id: true, role: true } });
  if (had) await db.update(clanStaff).set({ role: 'admin', canEditTiles: true }).where(eq(clanStaff.id, had.id));
  else await db.insert(clanStaff).values({ clanId: h.clanId, userId: toUserId, role: 'admin', canEditTiles: true });
  const ts = nowIso();
  const res = await moveClanOwnership(h.clanId, owner.userId, toUserId, async (tx) => {
    const done = await tx
      .update(spaceHandovers)
      .set({ status: 'claimed', claimantUserId: toUserId, claimedAt: h.claimedAt ?? ts, decidedAt: ts, decidedByUserId: staffUserId, tokenHash: null })
      .where(and(eq(spaceHandovers.id, h.id), inArray(spaceHandovers.status, ['open', 'pending'])))
      .returning({ id: spaceHandovers.id });
    if (!done.length) return false;
    // The preparer leaves: it is the creator's space now.
    await tx.delete(clanStaff).where(and(eq(clanStaff.clanId, h.clanId), eq(clanStaff.userId, owner.userId)));
    return true;
  });
  if (!res.ok) {
    // Put the claimant's seat back how it was.
    if (had) await db.update(clanStaff).set({ role: had.role }).where(eq(clanStaff.id, had.id));
    else await db.delete(clanStaff).where(and(eq(clanStaff.clanId, h.clanId), eq(clanStaff.userId, toUserId), eq(clanStaff.role, 'admin')));
    return { ok: false, error: res.reason === 'superseded' ? 'This space was already handed over.' : 'The space changed hands meanwhile. Refresh and try again.' };
  }
  await audit(h.clanId, 'ownership_transferred', staffUserId ?? toUserId, { handoverId: h.id, from: owner.userId, to: toUserId },
    staffUserId != null ? 'Handed over by Anvil (account approved by staff)' : 'Handed over by Anvil (channel proven)');
  return { ok: true };
}

export type ClaimResult = { ok: true; moved: boolean; clanSlug: string } | { ok: false; error: string };

export async function claimHandover(token: string, userId: number): Promise<ClaimResult> {
  const found = await handoverForToken(token);
  if (!found) return { ok: false, error: 'This link is not valid. Ask Anvil for a new one.' };
  const { h, clanSlug } = found;
  const [links, owned] = await Promise.all([linksOf([userId]), ownedCreatorSpaceCount(userId)]);
  const verdict = claimVerdict(
    { status: h.status, expiresAt: h.expiresAt, claimantUserId: h.claimantUserId, platform: isHandoverPlatform(h.platform) ? h.platform : null, channel: h.channel },
    { userId, ownsCreatorSpace: owned > 0, isPreparer: h.preparedByUserId === userId, links: links.get(userId) ?? {} },
    Date.now(),
  );
  if (!verdict.ok) return verdict;
  if (verdict.now === 'move') {
    const moved = await handOver(h, userId, null);
    return moved.ok ? { ok: true, moved: true, clanSlug } : moved;
  }
  if (h.status !== 'pending') {
    const [row] = await db
      .update(spaceHandovers)
      .set({ status: 'pending', claimantUserId: userId, claimedAt: nowIso() })
      .where(and(eq(spaceHandovers.id, h.id), eq(spaceHandovers.status, 'open')))
      .returning({ id: spaceHandovers.id });
    if (!row) return { ok: false, error: 'Someone has already asked for this space. Anvil will check who it belongs to.' };
    await audit(h.clanId, 'platform_space_claim_asked', userId, { handoverId: h.id }, 'Claim waiting for Anvil to approve');
  }
  return { ok: true, moved: false, clanSlug };
}

export type StaffAction = 'approve' | 'decline' | 'revoke' | 'reopen';

export async function staffDecide(id: number, action: StaffAction, staffUserId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const h = await db.query.spaceHandovers.findFirst({ where: eq(spaceHandovers.id, id) });
  if (!h) return { ok: false, error: 'Not found' };
  if (action === 'approve') {
    if (h.status !== 'pending' || h.claimantUserId == null) return { ok: false, error: 'Nobody is waiting on this space.' };
    // Checked again now: they may have made their own space while the claim waited.
    if ((await ownedCreatorSpaceCount(h.claimantUserId)) > 0) {
      return { ok: false, error: 'They own a creator space now. Turn this claim away, or move the board into their space instead.' };
    }
    return handOver(h, h.claimantUserId, staffUserId);
  }
  if (action === 'decline') {
    if (h.status !== 'pending') return { ok: false, error: 'Nobody is waiting on this space.' };
    await db.update(spaceHandovers).set({ status: 'open', claimantUserId: null, claimedAt: null }).where(and(eq(spaceHandovers.id, id), eq(spaceHandovers.status, 'pending')));
    await audit(h.clanId, 'platform_space_claim_declined', staffUserId, { handoverId: id, claimant: h.claimantUserId }, 'Claim declined by Anvil');
    return { ok: true };
  }
  if (action === 'revoke') {
    if (h.status === 'claimed') return { ok: false, error: 'This space is already handed over.' };
    await db.update(spaceHandovers).set({ status: 'revoked', tokenHash: null, decidedAt: nowIso(), decidedByUserId: staffUserId }).where(eq(spaceHandovers.id, id));
    await audit(h.clanId, 'platform_space_handover_revoked', staffUserId, { handoverId: id }, 'Hand-over called off');
    return { ok: true };
  }
  if (h.status !== 'revoked') return { ok: false, error: 'Only a called-off hand-over can be reopened.' };
  try {
    await db.update(spaceHandovers).set({ status: 'open', claimantUserId: null, claimedAt: null, decidedAt: null, decidedByUserId: null }).where(eq(spaceHandovers.id, id));
  } catch {
    return { ok: false, error: 'This space already has a hand-over in progress.' };
  }
  return { ok: true };
}
