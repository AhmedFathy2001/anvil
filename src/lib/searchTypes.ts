// The account types a player search can be narrowed to (components/AccountTypePicker), and what each
// means on both sides of it: which Anvil characters are that type, and which hiscores table to ask for
// a name that isn't on Anvil.
//
// Coarser than lib/accountType on purpose: somebody looking for a group ironman doesn't know or care
// whether the group is ranked.
//
// Pure (no db).

import { rosterTypeBadgeFile, type AccountType } from '@/lib/accountType';

export const SEARCH_TYPES = ['main', 'ironman', 'hardcore', 'ultimate', 'group', 'hardcore_worlds'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export function isSearchType(v: unknown): v is SearchType {
  return typeof v === 'string' && (SEARCH_TYPES as readonly string[]).includes(v);
}

export const SEARCH_TYPE_LABEL: Record<SearchType, string> = {
  main: 'Main',
  ironman: 'Ironman',
  hardcore: 'Hardcore Ironman',
  ultimate: 'Ultimate Ironman',
  group: 'Group Ironman',
  hardcore_worlds: 'Hardcore Worlds',
};

/** Which account types (lib/accountType) it covers. Hardcore Worlds is where they play, not a type. */
export const SEARCH_ACCOUNT_TYPES: Record<SearchType, readonly AccountType[]> = {
  main: ['normal'],
  ironman: ['ironman'],
  hardcore: ['hardcore'],
  ultimate: ['ultimate'],
  group: ['group', 'hardcore_group', 'unranked_group'],
  hardcore_worlds: [],
};

/**
 * The hiscores table that type is ranked on: null = the main one, undefined = none. Group ironmen are
 * ranked as groups, never one by one.
 */
export const SEARCH_TYPE_TABLE: Record<SearchType, string | null | undefined> = {
  main: null,
  ironman: 'ironman',
  hardcore: 'hardcore_ironman',
  ultimate: 'ultimate',
  group: undefined,
  hardcore_worlds: 'hardcore_mains',
};

/** Its badge, as the wiki file. A main has none. */
export function searchTypeBadgeFile(t: SearchType): string | null {
  return t === 'main' ? null : rosterTypeBadgeFile(t);
}

/** What a search says when nobody fits. */
export function noPlayerLine(type: SearchType | null, alsoClans = false): string {
  if (type === 'group') return 'No Group Ironman by that name on Anvil. The hiscores only rank them as groups, so try any account type.';
  if (type) return `No ${SEARCH_TYPE_LABEL[type]} player by that name on Anvil or the hiscores.`;
  return alsoClans ? 'No player or clan by that name on Anvil or the hiscores.' : 'Nobody by that name on Anvil or the hiscores.';
}
