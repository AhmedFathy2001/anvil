// Earned roles: Discord roles Anvil hands out itself for things a member can't pick for themselves —
// their account type, a confirmed character, being an Anvil supporter, a weekly streak, winning an
// event. They ride on role sync (lib/discord-roles syncRolesForClanMember): given when earned, taken
// back when not, and never offered on a role panel (lib/rolePanels).
//
// Pure (no db): the facts about a person are gathered in lib/earnedRolesDb.

export const EARNED_ROLES_KEY = 'discord_earned_roles';

/** The account types the plugin reports (accounts.account_type), as a member would name them. */
export const ACCOUNT_TYPES = ['ironman', 'hardcore', 'ultimate', 'group', 'hardcore_group'] as const;
export type AccountTypeKey = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABEL: Record<AccountTypeKey, string> = {
  ironman: 'Ironman',
  hardcore: 'Hardcore ironman',
  ultimate: 'Ultimate ironman',
  group: 'Group ironman',
  hardcore_group: 'Hardcore group ironman',
};

export interface EarnedRolesConfig {
  accountType: Partial<Record<AccountTypeKey, string>>;
  /** At least one character on the roster confirmed (clan_roster.verified_at). */
  verified: string | null;
  /** An Anvil Supporter, Champion or Patron right now. */
  supporter: string | null;
  streak: { roleId: string | null; weeks: number };
  /** On the winning team of one of the clan's events that ended in the last `days` days. */
  eventWinner: { roleId: string | null; days: number };
}

export const DEFAULT_EARNED: EarnedRolesConfig = {
  accountType: {},
  verified: null,
  supporter: null,
  streak: { roleId: null, weeks: 4 },
  eventWinner: { roleId: null, days: 7 },
};

const SNOWFLAKE = /^\d{5,25}$/;
const role = (v: unknown): string | null => (typeof v === 'string' && SNOWFLAKE.test(v) ? v : null);
const int = (v: unknown, lo: number, hi: number, dflt: number): number =>
  typeof v === 'number' && Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : dflt;

export function parseEarnedRoles(raw: unknown): EarnedRolesConfig {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      v = null;
    }
  }
  if (!v || typeof v !== 'object') return structuredClone(DEFAULT_EARNED);
  const o = v as Record<string, unknown>;
  const at = (o.accountType && typeof o.accountType === 'object' ? o.accountType : {}) as Record<string, unknown>;
  const accountType: EarnedRolesConfig['accountType'] = {};
  for (const k of ACCOUNT_TYPES) {
    const r = role(at[k]);
    if (r) accountType[k] = r;
  }
  const streak = (o.streak && typeof o.streak === 'object' ? o.streak : {}) as Record<string, unknown>;
  const win = (o.eventWinner && typeof o.eventWinner === 'object' ? o.eventWinner : {}) as Record<string, unknown>;
  return {
    accountType,
    verified: role(o.verified),
    supporter: role(o.supporter),
    streak: { roleId: role(streak.roleId), weeks: int(streak.weeks, 1, 52, 4) },
    eventWinner: { roleId: role(win.roleId), days: int(win.days, 1, 60, 7) },
  };
}

/** Every role the config names: what sync may take back from someone who no longer earns it. */
export function earnedRoleIds(cfg: EarnedRolesConfig): Set<string> {
  const ids = new Set<string>(Object.values(cfg.accountType).filter((r): r is string => !!r));
  for (const r of [cfg.verified, cfg.supporter, cfg.streak.roleId, cfg.eventWinner.roleId]) if (r) ids.add(r);
  return ids;
}

export function anyEarnedRoles(cfg: EarnedRolesConfig): boolean {
  return earnedRoleIds(cfg).size > 0;
}

/** What Anvil knows about one person in one clan, across every character of theirs there. */
export interface EarnedFacts {
  /** accounts.account_type of each of their characters in the clan ('normal' and null included). */
  accountTypes: (string | null)[];
  verified: boolean;
  supporter: boolean;
  /** Their longest current weekly streak across characters. */
  streakWeeks: number;
  /** Days since they last won one of the clan's events; null if never. */
  daysSinceWin: number | null;
}

/**
 * The earned roles this person should hold. Account type: one role per type they play, so someone
 * with an ironman and a hardcore alt holds both. A hardcore that died reports as ironman from then
 * on, so the role moves by itself.
 */
export function earnedTargets(cfg: EarnedRolesConfig, facts: EarnedFacts): Set<string> {
  const give = new Set<string>();
  for (const t of facts.accountTypes) {
    const r = t ? cfg.accountType[t as AccountTypeKey] : undefined;
    if (r) give.add(r);
  }
  if (cfg.verified && facts.verified) give.add(cfg.verified);
  if (cfg.supporter && facts.supporter) give.add(cfg.supporter);
  if (cfg.streak.roleId && facts.streakWeeks >= cfg.streak.weeks) give.add(cfg.streak.roleId);
  if (cfg.eventWinner.roleId && facts.daysSinceWin != null && facts.daysSinceWin <= cfg.eventWinner.days) give.add(cfg.eventWinner.roleId);
  return give;
}
