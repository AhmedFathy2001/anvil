// The four plain switches on top of the Discord post settings, for the clan's defaults
// (admin/integrations EventPostDefaultsPanel) and for one event (admin/events/[id]/discord).
//
// The full settings are 21 posts, each on or off with its own ping. That stays, unchanged, under
// "Advanced". Most hosts only want to answer four questions, so each switch is a NAME FOR A GROUP of
// those same settings; nothing new is stored. The mapping:
//
//   start     "Announce the event and its start"
//             eventAnnounced, boardRevealed, eventStart, rules, startHeld, draftStart, draftDone,
//             signupApproved
//   progress  "Post completions as they happen"
//             submissions, submissionRemoved, tileComplete, gameMode, reveals, claims, digest, halfway
//   results   "Post the results"
//             teamWin, standingsRevealed, eventEnd, payouts, monthlyChampion
//   pings     "Ping members for big moments"
//             every post's ping: on = the posts that always pinged (DISCORD_POST_TYPES `ping: true`)
//             ping someone (members by default, a role picked in Advanced is kept) and the rest ping
//             nobody; off = nobody is pinged by anything.
//
// A switch reads On when every setting in its group says on, Off when every one says off, and
// Custom otherwise (someone picked post by post in Advanced). Flipping a Custom switch sets the
// whole group. Every post type is in exactly one post group (tests/discord-simple-switches).
//
// Pure, relative imports only: the panels and a node:test suite read it.

import {
  DISCORD_POST_TYPES,
  clanDefault,
  postTypeInfo,
  type ClanPostDefaults,
  type DiscordPostType,
  type EventDiscordPrefs,
  type PingChoice,
} from './discordPostPolicy.ts';

export type PostSwitchKey = 'start' | 'progress' | 'results';
export type SwitchState = 'on' | 'off' | 'custom';

export const POST_SWITCHES: { key: PostSwitchKey; label: string; help: string; posts: readonly DiscordPostType[] }[] = [
  {
    key: 'start',
    label: 'Announce the event and its start',
    help: 'The new event, the board, the start with the rules, and the draft',
    posts: ['eventAnnounced', 'boardRevealed', 'eventStart', 'rules', 'startHeld', 'draftStart', 'draftDone', 'signupApproved'],
  },
  {
    key: 'progress',
    label: 'Post completions as they happen',
    help: 'Drops, finished tiles, game-mode moves, reveals and a daily digest',
    posts: ['submissions', 'submissionRemoved', 'tileComplete', 'gameMode', 'reveals', 'claims', 'digest', 'halfway'],
  },
  {
    key: 'results',
    label: 'Post the results',
    help: 'The winner, the final standings and recap, and the payouts',
    posts: ['teamWin', 'standingsRevealed', 'eventEnd', 'payouts', 'monthlyChampion'],
  },
];

export const PING_SWITCH = {
  label: 'Ping members for big moments',
  help: 'New events, the start, the draft, the end and payouts mention your members. Off, nothing pings anyone',
} as const;

function stateOf(values: boolean[]): SwitchState {
  if (values.every(Boolean)) return 'on';
  if (values.every((v) => !v)) return 'off';
  return 'custom';
}

function postsOf(key: PostSwitchKey): readonly DiscordPostType[] {
  return POST_SWITCHES.find((s) => s.key === key)!.posts;
}

/** The ping a post has when the pings switch is On and nothing was picked for it. */
function standardPing(type: DiscordPostType): PingChoice {
  return postTypeInfo(type).ping ? 'members' : 'none';
}

/** Does a post's ping match the pings switch being On? */
function pingMatchesOn(type: DiscordPostType, ping: PingChoice): boolean {
  return postTypeInfo(type).ping ? ping !== 'none' : ping === 'none';
}

function pingStateOf(pingOf: (t: DiscordPostType) => PingChoice): SwitchState {
  const all = DISCORD_POST_TYPES.map((t) => t.key);
  if (all.every((t) => pingOf(t) === 'none')) return 'off';
  if (all.every((t) => pingMatchesOn(t, pingOf(t)))) return 'on';
  return 'custom';
}

// ── The clan's defaults ──────────────────────────────────────────────────────────────────────────

export function clanSwitchState(key: PostSwitchKey, d: ClanPostDefaults): SwitchState {
  return stateOf(postsOf(key).map((t) => clanDefault(t, d).send));
}

/** The clan's defaults with one switch's whole group set on or off. */
export function setClanSwitch(key: PostSwitchKey, on: boolean, d: ClanPostDefaults): ClanPostDefaults {
  const posts = { ...d.posts };
  for (const t of postsOf(key)) posts[t] = on;
  return { ...d, posts };
}

export function clanPingState(d: ClanPostDefaults): SwitchState {
  return pingStateOf((t) => clanDefault(t, d).ping);
}

/** On keeps a role already picked for a post that pings; Off clears every ping. */
export function setClanPings(on: boolean, d: ClanPostDefaults): ClanPostDefaults {
  const pings = { ...d.pings };
  for (const { key: t } of DISCORD_POST_TYPES) {
    const now = clanDefault(t, d).ping;
    pings[t] = !on ? 'none' : pingMatchesOn(t, now) ? now : standardPing(t);
  }
  return { ...d, pings };
}

// ── One event, on top of the clan's defaults ─────────────────────────────────────────────────────

/** Is this post on for the event (its own choice, else the clan's), pause aside? */
function eventSends(t: DiscordPostType, clan: ClanPostDefaults, prefs: EventDiscordPrefs): boolean {
  const o = prefs.posts?.[t];
  return o === 'on' ? true : o === 'off' ? false : clanDefault(t, clan).send;
}

function eventPing(t: DiscordPostType, clan: ClanPostDefaults, prefs: EventDiscordPrefs): PingChoice {
  return prefs.pings?.[t] ?? clanDefault(t, clan).ping;
}

export function eventSwitchState(key: PostSwitchKey, clan: ClanPostDefaults, prefs: EventDiscordPrefs): SwitchState {
  return stateOf(postsOf(key).map((t) => eventSends(t, clan, prefs)));
}

/**
 * The event's per-post choices with one switch's group set. Where the clan's default already says
 * the same, the event's own choice is dropped, so the post keeps following the clan ("Default").
 */
export function setEventSwitch(key: PostSwitchKey, on: boolean, clan: ClanPostDefaults, prefs: EventDiscordPrefs): EventDiscordPrefs['posts'] {
  const posts = { ...(prefs.posts ?? {}) };
  for (const t of postsOf(key)) {
    if (clanDefault(t, clan).send === on) delete posts[t];
    else posts[t] = on ? 'on' : 'off';
  }
  return posts;
}

export function eventPingState(clan: ClanPostDefaults, prefs: EventDiscordPrefs): SwitchState {
  return pingStateOf((t) => eventPing(t, clan, prefs));
}

/** Same rule as setEventSwitch: a ping that matches the clan's goes back to following it. */
export function setEventPings(on: boolean, clan: ClanPostDefaults, prefs: EventDiscordPrefs): EventDiscordPrefs['pings'] {
  const pings = { ...(prefs.pings ?? {}) };
  for (const { key: t } of DISCORD_POST_TYPES) {
    const now = eventPing(t, clan, prefs);
    const want: PingChoice = !on ? 'none' : pingMatchesOn(t, now) ? now : standardPing(t);
    if (clanDefault(t, clan).ping === want) delete pings[t];
    else pings[t] = want;
  }
  return pings;
}
