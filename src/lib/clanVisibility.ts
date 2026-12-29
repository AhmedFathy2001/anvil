/**
 * What a clan's `visibility` column may say.
 *
 * PURE — no database import, deliberately, exactly as `lib/eventVisibility` is to `lib/eventAccess`.
 * No clan has a switch for it any more: 'members' is left for the hidden hosts (goals boards, friends
 * events, the tile lab) and clans Anvil staff hid. Must not drag a connection pool in for a test importing the vocabulary at module top level before the harness has pointed
 * DATABASE_URL at its own database. The db-backed question lives in `lib/clanAccess`.
 */
export type ClanVisibility = 'public' | 'members';

/**
 * `public` only when it says so. Anything unrecognised reads as the CLOSED answer, which is the same
 * rule the event vocabulary uses: a typo in a settings row should hide a clan, never expose one.
 */
export function clanVisibilityOf(value: string | null | undefined): ClanVisibility {
  return value === 'public' ? 'public' : 'members';
}
