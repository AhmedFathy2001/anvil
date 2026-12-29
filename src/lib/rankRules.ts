// Rank rules: "when someone's in-game rank is X (or higher), give them this Discord role" — and,
// as a suggestion an admin approves, a site staff role. Roles add up as people climb: passing a
// rank keeps the roles of every rule below it.
//
// The roster only knows a rank by its TITLE (clan_roster.rank; custom titles are common), so "or
// higher" needs an order. The clan keeps one — its rank ladder, top first — pre-filled from the
// standard OSRS order and whatever else its roster holds, and reorderable on the Roles page.
//
// Pure (no db): the Roles page, its API and role sync (lib/discord-roles) all read it.

export type StaffSuggestion = 'none' | 'editor' | 'moderator' | 'treasurer' | 'admin';
export const STAFF_LEVELS: readonly StaffSuggestion[] = ['none', 'editor', 'moderator', 'treasurer', 'admin'];

export interface RankRule {
  id: string;
  /** Normalised rank title (lower case, single spaces). */
  rank: string;
  /** 'up' = this rank or any above it on the ladder; 'eq' = exactly this rank. */
  mode: 'up' | 'eq';
  /** The Discord role to give. Null while the admin hasn't picked one. */
  roleId: string | null;
  /** Earned once, kept: a demotion doesn't take it back (leaving the clan still does). */
  keep: boolean;
  /** Site access this rank earns. */
  staff: StaffSuggestion;
  /**
   * true = give that site access on its own and take it back when the rank drops or they leave
   * (lib/rankStaffGrants). false = only suggest it for an admin to approve (the old behaviour).
   */
  staffAuto: boolean;
  /**
   * The rule's rank as the game numbers it, stamped when the rule is saved (lib/rankRules
   * RANK_NUMBERS_KEY). Automatic site access compares numbers, so renaming a title in game can't
   * hand anybody access. Null when the clan's plugin hasn't sent numbers yet.
   */
  rankNum: number | null;
  /**
   * The clan role of whoever made this rule automatic (or last changed it while automatic). A rule
   * never gives more than its author could give by hand (lib/rankStaffGrants mayAutoGrant), so an
   * automatic Admin rule needs the owner. Set by the server, never taken from the client.
   */
  autoBy: string | null;
}

export const RANK_RULES_KEY = 'discord_rank_rules';
export const RANK_ORDER_KEY = 'discord_rank_order';
/** 'false' = rule roles stay when a rank drops (except on leaving). Default: they are taken back. */
export const RANK_RULES_REMOVE_KEY = 'discord_rank_rules_remove';

/** Standard OSRS clan titles, highest first — the starting ladder. */
export const STANDARD_RANKS = ['owner', 'deputy owner', 'coordinator', 'overseer', 'general', 'captain', 'lieutenant', 'sergeant', 'corporal', 'recruit'];

export const MAX_RANK_RULES = 30;

export function normalizeRank(rank: string | null | undefined): string | null {
  if (typeof rank !== 'string') return null;
  const v = rank.trim().toLowerCase().replace(/[_\s]+/g, ' ');
  return v.length > 0 && v.length <= 60 ? v : null;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function parseRankRules(raw: unknown): RankRule[] {
  const v = parseJson(raw);
  if (!Array.isArray(v)) return [];
  const out: RankRule[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const rank = normalizeRank(typeof o.rank === 'string' ? o.rank : null);
    if (!rank) continue;
    let id = typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : `r${out.length + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    out.push({
      id,
      rank,
      mode: o.mode === 'eq' ? 'eq' : 'up',
      roleId: typeof o.roleId === 'string' && /^\d{5,25}$/.test(o.roleId) ? o.roleId : null,
      keep: o.keep === true,
      staff: STAFF_LEVELS.includes(o.staff as StaffSuggestion) ? (o.staff as StaffSuggestion) : 'none',
      staffAuto: o.staffAuto === true,
      rankNum: typeof o.rankNum === 'number' && Number.isInteger(o.rankNum) && o.rankNum >= -1 && o.rankNum <= 127 ? o.rankNum : null,
      autoBy: typeof o.autoBy === 'string' && ['owner', 'admin', 'treasurer', 'moderator', 'member'].includes(o.autoBy) ? o.autoBy : null,
    });
    if (out.length >= MAX_RANK_RULES) break;
  }
  return out;
}

export function parseRankOrder(raw: unknown): string[] {
  const v = parseJson(raw);
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const r of v) {
    const k = normalizeRank(typeof r === 'string' ? r : null);
    if (k && !out.includes(k)) out.push(k);
  }
  return out.slice(0, 100);
}

/**
 * The ladder to show and judge by: the clan's saved order, then any rank its roster holds that the
 * saved order hasn't placed yet (standard titles in their usual spot, custom ones by Discord role
 * position when known, else rarest first — the few holding a title are usually its senior ones).
 */
export function effectiveRankOrder(
  saved: string[],
  roster: { rank: string; count: number }[],
  rolePosition: (rank: string) => number | null = () => null,
): string[] {
  const order = [...saved];
  const missing = roster
    .map((r) => ({ ...r, rank: normalizeRank(r.rank) }))
    .filter((r): r is { rank: string; count: number } => !!r.rank && !order.includes(r.rank) && r.rank !== 'friend' && r.rank !== 'guest');
  const score = (r: { rank: string; count: number }) => {
    const std = STANDARD_RANKS.indexOf(r.rank);
    if (std !== -1) return 10_000 - std * 100;
    const pos = rolePosition(r.rank);
    if (pos != null) return 5_000 + pos;
    return 1_000 - Math.min(r.count, 999);
  };
  missing.sort((a, b) => score(b) - score(a));
  for (const m of missing) {
    // Slot a standard rank in beside its neighbours if the saved order has them; else append.
    const std = STANDARD_RANKS.indexOf(m.rank);
    if (std !== -1) {
      const below = STANDARD_RANKS.slice(std + 1).find((r) => order.includes(r));
      if (below) {
        order.splice(order.indexOf(below), 0, m.rank);
        continue;
      }
    }
    order.push(m.rank);
  }
  return order;
}

/** Does this rule cover someone holding `rank`? Unknown ranks only match exact rules. */
export function ruleMatches(rule: RankRule, rank: string | null, order: string[]): boolean {
  const k = normalizeRank(rank);
  if (!k) return false;
  if (k === rule.rank) return true;
  if (rule.mode === 'eq') return false;
  const held = order.indexOf(k);
  const at = order.indexOf(rule.rank);
  return held !== -1 && at !== -1 && held < at;
}

/** The highest of several ranks (one person, several accounts) by the ladder. */
export function highestRank(ranks: (string | null | undefined)[], order: string[]): string | null {
  let best: string | null = null;
  let bestIdx = Number.POSITIVE_INFINITY;
  for (const r of ranks) {
    const k = normalizeRank(r);
    if (!k) continue;
    const idx = order.indexOf(k);
    const score = idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    if (best === null || score < bestIdx) {
      best = k;
      bestIdx = score;
    }
  }
  return best;
}

export interface RuleOutcome {
  /** Roles this person should hold from the rules. */
  give: Set<string>;
  /** Every role the rules manage that may be taken back (rules marked keep excluded). */
  managed: Set<string>;
  /** The highest site access a matching rule suggests. */
  staff: StaffSuggestion;
}

export function applyRankRules(rules: RankRule[], order: string[], rank: string | null, removeOnDrop = true): RuleOutcome {
  const give = new Set<string>();
  const managed = new Set<string>();
  let staff: StaffSuggestion = 'none';
  for (const rule of rules) {
    if (!rule.roleId && rule.staff === 'none') continue;
    const hit = ruleMatches(rule, rank, order);
    if (rule.roleId) {
      if (hit) give.add(rule.roleId);
      if (removeOnDrop && !rule.keep) managed.add(rule.roleId);
    }
    if (hit && STAFF_LEVELS.indexOf(rule.staff) > STAFF_LEVELS.indexOf(staff)) staff = rule.staff;
  }
  // A role a kept rule gives is never taken back, even if another rule also manages it.
  for (const rule of rules) if (rule.keep && rule.roleId) managed.delete(rule.roleId);
  return { give, managed, staff };
}

// ---- In-game rank numbers -------------------------------------------------------------------------

/**
 * The clan's titles with their in-game rank numbers, as the plugin's roster sync reads them
 * (RuneLite ClanRank: higher = more senior; deputy owner 125, owner 126). One clan maps each title
 * to one rank, so this is per clan, not per member. Stored as JSON {title: number}.
 */
export const RANK_NUMBERS_KEY = 'clan_rank_numbers';

/** 'true' once a plugin has sent every rank the clan has set up, not only the ones people hold. */
export const RANKS_COMPLETE_KEY = 'clan_ranks_complete';

/**
 * What a roster sync teaches about the clan's ranks. A plugin that sends the whole list replaces what
 * was known; an older one only adds the ranks its members hold. A list that misses a rank somebody
 * holds wasn't read properly, and counts as no list.
 */
export function syncedRanks(stored: Record<string, number>, members: { rank?: unknown; rankNum?: unknown }[], list: unknown): { numbers: Record<string, number>; complete: boolean } {
  const held = rankNumbersFrom(members);
  const all = Array.isArray(list) ? rankNumbersFrom(list.slice(0, 200).filter((r) => r && typeof r === 'object')) : {};
  const complete = Object.keys(all).length > 0 && Object.keys(held).every((r) => all[r] === held[r] || /^-?\d+$/.test(r)); // digits: a rank with no title
  return { numbers: complete ? all : { ...stored, ...held }, complete };
}

/** {title: number} from a sync payload: normalised titles, integer ranks in RuneLite's range. */
export function rankNumbersFrom(members: { rank?: unknown; rankNum?: unknown }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of members) {
    const title = normalizeRank(typeof m.rank === 'string' ? m.rank : null);
    const n = m.rankNum;
    if (!title || typeof n !== 'number' || !Number.isInteger(n) || n < -1 || n > 127) continue;
    out[title] = Math.max(out[title] ?? -2, n);
  }
  return out;
}

export function parseRankNumbers(raw: unknown): Record<string, number> {
  const v = parseJson(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const title = normalizeRank(k);
    if (title && typeof n === 'number' && Number.isInteger(n)) out[title] = n;
  }
  return out;
}

/**
 * Titles most senior first: the in-game numbers where the plugin has sent them (exactly the game's
 * own order). A title without a number keeps its place on the ladder: just above the next numbered
 * title below it, or last when there is none.
 */
export function rankOrderWithNumbers(numbers: Record<string, number>, ladder: string[]): string[] {
  const out = Object.keys(numbers).sort((a, b) => numbers[b] - numbers[a] || a.localeCompare(b));
  ladder.forEach((r, i) => {
    if (r in numbers) return;
    const below = ladder.slice(i + 1).find((x) => x in numbers);
    if (below) out.splice(out.indexOf(below), 0, r);
    else out.push(r);
  });
  return out;
}

/**
 * Titles the clan has renamed away: nobody holds them, and a title somebody does hold now has their
 * number. The stored numbers keep them forever, so the ladder leaves them out.
 */
export function renamedTitles(numbers: Record<string, number>, held: string[]): Set<string> {
  const holding = new Set(held.map((r) => normalizeRank(r)));
  const taken = new Set(Object.keys(numbers).filter((r) => holding.has(r)).map((r) => numbers[r]));
  return new Set(Object.keys(numbers).filter((r) => !holding.has(r) && taken.has(numbers[r])));
}
