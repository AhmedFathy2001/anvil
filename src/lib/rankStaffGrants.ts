// Site access from in-game rank, given and taken back on its own (rank rules marked automatic).
//
// Pure: no database. lib/rankStaffApply reads the clan, calls decideStaffGrants and writes what it
// says, inside one locked transaction per clan. The rules:
//
// - A person gets the highest access an AUTOMATIC rule says their rank earns, if that is more than
//   they hold now — and never more than the rule's author could give by hand (an automatic Admin
//   rule needs the owner).
// - Only proven owners of a character count (lib/rankStaffApply filters the roster); everybody else
//   is treated as not in the clan.
// - What a rule gave is remembered (RANK_STAFF_GRANTS_KEY: the level given and exactly what they held
//   before, editor scope included). When their rank drops or they leave the clan, they go back to it.
// - Access given by hand is never touched. If an admin RAISED a rule-given role, the rule forgets the
//   person: it is a hand-given grant now. If an admin LOWERED it, the rule remembers that and stays
//   away until the person's in-game rank changes or an admin changes their role again. Neither case
//   re-grants on the same run.
// - A rule never lowers anybody, never widens a board-scoped editor, and never makes or touches an owner.
// - Ranks are compared by the game's own numbers where the plugin sends them, so renaming a title
//   in game can't hand anybody access. A clan that has sent no numbers compares by its rank ladder.
// - Only for a clan whose roster sync is verified: the in-game list is the only proof of rank.
//
// The rules' "keep it after a demotion" is for Discord roles only. Site access always follows rank:
// a veteran badge is harmless, lasting admin rights after a demotion are not.

import { atLeast, canGrantRole, type ClanRole } from '@/lib/clanRoles';
import { STAFF_LEVELS, normalizeRank, ruleMatches, type RankRule, type StaffSuggestion } from '@/lib/rankRules';

export const RANK_STAFF_GRANTS_KEY = 'rank_staff_grants';

type Level = Exclude<StaffSuggestion, 'none'>;

/** A clan_staff row as the rules see it. */
export interface StaffRow {
  role: string;
  canEditTiles: boolean;
  /** 'all' | 'assigned' (clan_staff.editor_scope). */
  editorScope: string;
}

/** What a rule gave one person, and exactly what they held before it. */
export interface StaffGrantRecord {
  level: Level;
  /** The rank that earned it, for the activity log. */
  rank: string | null;
  prevRole: string;
  prevEditTiles: boolean;
  prevEditorScope: string;
}

/** An admin lowered a rule-given role: stay away until the rank or the role changes. */
export interface SuppressRecord {
  suppressed: true;
  /** Their rank when it was lowered. */
  rank: string | null;
  /** The level an admin left them at. */
  at: StaffSuggestion;
}

export type StaffGrants = Record<string, StaffGrantRecord | SuppressRecord>;

export interface PersonRank {
  userId: number;
  /** Their highest in-game rank title in this clan; null when they are not a (proven) member. */
  rank: string | null;
  row: StaffRow | null;
}

export type StaffAction =
  | { kind: 'give'; userId: number; level: Level; rank: string | null; set: StaffRow; record: StaffGrantRecord }
  | { kind: 'take'; userId: number; level: Level; rank: string | null; set: StaffRow }
  | { kind: 'suppress'; userId: number; record: SuppressRecord }
  | { kind: 'forget'; userId: number };

const isSuppress = (r: StaffGrantRecord | SuppressRecord | undefined): r is SuppressRecord => !!r && 'suppressed' in r;

/** Where a staff row sits on the access scale. */
export function levelOf(row: Pick<StaffRow, 'role' | 'canEditTiles'> | null): StaffSuggestion {
  if (!row) return 'none';
  if (row.role === 'owner' || row.role === 'admin') return 'admin';
  if (row.role === 'treasurer') return 'treasurer';
  if (row.role === 'moderator') return 'moderator';
  return row.canEditTiles ? 'editor' : 'none';
}

const idx = (l: StaffSuggestion) => STAFF_LEVELS.indexOf(l);

/**
 * Could `author` give this level by hand? The staff API: admins only, and never a role at or above
 * your own — so moderator and treasurer need an admin, Admin needs the owner. Tile editor is a switch
 * any admin may set.
 */
export function mayAutoGrant(author: string | null | undefined, level: StaffSuggestion): boolean {
  if (level === 'none' || !atLeast(author, 'admin')) return false;
  if (level === 'editor') return true;
  return canGrantRole(author, level as ClanRole);
}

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
    const rank = typeof o.rank === 'string' ? o.rank : null;
    if (o.suppressed === true) {
      const at = STAFF_LEVELS.includes(o.at as StaffSuggestion) ? (o.at as StaffSuggestion) : 'none';
      out[k] = { suppressed: true, rank, at };
      continue;
    }
    const level = o.level as StaffSuggestion;
    if (!STAFF_LEVELS.includes(level) || level === 'none') continue;
    out[k] = {
      level,
      rank,
      prevRole: typeof o.prevRole === 'string' ? o.prevRole : 'member',
      prevEditTiles: o.prevEditTiles === true,
      prevEditorScope: o.prevEditorScope === 'assigned' ? 'assigned' : 'all',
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

/** The access automatic rules say this rank earns, capped by what each rule's author could give. */
export function autoLevelFor(rules: RankRule[], rank: string | null, order: string[], numbers: Record<string, number>): StaffSuggestion {
  let best: StaffSuggestion = 'none';
  for (const r of rules) {
    if (!r.staffAuto || r.staff === 'none' || !mayAutoGrant(r.autoBy, r.staff)) continue;
    if (autoRuleMatches(r, rank, order, numbers) && idx(r.staff) > idx(best)) best = r.staff;
  }
  return best;
}

/** The row a level becomes, starting from what they hold. Never widens an editor's scope. */
function rowFor(level: Level, from: StaffRow | null): StaffRow {
  const editorScope = from?.editorScope ?? 'all';
  if (level === 'editor') return { role: from?.role ?? 'member', canEditTiles: true, editorScope };
  return { role: level, canEditTiles: from?.canEditTiles ?? false, editorScope };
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
  for (const p of input.people) {
    const key = String(p.userId);
    const stored = input.grants[key];
    const rank = normalizeRank(p.rank);
    // Never an owner, either way.
    if (p.row?.role === 'owner') {
      if (stored) actions.push({ kind: 'forget', userId: p.userId });
      continue;
    }
    const cur = levelOf(p.row);
    const target = autoLevelFor(input.rules, p.rank, input.order, input.numbers);

    if (isSuppress(stored)) {
      // An admin changed their role since, or their rank moved: the hold ends. Only a rank change
      // may lead straight to a grant; a role change is the admin's word for now.
      if (cur !== stored.at) {
        actions.push({ kind: 'forget', userId: p.userId });
        continue;
      }
      if (rank === stored.rank) continue;
      actions.push({ kind: 'forget', userId: p.userId });
      // fall through to a fresh judgement below
    } else if (stored) {
      const rec = stored;
      if (cur !== rec.level) {
        // Changed by hand since a rule gave it. Lowered: hold off until the rank changes. Raised: a
        // hand-given grant now. Either way, nothing more this run.
        if (idx(cur) < idx(rec.level)) actions.push({ kind: 'suppress', userId: p.userId, record: { suppressed: true, rank, at: cur } });
        else actions.push({ kind: 'forget', userId: p.userId });
        continue;
      }
      if (idx(target) === idx(rec.level)) continue;
      const prev: StaffRow = { role: rec.prevRole, canEditTiles: rec.prevEditTiles, editorScope: rec.prevEditorScope };
      if (target !== 'none' && idx(target) > idx(levelOf(prev))) {
        // Up or down to another level a rule still gives; what they held before stays remembered.
        actions.push({ kind: 'give', userId: p.userId, level: target, rank, set: rowFor(target, prev), record: { ...rec, level: target, rank } });
      } else {
        actions.push({ kind: 'take', userId: p.userId, level: rec.level, rank, set: prev });
      }
      continue;
    }

    if (target === 'none' || idx(target) <= idx(cur)) continue;
    actions.push({
      kind: 'give',
      userId: p.userId,
      level: target,
      rank,
      set: rowFor(target, p.row),
      record: {
        level: target,
        rank,
        prevRole: p.row?.role ?? 'member',
        prevEditTiles: p.row?.canEditTiles ?? false,
        prevEditorScope: p.row?.editorScope ?? 'all',
      },
    });
  }
  return actions;
}

/** The grants record after these actions. */
export function nextGrants(grants: StaffGrants, actions: StaffAction[]): StaffGrants {
  const out: StaffGrants = { ...grants };
  for (const a of actions) {
    if (a.kind === 'give' || a.kind === 'suppress') out[String(a.userId)] = a.record;
    else delete out[String(a.userId)];
  }
  return out;
}

const LABEL: Record<Level, string> = {
  editor: 'Tile editor',
  moderator: 'Moderator',
  treasurer: 'Treasurer',
  admin: 'Admin',
};

const title = (rank: string | null) => (rank ? rank.replace(/\b\w/g, (c) => c.toUpperCase()) : null);

/** The activity log's line: "Moderator given: rank General", "Moderator taken back: left the clan". */
export function grantNote(a: Extract<StaffAction, { kind: 'give' | 'take' }>): string {
  if (a.kind === 'give') return `${LABEL[a.level]} given: rank ${title(a.rank) ?? 'unknown'}`;
  return `${LABEL[a.level]} taken back: ${a.rank ? `rank now ${title(a.rank)}` : 'left the clan'}`;
}
