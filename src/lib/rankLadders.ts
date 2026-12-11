// Rank-ups: ladders of ranks, what each rank needs, what it takes to keep one, and who is ready.
//
// Pure. Facts are gathered in lib/rankLaddersDb; this file only says what they mean.
//
// A clan has one or more ladders. An in-game ladder follows the roster's rank titles: Anvil lists
// who is ready and staff promote them in game (the roster then shows the new rank). A Discord ladder
// is Anvil's own: approving gives the rank's Discord role, and can be set to do that by itself.
//
// Each rank's needs are "all of these" plus any number of "any N of these" groups. A need staff
// have to tick (or a gear check staff decide) never blocks the list: the person shows as "Staff
// check" instead of "Ready".

export const RANK_LADDERS_KEY = 'rank_ladders';
export const MAX_LADDERS = 5;
export const MAX_RANKS = 20;
export const MAX_REQS = 25;
export const MAX_GROUPS = 5;
export const MAX_WINDOW_DAYS = 365;

export type ReqType =
  | 'level'
  | 'total'
  | 'xp'
  | 'kc'
  | 'ehp'
  | 'ehb'
  | 'xpGained'
  | 'ehpGained'
  | 'ehbGained'
  | 'clogSlots'
  | 'clogItem'
  | 'days'
  | 'streak'
  | 'events'
  | 'wins'
  | 'pb'
  | 'staff'
  | 'counter'
  | 'gear'
  | 'points'
  | 'splits';

export const REQ_TYPES: readonly ReqType[] = [
  'level', 'total', 'xp', 'kc', 'ehp', 'ehb', 'xpGained', 'ehpGained', 'ehbGained',
  'clogSlots', 'clogItem', 'days', 'streak', 'events', 'wins', 'pb', 'staff', 'counter', 'gear', 'points', 'splits',
];

/** What a splits need counts: splits given, gp given in them, or shares received (confirmed only). */
export type SplitKey = 'given' | 'gp' | 'got';

/** One line of a gear check: any of `options` counts; what happens when none is there. */
export interface GearLine {
  /** What the line is, as staff named it: a slot ("Body") or anything ("Spec weapon"). */
  slot: string;
  /** Item ids, any of which counts. Variants, kits and charged forms count automatically. */
  options: number[];
  rule: 'must' | 'can_miss' | 'staff';
}

export interface GearSpec {
  lines: GearLine[];
  /** How many "can be missing" lines may be missing and it still passes. */
  allowMissing: number;
  /** More than that missing: a staff decision, or not yet. */
  beyond: 'staff' | 'no';
}

export interface Req {
  id: string;
  type: ReqType;
  /** The number to reach (a PB: seconds to beat). */
  n: number;
  /** A skill (level, xp), a boss (kc), a PB activity, a counter's key, what a splits need counts (SplitKey). */
  key?: string;
  /** A clog item id. */
  itemId?: number;
  /** Shown to members and staff where the type alone doesn't say it (an item, a staff check, a counter). */
  label?: string;
  /** Gains, events and splits: counted over the last this many days. 0 = ever (events and splits only). */
  days?: number;
  /** PBs: team size, 0 = any. */
  teamSize?: number;
  /** Gear checks: the lines (lib/rankGear). Checked from a bank read the member allowed. */
  gear?: GearSpec;
}

export interface ReqGroup {
  need: number;
  of: Req[];
}

export interface Needs {
  all: Req[];
  any: ReqGroup[];
}

export interface Rank {
  id: string;
  /** On an in-game ladder, the rank title as the roster shows it. */
  name: string;
  /** The Discord role this rank gives (Discord ladders), or none. */
  roleId: string | null;
  /** Given by staff only: never listed as "ready". */
  staffOnly: boolean;
  needs: Needs;
  /** To keep this rank, checked on review day. Empty: kept for good. */
  keep: Req[];
}

export interface Ladder {
  id: string;
  name: string;
  kind: 'ingame' | 'discord';
  /** Lowest first. */
  ranks: Rank[];
  /** 0 = Sunday. */
  reviewDay: number;
  /** UTC hour of the review. */
  reviewHour: number;
  /** Discord ladders: give the role as soon as someone is ready, without waiting for staff. */
  auto: boolean;
  /** Reviews missed in a row before a slipped member is listed to drop a rank. */
  dropAfter: number;
}

// ── Cleaning what staff save ────────────────────────────────────────────────────────────────────

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : d;
  return Math.max(lo, Math.min(hi, n));
};
const idOf = (v: unknown) => (typeof v === 'string' && /^[a-z0-9]{1,16}$/i.test(v) ? v : Math.random().toString(36).slice(2, 10));
const NEEDS_KEY: ReadonlySet<ReqType> = new Set(['level', 'xp', 'kc', 'pb', 'counter']);
const WINDOWED: ReadonlySet<ReqType> = new Set(['xpGained', 'ehpGained', 'ehbGained', 'events', 'splits']);

export function cleanReq(raw: unknown): Req | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const type = r.type as ReqType;
  if (!REQ_TYPES.includes(type)) return null;
  const out: Req = { id: idOf(r.id), type, n: int(r.n, 0, 2_000_000_000, 1) };
  if (NEEDS_KEY.has(type)) {
    const key = str(r.key, 60);
    if (!key) return null;
    out.key = key;
  }
  if (type === 'clogItem') {
    const itemId = int(r.itemId, 0, 100_000_000, 0);
    if (!itemId) return null;
    out.itemId = itemId;
    out.n = 1;
  }
  if (type === 'staff') out.n = 1;
  if (type === 'level') out.n = int(r.n, 1, 99, 70);
  const label = str(r.label, 80);
  if (label) out.label = label;
  if ((type === 'staff' || type === 'counter') && !out.label) return null;
  if (type === 'splits') out.key = r.key === 'gp' || r.key === 'got' ? r.key : 'given';
  if (WINDOWED.has(type)) out.days = int(r.days, type === 'events' || type === 'splits' ? 0 : 1, MAX_WINDOW_DAYS, type === 'splits' ? 0 : 30);
  if (type === 'pb') out.teamSize = int(r.teamSize, 0, 8, 0);
  if (type === 'gear') {
    const g = (r.gear && typeof r.gear === 'object' ? r.gear : {}) as Record<string, unknown>;
    const lines: GearLine[] = (Array.isArray(g.lines) ? g.lines : [])
      .map((x) => {
        const l = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        const options = [...new Set((Array.isArray(l.options) ? l.options : []).filter((n): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 100_000))].slice(0, 12);
        const slot = str(l.slot, 40);
        if (!slot || !options.length) return null;
        return { slot, options, rule: l.rule === 'can_miss' || l.rule === 'staff' ? l.rule : 'must' } as GearLine;
      })
      .filter((l): l is GearLine => !!l)
      .slice(0, 20);
    if (!lines.length) return null;
    out.n = 1;
    out.label = out.label || 'Gear check';
    out.gear = { lines, allowMissing: int(g.allowMissing, 0, 20, 0), beyond: g.beyond === 'no' ? 'no' : 'staff' };
  }
  return out;
}

function cleanReqs(raw: unknown, max = MAX_REQS): Req[] {
  return Array.isArray(raw) ? raw.map(cleanReq).filter((r): r is Req => !!r).slice(0, max) : [];
}

export function cleanNeeds(raw: unknown): Needs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const any = Array.isArray(r.any)
    ? r.any
        .map((g) => {
          const of = cleanReqs((g as { of?: unknown })?.of);
          return of.length ? { need: int((g as { need?: unknown })?.need, 1, of.length, 1), of } : null;
        })
        .filter((g): g is ReqGroup => !!g)
        .slice(0, MAX_GROUPS)
    : [];
  return { all: cleanReqs(r.all), any };
}

export function cleanLadder(raw: unknown): Ladder | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = str(r.name, 60);
  if (!name) return null;
  const seen = new Set<string>();
  const ranks: Rank[] = (Array.isArray(r.ranks) ? r.ranks : [])
    .map((x) => {
      const k = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const rname = str(k.name, 40);
      if (!rname || seen.has(rname.toLowerCase())) return null;
      seen.add(rname.toLowerCase());
      return {
        id: idOf(k.id),
        name: rname,
        roleId: typeof k.roleId === 'string' && /^\d{5,25}$/.test(k.roleId) ? k.roleId : null,
        staffOnly: k.staffOnly === true,
        needs: cleanNeeds(k.needs),
        keep: cleanReqs(k.keep, 10),
      };
    })
    .filter((x): x is Rank => !!x)
    .slice(0, MAX_RANKS);
  const kind = r.kind === 'discord' ? 'discord' : 'ingame';
  return {
    id: idOf(r.id),
    name,
    kind,
    ranks,
    reviewDay: int(r.reviewDay, 0, 6, 0),
    reviewHour: int(r.reviewHour, 0, 23, 18),
    auto: kind === 'discord' && r.auto === true,
    dropAfter: int(r.dropAfter, 1, 6, 2),
  };
}

export function parseLadders(raw: string | null | undefined): Ladder[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.map(cleanLadder).filter((l): l is Ladder => !!l).slice(0, MAX_LADDERS) : [];
  } catch {
    return [];
  }
}

/** Every req on a ladder, rank needs and keep rules alike. */
export function ladderReqs(l: Ladder): Req[] {
  return l.ranks.flatMap((r) => [...r.needs.all, ...r.needs.any.flatMap((g) => g.of), ...r.keep]);
}

// ── Facts and checking them ─────────────────────────────────────────────────────────────────────

export interface SeatFacts {
  skills: Record<string, { level: number; xp: number }>;
  bosses: Record<string, number>;
  ehp: number;
  ehb: number;
  /** `${type}:${days}` → amount gained (xp, or hours for ehp/ehb). */
  gained: Record<string, number>;
  clogSlots: number;
  clogItems: Set<number>;
  daysInClan: number;
  streakWeeks: number;
  /** days window (0 = ever) → events played in this clan. */
  events: Record<number, number>;
  wins: number;
  /** `${activity}|${teamSize}` → best time in seconds. teamSize 0 holds the best at any size. */
  pbs: Record<string, number>;
  /** Staff ticks, by req id. */
  ticks: Set<string>;
  counters: Record<string, number>;
  /** Gear checks with a valid stamp, by req id (lib/rankGear). Missing: not checked yet. */
  gear: Record<string, 'yes' | 'no' | 'staff'>;
  /** Clan points inside the clan's window (lib/clanPoints). */
  points: number;
  /** `${SplitKey}:${days}` → confirmed splits (lib/clanSplitsDb). */
  splits: Record<string, number>;
}

export function emptyFacts(): SeatFacts {
  return { skills: {}, bosses: {}, ehp: 0, ehb: 0, gained: {}, clogSlots: 0, clogItems: new Set(), daysInClan: 0, streakWeeks: 0, events: {}, wins: 0, pbs: {}, ticks: new Set(), counters: {}, gear: {}, points: 0, splits: {} };
}

export interface ReqResult {
  req: Req;
  /** true met, false not, null waiting on staff. */
  met: boolean | null;
  have: number;
}

export function checkReq(req: Req, f: SeatFacts): ReqResult {
  const at = (have: number, met = have >= req.n): ReqResult => ({ req, met, have });
  switch (req.type) {
    case 'level':
      return at(f.skills[req.key ?? '']?.level ?? 1);
    case 'total':
      return at(f.skills.overall?.level ?? 0);
    case 'xp':
      return at(f.skills[req.key ?? '']?.xp ?? 0);
    case 'kc':
      return at(f.bosses[req.key ?? ''] ?? 0);
    case 'ehp':
      return at(Math.floor(f.ehp));
    case 'ehb':
      return at(Math.floor(f.ehb));
    case 'xpGained':
    case 'ehpGained':
    case 'ehbGained':
      return at(Math.floor(f.gained[`${req.type}:${req.days ?? 30}`] ?? 0));
    case 'clogSlots':
      return at(f.clogSlots);
    case 'clogItem':
      return at(f.clogItems.has(req.itemId ?? -1) ? 1 : 0);
    case 'days':
      return at(f.daysInClan);
    case 'streak':
      return at(f.streakWeeks);
    case 'events':
      return at(f.events[req.days ?? 0] ?? 0);
    case 'wins':
      return at(f.wins);
    case 'pb': {
      const t = f.pbs[`${req.key}|${req.teamSize ?? 0}`];
      return t == null ? { req, met: false, have: 0 } : { req, met: t <= req.n, have: t };
    }
    case 'staff':
      return { req, met: f.ticks.has(req.id) ? true : null, have: f.ticks.has(req.id) ? 1 : 0 };
    case 'counter':
      return at(f.counters[req.key ?? ''] ?? 0);
    case 'gear': {
      const g = f.gear[req.id];
      return { req, met: g === 'yes' ? true : g === 'staff' ? null : false, have: g === 'yes' ? 1 : 0 };
    }
    case 'points':
      return at(f.points);
    case 'splits':
      return at(f.splits[`${req.key ?? 'given'}:${req.days ?? 0}`] ?? 0);
  }
}

export interface NeedsResult {
  /** Every automatic need met. */
  auto: boolean;
  /** Met outright, staff checks included. */
  met: boolean;
  /** Automatic needs still missing (a group missing two counts two). */
  missing: number;
  /** How many needs there are, for "8 of 10". */
  total: number;
  done: number;
  parts: ReqResult[];
}

export function checkNeeds(needs: Needs, f: SeatFacts): NeedsResult {
  const parts: ReqResult[] = [];
  let missing = 0;
  let staffPending = false;
  let total = 0;
  let done = 0;
  for (const r of needs.all) {
    const c = checkReq(r, f);
    parts.push(c);
    total += 1;
    if (c.met === true) done += 1;
    else if (c.met === null) staffPending = true;
    else missing += 1;
  }
  for (const g of needs.any) {
    const cs = g.of.map((r) => checkReq(r, f));
    parts.push(...cs);
    total += g.need;
    const yes = cs.filter((c) => c.met === true).length;
    const waiting = cs.filter((c) => c.met === null).length;
    done += Math.min(g.need, yes);
    // Short of the group: staff checks may cover the rest, anything they can't is missing.
    const short = Math.max(0, g.need - yes);
    if (short > 0 && waiting >= short) staffPending = true;
    else if (short > 0) missing += short - waiting;
  }
  return { auto: missing === 0, met: missing === 0 && !staffPending, missing, total, done, parts };
}

export type Standing = 'ready' | 'staff' | 'almost' | 'none';

export function standingOf(r: NeedsResult): Standing {
  if (r.met) return 'ready';
  if (r.auto) return 'staff';
  if (r.missing === 1 || (r.total >= 5 && r.done / r.total >= 0.8)) return 'almost';
  return 'none';
}

/** Where a rank title sits on the ladder: its index, or -1 when it isn't on it. */
export function rankIndex(l: Ladder, current: string | null): number {
  if (!current) return -1;
  const norm = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, ' ');
  if (l.kind === 'discord') return l.ranks.findIndex((r) => r.id === current);
  return l.ranks.findIndex((r) => norm(r.name) === norm(current));
}

export interface SeatPlan {
  /** Index of the rank they hold, -1 for none. */
  at: number;
  /** The rank they're up for: the highest they fully meet above theirs, else the next one up. */
  target: number | null;
  standing: Standing;
  result: NeedsResult | null;
  /** The keep rules of the rank they hold, when they fail one. */
  slipped: ReqResult[];
}

export function planSeat(l: Ladder, current: string | null, f: SeatFacts): SeatPlan {
  const at = rankIndex(l, current);
  // A member on a rank the ladder doesn't list (a custom title above it) isn't moved by it.
  if (current && at === -1 && l.kind === 'ingame') return { at, target: null, standing: 'none', result: null, slipped: [] };
  const above = l.ranks.map((r, i) => ({ r, i })).filter(({ r, i }) => i > at && !r.staffOnly);
  let target: number | null = null;
  let result: NeedsResult | null = null;
  for (const { r, i } of above) {
    const res = checkNeeds(r.needs, f);
    if (res.met || (target === null && res.auto)) {
      target = i;
      result = res;
    }
    if (!res.auto) break; // can't skip past a rank they don't meet
  }
  if (target === null && above.length > 0) {
    target = above[0].i;
    result = checkNeeds(above[0].r.needs, f);
  }
  const slipped = at >= 0 ? l.ranks[at].keep.map((r) => checkReq(r, f)).filter((c) => c.met === false) : [];
  return { at, target, standing: result ? standingOf(result) : 'none', result, slipped };
}

// ── Review day ──────────────────────────────────────────────────────────────────────────────────

/** The most recent review time at or before `now` (UTC). */
export function lastReviewAt(l: Pick<Ladder, 'reviewDay' | 'reviewHour'>, now: number): number {
  const d = new Date(now);
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), l.reviewHour);
  const back = (d.getUTCDay() - l.reviewDay + 7) % 7;
  let at = t - back * 86_400_000;
  if (at > now) at -= 7 * 86_400_000;
  return at;
}

export type ReviewStatus = 'ready' | 'staff' | 'almost' | 'slipped' | 'drop';

export interface ReviewEntry {
  seatId: number;
  rsn: string;
  from: string | null;
  to: string | null;
  status: ReviewStatus;
  /** What's still missing, in words, for staff. */
  missing: string[];
  /** Staff's call: approved, declined, or still open. */
  decision?: 'approved' | 'declined' | 'done';
}

/** Plain words for one need, for the member's progress and staff's list. */
export function reqWords(r: Req, labels: { skill?: (k: string) => string; boss?: (k: string) => string } = {}): string {
  const sk = (k?: string) => (k ? labels.skill?.(k) ?? k : '');
  const bo = (k?: string) => (k ? labels.boss?.(k) ?? k : '');
  const win = r.days ? ` in ${r.days} days` : '';
  switch (r.type) {
    case 'level':
      return `${r.n} ${sk(r.key)}`;
    case 'total':
      return `${r.n} total level`;
    case 'xp':
      return `${r.n.toLocaleString('en')} ${sk(r.key)} xp`;
    case 'kc':
      return `${r.n} ${bo(r.key)} kills`;
    case 'ehp':
      return `${r.n} EHP`;
    case 'ehb':
      return `${r.n} EHB`;
    case 'xpGained':
      return `${r.n.toLocaleString('en')} xp gained${win}`;
    case 'ehpGained':
      return `${r.n} EHP gained${win}`;
    case 'ehbGained':
      return `${r.n} EHB gained${win}`;
    case 'clogSlots':
      return `${r.n} collection log slots`;
    case 'clogItem':
      return r.label ? `${r.label} in the collection log` : 'An item in the collection log';
    case 'days':
      return `${r.n} days in the clan`;
    case 'streak':
      return `${r.n}-week activity streak`;
    case 'events':
      return `${r.n} clan event${r.n === 1 ? '' : 's'}${r.days ? win : ''}`;
    case 'wins':
      return `${r.n} event win${r.n === 1 ? '' : 's'}`;
    case 'pb': {
      const m = Math.floor(r.n / 60);
      const s = r.n % 60;
      return `${r.key} under ${m}:${String(s).padStart(2, '0')}${r.teamSize ? ` (${r.teamSize === 1 ? 'solo' : `team of ${r.teamSize}`})` : ''}`;
    }
    case 'staff':
      return r.label ?? 'Staff check';
    case 'counter':
      return `${r.n} ${r.label ?? r.key}`;
    case 'gear':
      return r.label ?? 'Gear check';
    case 'points':
      return `${r.n} clan points`;
    case 'splits': {
      const when = r.days ? ` in the last ${r.days} days` : '';
      if (r.key === 'gp') return `${gpWords(r.n)} given in splits the plugin saw${when}`;
      if (r.key === 'got') return `${r.n} split${r.n === 1 ? '' : 's'} received${when}`;
      return `${r.n} drop${r.n === 1 ? '' : 's'} split${when}`;
    }
  }
}

/** Every Discord role a Discord ladder gives: Anvil manages these in role sync. */
export function ladderRoleIds(ladders: Ladder[]): string[] {
  return ladders.filter((l) => l.kind === 'discord').flatMap((l) => l.ranks.map((r) => r.roleId).filter((id): id is string => !!id));
}

/** 1.2b, 350m, 75k. */
function gpWords(n: number): string {
  const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e9) return `${trim(n / 1e9)}b gp`;
  if (n >= 1e6) return `${trim(n / 1e6)}m gp`;
  if (n >= 1e3) return `${trim(n / 1e3)}k gp`;
  return `${n} gp`;
}
