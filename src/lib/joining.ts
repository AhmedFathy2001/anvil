// Getting into a clan, the database half (rules: lib/joiningRules): who is on the way in, what staff do
// about it, and the one page the person themselves follows it on.
//
// An ask lives in clan_recruit_requests and a trial in clan_trials; clan_joining adds what neither can
// say (who has them, invited, online now). Nobody is ever seated from here: the in-game member list is
// what makes a member, and seeing them on it is what takes them off "Get them in".

import { and, desc, eq, gte, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanBans, clanJoining, clanMemberships, clanRecruitRequests, clanTrials, hosts, settings, users } from '@/db/schema';
import { applicantDeps, tellApplicant } from '@/lib/applicantNotice';
import { mayJoinWith, tierOf } from '@/lib/characterState';
import { decideTrial } from '@/lib/clanTrialsDb';
import { clanPageUrl } from '@/lib/eventLinks';
import {
  DAY_MS,
  GET_IN_DAYS,
  JOINING_RULES_KEY,
  needsGettingIn,
  parseJoiningRules,
  retryState,
  type JoiningRules,
} from '@/lib/joiningRules';
import { rowActivity } from '@/lib/rosterActivity';
import { clanSeat } from '@/lib/seatScope';
import { getSetting, setSetting } from '@/lib/settings';

type ClanRef = { id: number; name: string; slug: string };

export async function joiningRules(clanId: number): Promise<JoiningRules> {
  return parseJoiningRules(await getSetting(clanId, JOINING_RULES_KEY));
}

export async function saveJoiningRules(clanId: number, rules: JoiningRules): Promise<void> {
  await setSetting(clanId, JOINING_RULES_KEY, JSON.stringify(rules));
}

// ── What is on record for a character ──────────────────────────────────────────────────────────

export interface JoiningNote {
  takenBy: string | null;
  takenByUserId: number | null;
  remindedAt: string | null;
  invitedAt: string | null;
  invitedBy: string | null;
  onlineAt: string | null;
  retryOk: boolean;
}

export async function joiningNotes(clanId: number, accountIds: number[]): Promise<Map<number, JoiningNote>> {
  if (!accountIds.length) return new Map();
  const rows = await db.select().from(clanJoining).where(and(eq(clanJoining.clanId, clanId), inArray(clanJoining.accountId, accountIds)));
  const ids = [...new Set(rows.flatMap((r) => [r.takenByUserId, r.invitedByUserId]).filter((x): x is number => x != null))];
  const names = new Map(ids.length ? (await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name]) : []);
  const name = (id: number | null) => (id == null ? null : (names.get(id) ?? 'Someone on staff'));
  return new Map(
    rows.map((r) => [
      r.accountId,
      {
        takenBy: name(r.takenByUserId),
        takenByUserId: r.takenByUserId,
        remindedAt: r.remindedAt?.toISOString() ?? null,
        invitedAt: r.invitedAt?.toISOString() ?? null,
        invitedBy: name(r.invitedByUserId),
        onlineAt: r.onlineAt?.toISOString() ?? null,
        retryOk: r.retryOk,
      },
    ]),
  );
}

async function note(clanId: number, accountId: number, set: Partial<typeof clanJoining.$inferInsert>): Promise<void> {
  await db
    .insert(clanJoining)
    .values({ clanId, accountId, ...set })
    .onConflictDoUpdate({ target: [clanJoining.clanId, clanJoining.accountId], set });
}

/** Really theirs: linked, not a name they typed in. Anyone can type a member's name. */
const proven = (a: typeof accounts.$inferSelect) => mayJoinWith(a) && tierOf(a) !== 'manual';

/** Characters with a member seat here, or whose owner has one on another character that is really theirs. */
async function alreadyMembers(clanId: number, accountIds: number[]): Promise<Set<number>> {
  if (!accountIds.length) return new Set();
  const owners = await db.select({ id: accounts.id, playerId: accounts.playerId }).from(accounts).where(inArray(accounts.id, accountIds));
  const people = owners.map((o) => o.playerId).filter((p): p is number => p != null);
  const seated = await db
    .select({ account: accounts })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(clanMemberships.clanId, clanId),
        isNull(clanMemberships.leftAt),
        eq(clanMemberships.kind, 'member'),
        clanSeat(),
        or(inArray(accounts.id, accountIds), people.length ? inArray(accounts.playerId, people) : undefined),
      ),
    );
  const ids = new Set(seated.map((s) => s.account.id));
  const persons = new Set(seated.filter((s) => proven(s.account)).map((s) => s.account.playerId).filter((p) => p != null));
  return new Set(owners.filter((o) => ids.has(o.id) || (o.playerId != null && persons.has(o.playerId))).map((o) => o.id));
}

// ── Get them in ────────────────────────────────────────────────────────────────────────────────

export interface GettingIn {
  accountId: number;
  rsn: string;
  since: string;
  /** Passed a trial; otherwise staff said yes and there was none. */
  passed: boolean;
  /** Staff's words with the pass, if any. */
  words: string | null;
  trialTitle: string | null;
  lastPlayedAt: number | null;
  answers: { q: string; a: string }[];
}

/** Said yes to or passed, and not on the in-game member list yet. Longest waiting first. */
export async function gettingIn(clanId: number, onlyAccounts?: number[], now = Date.now()): Promise<GettingIn[]> {
  const since = new Date(now - GET_IN_DAYS * DAY_MS);
  if (onlyAccounts && !onlyAccounts.length) return [];
  const [yes, passes] = await Promise.all([
    db
      .select({ accountId: clanRecruitRequests.accountId, at: clanRecruitRequests.decidedAt, answers: clanRecruitRequests.answers })
      .from(clanRecruitRequests)
      .where(
        and(
          eq(clanRecruitRequests.clanId, clanId),
          eq(clanRecruitRequests.status, 'accepted'),
          gte(clanRecruitRequests.decidedAt, since.toISOString()),
          onlyAccounts ? inArray(clanRecruitRequests.accountId, onlyAccounts) : undefined,
        ),
      )
      .orderBy(desc(clanRecruitRequests.decidedAt)),
    db
      .selectDistinct({ accountId: clanTrials.accountId })
      .from(clanTrials)
      .where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.status, 'passed'), gte(clanTrials.decidedAt, since), onlyAccounts ? inArray(clanTrials.accountId, onlyAccounts) : undefined)),
  ]);
  const ids = [...new Set([...yes.map((y) => y.accountId).filter((x): x is number => x != null), ...passes.map((p) => p.accountId)])];
  if (!ids.length) return [];
  const [trials, notes, members, people] = await Promise.all([
    db
      .select({ accountId: clanTrials.accountId, status: clanTrials.status, createdAt: clanTrials.createdAt, decidedAt: clanTrials.decidedAt, words: clanTrials.decidedNote, title: sql<string | null>`${clanTrials.sheet}->>'title'` })
      .from(clanTrials)
      .where(and(eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, ids)))
      .orderBy(desc(clanTrials.createdAt)),
    db.select({ accountId: clanJoining.accountId, closedAt: clanJoining.closedAt }).from(clanJoining).where(and(eq(clanJoining.clanId, clanId), inArray(clanJoining.accountId, ids))),
    alreadyMembers(clanId, ids),
    db
      .select({ id: accounts.id, rsn: accounts.rsn, liveStatsAt: accounts.liveStatsAt, statsChangedAt: accounts.statsChangedAt, unseenPlayAt: accounts.unseenPlayAt })
      .from(accounts)
      // Banned since the yes: nobody to invite, and nobody staff should hear is online.
      .where(and(inArray(accounts.id, ids), notExists(db.select({ one: sql`1` }).from(clanBans).where(and(eq(clanBans.clanId, clanId), eq(clanBans.playerId, accounts.playerId), isNull(clanBans.liftedAt)))))),
  ]);
  const closed = new Map(notes.map((n) => [n.accountId, n.closedAt?.getTime() ?? null]));
  const out: GettingIn[] = [];
  for (const p of people) {
    if (members.has(p.id)) continue;
    const mine = trials.filter((t) => t.accountId === p.id);
    const ask = yes.find((y) => y.accountId === p.id);
    const got = needsGettingIn(
      {
        trials: mine.map((t) => ({ status: t.status, at: (t.decidedAt ?? t.createdAt).getTime() })),
        acceptedAt: ask?.at ? Date.parse(ask.at) : null,
        closedAt: closed.get(p.id) ?? null,
      },
      now,
    );
    if (!got) continue;
    out.push({
      accountId: p.id,
      rsn: p.rsn,
      since: new Date(got.since).toISOString(),
      passed: got.passed,
      words: got.passed ? mine[0].words : null,
      trialTitle: got.passed ? mine[0].title : null,
      lastPlayedAt: rowActivity(p).lastPlayed.at,
      answers: Array.isArray(ask?.answers) ? (ask.answers as { q: string; a: string }[]).filter((x) => typeof x?.q === 'string' && typeof x?.a === 'string') : [],
    });
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

/** How many of them staff still have to invite: once invited, it is on the other side. */
export async function toInviteCount(clanId: number): Promise<number> {
  const rows = await gettingIn(clanId);
  const notes = await joiningNotes(clanId, rows.map((r) => r.accountId));
  return rows.filter((r) => !isInvited(notes.get(r.accountId), r.since)).length;
}

/** Marked as invited since this yes (an invite from an earlier attempt doesn't count). */
export function isInvited(n: Pick<JoiningNote, 'invitedAt'> | undefined, since: string): boolean {
  return n?.invitedAt != null && n.invitedAt >= since;
}

// ── What staff do ──────────────────────────────────────────────────────────────────────────────

export type JoiningAction = 'take' | 'handback' | 'invited' | 'remind' | 'skip' | 'stop' | 'reply' | 'retry';
export const JOINING_ACTIONS: JoiningAction[] = ['take', 'handback', 'invited', 'remind', 'skip', 'stop', 'reply', 'retry'];

type Done = { ok: true } | { ok: false; error: string; status: number };
const no = (error: string, status = 409): Done => ({ ok: false, error, status });

/** The login to tell about this character's way in: whoever asked or started the trial. */
async function applicantUserId(clanId: number, accountId: number): Promise<number | null> {
  const [t] = await db.select({ userId: clanTrials.userId }).from(clanTrials).where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.accountId, accountId))).orderBy(desc(clanTrials.id)).limit(1);
  if (t?.userId != null) return t.userId;
  const [r] = await db.select({ userId: clanRecruitRequests.userId }).from(clanRecruitRequests).where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.accountId, accountId))).orderBy(desc(clanRecruitRequests.id)).limit(1);
  return r?.userId ?? null;
}

/** Has this character anything to do with this clan's way in? Guards every action on an id from outside. */
async function known(clanId: number, accountId: number): Promise<boolean> {
  const [t] = await db.select({ id: clanTrials.id }).from(clanTrials).where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.accountId, accountId))).limit(1);
  if (t) return true;
  const [r] = await db.select({ id: clanRecruitRequests.id }).from(clanRecruitRequests).where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.accountId, accountId))).limit(1);
  return !!r;
}

/** An ask that was accepted stops counting, so they can ask again whenever they like. */
async function closeAsk(clanId: number, accountId: number): Promise<void> {
  await db
    .update(clanRecruitRequests)
    .set({ status: 'withdrawn', updatedAt: new Date().toISOString() })
    .where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.accountId, accountId), eq(clanRecruitRequests.status, 'accepted')));
}

export async function joiningAction(input: { clan: ClanRef; accountId: number; action: JoiningAction; text: string | null; userId: number }): Promise<Done> {
  const { clan, accountId, action, userId } = input;
  const words = input.text?.trim().slice(0, 1000) || null;
  if (!(await known(clan.id, accountId))) return no('They are not on this list any more.', 404);
  const [live] = await db
    .select({ id: clanTrials.id, status: clanTrials.status })
    .from(clanTrials)
    .where(and(eq(clanTrials.clanId, clan.id), eq(clanTrials.accountId, accountId), inArray(clanTrials.status, ['draft', 'submitted'])))
    .limit(1);
  switch (action) {
    case 'take':
      await note(clan.id, accountId, { takenByUserId: userId });
      return { ok: true };
    case 'handback':
      await note(clan.id, accountId, { takenByUserId: null });
      return { ok: true };
    case 'invited':
      if (!(await gettingIn(clan.id, [accountId])).length) return no('They are not waiting for an invite.');
      await note(clan.id, accountId, { invitedAt: new Date(), invitedByUserId: userId });
      return { ok: true };
    case 'remind': {
      if (live?.status !== 'draft') return no('There is nothing to remind them about.');
      // One a day, whoever presses it. Claimed in the update itself, so two staff can't both send one.
      const day = new Date(Date.now() - DAY_MS);
      await db.insert(clanJoining).values({ clanId: clan.id, accountId }).onConflictDoNothing();
      const claimed = await db
        .update(clanJoining)
        .set({ remindedAt: new Date() })
        .where(and(eq(clanJoining.clanId, clan.id), eq(clanJoining.accountId, accountId), or(isNull(clanJoining.remindedAt), lt(clanJoining.remindedAt, day))))
        .returning({ id: clanJoining.accountId });
      if (!claimed.length) return no('They were reminded in the last day.');
      await tellApplicant(clan, await applicantUserId(clan.id, accountId), `${clan.name} is waiting for your trial`, 'It is open whenever you are ready. Pick how you want to do it and send it in.');
      return { ok: true };
    }
    case 'skip':
      if (!live) return no('That trial is already decided.');
      return (await decideTrial(clan, live.id, userId, 'passed', words, true)) ? { ok: true } : no('That trial is already decided.');
    case 'stop':
      if (live) {
        if (!(await decideTrial(clan, live.id, userId, 'failed', words, true))) return no('That trial is already decided.');
      } else {
        if (!(await gettingIn(clan.id, [accountId])).length) return no('They are not on this list any more.');
        await tellApplicant(clan, await applicantUserId(clan.id, accountId), `${clan.name} stopped your way in`, words ?? 'You can ask again later.');
      }
      await note(clan.id, accountId, { closedAt: new Date(), takenByUserId: null });
      await closeAsk(clan.id, accountId);
      return { ok: true };
    case 'reply':
      if (!words) return no('Write a reply first.', 400);
      await tellApplicant(clan, await applicantUserId(clan.id, accountId), `${clan.name} wrote to you`, words);
      return { ok: true };
    case 'retry':
      await note(clan.id, accountId, { retryOk: true });
      await tellApplicant(clan, await applicantUserId(clan.id, accountId), `You can try the ${clan.name} trial again`, 'Staff opened it for you.');
      return { ok: true };
  }
}

// ── The applicant ──────────────────────────────────────────────────────────────────────────────

/** May this character start a trial again? Only a "not this time" ever holds anyone back. */
export async function mayRetry(clanId: number, accountId: number, now = Date.now()): Promise<ReturnType<typeof retryState>> {
  const [last] = await db
    .select({ status: clanTrials.status, decidedAt: clanTrials.decidedAt })
    .from(clanTrials)
    .where(and(eq(clanTrials.clanId, clanId), eq(clanTrials.accountId, accountId)))
    .orderBy(desc(clanTrials.createdAt))
    .limit(1);
  if (last?.status !== 'failed' || !last.decidedAt) return { ok: true };
  const [n] = await db.select({ retryOk: clanJoining.retryOk }).from(clanJoining).where(and(eq(clanJoining.clanId, clanId), eq(clanJoining.accountId, accountId))).limit(1);
  return retryState(await joiningRules(clanId), last.decidedAt.getTime(), n?.retryOk ?? false, now);
}

/** They are on and ready to be invited. Staff hear it at most once an hour. */
export async function sayOnline(clan: ClanRef & { kind: string | null }, accountIds: number[]): Promise<boolean> {
  const [who] = await gettingIn(clan.id, accountIds);
  if (!who) return false;
  await db.insert(clanJoining).values({ clanId: clan.id, accountId: who.accountId }).onConflictDoNothing();
  const fresh = await db
    .update(clanJoining)
    .set({ onlineAt: new Date() })
    .where(and(eq(clanJoining.clanId, clan.id), eq(clanJoining.accountId, who.accountId), or(isNull(clanJoining.onlineAt), lt(clanJoining.onlineAt, new Date(Date.now() - 3_600_000)))))
    .returning({ id: clanJoining.accountId });
  if (fresh.length) {
    const link = clanPageUrl(clan, '/admin/people/joining');
    void applicantDeps.staff(clan.id, `${who.rsn} is online now and ready for the in-game invite.${link ? `\n${link}` : ''}`).catch(() => null);
  } else await note(clan.id, who.accountId, { onlineAt: new Date() });
  return true;
}

export type JoinStep = 'ask' | 'wait' | 'trial' | 'no' | 'pass' | 'in';

/** Where this person is with this clan: the furthest any of their characters has got. */
export async function applicantStep(clanId: number, playerId: number): Promise<{ step: JoinStep; rsn: string | null; getIn: GettingIn | null; onlineAt: string | null; accepted: boolean }> {
  const mine = await db.select().from(accounts).where(eq(accounts.playerId, playerId));
  const ids = mine.map((m) => m.id);
  // Being in, or let in, shows the clan's Discord invite: only a character that is really theirs gets there.
  const own = mine.filter(proven).map((m) => m.id);
  const rsnOf = (id: number | null) => mine.find((m) => m.id === id)?.rsn ?? null;
  const at = (step: JoinStep, id: number | null = null, getIn: GettingIn | null = null, onlineAt: string | null = null, accepted = false) => ({ step, rsn: rsnOf(id), getIn, onlineAt, accepted });
  if (!ids.length) return at('ask');
  const [seat] = own.length
    ? await db
        .select({ accountId: clanMemberships.accountId })
        .from(clanMemberships)
        .where(and(eq(clanMemberships.clanId, clanId), inArray(clanMemberships.accountId, own), isNull(clanMemberships.leftAt), eq(clanMemberships.kind, 'member'), clanSeat()))
        .limit(1)
    : [];
  if (seat) {
    // Already in: a live trial still shows (some clans run one for people they took in first).
    const [open] = await db.select({ accountId: clanTrials.accountId }).from(clanTrials).where(and(eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, ids), inArray(clanTrials.status, ['draft', 'submitted']))).limit(1);
    return open ? at('trial', open.accountId) : at('in', seat.accountId);
  }
  const trials = await db.select({ accountId: clanTrials.accountId, status: clanTrials.status, decidedAt: clanTrials.decidedAt }).from(clanTrials).where(and(eq(clanTrials.clanId, clanId), inArray(clanTrials.accountId, ids))).orderBy(desc(clanTrials.createdAt));
  const live = trials.find((t) => t.status === 'draft' || t.status === 'submitted');
  if (live) {
    // Staff said yes to them: only then is the Discord invite theirs to see. Anyone may start a trial.
    const [yes] = await db.select({ id: clanRecruitRequests.id }).from(clanRecruitRequests).where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.playerId, playerId), eq(clanRecruitRequests.status, 'accepted'))).limit(1);
    return at('trial', live.accountId, null, null, !!yes);
  }
  const [getIn] = await gettingIn(clanId, own);
  if (getIn) return at('pass', getIn.accountId, getIn, (await joiningNotes(clanId, [getIn.accountId])).get(getIn.accountId)?.onlineAt ?? null);
  const [ask] = await db.select({ accountId: clanRecruitRequests.accountId }).from(clanRecruitRequests).where(and(eq(clanRecruitRequests.clanId, clanId), eq(clanRecruitRequests.playerId, playerId), eq(clanRecruitRequests.status, 'open'))).limit(1);
  if (ask) return at('wait', ask.accountId);
  if (trials[0]?.status === 'failed' && Date.now() - (trials[0].decidedAt?.getTime() ?? 0) < 60 * DAY_MS) return at('no', trials[0].accountId);
  return at('ask');
}

// ── The tick ───────────────────────────────────────────────────────────────────────────────────

/** Trials nobody touched for as long as the clan said close by themselves. From the 15-minute cron. */
export async function closeQuietTrials(now = Date.now()): Promise<number> {
  // clan-scope: global -- the cron step looks at every clan that turned this on.
  const rows = await db.select({ clanId: settings.clanId, value: settings.value, name: hosts.name, slug: hosts.slug }).from(settings).innerJoin(hosts, eq(hosts.id, settings.clanId)).where(eq(settings.key, JOINING_RULES_KEY));
  let closed = 0;
  for (const c of rows) {
    const { closeAfter } = parseJoiningRules(c.value);
    if (!closeAfter || c.clanId == null) continue;
    const cutoff = new Date(now - closeAfter * DAY_MS);
    const due = await db
      .select({ id: clanTrials.id, accountId: clanTrials.accountId, userId: clanTrials.userId })
      .from(clanTrials)
      .leftJoin(clanJoining, and(eq(clanJoining.clanId, clanTrials.clanId), eq(clanJoining.accountId, clanTrials.accountId)))
      .where(and(eq(clanTrials.clanId, c.clanId), eq(clanTrials.status, 'draft'), lt(sql`greatest(${clanTrials.createdAt}, ${clanTrials.updatedAt}, ${clanJoining.remindedAt})`, cutoff)));
    for (const t of due) {
      const done = await db
        .update(clanTrials)
        .set({ status: 'withdrawn', decidedAt: new Date(now), decidedNote: 'Closed after no answer.' })
        .where(and(eq(clanTrials.id, t.id), eq(clanTrials.status, 'draft')))
        .returning({ id: clanTrials.id });
      if (!done.length) continue;
      await closeAsk(c.clanId, t.accountId);
      await tellApplicant({ id: c.clanId, slug: c.slug }, t.userId, `Your ${c.name} trial closed`, `Nothing happened on it for ${closeAfter} days. You can ask to join again whenever you like.`);
      closed += 1;
    }
  }
  return closed;
}
