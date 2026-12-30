// Notices from Anvil: the database half (the rules are lib/noticeRules).
//
// One notice, written once on /staff/notices, shows wherever it was ticked to: the site inbox (always),
// the plugin panel's "From Anvil" card, the login brief, and a bot DM for people who said yes to DMs.
// Who it's for is worked out when it's READ, from what the person is right now (an admin, a supporter),
// so a notice to "admins" reaches someone who becomes one next week, and nothing is fanned out to rows.
//
// What's new (lib/whatsNew) rides along the same way: entries added above the person's one marker
// (users.whats_new_seen) and meant for them show as one notice per date, merged into the same list.

import { and, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanStaff, hosts, eventCohosts, platformNoticeReads, platformNotices, userNotices, users, weeklyCompetitions } from '@/db/schema';
import { apexDomain } from '@/lib/clanContext';
import { REPEAT_STOPPED_NOTICE_KIND } from '@/lib/weeklyRepeatPlan';
import { RECRUIT_ASK_NOTICE_KIND, RECRUIT_ASK_PATH } from '@/lib/clanListingStart';
import { sharedBotToken } from '@/lib/discord-roles';
import { log } from '@/lib/logger';
import {
  BODY_MAX,
  LINK_LABEL_MAX,
  TITLE_MAX,
  audienceKey,
  clip,
  noticeBriefLine,
  noticeDmContent,
  noticeIsFor,
  parseAudience,
  safeNoticeLink,
  type NoticeLevel,
  type ReaderFacts,
} from '@/lib/noticeRules';
import { sendDm } from '@/lib/onboardingNudge';
import { apexOrigin } from '@/lib/seo';
import { supporterForUser, supporterForUsers } from '@/lib/supporter';
import { SIGNED_OUT, WHATS_NEW, bellGroups, entriesSince, isRelevantTo, needsViewer, type WhatsNewEntry } from '@/lib/whatsNew';
import { viewerFor } from '@/lib/whatsNewViewer';
import { CLIP_STORAGE_HREF } from '@/lib/clipStorageRules';
import { LIVE_FOLLOW_HREF, LIVE_FOLLOW_NOTICE_KIND } from '@/lib/liveFollowRules';

/** user_notices kind of clip storage notices (lib/clipStorage), which link to the Clips settings. */
const CLIP_STORAGE_NOTICE_KIND = 'clip-storage';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { COHOST_INVITES_PATH, COHOST_INVITE_NOTICE_KIND } from '@/lib/coHost';
import { JOINING_NOTICE_KIND, joinPagePath } from '@/lib/applicantNotice';
import { mayReach } from '@/lib/welcomeDm';
import { stopRow } from '@/lib/welcomeDmText';
import { recordingOn } from '@/lib/recordingSwitch';

/** How far back the inbox looks. Older notices have done their job. */
const LOOKBACK_DAYS = 90;
/** The brief only prints recent notices, so someone's first login doesn't replay months of them. */
const BRIEF_DAYS = 14;

export type NoticeRow = typeof platformNotices.$inferSelect;

export interface NoticeView {
  id: number;
  title: string;
  body: string;
  linkUrl: string | null;
  linkLabel: string | null;
  level: NoticeLevel;
  createdAt: string;
  read: boolean;
  /**
   * `whatsNew`: a What's new date (lib/whatsNew), not a notice: its id is -YYYYMMDD and it links to /whats-new.
   * `personal`: one of this login's own notices (user_notices: a claim on their character, what a
   * clan's staff decided about them). Its id is below PERSONAL_BASE and it links to where those live.
   */
  kind?: 'whatsNew' | 'personal';
}

/** Personal notices ride the same list under ids no notice or What's new date can have. */
const PERSONAL_BASE = -1_000_000_000;
const isPersonalId = (id: number) => id < PERSONAL_BASE;

/** This login's unread personal notices, as bell rows. Read state stays on user_notices. */
async function personalNoticesFor(userId: number): Promise<NoticeView[]> {
  const rows = await db
    .select()
    .from(userNotices)
    .where(and(eq(userNotices.userId, userId), isNull(userNotices.readAt)))
    .orderBy(desc(userNotices.id))
    .limit(10);
  // Go-live alerts are the recording module's (lib/recordingSwitch): not shown while it is off for them.
  const recording = await recordingOn(userId);
  // A co-host invite is answered on the invited clan's Manage events page.
  const inviteIds = rows.flatMap((r) => (r.kind === COHOST_INVITE_NOTICE_KIND && r.refId != null ? [r.refId] : []));
  const invites = inviteIds.length
    ? await db
        .select({ id: eventCohosts.id, slug: hosts.slug, kind: hosts.kind })
        .from(eventCohosts)
        .innerJoin(hosts, eq(hosts.id, eventCohosts.clanId))
        // clan-scope: global -- the invites this login was told about; only the clan's address is read.
        .where(inArray(eventCohosts.id, inviteIds))
    : [];
  const inviteHref = new Map(invites.map((i) => [i.id, clanPathOf(i, COHOST_INVITES_PATH)]));
  // "X asked to join your clan" (lib/recruit) opens that clan's Joining page.
  const askIds = rows.flatMap((r) => (r.kind === RECRUIT_ASK_NOTICE_KIND && r.refId != null ? [r.refId] : []));
  const askClans = askIds.length
    ? await db.select({ id: hosts.id, slug: hosts.slug, kind: hosts.kind }).from(hosts).where(inArray(hosts.id, askIds))
    : [];
  const askHref = new Map(askClans.map((c) => [c.id, clanPathOf(c, RECRUIT_ASK_PATH)]));
  // A clan's answer to someone joining it (lib/applicantNotice) opens their page for that clan.
  const joinIds = rows.flatMap((r) => (r.kind === JOINING_NOTICE_KIND && r.refId != null ? [r.refId] : []));
  const joinClans = joinIds.length ? await db.select({ id: hosts.id, slug: hosts.slug }).from(hosts).where(inArray(hosts.id, joinIds)) : [];
  const joinHref = new Map(joinClans.map((c) => [c.id, joinPagePath(c.slug)]));
  // "X stopped repeating" (lib/weeklyRepeatNotice) opens that competition.
  const repeatIds = rows.flatMap((r) => (r.kind === REPEAT_STOPPED_NOTICE_KIND && r.refId != null ? [r.refId] : []));
  const repeats = repeatIds.length
    ? await db
        .select({ id: weeklyCompetitions.id, slug: hosts.slug, kind: hosts.kind })
        .from(weeklyCompetitions)
        .innerJoin(hosts, eq(hosts.id, weeklyCompetitions.clanId))
        // clan-scope: global -- the competitions this login was told about; only the clan's address is read.
        .where(inArray(weeklyCompetitions.id, repeatIds))
    : [];
  const repeatHref = new Map(repeats.map((c) => [c.id, clanPathOf(c, `/weekly/${c.id}`)]));
  return rows.filter((r) => recording || r.kind !== LIVE_FOLLOW_NOTICE_KIND).map((r) => ({
    id: PERSONAL_BASE - r.id,
    title: r.title,
    body: r.body,
    linkUrl: r.kind === JOINING_NOTICE_KIND ? (joinHref.get(r.refId ?? -1) ?? null) : r.kind === RECRUIT_ASK_NOTICE_KIND ? (askHref.get(r.refId ?? -1) ?? null) : r.kind === COHOST_INVITE_NOTICE_KIND ? (inviteHref.get(r.refId ?? -1) ?? null) : r.kind === REPEAT_STOPPED_NOTICE_KIND ? (repeatHref.get(r.refId ?? -1) ?? null) : r.kind === CLIP_STORAGE_NOTICE_KIND ? CLIP_STORAGE_HREF : r.kind === LIVE_FOLLOW_NOTICE_KIND ? LIVE_FOLLOW_HREF : '/settings/characters#claims',
    linkLabel: 'Open',
    level: 'info' as const,
    createdAt: r.createdAt,
    read: false,
    kind: 'personal' as const,
  }));
}

async function readerFacts(userId: number): Promise<ReaderFacts> {
  const [staff, supporter] = await Promise.all([
    db
      .select({ clanId: clanStaff.clanId })
      .from(clanStaff)
      .where(and(eq(clanStaff.userId, userId), inArray(clanStaff.role, ['owner', 'admin']))),
    supporterForUser(userId).catch(() => null),
  ]);
  return { userId, staffClanIds: staff.map((s) => s.clanId), tier: supporter?.tier.id ?? null };
}

/** Live notices from the lookback window, newest first, with this person's read state. */
async function candidates(userId: number, sinceDays = LOOKBACK_DAYS) {
  const since = new Date(Date.now() - sinceDays * 86_400_000);
  return db
    .select({ n: platformNotices, r: platformNoticeReads })
    .from(platformNotices)
    .leftJoin(platformNoticeReads, and(eq(platformNoticeReads.noticeId, platformNotices.id), eq(platformNoticeReads.userId, userId)))
    .where(
      and(
        isNull(platformNotices.withdrawnAt),
        gt(platformNotices.createdAt, since),
        or(isNull(platformNotices.expiresAt), gt(platformNotices.expiresAt, new Date())),
      ),
    )
    .orderBy(desc(platformNotices.createdAt))
    .limit(100);
}

async function forReader(userId: number, sinceDays?: number) {
  const [rows, facts] = await Promise.all([candidates(userId, sinceDays), readerFacts(userId)]);
  return rows.filter(({ n }) => {
    const a = parseAudience(n.audience);
    return !!a && noticeIsFor(a, facts);
  });
}

function view(n: NoticeRow, read: boolean): NoticeView {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    linkUrl: n.linkUrl,
    linkLabel: n.linkLabel,
    level: n.level === 'important' ? 'important' : 'info',
    createdAt: n.createdAt.toISOString(),
    read,
  };
}

/** The inbox: unread important ones first, then newest. */
export async function inboxFor(userId: number): Promise<{ notices: NoticeView[]; unread: number }> {
  const [rows, whatsNew, personal] = await Promise.all([
    forReader(userId),
    whatsNewNoticesFor(userId).catch(() => []),
    personalNoticesFor(userId).catch(() => []),
  ]);
  const fresh = [...personal, ...whatsNew];
  const notices = [...fresh, ...rows.map(({ n, r }) => view(n, !!r?.readAt))];
  if (fresh.length) notices.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  notices.sort((a, b) => Number(!b.read && b.level === 'important') - Number(!a.read && a.level === 'important'));
  return { notices, unread: notices.filter((x) => !x.read).length };
}

const STAMP_COLUMN = { readAt: 'read_at', panelHiddenAt: 'panel_hidden_at', briefedAt: 'briefed_at' } as const;

/** Stamp a column on this person's rows, keeping the first time it happened. */
async function stamp(userId: number, noticeIds: number[], col: keyof typeof STAMP_COLUMN): Promise<void> {
  if (noticeIds.length === 0) return;
  const now = new Date();
  const name = sql.raw(`"${STAMP_COLUMN[col]}"`);
  await db
    .insert(platformNoticeReads)
    .values(noticeIds.map((noticeId) => ({ noticeId, userId, [col]: now })))
    .onConflictDoUpdate({
      target: [platformNoticeReads.noticeId, platformNoticeReads.userId],
      set: { [col]: sql`coalesce("platform_notice_reads".${name}, excluded.${name})` },
    });
}

// ---- What's new in the bell ------------------------------------------------------------------------

const ANYONE_SIGNED_IN = { ...SIGNED_OUT, signedIn: true };

/**
 * What's new entries added since this person last saw the list, that are for them, as one unread
 * notice per date. Cheap on the bell's poll: one row read, and the viewer (tier, clans, plugin) only
 * when there IS something new aimed at someone in particular. A first look sets the marker to the
 * newest entry (no back-catalogue for a new account); new entries none of which are for them move it
 * on quietly, so the viewer isn't worked out again on every poll.
 */
export async function whatsNewNoticesFor(userId: number, entries: WhatsNewEntry[] = WHATS_NEW): Promise<NoticeView[]> {
  const newest = entries[0]?.id;
  if (!newest) return [];
  const me = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { whatsNewSeen: true, playerId: true } });
  if (!me) return [];
  if (me.whatsNewSeen == null) {
    await db.update(users).set({ whatsNewSeen: newest }).where(and(eq(users.id, userId), isNull(users.whatsNewSeen)));
    return [];
  }
  const since = entriesSince(entries, me.whatsNewSeen);
  if (since.length === 0) return [];
  const viewer = needsViewer(since) ? await viewerFor(userId, me.playerId ?? null, true) : ANYONE_SIGNED_IN;
  const mine = since.filter((e) => isRelevantTo(e, viewer));
  if (mine.length === 0) {
    await markWhatsNewSeen(userId, entries);
    return [];
  }
  return bellGroups(mine).map((g) => ({
    id: -Number(g.date.replace(/-/g, '')),
    title: g.title,
    body: g.body,
    linkUrl: '/whats-new',
    linkLabel: 'See what\u2019s new',
    level: 'info',
    createdAt: `${g.date}T00:00:00.000Z`,
    read: false,
    kind: 'whatsNew',
  }));
}

/** Seen everything in What's new: the marker moves to the newest entry. */
export async function markWhatsNewSeen(userId: number, entries: WhatsNewEntry[] = WHATS_NEW): Promise<void> {
  const newest = entries[0]?.id;
  if (newest) await db.update(users).set({ whatsNewSeen: newest }).where(eq(users.id, userId));
}

/** Mark read: the given ids that are really this person's, or all of them. A negative id is What's new. */
export async function markRead(userId: number, ids: number[] | 'all'): Promise<void> {
  if (ids === 'all' || ids.some((id) => id < 0 && !isPersonalId(id))) await markWhatsNewSeen(userId);
  const personal = ids === 'all' ? null : ids.filter(isPersonalId).map((id) => PERSONAL_BASE - id);
  if (personal == null || personal.length > 0) {
    await db
      .update(userNotices)
      .set({ readAt: new Date().toISOString() })
      .where(and(eq(userNotices.userId, userId), isNull(userNotices.readAt), ...(personal ? [inArray(userNotices.id, personal)] : [])));
  }
  const mine = (await forReader(userId)).filter(({ r }) => !r?.readAt).map(({ n }) => n.id);
  await stamp(userId, ids === 'all' ? mine : mine.filter((id) => ids.includes(id)), 'readAt');
}

/** The plugin panel's card: the newest panel notice they haven't read on the site or hidden. Text only. */
export async function panelNoticeFor(userId: number): Promise<{ id: number; title: string; body: string; important: boolean } | null> {
  const hit = (await forReader(userId)).find(({ n, r }) => n.inPlugin && !r?.readAt && !r?.panelHiddenAt);
  return hit ? { id: hit.n.id, title: clip(hit.n.title, TITLE_MAX), body: clip(hit.n.body, 220), important: hit.n.level === 'important' } : null;
}

export async function hidePanelNotice(userId: number, noticeId: number): Promise<void> {
  const mine = (await forReader(userId)).some(({ n }) => n.id === noticeId);
  if (mine) await stamp(userId, [noticeId], 'panelHiddenAt');
}

/** One brief line for the newest recent brief notice not printed to them yet, stamped as printed. */
export async function briefNoticeLine(userId: number): Promise<string | null> {
  const hit = (await forReader(userId, BRIEF_DAYS)).find(({ n, r }) => n.inBrief && !r?.briefedAt && !r?.readAt);
  if (!hit) return null;
  await stamp(userId, [hit.n.id], 'briefedAt');
  return noticeBriefLine(hit.n);
}

// ---- Writing (staff) --------------------------------------------------------------------------------

export interface NoticeInput {
  title: unknown;
  body: unknown;
  linkUrl: unknown;
  linkLabel: unknown;
  audience: unknown;
  inPlugin: unknown;
  inBrief: unknown;
  byDm: unknown;
  level: unknown;
  expiresInDays: unknown;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function siteHosts(): string[] {
  return [...new Set(['anvilosrs.com', apexDomain().replace(/^beta\./, '')].filter(Boolean))];
}

/** `actorUserId` null: a notice the site itself sends (lib/trialReminders). */
export async function createNotice(input: NoticeInput, actorUserId: number | null): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const title = clip(str(input.title), TITLE_MAX);
  if (!title) return { ok: false, error: 'Give it a title.' };
  const body = str(input.body).trim().slice(0, BODY_MAX);
  const audience = parseAudience(str(input.audience));
  if (!audience) return { ok: false, error: 'Pick who it is for.' };
  if (audience.kind === 'user') {
    const u = await db.query.users.findFirst({ where: eq(users.id, audience.userId), columns: { id: true } });
    if (!u) return { ok: false, error: 'No such person.' };
  }
  const rawLink = str(input.linkUrl).trim();
  const linkUrl = safeNoticeLink(rawLink, siteHosts());
  if (rawLink && !linkUrl) return { ok: false, error: 'Links can only go to an Anvil page or a Discord invite, and never to a file.' };
  const days = Number(input.expiresInDays);
  const expiresAt = Number.isFinite(days) && days > 0 ? new Date(Date.now() + Math.min(days, 365) * 86_400_000) : null;
  const [row] = await db
    .insert(platformNotices)
    .values({
      title,
      body,
      linkUrl,
      linkLabel: linkUrl ? clip(str(input.linkLabel), LINK_LABEL_MAX) || null : null,
      audience: audienceKey(audience),
      inPlugin: input.inPlugin === true,
      inBrief: input.inBrief === true,
      byDm: input.byDm === true,
      level: input.level === 'important' ? 'important' : 'info',
      createdByUserId: actorUserId,
      expiresAt,
    })
    .returning({ id: platformNotices.id });
  if (input.byDm === true) void sendNoticeDms(row.id);
  return { ok: true, id: row.id };
}

export async function withdrawNotice(id: number): Promise<void> {
  await db.update(platformNotices).set({ withdrawnAt: new Date() }).where(eq(platformNotices.id, id));
}

/** Everything sent, newest first, with how many have read each. */
export async function staffNoticeList(): Promise<(NoticeRow & { reads: number })[]> {
  const rows = await db.select().from(platformNotices).orderBy(desc(platformNotices.createdAt)).limit(100);
  if (rows.length === 0) return [];
  const counts = await db
    .select({ id: platformNoticeReads.noticeId, n: sql<number>`count(${platformNoticeReads.readAt})::int` })
    .from(platformNoticeReads)
    .where(inArray(platformNoticeReads.noticeId, rows.map((r) => r.id)))
    .groupBy(platformNoticeReads.noticeId);
  const by = new Map(counts.map((c) => [c.id, c.n]));
  return rows.map((r) => ({ ...r, reads: by.get(r.id) ?? 0 }));
}

/**
 * DM a notice to everyone it's for who said yes to DMs, once. Only people who pressed "Yes" on the
 * welcome are even considered, so the set is small; facts are read in a batch. Each DM carries Stop.
 */
export async function sendNoticeDms(noticeId: number, opts: { pauseMs?: number } = {}): Promise<number> {
  try {
    const token = sharedBotToken();
    const notice = await db.query.platformNotices.findFirst({ where: eq(platformNotices.id, noticeId) });
    const audience = parseAudience(notice?.audience);
    if (!token || !notice || !audience || notice.dmSentAt || notice.withdrawnAt) return 0;
    const opted = await db
      .select({ id: users.id, discordId: users.discordId, isOwner: users.isOwner, platformRole: users.platformRole })
      .from(users)
      .where(and(eq(users.anvilDms, 'yes'), eq(users.banned, false)));
    const ids = opted.map((u) => u.id);
    const [staff, tiers] = ids.length
      ? await Promise.all([
          db
            .select({ userId: clanStaff.userId, clanId: clanStaff.clanId })
            .from(clanStaff)
            .where(and(inArray(clanStaff.userId, ids), inArray(clanStaff.role, ['owner', 'admin']))),
          supporterForUsers(ids),
        ])
      : [[], new Map()];
    const content = noticeDmContent(notice, apexOrigin());
    let sent = 0;
    for (const u of opted) {
      if (!u.discordId || !mayReach(u)) continue;
      const facts: ReaderFacts = {
        userId: u.id,
        staffClanIds: staff.filter((s) => s.userId === u.id).map((s) => s.clanId),
        tier: tiers.get(u.id)?.tier.id ?? null,
      };
      if (!noticeIsFor(audience, facts)) continue;
      const ok = await sendDm(token, u.discordId, { content, allowed_mentions: { parse: [] }, components: [stopRow()] }).catch(() => false);
      if (ok) sent++;
      await new Promise((r) => setTimeout(r, opts.pauseMs ?? 300));
    }
    await db.update(platformNotices).set({ dmSentAt: new Date(), dmSentCount: sent }).where(eq(platformNotices.id, noticeId));
    return sent;
  } catch (err) {
    log.warn('notices.dm-failed', { noticeId }, err);
    return 0;
  }
}
