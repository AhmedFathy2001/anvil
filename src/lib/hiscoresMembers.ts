// MEMBERS NOT ON ANVIL YET: the rules for reading the hiscores of a clan's roster names that have no
// Anvil account behind them.
//
// We know who is in a clan from the plugin's in-game roster read. For a name nobody has claimed, the
// only thing Anvil can know is what the official Jagex hiscores say, and only from the day we first
// read them: the hiscores are totals as of now, with no history. The rules we keep:
//
//   Source      Only the official Jagex hiscores (lib/hiscores). No other tracker's data.
//   Who         Only names Anvil already has a reason to know: clan rosters the plugin read, event
//               entrants, names people looked up. Nothing is crawled.
//   How often   Active names and busier clans first; a quiet name is read once a week at most.
//               Spread over the sweep's shared budget, behind every competition read.
//   Keep        The latest reading plus one point a week (`thinToWeekly`).
//   Mostly not public  Seen inside their own clan only: no page, search result or card until they
//               join (lib/clanInsider, lib/apexProfiles, /api/players/search). One exception: the
//               Hall of Records ranks them by XP gained when their clan is verified and publicly
//               listed (lib/clanLeaderboard rankedInHall).
//   Off switch  A clan can turn it off (HISCORES_MEMBERS_KEY). A person can ask to be left out
//               (accounts.hiscores_opt_out_at) and their readings are dropped.
//   Leaving     Off the roster read means the readings stop, and they are deleted 30 days after the
//               last one (`readingsExpired`).
//   Competitions  Their readings count in Skill and Boss of the Week while the clan allows it
//               (HISCORES_IN_COMPETITIONS_KEY), marked as hiscores. Bingo tiles still need the plugin.
//
// "On Anvil" is a CLAIMED account (accounts.claimed_at): a signed-in person proved it is theirs.
//
// PURE: no imports at all, so tests/hiscores-members.test.ts runs it without a database.

const DAY = 86_400_000;

/** Clan setting: read the hiscores for roster names not on Anvil. On unless the clan turns it off. */
export const HISCORES_MEMBERS_KEY = 'hiscores_members';
/** Clan setting: let those readings count in Skill and Boss of the Week. On unless turned off. */
export const HISCORES_IN_COMPETITIONS_KEY = 'hiscores_in_competitions';

/** A boolean clan setting that is on until the clan says otherwise ('true' / 'false', as ToggleSetting stores it). */
export function settingOn(raw: string | null | undefined): boolean {
  if (raw == null || raw === '') return true;
  return raw === 'true' || raw === '1';
}

export interface NotOnAnvilDetail {
  accountId: number;
  accountType: string | null;
  /** When they joined the clan in game, else when Anvil first saw the seat. 'YYYY-MM-DD'. */
  inClanSince: string | null;
  /** The first day we hold a reading for. */
  firstReadDay: string | null;
  /** The last time the sweep asked the hiscores about them. */
  polledAt: string | null;
  totalLevel: number | null;
  /** XP gained over the last seven days of readings. */
  xpWeek: number | null;
  topBoss: { label: string; kc: number } | null;
  clues: number | null;
  optedOut: boolean;
  /** We hold a reading: the sweep has a total XP for them. */
  hasReading: boolean;
}

/** What the members page hands the list for its names not on Anvil (insiders only). */
export interface HiscoresRosterView {
  counts: SourceCounts;
  /** By SEAT id. */
  bySeat: Record<number, { source: MemberSource }>;
  /** By ACCOUNT id, names not on Anvil only. */
  details: Record<number, NotOnAnvilDetail>;
  clanName: string;
  /** Where an invite sends them: the clan's own page. */
  inviteUrl: string;
  /** The viewer may leave a name out, or read it again (clan staff). */
  canLeaveOut: boolean;
  /** "Shows up once they join": label and a game icon each. */
  locked: { label: string; icon: string }[];
  /** The clan reads names not on Anvil (HISCORES_MEMBERS_KEY). */
  readsOn: boolean;
}

// ── Who is what on the members list ────────────────────────────────────────────────────────────

/**
 *   anvil     on Anvil: everything counts (plugin drops, log, PBs, bingo)
 *   hiscores  not on Anvil, read from the hiscores: XP and kills only
 *   unranked  not on Anvil and not on the hiscores (yet)
 *   off       not on Anvil and not read: the clan turned reading off, or they asked to be left out
 */
export type MemberSource = 'anvil' | 'hiscores' | 'unranked' | 'off';

export interface MemberSourceInput {
  claimed: boolean;
  /** accounts.status: 'unranked' when the hiscores answered "not found". */
  status: string;
  /** We hold a reading for them (a total XP or a snapshot). */
  hasReading: boolean;
  /** The clan reads the hiscores for names not on Anvil (HISCORES_MEMBERS_KEY). */
  clanReads: boolean;
  optedOut: boolean;
}

export function memberSource(m: MemberSourceInput): MemberSource {
  if (m.claimed) return 'anvil';
  if (!m.clanReads || m.optedOut) return 'off';
  if (m.status === 'unranked' || !m.hasReading) return 'unranked';
  return 'hiscores';
}

export interface SourceCounts {
  total: number;
  anvil: number;
  hiscores: number;
  unranked: number;
  off: number;
}

export function sourceCounts(rows: { source: MemberSource }[]): SourceCounts {
  const out: SourceCounts = { total: rows.length, anvil: 0, hiscores: 0, unranked: 0, off: 0 };
  for (const r of rows) out[r.source]++;
  return out;
}

/** "112 on Anvil, 46 from the hiscores, 2 not on the hiscores" — only the parts that are there. */
export function sourceSummary(c: SourceCounts): string {
  const parts: string[] = [`${c.anvil.toLocaleString('en-US')} on Anvil`];
  if (c.hiscores) parts.push(`${c.hiscores.toLocaleString('en-US')} from the hiscores`);
  if (c.unranked) parts.push(`${c.unranked.toLocaleString('en-US')} not on the hiscores`);
  if (c.off) parts.push(`${c.off.toLocaleString('en-US')} not read`);
  return parts.join(', ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'YYYY-MM-DD' (or an ISO time) → "Sep 9". Empty for anything unreadable. */
export function shortDay(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? '');
  if (!m) return '';
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
}

/** 'YYYY-MM-DD' → "9 September". */
export function longDay(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? '');
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS_LONG[Number(m[2]) - 1]}`;
}

/** 'YYYY-MM-DD' → "March". */
export function monthOf(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(day ?? '');
  return m ? MONTHS_LONG[Number(m[2]) - 1] : '';
}

/** The members list's "Counted from" words for one row. */
export function countedFrom(source: MemberSource, firstReadDay: string | null): string {
  switch (source) {
    case 'anvil':
      return 'Anvil, everything';
    case 'hiscores':
      return firstReadDay ? `Hiscores since ${shortDay(firstReadDay)}` : 'Hiscores';
    case 'unranked':
      return 'Not ranked on the hiscores';
    case 'off':
      return 'Not read';
  }
}

/** "2 days ago" / "today" / "3 weeks ago", for "Read from the hiscores …". */
export function agoWords(iso: string | null | undefined, now: number): string | null {
  const t = parseTime(iso);
  if (t == null) return null;
  const days = Math.floor((now - t) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 9) return `${weeks} weeks ago`;
  const months = Math.floor(days / 30);
  return `${months} months ago`;
}

/** Times in this database come two ways (lib/dbTime): ISO, and 'YYYY-MM-DD HH:MM:SS' in UTC. */
export function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  return Number.isNaN(t) ? null : t;
}

// ── Who gets read ──────────────────────────────────────────────────────────────────────────────

/**
 * May the sweep read this roster seat? Claimed accounts always (they are on Anvil). An unclaimed one
 * only on a live MEMBER seat (the roster read put them there), while their clan reads hiscores and
 * they have not asked to be left out. Guests and event seats come in through what they entered,
 * never as roster filler.
 */
export function rosterSeatReadable(s: {
  claimed: boolean;
  kind: string;
  left: boolean;
  clanReads: boolean;
  optedOut: boolean;
}): boolean {
  if (s.left || s.kind !== 'member') return false;
  if (s.claimed) return true;
  return s.clanReads && !s.optedOut;
}

/** May a weekly competition enter this seat? Unclaimed names only while the clan allows it. */
export function competitionMayEnter(s: { claimed: boolean; clanReads: boolean; clanCompetitions: boolean; optedOut: boolean }): boolean {
  if (s.claimed) return true;
  return s.clanReads && s.clanCompetitions && !s.optedOut;
}

// ── How often ──────────────────────────────────────────────────────────────────────────────────

/** A name whose hiscores moved within this long is active; otherwise quiet. */
export const ACTIVE_WITHIN_MS = 7 * DAY;
/** A quiet name not on Anvil is read at most this often. */
export const QUIET_RECHECK_MS = 7 * DAY;

export function isActiveName(changedAt: string | null | undefined, now: number): boolean {
  const t = parseTime(changedAt);
  return t != null && now - t < ACTIVE_WITHIN_MS;
}

/**
 * Is a hiscores-only name due a read this tick, on top of the sweep's own ladder (`ladderDue`)?
 * Never read: yes. Active: the ladder decides. Quiet: at most once a week.
 */
export function hiscoresOnlyDue(
  e: { ladderDue: boolean; polledAt: string | null | undefined; changedAt: string | null | undefined },
  now: number,
): boolean {
  if (!e.ladderDue) return false;
  const polled = parseTime(e.polledAt);
  if (polled == null) return true;
  if (isActiveName(e.changedAt, now)) return true;
  return now - polled >= QUIET_RECHECK_MS;
}

/** A looked-up name is read at most this often: a little under a day, so the hour can drift. */
export const TRACKED_RECHECK_MS = 20 * 3_600_000;

/** Is a looked-up name (lib/trackedNames) due? Once a day while it plays, once a week while quiet. */
export function trackedDue(
  e: { ladderDue: boolean; polledAt: string | null | undefined; changedAt: string | null | undefined },
  now: number,
): boolean {
  const polled = parseTime(e.polledAt);
  if (polled != null && now - polled < TRACKED_RECHECK_MS) return false;
  return hiscoresOnlyDue(e, now);
}

/**
 * How busy each clan is: the share of its read seats whose hiscores moved in the last week. Used to
 * put busier clans' names first in the roster queue.
 */
export function clanBusyness(seats: { clanId: number; changedAt: string | null | undefined }[], now: number): Map<number, number> {
  const tally = new Map<number, { on: number; all: number }>();
  for (const s of seats) {
    const t = tally.get(s.clanId) ?? { on: 0, all: 0 };
    t.all++;
    if (isActiveName(s.changedAt, now)) t.on++;
    tally.set(s.clanId, t);
  }
  return new Map([...tally].map(([id, t]) => [id, t.all ? t.on / t.all : 0]));
}

export interface FillerOrderEntry {
  /** We hold no reading for them at all. */
  neverSeen: boolean;
  /** Their hiscores moved in the last week. */
  active: boolean;
  /** lib clanBusyness of their clan, 0..1. */
  busy: number;
  nextDueAt: string | null;
}

/**
 * The order the roster queue is read in: never-read first (one read and they settle), then active
 * names, then busier clans, then whoever has waited longest.
 */
export function fillerOrder(a: FillerOrderEntry, b: FillerOrderEntry): number {
  if (a.neverSeen !== b.neverSeen) return a.neverSeen ? -1 : 1;
  if (a.active !== b.active) return a.active ? -1 : 1;
  if (a.busy !== b.busy) return b.busy - a.busy;
  return (a.nextDueAt ?? '').localeCompare(b.nextDueAt ?? '');
}

// ── What we keep ───────────────────────────────────────────────────────────────────────────────

/** Readings stop when a name stops being read; they are deleted this long after the last one. */
export const RETENTION_MS = 30 * DAY;

/**
 * Are this account's readings past keeping? Only ever for an account nobody claimed, that nothing
 * reads any more (off the roster, the clan switched reading off, nothing entered), and whose last
 * reading is over 30 days old.
 */
export function readingsExpired(a: { claimed: boolean; readNow: boolean; polledAt: string | null | undefined }, now: number): boolean {
  if (a.claimed || a.readNow) return false;
  const t = parseTime(a.polledAt);
  if (t == null) return true;
  return now - t > RETENTION_MS;
}

/** The Monday (UTC) of the ISO week a 'YYYY-MM-DD' day falls in. */
export function weekOf(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * DAY).toISOString().slice(0, 10);
}

export interface DailyRow {
  id: number;
  day: string;
  xpGained: number;
  ehpMilliGained: number;
  ehbMilliGained: number;
  /** JSON `{ skills: {...}, bosses: {...} }` of what moved that day, or null. */
  deltas: string | null;
}

export interface ThinPlan {
  /** The one row kept per past week, with the week's gains summed into it. */
  updates: { id: number; xpGained: number; ehpMilliGained: number; ehbMilliGained: number; deltas: string | null }[];
  deleteIds: number[];
}

function parseDeltas(raw: string | null): Record<string, Record<string, number>> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/**
 * Recent weeks keep their days: a Skill or Boss of the Week draws its day-by-day from them, and a
 * week rarely starts on a Monday. Folding starts this many whole weeks back.
 */
export const DAILY_WEEKS_KEPT = 4;

/**
 * One point a week: every finished week's daily rows fold into that week's LAST row (its totals are
 * the week's end), with the week's gains summed so weekly, monthly and yearly sums stay right. The
 * current week and the DAILY_WEEKS_KEPT before it are left alone. A week with one row needs nothing.
 */
export function thinToWeekly(rows: DailyRow[], today: string, keepWeeks = DAILY_WEEKS_KEPT): ThinPlan {
  const current = new Date(Date.parse(`${weekOf(today)}T00:00:00Z`) - keepWeeks * 7 * DAY).toISOString().slice(0, 10);
  const byWeek = new Map<string, DailyRow[]>();
  for (const r of rows) {
    const w = weekOf(r.day);
    if (w >= current) continue;
    byWeek.set(w, [...(byWeek.get(w) ?? []), r]);
  }
  const plan: ThinPlan = { updates: [], deleteIds: [] };
  for (const group of byWeek.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.day.localeCompare(b.day));
    const keep = group[group.length - 1];
    const merged: Record<string, Record<string, number>> = {};
    let xp = 0;
    let ehp = 0;
    let ehb = 0;
    for (const r of group) {
      xp += r.xpGained;
      ehp += r.ehpMilliGained;
      ehb += r.ehbMilliGained;
      for (const [kind, metrics] of Object.entries(parseDeltas(r.deltas))) {
        if (!metrics || typeof metrics !== 'object') continue;
        const into = (merged[kind] ??= {});
        for (const [k, v] of Object.entries(metrics)) if (typeof v === 'number') into[k] = (into[k] ?? 0) + v;
      }
    }
    plan.updates.push({
      id: keep.id,
      xpGained: xp,
      ehpMilliGained: ehp,
      ehbMilliGained: ehb,
      deltas: Object.keys(merged).length ? JSON.stringify(merged) : null,
    });
    for (const r of group) if (r.id !== keep.id) plan.deleteIds.push(r.id);
  }
  return plan;
}

// ── Not public ─────────────────────────────────────────────────────────────────────────────────

/** May someone OUTSIDE the clan be shown this character's name or page? Only once they are on Anvil. */
export function outsiderMayName(c: { claimed: boolean }): boolean {
  return c.claimed;
}

/** One spelling per character name, as lib/rosterVisibility rsnKey. Repeated here to stay import-free. */
function nameKey(rsn: string): string {
  return rsn.trim().toLowerCase().replace(/[\s_ -]+/g, ' ');
}

const NAME_FIELDS = new Set(['rsn', 'who', 'name']);

/**
 * The same value with every hidden name replaced by "Clan member 1", "Clan member 2"… however deep.
 *
 * For a page an outsider may read whose rows rank people (a competition's standings): dropping the
 * rows would hand somebody else their place, so the row stays and only the name goes. Replaces a
 * string under an `rsn` / `who` / `name` key, and any string element of an array (day leaders),
 * when it IS a hidden name. The numbering is stable within one call.
 */
export function maskHiddenNames<T>(value: T, hidden: ReadonlySet<string>): T {
  if (hidden.size === 0) return value;
  const labels = new Map<string, string>();
  const label = (s: string): string => {
    const k = nameKey(s);
    let l = labels.get(k);
    if (!l) {
      l = `Clan member ${labels.size + 1}`;
      labels.set(k, l);
    }
    return l;
  };
  const isHidden = (s: unknown): s is string => typeof s === 'string' && hidden.has(nameKey(s));
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((el) => (isHidden(el) ? label(el) : walk(el)));
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, NAME_FIELDS.has(k) && isHidden(x) ? label(x) : walk(x)]),
      );
    }
    return v;
  };
  return walk(value) as T;
}

// ── When they join ─────────────────────────────────────────────────────────────────────────────

/** Whole weeks between the first reading and the claim, or null when there is nothing worth saying. */
export function countingWeeks(firstReadDay: string | null, claimedAt: string | null): number | null {
  const from = parseTime(firstReadDay ? `${firstReadDay.slice(0, 10)}T00:00:00Z` : null);
  const to = parseTime(claimedAt);
  if (from == null || to == null || to <= from) return null;
  const weeks = Math.floor((to - from) / (7 * DAY));
  return weeks >= 1 ? weeks : null;
}

/** The card shows for this long after the claim. */
export const CARRY_OVER_CARD_MS = 30 * DAY;

/**
 * The text "Copy an invite" puts on the clipboard: who it is for, where to go, and what is waiting.
 */
export function inviteText(i: { rsn: string; clanName: string; url: string; since: string | null }): string {
  const waiting = i.since
    ? `Your XP and kills since ${longDay(i.since)} are already counted from the hiscores and move to your profile when you verify.`
    : 'Your XP and kills start counting the moment you verify.';
  return [
    `Hey ${i.rsn}, ${i.clanName} runs its events and competitions on Anvil.`,
    `Sign in at ${i.url} and verify ${i.rsn} in game with the Anvil plugin from the RuneLite Plugin Hub.`,
    waiting,
    'From then on your drops, pets, collection log and PBs count too.',
  ].join(' ');
}
