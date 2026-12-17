// Rank-ups, stored and run (rules in lib/rankLadders).
//
// Facts are gathered for a whole clan at once (one query per source), so a review of a few hundred
// seats is a handful of queries. The review step runs on the weekly cron: when a ladder's review
// time has passed and it has no review for it yet, the list is worked out and frozen. Staff then
// approve or decline each line. Nobody is told anything until staff approve.

import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, clans, events, memberClog, playerItemSnapshots, memberClogItems, memberDailyStats, memberPersonalBests, playerEventFacts, rankMarks, rankReviews, settings, users } from '@/db/schema';
import { streakWeeksFor } from '@/lib/activityStreaks';
import { loadPointsConfig, seatPointTotals } from '@/lib/clanPointsDb';
import { splitTotals } from '@/lib/clanSplitsDb';
import { bossMetricLabel, skillMetricLabel } from '@/lib/constants';
import { discordRest, getBotCredentials, syncRolesForClanMemberFireAndForget } from '@/lib/discord-roles';
import { computeEhpEhb } from '@/lib/efficiency';
import { clanPageUrl } from '@/lib/eventLinks';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { log } from '@/lib/logger';
import {
  emptyFacts,
  ladderRoleIds,
  ladderReqs,
  lastReviewAt,
  parseLadders,
  planSeat,
  RANK_LADDERS_KEY,
  reqWords,
  type Ladder,
  type ReviewEntry,
  type SeatFacts,
  type SeatPlan,
} from '@/lib/rankLadders';
import { getSetting, setSetting } from '@/lib/settings';
import { consentOpen, parseConsent, parseStamp, stampValid } from '@/lib/rankGear';
import { gearItemName } from '@/lib/rankGearItems';

export const RANK_STAFF_CHANNEL_KEY = 'rank_staff_channel';
const LABELS = { skill: skillMetricLabel, boss: bossMetricLabel };
export const words = (r: Parameters<typeof reqWords>[0]) => reqWords(r, LABELS);

export async function loadLadders(clanId: number): Promise<Ladder[]> {
  return parseLadders(await getSetting(clanId, RANK_LADDERS_KEY));
}

export async function saveLadders(clanId: number, ladders: Ladder[]): Promise<void> {
  await setSetting(clanId, RANK_LADDERS_KEY, JSON.stringify(ladders));
}

// ── Marks ───────────────────────────────────────────────────────────────────────────────────────

export async function marksFor(clanId: number, seatIds?: number[]): Promise<Map<number, Map<string, string>>> {
  const rows = await db
    .select({ seatId: rankMarks.seatId, key: rankMarks.key, value: rankMarks.value })
    .from(rankMarks)
    .where(seatIds ? and(eq(rankMarks.clanId, clanId), inArray(rankMarks.seatId, seatIds.length ? seatIds : [-1])) : eq(rankMarks.clanId, clanId));
  const out = new Map<number, Map<string, string>>();
  for (const r of rows) {
    if (!out.has(r.seatId)) out.set(r.seatId, new Map());
    out.get(r.seatId)!.set(r.key, r.value);
  }
  return out;
}

export async function setMark(clanId: number, seatId: number, key: string, value: string | null, userId: number | null = null): Promise<void> {
  if (value === null) {
    await db.delete(rankMarks).where(and(eq(rankMarks.clanId, clanId), eq(rankMarks.seatId, seatId), eq(rankMarks.key, key)));
    return;
  }
  await db
    .insert(rankMarks)
    .values({ clanId, seatId, key, value, updatedById: userId })
    .onConflictDoUpdate({ target: [rankMarks.clanId, rankMarks.seatId, rankMarks.key], set: { value, updatedById: userId, updatedAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` } });
}

// ── Facts for the whole clan ────────────────────────────────────────────────────────────────────

export interface Seat {
  id: number;
  accountId: number;
  playerId: number | null;
  rsn: string;
  rank: string | null;
  discordId: string | null;
  isPrimary: boolean;
}

const utcMs = (s: string | null | undefined) => (s ? Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : NaN);

/** Every current seat's facts, for the needs the clan's ladders actually use. */
export async function clanFacts(clanId: number, ladders: Ladder[], now = Date.now(), onlySeats?: number[]): Promise<{ seats: Seat[]; facts: Map<number, SeatFacts>; marks: Map<number, Map<string, string>> }> {
  const roster = await db
    .select({
      id: clanRoster.id,
      accountId: clanRoster.accountId,
      playerId: clanRoster.playerId,
      rsn: clanRoster.rsn,
      rank: clanRoster.rank,
      discordId: clanRoster.discordId,
      isPrimary: clanRoster.isPrimary,
      joinedAt: clanRoster.joinedAt,
      snapshot: clanRoster.statsLastSnapshot,
    })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), onlySeats ? inArray(clanRoster.id, onlySeats.length ? onlySeats : [-1]) : undefined));
  const seats: Seat[] = roster.map((r) => ({ id: r.id, accountId: r.accountId, playerId: r.playerId, rsn: r.rsn, rank: r.rank, discordId: r.discordId, isPrimary: !!r.isPrimary }));
  const facts = new Map<number, SeatFacts>();
  const seatIds = roster.map((r) => r.id);
  const accountIds = [...new Set(roster.map((r) => r.accountId))];
  const reqs = ladders.flatMap(ladderReqs);
  const uses = (t: string) => reqs.some((r) => r.type === t);
  const bySeatAccount = new Map(roster.map((r) => [r.id, r.accountId]));

  for (const r of roster) {
    const f = emptyFacts();
    try {
      const snap = r.snapshot ? (JSON.parse(r.snapshot) as HiscoresSnapshot) : null;
      if (snap?.skills) {
        for (const [k, v] of Object.entries(snap.skills)) f.skills[k] = { level: v.level, xp: v.xp };
        for (const [k, v] of Object.entries(snap.bosses ?? {})) f.bosses[k] = Math.max(0, v.score);
        if (uses('ehp') || uses('ehb')) {
          const e = computeEhpEhb(snap);
          f.ehp = e.ehp;
          f.ehb = e.ehb;
        }
      }
    } catch {
      // a snapshot that doesn't parse counts as nothing known
    }
    const joined = utcMs(r.joinedAt);
    f.daysInClan = Number.isFinite(joined) ? Math.floor((now - joined) / 86_400_000) : 0;
    facts.set(r.id, f);
  }
  if (seatIds.length === 0) return { seats, facts, marks: new Map() };

  // Gains over windows.
  const gainWindows = [...new Set(reqs.filter((r) => r.type.endsWith('Gained')).map((r) => r.days ?? 30))];
  for (const days of gainWindows) {
    const from = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
    const rows = await db
      .select({
        accountId: memberDailyStats.accountId,
        xp: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)`,
        ehp: sql<number>`coalesce(sum(${memberDailyStats.ehpMilliGained}), 0)`,
        ehb: sql<number>`coalesce(sum(${memberDailyStats.ehbMilliGained}), 0)`,
      })
      .from(memberDailyStats)
      .where(and(inArray(memberDailyStats.accountId, accountIds), gte(memberDailyStats.day, from)))
      .groupBy(memberDailyStats.accountId);
    const byAcc = new Map(rows.map((r) => [r.accountId, r]));
    for (const [seatId, f] of facts) {
      const g = byAcc.get(bySeatAccount.get(seatId)!);
      f.gained[`xpGained:${days}`] = Number(g?.xp ?? 0);
      f.gained[`ehpGained:${days}`] = Number(g?.ehp ?? 0) / 1000;
      f.gained[`ehbGained:${days}`] = Number(g?.ehb ?? 0) / 1000;
    }
  }

  if (uses('clogSlots')) {
    const rows = await db.select({ accountId: memberClog.accountId, obtained: memberClog.obtained }).from(memberClog).where(inArray(memberClog.accountId, accountIds));
    const byAcc = new Map(rows.map((r) => [r.accountId, r.obtained]));
    for (const [seatId, f] of facts) f.clogSlots = byAcc.get(bySeatAccount.get(seatId)!) ?? 0;
  }
  const itemIds = [...new Set(reqs.filter((r) => r.type === 'clogItem').map((r) => r.itemId!))];
  if (itemIds.length) {
    const rows = await db
      .selectDistinct({ accountId: memberClogItems.accountId, itemId: memberClogItems.itemId })
      .from(memberClogItems)
      .where(and(inArray(memberClogItems.accountId, accountIds), inArray(memberClogItems.itemId, itemIds)));
    for (const [seatId, f] of facts) {
      const acc = bySeatAccount.get(seatId);
      for (const r of rows) if (r.accountId === acc) f.clogItems.add(r.itemId);
    }
  }
  if (uses('streak')) {
    const weeks = await streakWeeksFor(accountIds);
    for (const [seatId, f] of facts) f.streakWeeks = weeks.get(bySeatAccount.get(seatId)!) ?? 0;
  }
  if (uses('events') || uses('wins')) {
    const rows = await db
      .select({ seatId: playerEventFacts.clanMemberId, endDate: events.endDate, teamRank: playerEventFacts.teamRank })
      .from(playerEventFacts)
      .innerJoin(events, eq(events.id, playerEventFacts.eventId))
      .where(and(eq(events.clanId, clanId), eq(events.practice, false), inArray(playerEventFacts.clanMemberId, seatIds)));
    const windows = [...new Set(reqs.filter((r) => r.type === 'events').map((r) => r.days ?? 0))];
    for (const r of rows) {
      const f = r.seatId != null ? facts.get(r.seatId) : undefined;
      if (!f) continue;
      if (r.teamRank === 1) f.wins += 1;
      const ended = utcMs(r.endDate);
      for (const w of windows) if (w === 0 || (Number.isFinite(ended) && now - ended <= w * 86_400_000)) f.events[w] = (f.events[w] ?? 0) + 1;
    }
  }
  const pbActivities = [...new Set(reqs.filter((r) => r.type === 'pb').map((r) => r.key!.toLowerCase()))];
  if (pbActivities.length) {
    const rows = await db
      .select({ accountId: memberPersonalBests.accountId, activity: memberPersonalBests.activity, teamSize: memberPersonalBests.teamSize, centis: memberPersonalBests.centis })
      .from(memberPersonalBests)
      .where(and(inArray(memberPersonalBests.accountId, accountIds), inArray(memberPersonalBests.activity, pbActivities)));
    for (const [seatId, f] of facts) {
      const acc = bySeatAccount.get(seatId);
      for (const r of rows) {
        if (r.accountId !== acc) continue;
        const secs = r.centis / 100;
        for (const k of [`${r.activity}|${r.teamSize}`, `${r.activity}|0`]) if (f.pbs[k] == null || secs < f.pbs[k]) f.pbs[k] = secs;
      }
    }
  }
  // PB keys as staff typed them map onto the lowercase stored ones.
  for (const r of reqs.filter((x) => x.type === 'pb')) {
    const want = `${r.key}|${r.teamSize ?? 0}`;
    const stored = `${r.key!.toLowerCase()}|${r.teamSize ?? 0}`;
    if (want !== stored) for (const f of facts.values()) if (f.pbs[stored] != null) f.pbs[want] = f.pbs[stored];
  }

  if (uses('points')) {
    const cfg = await loadPointsConfig(clanId);
    const totals = await seatPointTotals(clanId, seatIds, cfg.windowDays, now);
    for (const [seatId, f] of facts) f.points = totals.get(seatId)?.recent ?? 0;
  }
  const splitWindows = [...new Set(reqs.filter((r) => r.type === 'splits').map((r) => r.days ?? 0))];
  for (const days of splitWindows) {
    const totals = await splitTotals(clanId, seatIds, days, now);
    for (const [seatId, f] of facts) {
      const t = totals.get(seatId);
      f.splits[`given:${days}`] = t?.given ?? 0;
      f.splits[`gp:${days}`] = t?.givenGp ?? 0;
      f.splits[`got:${days}`] = t?.got ?? 0;
    }
  }

  const marks = await marksFor(clanId, seatIds);
  const gearReqs = new Map(reqs.filter((r) => r.type === 'gear' && r.gear).map((r) => [r.id, r.gear!]));
  for (const [seatId, m] of marks) {
    const f = facts.get(seatId);
    if (!f) continue;
    for (const [k, v] of m) {
      if (k.startsWith('tick:')) f.ticks.add(k.slice(5));
      else if (k.startsWith('counter:')) f.counters[k.slice(8)] = Number(v) || 0;
      else if (k.startsWith('gear:')) {
        // Only a recent check against the list as it stands now counts.
        const spec = gearReqs.get(k.slice(5));
        const stamp = parseStamp(v);
        if (spec && stamp && stampValid(stamp, spec, now)) f.gear[k.slice(5)] = stamp.r;
      }
    }
  }
  return { seats, facts, marks };
}

/** The rank a seat holds on a ladder: the roster title for in-game ladders, Anvil's own mark for Discord ones. */
export function heldRank(l: Ladder, seat: Seat, marks: Map<number, Map<string, string>>): string | null {
  return l.kind === 'ingame' ? seat.rank : marks.get(seat.id)?.get(`rank:${l.id}`) ?? null;
}

export function rankName(l: Ladder, held: string | null): string | null {
  if (!held) return null;
  return l.kind === 'discord' ? l.ranks.find((r) => r.id === held)?.name ?? null : held;
}

// ── Reviews ─────────────────────────────────────────────────────────────────────────────────────

function awayNow(m: Map<string, string> | undefined, now: number): boolean {
  const until = m?.get('away');
  return !!until && Date.parse(until) > now;
}

/** Work out one ladder's list as it stands now (the review freezes this). */
export function reviewEntries(l: Ladder, data: Awaited<ReturnType<typeof clanFacts>>, now: number, misses?: Map<number, number>): ReviewEntry[] {
  const out: ReviewEntry[] = [];
  for (const seat of data.seats) {
    const held = heldRank(l, seat, data.marks);
    const plan = planSeat(l, held, data.facts.get(seat.id)!);
    const from = rankName(l, held);
    if (plan.target != null && plan.standing !== 'none') {
      out.push({
        seatId: seat.id,
        rsn: seat.rsn,
        from,
        to: l.ranks[plan.target].name,
        status: plan.standing === 'ready' ? 'ready' : plan.standing === 'staff' ? 'staff' : 'almost',
        missing: (plan.result?.parts ?? []).filter((p) => p.met !== true).map((p) => (p.met === null ? `Staff: ${words(p.req)}` : words(p.req))),
      });
    }
    if (plan.slipped.length && !awayNow(data.marks.get(seat.id), now)) {
      const missed = (misses?.get(seat.id) ?? 0) + 1;
      const drop = missed >= l.dropAfter && plan.at > 0;
      out.push({
        seatId: seat.id,
        rsn: seat.rsn,
        from,
        to: drop ? l.ranks[plan.at - 1].name : from,
        status: drop ? 'drop' : 'slipped',
        missing: plan.slipped.map((p) => words(p.req)),
      });
    }
  }
  const order = { ready: 0, staff: 1, drop: 2, slipped: 3, almost: 4 };
  return out.sort((a, b) => order[a.status] - order[b.status] || a.rsn.localeCompare(b.rsn));
}

async function clanLink(clanId: number, path: string): Promise<string | null> {
  const [c] = await db.select({ slug: clans.slug, kind: clans.kind }).from(clans).where(eq(clans.id, clanId)).limit(1);
  return clanPageUrl(c, path);
}

async function tellStaff(clanId: number, text: string): Promise<void> {
  const channel = (await getSetting(clanId, RANK_STAFF_CHANNEL_KEY)) ?? (await getSetting(clanId, 'polls_staff_channel'));
  if (!channel) return;
  const creds = await getBotCredentials(clanId);
  if (!creds) return;
  const link = await clanLink(clanId, '/admin/people/ranks-points#ranks');
  await discordRest(creds.botToken, `/channels/${channel}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content: link ? `${text}\n${link}` : text, allowed_mentions: { parse: [] } }),
  }).catch(() => null);
}

/** Give a Discord-ladder rank (or take it to another) and resync the person's roles. */
export async function setDiscordRank(clanId: number, l: Ladder, seatId: number, rankName: string | null, userId: number | null): Promise<void> {
  const rank = rankName ? l.ranks.find((r) => r.name === rankName) : null;
  await setMark(clanId, seatId, `rank:${l.id}`, rank ? rank.id : null, userId);
  syncRolesForClanMemberFireAndForget(seatId);
}

/** Run every review that is due. Called by the weekly cron; a review runs once per ladder per review time. */
export async function runDueReviews(now = Date.now()): Promise<void> {
  // clan-scope: global -- the cron looks at every clan with rank ladders.
  const rows = await db.select({ clanId: settings.clanId, value: settings.value }).from(settings).where(eq(settings.key, RANK_LADDERS_KEY));
  for (const row of rows) {
    const ladders = parseLadders(row.value).filter((l) => l.ranks.length > 0);
    if (!ladders.length) continue;
    try {
      const data = await clanFacts(row.clanId, ladders, now);
      for (const l of ladders) {
        const at = new Date(lastReviewAt(l, now)).toISOString();
        if (now - Date.parse(at) > 2 * 86_400_000) continue; // a ladder added mid-week waits for its first review day
        const [made] = await db.insert(rankReviews).values({ clanId: row.clanId, ladderId: l.id, reviewAt: at, entries: '[]' }).onConflictDoNothing().returning();
        if (!made) continue;
        const misses = new Map<number, number>();
        for (const [seatId, m] of data.marks) misses.set(seatId, Number(m.get(`miss:${l.id}`) ?? 0));
        const entries = reviewEntries(l, data, now, misses);
        // Keep the count of reviews missed in a row: up when slipped, cleared when not.
        const slipped = new Set(entries.filter((e) => e.status === 'slipped' || e.status === 'drop').map((e) => e.seatId));
        for (const [seatId, n] of misses) if (n > 0 && !slipped.has(seatId)) await setMark(row.clanId, seatId, `miss:${l.id}`, null);
        for (const seatId of slipped) await setMark(row.clanId, seatId, `miss:${l.id}`, String((misses.get(seatId) ?? 0) + 1));
        // A Discord ladder set to run itself gives the role now.
        if (l.kind === 'discord' && l.auto) {
          for (const e of entries) {
            if (e.status !== 'ready') continue;
            await setDiscordRank(row.clanId, l, e.seatId, e.to, null);
            e.decision = 'done';
          }
        }
        await db.update(rankReviews).set({ entries: JSON.stringify(entries) }).where(and(eq(rankReviews.id, made.id), eq(rankReviews.clanId, row.clanId)));
        const count = (s: string) => entries.filter((e) => e.status === s && !e.decision).length;
        const ready = count('ready') + count('staff');
        const drop = count('drop');
        if (ready || drop) {
          await tellStaff(row.clanId, `Rank review for ${l.name}: ${ready} up for a rank${count('staff') ? ` (${count('staff')} need a staff check)` : ''}${drop ? `, ${drop} listed to drop` : ''}.`);
        }
        log.info('ranks.review', { clanId: row.clanId, ladder: l.id, entries: entries.length });
      }
    } catch (err) {
      log.warn('ranks.review-failed', { clanId: row.clanId }, err);
    }
  }
}

/** Staff's call on one line of a review. Approving a Discord ladder line moves the role now. */
export async function decideEntry(clanId: number, reviewId: number, seatId: number, decision: 'approved' | 'declined', userId: number): Promise<ReviewEntry | null> {
  const review = await db.query.rankReviews.findFirst({ where: and(eq(rankReviews.id, reviewId), eq(rankReviews.clanId, clanId)) });
  if (!review) return null;
  const l = (await loadLadders(clanId)).find((x) => x.id === review.ladderId);
  const entries = JSON.parse(review.entries) as ReviewEntry[];
  const e = entries.find((x) => x.seatId === seatId && x.status !== 'almost' && x.status !== 'slipped');
  if (!e || !l) return null;
  e.decision = decision;
  if (decision === 'approved' && l.kind === 'discord') {
    await setDiscordRank(clanId, l, seatId, e.to, userId);
    e.decision = 'done';
  }
  if (decision === 'approved' && e.status === 'drop') await setMark(clanId, seatId, `miss:${l.id}`, null, userId);
  await db.update(rankReviews).set({ entries: JSON.stringify(entries) }).where(and(eq(rankReviews.id, review.id), eq(rankReviews.clanId, clanId)));
  return e;
}

// ── A member's own progress ─────────────────────────────────────────────────────────────────────

export interface MyGear {
  lines: { slot: string; items: string[]; rule: string }[];
  allowMissing: number;
  /** They allowed a check and it is waiting for the bank to be opened. */
  waiting: boolean;
  stamp: { r: string; at: string; via: string; miss: string[] } | null;
  /** Anvil has had a bank from this character before: sharing is on in the plugin. */
  sharing: boolean;
}

export interface MyLadder {
  ladder: string;
  seatId: number;
  rsn: string;
  rank: string | null;
  next: string | null;
  standing: SeatPlan['standing'];
  needs: { reqId: string; type: string; text: string; met: boolean | null; have: number; need: number; gear?: MyGear }[];
  keep: string[];
}

/** For the clan home: where each of the person's characters stands on each ladder. */
export async function myProgress(clanId: number, playerId: number): Promise<MyLadder[]> {
  const ladders = (await loadLadders(clanId)).filter((l) => l.ranks.length > 0);
  if (!ladders.length) return [];
  const mine = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt)));
  if (!mine.length) return [];
  const data = await clanFacts(clanId, ladders, Date.now(), mine.map((m) => m.id));
  const seats = [...data.seats].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  // Whether the plugin has ever sent these characters' banks: their own data, read for their own view.
  const sharing = new Set(
    (
      await db
        .selectDistinct({ accountId: playerItemSnapshots.accountId })
        .from(playerItemSnapshots)
        .where(and(inArray(playerItemSnapshots.accountId, seats.map((x) => x.accountId).concat(-1)), eq(playerItemSnapshots.container, 'bank')))
    ).map((r) => r.accountId),
  );
  const out: MyLadder[] = [];
  for (const l of ladders) {
    for (const seat of seats) {
      const held = heldRank(l, seat, data.marks);
      const plan = planSeat(l, held, data.facts.get(seat.id)!);
      if (plan.target == null && !plan.slipped.length) continue;
      const m = data.marks.get(seat.id);
      out.push({
        ladder: l.name,
        seatId: seat.id,
        rsn: seat.rsn,
        rank: rankName(l, held),
        next: plan.target != null ? l.ranks[plan.target].name : null,
        standing: plan.standing,
        needs: (plan.result?.parts ?? []).map((p) => ({
          reqId: p.req.id,
          type: p.req.type,
          text: words(p.req),
          met: p.met,
          have: p.have,
          need: p.req.n,
          gear: p.req.gear ? myGear(p.req.gear, m?.get(`gearok:${p.req.id}`), m?.get(`gear:${p.req.id}`), sharing.has(seat.accountId)) : undefined,
        })),
        keep: plan.slipped.map((p) => words(p.req)),
      });
    }
  }
  return out;
}

function myGear(spec: NonNullable<Ladder['ranks'][number]['keep'][number]['gear']>, consentRaw: string | undefined, stampRaw: string | undefined, sharing: boolean): MyGear {
  const now = Date.now();
  const stamp = parseStamp(stampRaw);
  return {
    lines: spec.lines.map((l) => ({ slot: l.slot, items: l.options.map(gearItemName), rule: l.rule })),
    allowMissing: spec.allowMissing,
    waiting: consentOpen(parseConsent(consentRaw), spec, now),
    stamp: stamp && stampValid(stamp, spec, now) ? { r: stamp.r, at: stamp.at, via: stamp.via, miss: stamp.miss ?? [] } : null,
    sharing,
  };
}

/** For the setup screen: how many current seats meet each rank's needs today. */
export async function previewCounts(clanId: number, l: Ladder): Promise<Record<string, { meet: number; staff: number; almost: number }>> {
  const data = await clanFacts(clanId, [l]);
  const out: Record<string, { meet: number; staff: number; almost: number }> = {};
  const { checkNeeds, standingOf } = await import('@/lib/rankLadders');
  for (const r of l.ranks) {
    const c = { meet: 0, staff: 0, almost: 0 };
    for (const f of data.facts.values()) {
      const s = standingOf(checkNeeds(r.needs, f));
      if (s === 'ready') c.meet += 1;
      else if (s === 'staff') c.staff += 1;
      else if (s === 'almost') c.almost += 1;
    }
    out[r.id] = c;
  }
  return out;
}

// ── Discord roles for Discord ladders (lib/discord-roles) ───────────────────────────────────────

/** The roles of the Discord-ladder ranks this person holds in the clan, and every ladder role Anvil manages. */
export async function ladderRolePlan(clanId: number, discordUserId: string, safe: Set<string>): Promise<{ give: Set<string>; managed: Set<string> }> {
  const ladders = (await loadLadders(clanId)).filter((l) => l.kind === 'discord');
  const all = ladderRoleIds(ladders).filter((id) => safe.has(id));
  if (!all.length) return { give: new Set(), managed: new Set() };
  // clan-scope: global -- the person behind this Discord login; their seats are filtered by clan below.
  const [u] = await db.select({ playerId: users.playerId }).from(users).where(eq(users.discordId, discordUserId)).limit(1);
  const seats = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), u?.playerId ? or(eq(clanRoster.playerId, u.playerId), eq(clanRoster.discordId, discordUserId)) : eq(clanRoster.discordId, discordUserId)));
  const marks = await marksFor(clanId, seats.map((s) => s.id));
  const give = new Set<string>();
  for (const l of ladders) {
    // Their highest rank on this ladder across their characters.
    let best = -1;
    for (const m of marks.values()) best = Math.max(best, l.ranks.findIndex((r) => r.id === m.get(`rank:${l.id}`)));
    const role = best >= 0 ? l.ranks[best].roleId : null;
    if (role && safe.has(role)) give.add(role);
  }
  return { give, managed: new Set(all) };
}
