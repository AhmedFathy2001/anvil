// Clan points and splits: the pure half (no database, so tests import it freely).
//
// Clan points are one number for being part of the clan: turning up, and helping others. Most come on
// their own from what Anvil already tracks (events played, a top-3 team, tiles, an active week, a top
// 10 in SOTW or BOTW); the rest are given by people: a member's /thanks (a few a week) and staff awards
// with a reason. Ranks count the points from the last `windowDays` days, so they show who helps now.
// Stats never buy points and money never does.
//
// Splits: a drop shared with the people who were there. A drop the plugin posted (or one typed with
// /split) is split between the dropper and the people they name; each named person confirms "Got my
// split", and only confirmed shares count, for both sides.

export const POINTS_KEY = 'clan_points';

export type PointSource = 'event' | 'top3' | 'tile' | 'week' | 'weekly' | 'thanks' | 'staff';
export const AUTO_SOURCES: readonly PointSource[] = ['event', 'top3', 'tile', 'week', 'weekly'];

export interface PointsConfig {
  on: boolean;
  /** Ranks count points from this many days back. The lifetime total still shows. */
  windowDays: number;
  /** Points per automatic source; 0 turns it off. `tileCap`: most tile points from one event. */
  auto: { event: number; top3: number; tile: number; tileCap: number; week: number; weekly: number };
  /**
   * The smallest gain that counts as taking part: in a SOTW or BOTW, and in an event for somebody who
   * only worked on XP or kill tiles. A wave-counted boss counts waves as kills.
   */
  min: { xp: number; kills: number };
  /** /thanks: points to the person thanked, how many a giver may send a week. */
  thanks: { on: boolean; points: number; perWeek: number };
  /** The most staff may give (or take back) in one award. */
  staffMax: number;
  /** Splits: drops the plugin posts at or above this value (gp) become "split this?" for the dropper. */
  splits: { on: boolean; minValue: number };
}

export const DEFAULT_POINTS: PointsConfig = {
  on: false,
  windowDays: 90,
  auto: { event: 10, top3: 25, tile: 2, tileCap: 20, week: 3, weekly: 5 },
  min: { xp: 10_000, kills: 1 },
  thanks: { on: true, points: 5, perWeek: 3 },
  staffMax: 50,
  splits: { on: true, minValue: 1_000_000 },
};

const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : d;
  return Math.max(lo, Math.min(hi, n));
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** What staff saved, made safe; anything missing takes the default. */
export function cleanPointsConfig(raw: unknown): PointsConfig {
  const r = obj(raw);
  const a = obj(r.auto);
  const m = obj(r.min);
  const t = obj(r.thanks);
  const s = obj(r.splits);
  const d = DEFAULT_POINTS;
  return {
    on: r.on === true,
    windowDays: int(r.windowDays, 7, 730, d.windowDays),
    auto: {
      event: int(a.event, 0, 500, d.auto.event),
      top3: int(a.top3, 0, 500, d.auto.top3),
      tile: int(a.tile, 0, 100, d.auto.tile),
      tileCap: int(a.tileCap, 0, 1000, d.auto.tileCap),
      week: int(a.week, 0, 100, d.auto.week),
      weekly: int(a.weekly, 0, 500, d.auto.weekly),
    },
    min: { xp: int(m.xp, 1, 200_000_000, d.min.xp), kills: int(m.kills, 1, 100_000, d.min.kills) },
    thanks: { on: t.on !== false, points: int(t.points, 1, 100, d.thanks.points), perWeek: int(t.perWeek, 1, 20, d.thanks.perWeek) },
    staffMax: int(r.staffMax, 1, 1000, d.staffMax),
    splits: { on: s.on !== false, minValue: int(s.minValue, 0, 2_000_000_000, d.splits.minValue) },
  };
}

export function parsePointsSetting(v: string | null | undefined): PointsConfig {
  if (!v) return cleanPointsConfig({});
  try {
    return cleanPointsConfig(JSON.parse(v));
  } catch {
    return cleanPointsConfig({});
  }
}

/** The Monday (UTC) that starts the week holding `ms`, as YYYY-MM-DD. Thanks limits and active weeks count by it. */
export function weekOf(ms: number): string {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/** Did they take part in an event? A credited drop or proof, or enough XP or kills on tiles the hiscores count. */
export function tookPart(cfg: PointsConfig, f: { submissions: number; activeDays: number; xpGained: number; kcGained: number }): boolean {
  return f.submissions > 0 || f.activeDays > 0 || f.xpGained >= cfg.min.xp || f.kcGained >= cfg.min.kills;
}

/** The smallest gain that places in a SOTW or BOTW. Efficiency is stored in thousandths of an hour: any counts. */
export function leastGain(cfg: PointsConfig, type: string): number {
  return type === 'skill' ? cfg.min.xp : type === 'boss' ? cfg.min.kills : 1;
}

export interface PointSeat {
  id: number;
  clanId: number;
  accountId: number | null;
  kind: string;
}

/**
 * Which of somebody's seats an event's points go to, where several clans run it: one clan only, never
 * each. The clan whose team they played for, then the clan of the seat they played with, then the host,
 * then the rest; the first they are still in. There, the character they played, else a full member's seat.
 */
export function creditedSeat(seats: readonly PointSeat[], accountId: number | null, clanOrder: readonly (number | null)[]): PointSeat | null {
  for (const clanId of clanOrder) {
    const here = seats.filter((s) => s.clanId === clanId).sort((a, b) => a.id - b.id);
    if (here.length) return here.find((s) => s.accountId === accountId) ?? here.find((s) => s.kind === 'member') ?? here[0];
  }
  return null;
}

/** Tile points for one event: per tile, capped. */
export function tilePoints(cfg: PointsConfig, tiles: number): number {
  if (cfg.auto.tile <= 0 || tiles <= 0) return 0;
  return Math.min(cfg.auto.tileCap, tiles * cfg.auto.tile);
}

// ── /thanks ──────────────────────────────────────────────────────────────────────────────────────

export interface ThanksAttempt {
  /** The giver's seats in this clan (all their characters), and whether any is a full member. */
  giverSeats: { id: number; kind: string; playerId: number | null }[];
  /** The seat being thanked (their main one in this clan), null if they have none. */
  target: { id: number; kind: string; playerId: number | null } | null;
  /** The giver's thanks this week, to whom. */
  sentThisWeek: { seatId: number; playerId: number | null }[];
  perWeek: number;
}

export type ThanksRefusal = 'not_member' | 'no_target' | 'self' | 'used_up' | 'same_person';

/** Why a /thanks can't go, or null when it can. Guests can be thanked but can't give. */
export function thanksRefusal(a: ThanksAttempt): ThanksRefusal | null {
  if (!a.giverSeats.some((s) => s.kind === 'member')) return 'not_member';
  if (!a.target) return 'no_target';
  const mine = new Set(a.giverSeats.map((s) => s.id));
  const myPlayers = new Set(a.giverSeats.map((s) => s.playerId).filter((p): p is number => p != null));
  if (mine.has(a.target.id) || (a.target.playerId != null && myPlayers.has(a.target.playerId))) return 'self';
  if (a.sentThisWeek.length >= a.perWeek) return 'used_up';
  const samePerson = (s: { seatId: number; playerId: number | null }) =>
    s.seatId === a.target!.id || (a.target!.playerId != null && s.playerId === a.target!.playerId);
  if (a.sentThisWeek.some(samePerson)) return 'same_person';
  return null;
}

/**
 * Two people who mostly thank each other: at least `min` thanks each way, and each sent most of their
 * thanks (over `share`) to the other. Flagged to staff, never blocked. Keys are whatever identifies a
 * person (a player id, or a seat for someone unclaimed).
 */
export function mutualThanks(rows: { from: string; to: string }[], min = 3, share = 0.6): [string, string][] {
  const sent = new Map<string, Map<string, number>>();
  const total = new Map<string, number>();
  for (const r of rows) {
    if (r.from === r.to) continue;
    const m = sent.get(r.from) ?? new Map<string, number>();
    m.set(r.to, (m.get(r.to) ?? 0) + 1);
    sent.set(r.from, m);
    total.set(r.from, (total.get(r.from) ?? 0) + 1);
  }
  const out: [string, string][] = [];
  for (const [a, m] of sent) {
    for (const [b, ab] of m) {
      if (a >= b) continue;
      const ba = sent.get(b)?.get(a) ?? 0;
      if (ab < min || ba < min) continue;
      if (ab / total.get(a)! > share && ba / total.get(b)! > share) out.push([a, b]);
    }
  }
  return out;
}

/** Points inside the window, and lifetime. */
export function pointTotals(rows: { points: number; at: number }[], windowDays: number, now: number): { recent: number; lifetime: number } {
  const from = now - windowDays * 86_400_000;
  let recent = 0;
  let lifetime = 0;
  for (const r of rows) {
    lifetime += r.points;
    if (r.at >= from) recent += r.points;
  }
  return { recent: Math.max(0, recent), lifetime: Math.max(0, lifetime) };
}

// ── Splits ───────────────────────────────────────────────────────────────────────────────────────

/** Each person's share of a drop split between the dropper and `others` people. */
export function shareOf(value: number, others: number): number {
  if (!(value > 0) || others < 1) return 0;
  return Math.floor(value / (others + 1));
}

export const MAX_SPLIT_PEOPLE = 9;

/** gp as players write it: 1.2b, 350m, 75k, 1,500,000. Null when it isn't a number. */
export function parseGp(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const m = v.trim().toLowerCase().replace(/,/g, '').match(/^(\d+(?:\.\d+)?)\s*([kmb]?)(?:gp)?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  const n = Math.round(Number(m[1]) * mult);
  return Number.isFinite(n) && n <= 100_000_000_000 ? n : null;
}

/** 1.2b, 350m, 75k: a gp figure for a line of text. */
export function gpText(n: number): string {
  const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e9) return `${trim(n / 1e9)}b`;
  if (n >= 1e6) return `${trim(n / 1e6)}m`;
  if (n >= 1e3) return `${trim(n / 1e3)}k`;
  return String(n);
}

/** A source's line in the ledger, for members and staff. */
export function sourceLabel(s: string): string {
  switch (s) {
    case 'event':
      return 'Played a clan event';
    case 'top3':
      return 'Top 3 team';
    case 'tile':
      return 'Tiles with the team';
    case 'week':
      return 'Active week';
    case 'weekly':
      return 'Top 10 in SOTW or BOTW';
    case 'thanks':
      return 'Thanked';
    case 'staff':
      return 'From staff';
    default:
      return s;
  }
}
