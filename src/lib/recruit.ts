// Recruiting, the database half (lib/recruitRules is the pure half): each clan's account-type mix,
// a player's characters as the checks read them, and asking to join (clan_recruit_requests).
//
// Who sees what: the mix is counts only, for listed clans. A request is seen by the person who asked
// and by that clan's staff who can manage members, nobody else. No Discord ids or emails leave here.

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clanRecruitRequests, clanStaff, hosts, userNotices, users, clans } from '@/db/schema';
import { accountTypeLabel } from '@/lib/accountType';
import { tellApplicant } from '@/lib/applicantNotice';
import { directoryClans } from '@/lib/apexDirectory';
import { mayJoinWith, tierOf } from '@/lib/characterState';
import { RECRUIT_ASK_NOTICE_KIND, RECRUIT_ASK_PATH } from '@/lib/clanListingStart';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { loadSheet, startTrial } from '@/lib/clanTrialsDb';
import { discordRest, getBotCredentials } from '@/lib/discord-roles';
import { notErasedStandIn } from '@/lib/erasedCharacters';
import { clanPageUrl } from '@/lib/eventLinks';
import { JOINING_RULES_KEY, parseJoiningRules } from '@/lib/joiningRules';
import { log } from '@/lib/logger';
import { getAccountProfile } from '@/lib/memberProfile';
import { getDiscordInviteUrl } from '@/lib/pluginConfig';
import {
  checkFit,
  cleanQuestions,
  cleanRequirements,
  cleanWelcomeTypes,
  mixFromRawCounts,
  MAX_ANSWER_LEN,
  welcomeTypeOf,
  TYPE_SINGULAR,
  type AccountMix,
  type ClanRequirements,
  type Fit,
  type FitCharacter,
  type WelcomeType,
} from '@/lib/recruitRules';
import { getSetting } from '@/lib/settings';
import { clanSeat } from '@/lib/seatScope';

const nowIso = () => new Date().toISOString();

// ── The mix ────────────────────────────────────────────────────────────────────────────────────

/**
 * Each clan's account-type mix from its MEMBER seats (not guests, not event players), in one grouped
 * query. Erased stand-ins are left out entirely. Callers pass listed clans only.
 */
export async function clanMixes(clanIds: number[]): Promise<Map<number, AccountMix>> {
  const out = new Map<number, AccountMix>();
  if (clanIds.length === 0) return out;
  // clan-scope: global -- the directory's clans, each counted on its own seats.
  const rows = await db
    .select({ clanId: clanMemberships.clanId, accountType: accounts.accountType, n: sql<number>`count(*)::int` })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        inArray(clanMemberships.clanId, clanIds),
        isNull(clanMemberships.leftAt),
        eq(clanMemberships.kind, 'member'),
        notErasedStandIn,
      ),
    )
    .groupBy(clanMemberships.clanId, accounts.accountType);
  const by = new Map<number, { accountType: string | null; n: number }[]>();
  for (const r of rows) {
    const list = by.get(r.clanId) ?? [];
    list.push({ accountType: r.accountType, n: Number(r.n) });
    by.set(r.clanId, list);
  }
  for (const [id, list] of by) out.set(id, mixFromRawCounts(list));
  return out;
}

// ── Recruiting settings of one clan ────────────────────────────────────────────────────────────

export interface RecruitSettings {
  recruiting: boolean;
  welcomeTypes: WelcomeType[];
  requirements: ClanRequirements;
  questions: string[];
}

export function recruitSettingsOf(row: { recruiting: boolean; welcomeTypes: unknown; requirements: unknown; joinQuestions: unknown }): RecruitSettings {
  return {
    recruiting: row.recruiting,
    welcomeTypes: cleanWelcomeTypes(row.welcomeTypes),
    requirements: cleanRequirements(row.requirements),
    questions: cleanQuestions(row.joinQuestions),
  };
}

// ── A player's characters, as the checks read them ─────────────────────────────────────────────

export interface CheckedCharacter {
  id: number;
  rsn: string;
  /** "Ironman", "Main", or null while the plugin has not said. */
  typeLabel: string | null;
  accountType: string | null;
  isMain: boolean;
  fit: FitCharacter;
}

/** What the checks need from one character's last stats. */
export async function fitCharacterOf(accountId: number): Promise<FitCharacter | null> {
  const p = await getAccountProfile(accountId).catch(() => null);
  if (!p) return null;
  return {
    accountType: p.accountType,
    totalLevel: p.totalLevel,
    ehp: p.efficiency?.ehp ?? null,
    skills: Object.fromEntries(p.skills.map((s) => [s.key, s.level])),
    kc: Object.fromEntries(p.bosses.map((b) => [b.key, b.kc])),
    hasStats: p.statsAt != null || p.totalLevel > 0,
  };
}

export function typeLabelOf(accountType: string | null | undefined): string | null {
  const t = welcomeTypeOf(accountType);
  return t ? TYPE_SINGULAR[t] : null;
}

/** The person's characters they could ask with (proven ones), main first. */
export async function myCheckedCharacters(playerId: number): Promise<CheckedCharacter[]> {
  const mine = await db
    .select({
      id: accounts.id,
      rsn: accounts.rsn,
      isPrimary: accounts.isPrimary,
      accountType: accounts.accountType,
      verifiedAt: accounts.verifiedAt,
      provisional: accounts.provisional,
      verificationMethod: accounts.verificationMethod,
    })
    .from(accounts)
    .where(and(eq(accounts.playerId, playerId), notErasedStandIn));
  const usable = mine.filter((a) => mayJoinWith(a)).sort((a, b) => b.isPrimary - a.isPrimary || a.rsn.localeCompare(b.rsn));
  const out: CheckedCharacter[] = [];
  for (const a of usable.slice(0, 8)) {
    const fit = (await fitCharacterOf(a.id)) ?? { accountType: a.accountType, totalLevel: 0, ehp: null, skills: {}, kc: {}, hasStats: false };
    out.push({ id: a.id, rsn: a.rsn, typeLabel: typeLabelOf(a.accountType), accountType: a.accountType, isMain: a.isPrimary === 1, fit });
  }
  if (out.length && !out.some((c) => c.isMain)) out[0].isMain = true;
  return out;
}

// ── Requests ───────────────────────────────────────────────────────────────────────────────────

export type RecruitStatus = 'open' | 'accepted' | 'declined' | 'withdrawn';

export interface MyRecruitRequest {
  id: number;
  clanId: number;
  status: RecruitStatus;
  staffReply: string | null;
  at: string;
}

/**
 * The person's latest request per clan: an open one, or one decided in the last 30 days (so "Accepted"
 * or "Declined" shows for a while, then the clan offers Ask to join again).
 */
export async function myRecruitRequests(playerId: number): Promise<Map<number, MyRecruitRequest>> {
  const rows = await db
    .select({
      id: clanRecruitRequests.id,
      clanId: clanRecruitRequests.clanId,
      status: clanRecruitRequests.status,
      staffReply: clanRecruitRequests.staffReply,
      updatedAt: clanRecruitRequests.updatedAt,
    })
    .from(clanRecruitRequests)
    .where(eq(clanRecruitRequests.playerId, playerId))
    .orderBy(desc(clanRecruitRequests.updatedAt));
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const out = new Map<number, MyRecruitRequest>();
  for (const r of rows) {
    if (out.has(r.clanId)) continue;
    if (r.status === 'withdrawn') continue;
    if (r.status !== 'open' && r.updatedAt < cutoff) continue;
    out.set(r.clanId, { id: r.id, clanId: r.clanId, status: r.status as RecruitStatus, staffReply: r.staffReply, at: r.updatedAt });
  }
  return out;
}

export type AskResult = { ok: true; id: number } | { ok: false; error: string; status: number };

/** File a request. The caller has checked the clan is recruiting, listed, and the person not barred. */
export async function askToJoin(input: {
  clan: { id: number; name: string; slug: string; kind: string | null };
  playerId: number;
  userId: number;
  accountId: number;
  questions: string[];
  answers: unknown;
}): Promise<AskResult> {
  const raw = Array.isArray(input.answers) ? input.answers : [];
  const answers = input.questions.map((q, i) => ({
    q,
    a: typeof raw[i] === 'string' ? (raw[i] as string).trim().slice(0, MAX_ANSWER_LEN) : '',
  }));
  if (answers.some((x) => !x.a)) return { ok: false, error: 'Answer every question first.', status: 400 };

  // Already a member here with any character that is really theirs: nothing to ask. A name they only
  // typed in does not count, or typing a member's name would lock them out.
  const seated = await db
    .select({ verifiedAt: accounts.verifiedAt, provisional: accounts.provisional, verificationMethod: accounts.verificationMethod })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, input.clan.id), eq(accounts.playerId, input.playerId), isNull(clanMemberships.leftAt), eq(clanMemberships.kind, 'member'), clanSeat()));
  if (seated.some((a) => tierOf(a) !== 'manual')) return { ok: false, error: 'You are already in this clan.', status: 409 };

  const at = nowIso();
  const [made] = await db
    .insert(clanRecruitRequests)
    .values({ clanId: input.clan.id, playerId: input.playerId, userId: input.userId, accountId: input.accountId, answers, createdAt: at, updatedAt: at })
    .onConflictDoNothing()
    .returning({ id: clanRecruitRequests.id });
  if (!made) return { ok: false, error: 'You already asked this clan. Their staff will answer.', status: 409 };

  void pingStaff(input.clan.id, input.accountId).catch((e) => log.warn('recruit: staff ping failed', { err: String(e) }));
  return { ok: true, id: made.id };
}

export async function withdrawRequest(clanId: number, playerId: number): Promise<boolean> {
  const done = await db
    .update(clanRecruitRequests)
    .set({ status: 'withdrawn', updatedAt: nowIso() })
    .where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.playerId, playerId), eq(clanRecruitRequests.status, 'open')))
    .returning({ id: clanRecruitRequests.id });
  return done.length > 0;
}

/** Swappable so a test can see what would be DMed, without Discord. */
export const recruitDeps = {
  dm: async (userId: number, msg: { title: string; description: string }, path: string, clanId: number): Promise<boolean> => {
    const { discordDm } = await import('@/lib/ownershipClaims');
    return discordDm(userId, msg, path, clanId);
  },
};

/**
 * Say a new request where staff will see it: the staff channel the clan already set for rank reviews
 * or polls, else a notice (and a DM when the bot can reach them) to its owner and admins. A clan that
 * only came to be listed has no channel and no bot, and a request nobody hears about is a recruit lost.
 */
export async function pingStaff(clanId: number, accountId: number): Promise<void> {
  const [c] = await db.select({ slug: hosts.slug, name: hosts.name, kind: hosts.kind }).from(hosts).where(eq(hosts.id, clanId)).limit(1);
  const [a] = await db.select({ rsn: accounts.rsn, accountType: accounts.accountType }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
  if (!a || !c) return;
  const type = typeLabelOf(a.accountType);
  const link = clanPageUrl(c, '/admin/people/joining#recruits');
  const text = `${a.rsn}${type ? ` (${type})` : ''} asked to join on Anvil.`;

  const channel = (await getSetting(clanId, 'rank_staff_channel')) ?? (await getSetting(clanId, 'polls_staff_channel'));
  const creds = channel ? await getBotCredentials(clanId) : null;
  if (!channel || !creds) return tellOwnersOfRequest(clanId, c, a.rsn, type);
  const res = await discordRest(creds.botToken, `/channels/${channel}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content: link ? `${text}\n${link}` : text, allowed_mentions: { parse: [] } }),
  }).catch(() => null);
  if (!res?.ok) await tellOwnersOfRequest(clanId, c, a.rsn, type);
}

async function tellOwnersOfRequest(clanId: number, clan: { slug: string; name: string; kind: string | null }, rsn: string, type: string | null): Promise<void> {
  const staff = await db
    .select({ userId: clanStaff.userId })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, ['owner', 'admin'])));
  if (!staff.length) return;
  const body = 'See how they fit and answer them in Members, Joining.';
  const path = `${clanBasePath(clan)}${RECRUIT_ASK_PATH}`;
  const at = nowIso();
  // ONE UNREAD NOTICE PER CLAN, and a DM only with a new one. Asking, withdrawing and asking again
  // would otherwise message the owner every time, and fill the bell's short list until a notice about
  // their own account fell off it.
  const waiting = await openRecruitCount(clanId);
  const unread = await db
    .update(userNotices)
    .set({ title: waiting === 1 ? '1 player is waiting to join ' + clan.name : `${waiting} players are waiting to join ${clan.name}`, createdAt: at })
    .where(and(inArray(userNotices.userId, staff.map((s) => s.userId)), eq(userNotices.kind, RECRUIT_ASK_NOTICE_KIND), eq(userNotices.refId, clanId), isNull(userNotices.readAt)))
    .returning({ userId: userNotices.userId });
  const told = new Set(unread.map((r) => r.userId));
  const fresh = staff.filter((s) => !told.has(s.userId));
  if (!fresh.length) return;
  const title = `${rsn}${type ? ` (${type})` : ''} asked to join ${clan.name}`;
  await db.insert(userNotices).values(fresh.map((s) => ({ userId: s.userId, kind: RECRUIT_ASK_NOTICE_KIND, refId: clanId, title, body, createdAt: at })));
  for (const s of fresh) void recruitDeps.dm(s.userId, { title, description: body }, path, clanId).catch(() => false);
}

export async function openRecruitCount(clanId: number): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(clanRecruitRequests)
    .where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.status, 'open')));
  return Number(r?.n ?? 0);
}

/** One request as staff see it: the character, its checks, the answers. */
export interface StaffRecruitRow {
  id: number;
  accountId: number | null;
  rsn: string;
  typeLabel: string | null;
  /** Nothing has proved the character is theirs yet: they asked staff to vouch for it. */
  unproven: boolean;
  /** "asked 2h ago, no clan now". */
  askedAt: string;
  clansNow: number;
  checks: Fit['lines'];
  meets: boolean;
  answers: { q: string; a: string }[];
  staffReply: string | null;
  /** The character's public profile on Anvil. */
  profilePath: string | null;
}

export async function openRecruitRequests(clanId: number): Promise<StaffRecruitRow[]> {
  const [clan] = await db
    .select({ recruiting: clans.recruiting, welcomeTypes: clans.welcomeTypes, requirements: clans.requirements, joinQuestions: clans.joinQuestions })
    .from(clans)
    .where(eq(clans.id, clanId))
    .limit(1);
  if (!clan) return [];
  const settings = recruitSettingsOf(clan);
  const rows = await db
    .select({
      id: clanRecruitRequests.id,
      playerId: clanRecruitRequests.playerId,
      accountId: clanRecruitRequests.accountId,
      answers: clanRecruitRequests.answers,
      staffReply: clanRecruitRequests.staffReply,
      createdAt: clanRecruitRequests.createdAt,
      rsn: accounts.rsn,
      accountType: accounts.accountType,
      verifiedAt: accounts.verifiedAt,
      provisional: accounts.provisional,
      verificationMethod: accounts.verificationMethod,
    })
    .from(clanRecruitRequests)
    .leftJoin(accounts, eq(accounts.id, clanRecruitRequests.accountId))
    .where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.status, 'open')))
    .orderBy(clanRecruitRequests.createdAt)
    .limit(100);
  if (!rows.length) return [];

  // How many clans each person is a member of now (any clan, this one excluded: they are not in it).
  const people = [...new Set(rows.map((r) => r.playerId))];
  const inClans = await db
    .select({ playerId: accounts.playerId, n: sql<number>`count(distinct ${clanMemberships.clanId})::int` })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(inArray(accounts.playerId, people), isNull(clanMemberships.leftAt), eq(clanMemberships.kind, 'member')))
    .groupBy(accounts.playerId);
  const clansBy = new Map(inClans.map((r) => [r.playerId, Number(r.n)]));

  const out: StaffRecruitRow[] = [];
  for (const r of rows) {
    const fitChar = r.accountId ? await fitCharacterOf(r.accountId) : null;
    const fit = fitChar ? checkFit(fitChar, settings.welcomeTypes, settings.requirements) : { lines: [], meets: false };
    const answers = Array.isArray(r.answers)
      ? (r.answers as unknown[]).flatMap((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return typeof o.q === 'string' && typeof o.a === 'string' ? [{ q: o.q, a: o.a }] : [];
        })
      : [];
    out.push({
      id: r.id,
      accountId: r.accountId,
      rsn: r.rsn ?? 'A character no longer on Anvil',
      typeLabel: typeLabelOf(r.accountType) ?? (r.accountType ? accountTypeLabel(r.accountType) : null),
      unproven: r.accountId != null && tierOf(r) === 'manual',
      askedAt: r.createdAt,
      clansNow: clansBy.get(r.playerId) ?? 0,
      checks: fit.lines,
      meets: fit.meets,
      answers,
      staffReply: r.staffReply,
      profilePath: r.rsn ? `/p/${encodeURIComponent(r.rsn)}` : null,
    });
  }
  return out;
}

export type StaffAction = 'accept' | 'decline' | 'reply';

/**
 * Staff answer a request. Accept: sends the clan's Discord invite (if one is set) and opens the trial
 * (if the clan runs trials on Anvil). Reply: words the applicant reads on Anvil, the request stays
 * open. Decline: closed, with optional words. Each tells the applicant by notice, and by DM through
 * the clan's bot when it can reach them.
 */
export async function answerRequest(input: {
  clan: { id: number; name: string; slug: string; kind: string | null };
  id: number;
  action: StaffAction;
  text: string | null;
  staffUserId: number;
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const words = input.text?.trim().slice(0, 1000) || null;
  if (input.action === 'reply' && !words) return { ok: false, error: 'Write a reply first.', status: 400 };
  // Nobody gets in on a name they only typed: the checks staff read would be somebody else's.
  if (input.action === 'accept') {
    const [who] = await db
      .select({ verifiedAt: accounts.verifiedAt, provisional: accounts.provisional, verificationMethod: accounts.verificationMethod })
      .from(clanRecruitRequests)
      .innerJoin(accounts, eq(accounts.id, clanRecruitRequests.accountId))
      .where(and(eq(clanRecruitRequests.id, input.id), eq(clanRecruitRequests.clanId, input.clan.id)))
      .limit(1);
    if (!who || tierOf(who) === 'manual') return { ok: false, error: 'They have to link this character first. Ask them to.', status: 409 };
  }
  const at = nowIso();
  const patch =
    input.action === 'reply'
      ? { staffReply: words, repliedAt: at, updatedAt: at }
      : {
          status: input.action === 'accept' ? 'accepted' : 'declined',
          decidedAt: at,
          decidedByUserId: input.staffUserId,
          updatedAt: at,
          ...(words ? { staffReply: words, repliedAt: at } : {}),
        };
  const [row] = await db
    .update(clanRecruitRequests)
    .set(patch)
    .where(and(eq(clanRecruitRequests.id, input.id), eq(clanRecruitRequests.clanId, input.clan.id), eq(clanRecruitRequests.status, 'open')))
    .returning({ userId: clanRecruitRequests.userId, accountId: clanRecruitRequests.accountId });
  if (!row) return { ok: false, error: 'That request was already answered.', status: 409 };

  const lines: string[] = [];
  if (words) lines.push(words);
  let title: string;
  if (input.action === 'accept') {
    title = `${input.clan.name} said yes to your request`;
    const [invite, sheet, rules] = await Promise.all([
      getDiscordInviteUrl(input.clan.id).catch(() => null),
      loadSheet(input.clan.id).catch(() => null),
      getSetting(input.clan.id, JOINING_RULES_KEY).then(parseJoiningRules),
    ]);
    const trial = !!sheet?.on && !!row.accountId && !!row.userId;
    if (invite && (!trial || rules.invite === 'accept')) lines.push(`Join their Discord: ${invite}`);
    if (trial) {
      await startTrial(input.clan.id, row.accountId!, row.userId!).catch(() => null);
      lines.push('Your trial is open.');
    } else lines.push('Next, staff invite you in game. You count as a member once you are in the clan there.');
  } else if (input.action === 'decline') {
    title = `${input.clan.name} said no to your request`;
    if (!words) lines.push('You can ask again later.');
  } else {
    title = `${input.clan.name} replied to your request`;
  }
  await tellApplicant(input.clan, row.userId, title, lines.join('\n\n'));
  return { ok: true };
}

/** The person's main character with its checks, or null (one stats read, not one per character). */
export async function mainCheckedCharacter(playerId: number): Promise<FitCharacter | null> {
  const [a] = await db
    .select({ id: accounts.id, accountType: accounts.accountType, verifiedAt: accounts.verifiedAt, provisional: accounts.provisional, verificationMethod: accounts.verificationMethod })
    .from(accounts)
    .where(and(eq(accounts.playerId, playerId), notErasedStandIn))
    .orderBy(desc(accounts.isPrimary), accounts.id)
    .limit(1);
  if (!a || !mayJoinWith(a)) return null;
  return (await fitCharacterOf(a.id)) ?? { accountType: a.accountType, totalLevel: 0, ehp: null, skills: {}, kc: {}, hasStats: false };
}

/** A member of no in-game clan (guest and event seats don't count). */
export async function isClanless(playerId: number): Promise<boolean> {
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .innerJoin(hosts, eq(hosts.id, clanMemberships.clanId))
    .where(and(eq(accounts.playerId, playerId), isNull(clanMemberships.leftAt), eq(clanMemberships.kind, 'member'), sql`${hosts.kind} <> 'creator'`))
    .limit(1);
  return !seat;
}

export interface RecruitDirectoryClan {
  id: number;
  slug: string;
  name: string;
  tagline: string | null;
  members: number;
  activeThisWeek: number;
  settings: RecruitSettings;
  mix: AccountMix | null;
}

let dirCache: { at: number; value: Promise<RecruitDirectoryClan[]> } | null = null;

/**
 * Listed in-game clans with their recruiting settings and mix, shared for a minute: the plugin's Look
 * up asks for this every time someone opens Clans, and the directory read is several queries.
 */
export function recruitDirectory(): Promise<RecruitDirectoryClan[]> {
  if (dirCache && Date.now() - dirCache.at < 60_000) return dirCache.value;
  const value = (async () => {
    const rows = (await directoryClans()).filter((r) => r.kind === 'clan' && r.id != null);
    const ids = rows.map((r) => r.id as number);
    if (!ids.length) return [];
    const [mixes, settingRows] = await Promise.all([
      clanMixes(ids),
      // clan-scope: global -- the listed clans' own recruiting settings.
      db
        .select({ id: clans.id, recruiting: clans.recruiting, welcomeTypes: clans.welcomeTypes, requirements: clans.requirements, joinQuestions: clans.joinQuestions })
        .from(clans)
        .where(inArray(clans.id, ids)),
    ]);
    const settingsBy = new Map(settingRows.map((r) => [r.id, recruitSettingsOf(r)]));
    return rows.map((r) => ({
      id: r.id as number,
      slug: r.slug,
      name: r.name,
      tagline: r.tagline ?? null,
      members: r.members,
      activeThisWeek: r.activeThisWeek,
      settings: settingsBy.get(r.id as number) ?? { recruiting: false, welcomeTypes: [], requirements: {}, questions: [] },
      mix: mixes.get(r.id as number) ?? null,
    }));
  })().catch(() => [] as RecruitDirectoryClan[]);
  dirCache = { at: Date.now(), value };
  return value;
}
