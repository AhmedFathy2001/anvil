// When an in-game rename is PROVEN by the account hash, and may be applied without staff or the
// hiscores (Ahmed, 2026-11-30: "auto approve name change based on acc hash", "log it tho").
//
// The hash is the identity of the Jagex account the plugin is logged into. When it equals the hash
// already stored on a character this person owns, the plugin is playing THAT character, whatever name
// it shows now. The hiscores check (lib/characterRename corroborateRename) exists because a name is the
// client's word; it cannot help an unranked, new or hiscores-banned account, which is exactly where
// renames got stuck waiting for staff.
//
// Pure: no database import.

export interface HashRenameAccount {
  /** The hash stored on the character BEFORE this report. Null = never anchored: not proof. */
  storedHash: string | null;
  claimed: boolean;
  /** The person who owns it (players.id). */
  playerId: number | null;
}

export interface HashRenameHolder {
  claimed: boolean;
  playerId: number | null;
  accountHash: string | null;
}

export type HashRenameVerdict =
  /** Proven: rename, absorbing the holder of the new name if there is one. */
  | { kind: 'auto' }
  /** Not proven by hash: the existing hiscores + roster-split path decides. */
  | { kind: 'old' }
  /** Proven, but the new name is somebody else's character or another Jagex account: staff look at it. */
  | { kind: 'refuse'; why: 'owned_by_other' | 'different_account' };

/**
 * `me` is the person behind the plugin token. `holder` is the other character already holding the new
 * name, if any.
 */
export function hashRenameVerdict(args: {
  account: HashRenameAccount;
  reportingHash: string | null;
  me: number | null;
  holder?: HashRenameHolder | null;
}): HashRenameVerdict {
  const { account, reportingHash, me, holder } = args;
  // First anchoring is not proof of a rename: the stored hash has to predate this report.
  if (!reportingHash || !account.storedHash || account.storedHash !== reportingHash) return { kind: 'old' };
  // Owned by the person whose token reports it. An unclaimed character proves nothing about who plays it.
  if (!account.claimed || me == null || account.playerId !== me) return { kind: 'old' };
  if (holder) {
    if (holder.claimed && holder.playerId !== me) return { kind: 'refuse', why: 'owned_by_other' };
    if (holder.accountHash && holder.accountHash !== reportingHash) return { kind: 'refuse', why: 'different_account' };
  }
  return { kind: 'auto' };
}

/** The words every auto-approval leaves on the clan and platform logs. */
export const HASH_RENAME_NOTE = 'auto-approved: account hash matched';
export const HASH_RENAME_RESOLUTION = 'Confirmed by the plugin (account hash)';
