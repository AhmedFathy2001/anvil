// Site access from in-game rank, given and taken back on its own (rank rules marked automatic).
//
// Pure: no database. lib/rankStaffApply reads the clan, calls decideStaffGrants and writes what it
// says. The rules:
//
// - A person gets the highest access an AUTOMATIC rule says their rank earns, if that is more than
//   they hold now.
// - What a rule gave is remembered (RANK_STAFF_GRANTS_KEY: the level given and what they held
//   before). When their rank drops or they leave the clan, they go back to what they held before.
// - Access given by hand is never touched. If someone's access no longer matches what a rule gave
//   (an admin changed it), the rule forgets them: from then on it is a hand-given grant.
// - A rule never lowers anybody, and never makes or touches an owner.
// - Ranks are compared by the game's own numbers where the plugin sends them, so renaming a title
//   in game can't hand anybody access. A clan that has sent no numbers compares by its rank ladder.
// - Only for a clan whose roster sync is verified: the in-game list is the only proof of rank.
//
// The rules' "keep it after a demotion" is for Discord roles only. Site access always follows rank:
// a veteran badge is harmless, lasting admin rights after a demotion are not.

import { STAFF_LEVELS, normalizeRank, ruleMatches, type RankRule, type StaffSuggestion } from '@/lib/rankRules';

export const RANK_STAFF_GRANTS_KEY = 'rank_staff_grants';

/** A clan_staff row as the rules see it. */
export interface StaffRow {
  role: string;
  canEditTiles: boolean;
}

/** What a rule gave one person, and what they held before it. */
export interface StaffGrantRecord {
  level: Exclude<StaffSuggestion, 'none'>;
  /** The rank that earned it, for the activity log. */
  rank: string | null;
  prevRole: string;
  prevEditTiles: boolean;
}

export type StaffGrants = Record<string, StaffGrantRecord>;

export interface PersonRank {
  userId: number;
  /** Their highest in-game rank title in this clan; null when they are not a member any more. */
  rank: string | null;
  row: StaffRow | null;
}

export type StaffAction =
  | { kind: 'give'; userId: number; level: Exclude<StaffSuggestion, 'none'>; rank: string | null; set: StaffRow; record: StaffGrantRecord }
  | { kind: 'take'; userId: number; level: Exclude<StaffSuggestion, 'none'>; rank: string | null; set: StaffRow }
  | { kind: 'forget'; userId: number };

/** Where a staff row sits on the access scale. */
export function levelOf(row: StaffRow | null): StaffSuggestion {
  if (!row) return 'none';
  if (row.role === 'owner' || row.role === 'admin') return 'admin';
  if (row.role === 'treasurer') return 'treasurer';
  if (row.role === 'moderator') return 'moderator';
  return row.canEditTiles ? 'editor' : 'none';
}

const idx = (l: StaffSuggestion) => STAFF_LEVELS.indexOf(l);

export function parseStaffGrants(raw: unknown): StaffGrants {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: StaffGrants = {};
  for (const [k, r] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d+$/.test(k) || !r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const level = o.level as StaffSuggestion;
    if (!STAFF_LEVELS.includes(level) || level === 'none') continue;
    out[k] = {
      level,
      rank: typeof o.rank === 'string' ? o.rank : null,
      prevRole: typeof o.prevRole === 'string' ? o.prevRole : 'member',
      prevEditTiles: o.prevEditTiles === true,
    };
  }
  return out;
}

/**
 * Does an automatic rule cover this title? By the game's numbers when the clan has them (the
 * rule's own stamped number first, so a title renamed since can't move it); by the ladder otherwise.
 */
export function autoRuleMatches(rule: RankRule, rank: string | null, order: string[], numbers: Record<string, number>): boolean {
  const k = normalizeRank(rank);
  if (!k) return false;
  if (Object.keys(numbers).length === 0) return ruleMatches(rule, k, order);
  const at = rule.rankNum ?? numbers[rule.rank];
  const held = numbers[k];
  if (at == null || held == null) return false;
  return rule.mode === 'eq' ? held === at : held >= at;
}

/** The access automatic rules say this rank earns. */
export function autoLevelFor(rules: RankRule[], rank: string | null, order: string[], numbers: Record<string, number>): StaffSuggestion {
  let best: StaffSuggestion = 'none';
  for (const r of rules) {
    if (!r.staffAuto || r.staff === 'none') continue;
    if (autoRuleMatches(r, rank, order, numbers) && idx(r.staff) > idx(best)) best = r.staff;
  }
  return best;
}

/** The row a level becomes, starting from what they hold. */
function rowFor(level: Exclude<StaffSuggestion, 'none'>, from: StaffRow | null): StaffRow {
  if (level === 'editor') return { role: from?.role ?? 'member', canEditTiles: true };
  return { role: level, canEditTiles: from?.canEditTiles ?? false };
}

export interface DecideInput {
  verified: boolean;
  rules: RankRule[];
  order: string[];
  numbers: Record<string, number>;
  grants: StaffGrants;
  people: PersonRank[];
}

export function decideStaffGrants(input: DecideInput): StaffAction[] {
  if (!input.verified) return [];
  const actions: StaffAction[] = [];
  const auto = input.rules.some((r) => r.staffAuto && r.staff !== 'none');
  for (const p of input.people) {
    const key = String(p.userId);
    let rec: StaffGrantRecord | undefined = input.grants[key];
    // Never an owner, either way.
    if (p.row?.role === 'owner') {
      if (rec) actions.push({ kind: 'forget', userId: p.userId });
      continue;
    }
    const cur = levelOf(p.row);
    // Changed by hand since a rule gave it: a hand-given grant now. Forget it and judge afresh.
    if (rec && cur !== rec.level) {
      actions.push({ kind: 'forget', userId: p.userId });
      rec = undefined;
    }
    // With no automatic rule left, whatever the rules gave goes back.
    const target = auto ? autoLevelFor(input.rules, p.rank, input.order, input.numbers) : 'none';

    if (rec) {
      if (idx(target) === idx(rec.level)) continue;
      const prev: StaffRow = { role: rec.prevRole, canEditTiles: rec.prevEditTiles };
      if (target !== 'none' && idx(target) > idx(levelOf(prev))) {
        // Up or down to another level a rule still gives; what they held before stays remembered.
        const set = rowFor(target, prev);
        actions.push({ kind: 'give', userId: p.userId, level: target, rank: normalizeRank(p.rank), set, record: { ...rec, level: target, rank: normalizeRank(p.rank) } });
      } else {
        actions.push({ kind: 'take', userId: p.userId, level: rec.level, rank: normalizeRank(p.rank), set: prev });
      }
      continue;
    }
    if (target === 'none' || idx(target) <= idx(cur)) continue;
    const set = rowFor(target, p.row);
    actions.push({
      kind: 'give',
      userId: p.userId,
      level: target,
      rank: normalizeRank(p.rank),
      set,
      record: { level: target, rank: normalizeRank(p.rank), prevRole: p.row?.role ?? 'member', prevEditTiles: p.row?.canEditTiles ?? false },
    });
  }
  return actions;
}

/** The grants record after these actions. */
export function nextGrants(grants: StaffGrants, actions: StaffAction[]): StaffGrants {
  const out: StaffGrants = { ...grants };
  for (const a of actions) {
    if (a.kind === 'give') out[String(a.userId)] = a.record;
    else delete out[String(a.userId)];
  }
  return out;
}

const LABEL: Record<Exclude<StaffSuggestion, 'none'>, string> = {
  editor: 'Tile editor',
  moderator: 'Moderator',
  treasurer: 'Treasurer',
  admin: 'Admin',
};

const title = (rank: string | null) => (rank ? rank.replace(/\b\w/g, (c) => c.toUpperCase()) : null);

/** The activity log's line: "Moderator given: rank General", "Moderator taken back: left the clan". */
export function grantNote(a: Exclude<StaffAction, { kind: 'forget' }>): string {
  if (a.kind === 'give') return `${LABEL[a.level]} given: rank ${title(a.rank) ?? 'unknown'}`;
  return `${LABEL[a.level]} taken back: ${a.rank ? `rank now ${title(a.rank)}` : 'left the clan'}`;
}
