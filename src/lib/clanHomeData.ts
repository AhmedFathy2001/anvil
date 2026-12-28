// The clan home's small reads that lib/homeView and lib/clanHome don't already make: who is in game
// right now by the plugin, the viewer's rank and points in one line each, which upcoming boards are
// taking sign-ups, the clan's XP week for visitors, and a visitor's fit against what it asks.

import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, clans, events, memberDailyStats, teams, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { IN_GAME_WINDOW_MS } from '@/lib/clanHallMerge';
import { lootOrder, raceNote, raceRows, stampMs, type LootIn, type RaceEntry, type RaceRow } from '@/lib/clanHomeRules';
import { rankBestDrops } from '@/lib/bestDrops';
import { metricKeys } from '@/lib/constants';
import { memberHauls } from '@/lib/lootHauls';
import { parseHunt } from '@/lib/itemHunt';
import { bossIconForStatKey, itemIconUrl } from '@/lib/tileIcons';
import { momentsForClan } from '@/lib/momentsStore';
import { huntStandings } from '@/lib/itemHuntDb';
import { ADJUSTED_CURRENT } from '@/lib/weeklyGain';
import { bannedRosterNames, hiddenNamesForViewer } from '@/lib/clanInsider';
import { maskHiddenNames } from '@/lib/hiscoresMembers';
import { racingClans } from '@/lib/competitionTeamsDb';
import { isHiddenName } from '@/lib/rosterVisibility';
import type { BoardViewer } from '@/lib/competitionRows';
import type { HomeEvent, HomeWeekly } from '@/lib/homeView';
import { hubKind } from '@/lib/hubKinds';
import { kindIconUrl } from '@/lib/kindIcons';
import { loadPointsConfig, seatPointTotals } from '@/lib/clanPointsDb';
import { clanMixes, mainCheckedCharacter } from '@/lib/recruit';
import { checkFit, cleanRequirements, cleanWelcomeTypes, requirementLine, type AccountMix, type Fit, type WelcomeType } from '@/lib/recruitRules';
import { myProgress } from '@/lib/rankLaddersDb';
import { signupWindowState } from '@/lib/signup';

/** Members the plugin heard from in the last few minutes (the Clan Hall's "in game" rule), names A to Z. */
export async function inGameNow(clanId: number, now = Date.now()): Promise<string[]> {
  const since = new Date(now - 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .select({ rsn: clanRoster.rsn, at: clanRoster.liveStatsAt })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt), isNotNull(clanRoster.liveStatsAt), gte(clanRoster.liveStatsAt, since)));
  return rows
    .filter((r) => {
      const t = stampMs(r.at);
      return t != null && now - t <= IN_GAME_WINDOW_MS;
    })
    .map((r) => r.rsn)
    .sort((a, b) => a.localeCompare(b));
}

/** Where the viewer stands on the clan's first ladder: rank, the next one, needs met of all. */
export interface MyRankStanding {
  rsn: string;
  rank: string | null;
  next: string | null;
  met: number;
  needs: number;
  ready: boolean;
  /** "2 needs left to Lieutenant", "Ready for Lieutenant", or null at the top. */
  line: string | null;
}

export async function myRankStanding(clanId: number, playerId: number | null): Promise<MyRankStanding | null> {
  if (playerId == null) return null;
  const ladders = await myProgress(clanId, playerId).catch(() => []);
  const l = ladders[0];
  if (!l) return null;
  const met = l.needs.filter((n) => n.met === true).length;
  const left = l.needs.length - met;
  const ready = l.standing === 'ready';
  const line = !l.next ? null : ready ? `Ready for ${l.next}` : `${left} need${left === 1 ? '' : 's'} left to ${l.next}`;
  return { rsn: l.rsn, rank: l.rank, next: l.next, met, needs: l.needs.length, ready, line };
}

/** "Sergeant, 2 needs left to Lieutenant", or null when the clan has no ladders for them. */
export async function myRankLine(clanId: number, playerId: number | null): Promise<string | null> {
  const s = await myRankStanding(clanId, playerId);
  if (!s) return null;
  const now = s.rank ?? 'No rank yet';
  return s.line ? `${now}, ${s.line.charAt(0).toLowerCase()}${s.line.slice(1)}` : now;
}

/** The viewer's clan points over the clan's window, across their seats here; null when points are off. */
export async function myPointsTotal(clanId: number, seatIds: number[]): Promise<number | null> {
  if (seatIds.length === 0) return null;
  const config = await loadPointsConfig(clanId).catch(() => null);
  if (!config?.on) return null;
  const totals = await seatPointTotals(clanId, seatIds, config.windowDays);
  return [...totals.values()].reduce((s, t) => s + t.recent, 0);
}

/** Of these upcoming boards, the ones whose sign-up form is open right now (lib/signup's own window). */
export async function signupOpenIds(eventIds: number[]): Promise<Set<number>> {
  if (eventIds.length === 0) return new Set();
  // clan-scope: global -- ids are the clan's own listed boards (lib/eventCards), read for their sign-up window.
  const rows = await db
    .select({ id: events.id, signupOpensAt: events.signupOpensAt, signupDeadline: events.signupDeadline, startDate: events.startDate, signupsEnabled: events.signupsEnabled })
    .from(events)
    .where(inArray(events.id, eventIds));
  return new Set(rows.filter((r) => signupWindowState(r).open).map((r) => r.id));
}

/** The clan's XP this week and against last week, from its member seats only (lib/homeView's rule). */
export async function clanWeekXp(clanId: number, now = new Date()): Promise<{ total: number; deltaPct: number | null; days: { day: string; xp: number }[] }> {
  const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const weekStart = key(now.getTime() - 6 * 86_400_000);
  const prevStart = key(now.getTime() - 13 * 86_400_000);
  const rows = await db
    .select({ day: memberDailyStats.day, xp: memberDailyStats.xpGained })
    .from(memberDailyStats)
    .innerJoin(clanRoster, and(eq(clanRoster.accountId, memberDailyStats.accountId), eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt)))
    .where(gte(memberDailyStats.day, prevStart));
  let total = 0;
  let prev = 0;
  const byDay = new Map<string, number>();
  for (let i = 6; i >= 0; i--) byDay.set(key(now.getTime() - i * 86_400_000), 0);
  for (const r of rows) {
    if (r.day >= weekStart) {
      total += r.xp;
      if (byDay.has(r.day)) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.xp);
    } else prev += r.xp;
  }
  return { total, deltaPct: prev > 0 ? Math.round(((total - prev) / prev) * 100) : null, days: [...byDay].map(([day, xp]) => ({ day, xp })) };
}

/** What the visitor's "Taking members" box shows: the mix, the ask in one line, and their fit. */
export interface TakingMembers {
  mix: AccountMix | null;
  welcomeTypes: WelcomeType[];
  /** "1,500 total, Irons only", or null when it asks for nothing. */
  asks: string | null;
  /** Against the signed-in visitor's main character; null signed out or without a provable one. */
  fit: Fit | null;
}

export async function takingMembers(clanId: number, playerId: number | null): Promise<TakingMembers> {
  // clan-scope: this clan -- its own row, by id.
  const row = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { welcomeTypes: true, requirements: true } });
  const welcomeTypes = cleanWelcomeTypes(row?.welcomeTypes);
  const req = cleanRequirements(row?.requirements);
  const [mixes, me] = await Promise.all([
    clanMixes([clanId]).catch(() => new Map<number, AccountMix>()),
    playerId != null ? mainCheckedCharacter(playerId).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    mix: mixes.get(clanId) ?? null,
    welcomeTypes,
    asks: requirementLine(welcomeTypes, req),
    fit: me ? checkFit(me, welcomeTypes, req) : null,
  };
}

// ── Loot this week ──────────────────────────────────────────────────────────────────────────────

export interface LootItem extends LootIn {
  key: string;
  occurredAt: string;
}

/**
 * The clan's drops from the last seven days, rarest first (lib/clanHomeRules lootOrder), from the
 * clan feed's own read (lib/momentsStore momentsForClan): member seats only, hidden boards left out.
 * `total` is how many drops worth a line the week had.
 */
export async function weekLoot(clanId: number, now = Date.now(), limit = 8, visitor = false): Promise<{ items: LootItem[]; total: number }> {
  const since = new Date(now - 7 * 86_400_000).toISOString();
  const rows = (await momentsForClan(clanId, 200, ['pet', 'unique', 'loot'])).filter((r) => r.occurredAt >= since);
  const banned = await namesLeftOut(clanId, visitor);
  const { hauls, rest } = memberHauls(rows);
  const lines = rankBestDrops(rest).filter((d) => !isHiddenName(banned, d.rsn));
  const all: LootItem[] = hauls.filter((h) => !isHiddenName(banned, h.rsn));
  for (const d of lines) all.push({
    key: d.key,
    rsn: d.rsn,
    itemId: d.itemId,
    itemName: d.itemName,
    pet: d.pet,
    rarity: d.rarity,
    valueGp: d.valueGp,
    count: d.count,
    occurredAt: d.occurredAt,
  });
  return { items: lootOrder(all, limit), total: all.length };
}

// ── The top player this week ────────────────────────────────────────────────────────────────────

/** The member seat with the most XP over the last seven days, or null when nobody gained any. */
export async function topPlayerWeek(clanId: number, now = new Date(), visitor = false): Promise<{ rsn: string; xp: number } | null> {
  const since = new Date(now.getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .select({ rsn: clanRoster.rsn, xp: sql<number>`sum(${memberDailyStats.xpGained})`.mapWith(Number) })
    .from(memberDailyStats)
    .innerJoin(clanRoster, and(eq(clanRoster.accountId, memberDailyStats.accountId), eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt)))
    .where(gte(memberDailyStats.day, since))
    .groupBy(clanRoster.rsn)
    .orderBy(desc(sql`sum(${memberDailyStats.xpGained})`))
    .limit(6);
  const banned = await namesLeftOut(clanId, visitor);
  const top = rows.find((r) => r.xp > 0 && !isHiddenName(banned, r.rsn));
  return top ? { rsn: top.rsn, xp: top.xp } : null;
}

// ── The banner's race ───────────────────────────────────────────────────────────────────────────

export interface LiveRace {
  href: string;
  name: string;
  /** The skill, the boss, or the event's own picture. */
  icon: string;
  /** "Skill of the week", "Bingo". */
  kind: string;
  endDate: string | null;
  entrants: number;
  unit: string;
  rows: RaceRow[];
  /** What counts, as pictures: the bosses or items of a hunt. Empty where the one icon says it. */
  pics: string[];
  /** The viewer's gap to the place above, or how many entered (visitors). */
  note: string;
}

const WEEK_KIND: Record<string, Parameters<typeof hubKind>[0]> = { skill: 'sotw', boss: 'botw', efficiency: 'eff' };

function weekUnit(w: HomeWeekly): string {
  if (w.hunt) return w.huntPoints ? 'pts' : 'drops';
  return w.type === 'skill' ? 'XP' : w.type === 'boss' ? 'kills' : 'hours';
}

/**
 * The one live thing the banner shows as a race: the viewer's own first, else whichever has the most
 * entrants. A week ranks its entrants; a board ranks its teams (lib/eventCards ranking, which is
 * already empty where the board hides its standings). Null when nothing live has a race to draw.
 */
export async function liveRace(
  weeklies: readonly HomeWeekly[],
  boards: readonly HomeEvent[],
  viewer: { memberIds: number[]; rsns: string[]; boards: ReadonlyMap<number, BoardViewer> } | null,
  visitor: boolean,
): Promise<LiveRace | null> {
  const liveWeeks = weeklies.filter((w) => w.status === 'active');
  const liveBoards = boards.filter((e) => e.status === 'live' && e.ranking && e.ranking.scores.length > 0);
  type Pick = { w: HomeWeekly; e?: undefined; mine: boolean; size: number } | { e: HomeEvent; w?: undefined; mine: boolean; size: number };
  const picks: Pick[] = [
    ...liveWeeks.map((w) => ({ w, mine: !visitor && w.mine, size: w.entrants })),
    ...liveBoards.map((e) => ({ e, mine: !visitor && !!viewer?.boards.get(e.id)?.teamIds?.length, size: e.ranking!.teams })),
  ];
  if (picks.length === 0) return null;
  picks.sort((a, b) => Number(b.mine) - Number(a.mine) || b.size - a.size);
  const p = picks[0];
  const rsns = new Set((viewer?.rsns ?? []).map((r) => r.toLowerCase()));
  // A stranger's page masks the names the competition's own page masks (lib/clanInsider), in place:
  // dropping the row would hand its spot to whoever is next.
  const hidden = visitor && p.w ? await namesHiddenOnWeekly(p.w.id) : new Set<string>();

  if (p.w) {
    const w = p.w;
    let entries: RaceEntry[];
    let pics: string[] = [];
    if (w.hunt) {
      // clan-scope: this clan -- a competition from this clan's own rail (lib/homeView).
      const comp = await db.query.weeklyCompetitions.findFirst({ where: eq(weeklyCompetitions.id, w.id) });
      const hunt = parseHunt(comp?.hunt);
      const bosses = hunt?.killsOf ? metricKeys(hunt.killsOf).map((k) => bossIconForStatKey(k)) : [];
      pics = [...new Set(hunt?.rule === 'rush' && bosses.length > 0 ? bosses.filter((b): b is string => !!b) : (hunt?.items ?? []).map((i) => itemIconUrl(i.id)))].slice(0, 10);
      const st = comp ? await huntStandings(comp).catch(() => null) : null;
      entries = (st?.rows ?? []).map((r) => ({ name: r.rsn, value: r.count, mine: !visitor && rsns.has(r.rsn.toLowerCase()) }));
    } else {
      const parts = await db
        .select({ rsn: weeklyParticipants.rsn, seat: weeklyParticipants.clanMemberId, optedOut: weeklyParticipants.optedOut, base: weeklyParticipants.baselineValue, cur: ADJUSTED_CURRENT })
        .from(weeklyParticipants)
        .where(eq(weeklyParticipants.competitionId, w.id));
      const ids = new Set(viewer?.memberIds ?? []);
      entries = parts
        .filter((r) => !r.optedOut)
        .map((r) => {
          const v = Math.max(0, (r.cur ?? 0) - (r.base ?? 0));
          return { name: r.rsn, value: v, mine: !visitor && r.seat != null && ids.has(r.seat) };
        });
    }
    entries = maskHiddenNames(entries, hidden);
    const unit = weekUnit(w);
    const kind = w.rush ? 'rush' : w.hunt ? 'hunt' : WEEK_KIND[w.type] ?? 'sotw';
    // Ranked on what was stored, then turned into hours: rounding first tied everyone under 3 minutes
    // of gains with the leader, and called 22nd place 1st.
    const inUnit = (v: number) => (w.type === 'efficiency' && !w.hunt ? Math.round(v / 10) / 100 : v);
    const rows = raceRows(entries, visitor ? 5 : 4).map((r) => ({ ...r, value: inUnit(r.value), ...(r.mine ? { name: 'You' } : {}) }));
    return {
      href: `/weekly/${w.id}`,
      name: w.title,
      icon: w.iconUrl ?? kindIconUrl(kind),
      kind: hubKind(kind).label,
      endDate: w.endDate,
      entrants: w.entrants,
      unit,
      rows,
      pics,
      note: (!visitor && raceNote(rows, entries.map((e) => ({ ...e, value: inUnit(e.value) })), unit)) || `${w.entrants.toLocaleString('en-US')} entered. ${w.metricLabel.replaceAll(' · ', ', ')}.`,
    };
  }

  const e = p.e!;
  const ranking = e.ranking!;
  const ids = ranking.scores.map((s) => s.teamId);
  // clan-scope: global -- teams of a board this clan's own home lists (lib/eventCards).
  const names = ids.length ? await db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, ids)) : [];
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const mineIds = new Set(visitor ? [] : viewer?.boards.get(e.id)?.teamIds ?? []);
  const entries: RaceEntry[] = ranking.scores.map((s) => ({ name: nameOf.get(s.teamId) ?? 'A team', value: s.value, mine: mineIds.has(s.teamId), place: s.place }));
  const unit = e.top?.unit ?? 'pts';
  const rows = raceRows(entries, visitor ? 5 : 4);
  return {
    href: `/events/${e.id}`,
    name: e.name,
    icon: e.iconUrl ?? kindIconUrl(e.mode),
    kind: hubKind(e.mode).label,
    endDate: e.endDate,
    entrants: ranking.teams,
    unit,
    rows,
    pics: [],
    note: (!visitor && raceNote(rows, entries, unit)) || `${ranking.teams} ${ranking.teams === 1 ? 'team' : 'teams'} in it. ${e.shape.replaceAll(' · ', ', ')}.`,
  };
}

/** The RSNs of these seats, for finding the viewer in a hunt's rows. */
export async function seatRsns(clanId: number, seatIds: number[]): Promise<string[]> {
  if (seatIds.length === 0) return [];
  const rows = await db.select({ rsn: clanRoster.rsn }).from(clanRoster).where(and(eq(clanRoster.clanId, clanId), inArray(clanRoster.id, seatIds)));
  return rows.map((r) => r.rsn);
}

/** Names a stranger must not see on this competition: every racing clan's (lib/clanInsider). */
async function namesHiddenOnWeekly(id: number): Promise<Set<string>> {
  // clan-scope: global -- the owning clan of a competition already on this clan's rail.
  const [comp] = await db.select({ id: weeklyCompetitions.id, clanId: weeklyCompetitions.clanId }).from(weeklyCompetitions).where(eq(weeklyCompetitions.id, id)).limit(1);
  if (!comp) return new Set();
  const sets = await Promise.all((await racingClans(comp)).map((c) => hiddenNamesForViewer(c.id, false)));
  return new Set(sets.flatMap((s) => [...s]));
}

/** The names a clan home card leaves out: banned owners' for everyone, and for a visitor the ones left by an account deletion too. */
function namesLeftOut(clanId: number, visitor: boolean): Promise<Set<string>> {
  return visitor ? hiddenNamesForViewer(clanId, false) : bannedRosterNames(clanId).catch(() => new Set<string>());
}
