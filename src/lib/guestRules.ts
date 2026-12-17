// Guests: who stays with the clan on the site, and who only came for one thing. Pure: no database
// import (tests/pure-module-imports).
//
// Members come from the in-game clan list and nowhere else. Everyone else is either a GUEST (a
// friend of the clan, kept until staff end it) or an EVENT PLAYER (lib/eventPlayers: a seat for one
// event that closes when the event ends). Two clan settings decide which, both kept in the settings
// table so they need no migration:
//
//   OUTSIDERS IN YOUR EVENTS — 'event' (the default): somebody from outside who enters one of the
//     clan's events plays that event only, and is gone from the clan when it ends. Results stay on
//     the event and their own profile; staff can still make one a guest from Past players. 'guest':
//     they stay on as guests, which is how every clan event worked before.
//
//   WHEN SOMEBODY LEAVES THE CLAN IN GAME — the game says only that a name is gone, never whether
//     they left or were kicked. 'ask' (the default): a seat somebody on the site plays waits for staff
//     under "Left in game" with Keep as guest or Remove. 'guest': they stay on as a guest at once,
//     how it worked before. 'remove': off the clan on the site too. An unclaimed name always just
//     leaves (lib/rosterSync.departureFor). Rejoining in game makes anyone a member again.

export type OutsidersMode = 'event' | 'guest';
export type LeaverPolicy = 'ask' | 'guest' | 'remove';

export const OUTSIDERS_KEY = 'outsiders_in_events';
export const LEAVER_KEY = 'leaver_policy';

/** How long a leaver waits under "Left in game" before the list stops showing them. */
export const LEFT_IN_GAME_DAYS = 30;

export function parseOutsiders(raw: string | null | undefined): OutsidersMode {
  return raw === 'guest' ? 'guest' : 'event';
}

export function parseLeaverPolicy(raw: string | null | undefined): LeaverPolicy {
  return raw === 'guest' || raw === 'remove' ? raw : 'ask';
}

export function isOutsidersMode(v: unknown): v is OutsidersMode {
  return v === 'event' || v === 'guest';
}

export function isLeaverPolicy(v: unknown): v is LeaverPolicy {
  return v === 'ask' || v === 'guest' || v === 'remove';
}

/**
 * Does an outsider entering this host's event get an event seat because of the clan's setting?
 * Only an ordinary in-game clan asks the question: a creator space and a friends host always seat
 * event players (lib/creatorSpaces seatsEventPlayers), and a goals board seats nobody.
 */
export function outsidersGetEventSeats(host: { kind?: string | null } | null | undefined, mode: OutsidersMode): boolean {
  const kind = host?.kind ?? 'clan';
  return kind === 'clan' && mode === 'event';
}

/**
 * May a plugin play bring a departed seat back as a guest? Only where the clan keeps its leavers as
 * guests. Under 'ask' the seat waits for staff, and under 'remove' it stays gone.
 */
export function revivesOnPlay(policy: LeaverPolicy): boolean {
  return policy === 'guest';
}
