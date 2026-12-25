// A character's game mode — ironman and friends.
//
// The source is the plugin, reading the in-game IRONMAN varbit (VarbitID.IRONMAN = 1777) on the
// logged-in character. The hiscores can't do this job: they have separate ironman / hardcore /
// ultimate tables (one extra lookup each, from a scarce poll budget) and no group-ironman tables at
// all, so GIM, hardcore GIM and unranked GIM are indistinguishable there.
//
// Raw values: 0 normal, 1 ironman, 2 ultimate, 3 hardcore, 4 group, 5 hardcore group — the order of
// RuneLite's own (deprecated) AccountType enum. 6 = unranked group is from the game's later addition
// and not in that enum; anything else is ignored rather than guessed.
//
// Pure — no @/db — so the plugin route and the tests can both use it.

export const ACCOUNT_TYPES = ['normal', 'ironman', 'ultimate', 'hardcore', 'group', 'hardcore_group', 'unranked_group'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** The varbit's raw value → our name, or null for anything we don't recognise. */
export function accountTypeFromVarbit(raw: unknown): AccountType | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  return ACCOUNT_TYPES[raw] ?? null;
}

export function isAccountType(v: unknown): v is AccountType {
  return typeof v === 'string' && (ACCOUNT_TYPES as readonly string[]).includes(v);
}

const LABEL: Record<AccountType, string> = {
  normal: 'Regular',
  ironman: 'Ironman',
  ultimate: 'Ultimate Ironman',
  hardcore: 'Hardcore Ironman',
  group: 'Group Ironman',
  hardcore_group: 'Hardcore Group Ironman',
  unranked_group: 'Unranked Group Ironman',
};

const SHORT: Record<AccountType, string> = {
  normal: '',
  ironman: 'IM',
  ultimate: 'UIM',
  hardcore: 'HCIM',
  group: 'GIM',
  hardcore_group: 'HCGIM',
  unranked_group: 'UGIM',
};

/** "Hardcore Ironman" — or null for an unknown value. */
export function accountTypeLabel(v: string | null | undefined): string | null {
  return isAccountType(v) ? LABEL[v] : null;
}

/** "HCIM" — or null when there is nothing worth a badge (unknown, or a regular account). */
export function accountTypeBadge(v: string | null | undefined): string | null {
  return isAccountType(v) && SHORT[v] ? SHORT[v] : null;
}

/** The badge the game draws before the name in chat, as its wiki file. A regular account has none. */
const BADGE_FILE: Record<AccountType, string | null> = {
  normal: null,
  ironman: 'Ironman_chat_badge.png',
  ultimate: 'Ultimate_ironman_chat_badge.png',
  hardcore: 'Hardcore_ironman_chat_badge.png',
  group: 'Group_ironman_chat_badge.png',
  hardcore_group: 'Hardcore_group_ironman_chat_badge.png',
  unranked_group: 'Unranked_group_ironman_chat_badge.png',
};

export const ACCOUNT_BADGE_FILES = Object.values(BADGE_FILE).filter((f) => f != null);

export function accountTypeBadgeFile(v: string | null | undefined): string | null {
  return isAccountType(v) ? BADGE_FILE[v] : null;
}

// What the roster tells apart: the account types, and characters living on Hardcore Worlds. Those are
// regular accounts on their own worlds, with their own hiscores, so it is not an account type
// (accounts.hardcore_worlds_at, lib/hardcoreHome).
export const ROSTER_TYPES = [...ACCOUNT_TYPES, 'hardcore_worlds'] as const;
export type RosterType = (typeof ROSTER_TYPES)[number];

export function isRosterType(v: unknown): v is RosterType {
  return typeof v === 'string' && (ROSTER_TYPES as readonly string[]).includes(v);
}

/** Where they live wins over what the account was last reported as. Null when nothing has said. */
export function rosterTypeOf(accountType: string | null | undefined, onHardcoreWorlds: boolean): RosterType | null {
  if (onHardcoreWorlds) return 'hardcore_worlds';
  return isAccountType(accountType) ? accountType : null;
}

export function rosterTypeLabel(v: string | null | undefined): string | null {
  return v === 'hardcore_worlds' ? 'Hardcore Worlds' : accountTypeLabel(v);
}

export const HARDCORE_WORLDS_BADGE = 'Hardcore_Worlds_icon.png';

export function rosterTypeBadgeFile(v: string | null | undefined): string | null {
  return v === 'hardcore_worlds' ? HARDCORE_WORLDS_BADGE : accountTypeBadgeFile(v);
}
