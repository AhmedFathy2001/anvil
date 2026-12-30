// An event's Settings, split into tabs (app/admin/events/[eventId]/settings/*), and the index its
// search box reads. Pure: no database, so the tab sets and the matching are unit-tested
// (tests/event-settings-tabs).
//
// A creator space and a clan are DIFFERENT shapes, not one page with parts hidden:
//
//   space   Event, Board & play, Viewers, Sign-ups and prizes, Teams, Rules, Chat, Stream, More
//   clan    Event, Board & play, Entry & co-hosts, Sign-ups and prizes, Teams, Rules, Chat, Staff, (Stream), More
//
// Sign-ups and Teams are the journey from signing up to playing on a team (lib/joinFlow). They were
// one "Joining & teams" section, and hosts could not find the sign-up dates, the form or the fee in
// it, so each is a section named for what people look for. Prizes sit with the entry fee that pays
// for them, under Sign-ups and prizes: what each place wins is set on the event's Prizes page (one
// editor), and that section says what is set and opens it. A weekly competition enters the roster
// as it stands, so it has no sign-up, team or prize sections at all.
//
// The order is the order a host needs them, matching the guide strip: what the event is and when it
// runs, how its board opens, who can get in, the rules they play by, how they talk, who helps run it.
// Chat (event chat, team-chat privacy, pause, the in-game drops feed) sat in a card on the event's
// Discord page; it has its own tab on both shapes, since every board can have it.
//
// The same panels back both where they mean the same thing; the words are the host's.

export type SettingsTab = 'event' | 'mode' | 'board' | 'rules' | 'access' | 'signups' | 'joining' | 'chat' | 'staff' | 'stream' | 'more';

/** A game mode a board is (lib/gameModes/rules GameModeKey), as a type-only copy: this file stays import-free. */
export type SettingsGameMode = 'battleship' | 'territory' | 'elimination' | 'snakes';

const MODE_LABEL: Record<SettingsGameMode, string> = { battleship: 'Battleship', territory: 'Territory war', elimination: 'Elimination', snakes: 'Shortcuts and skulls' };

export interface SettingsKind {
  /** A creator space (lib/creatorSpaces isCreatorSpace). */
  creator: boolean;
  /** It streams its events: a creator space always, a clan with Streaming on (streamsEvents). */
  streams: boolean;
  /** A goals board (lib/goalBoards): one player, no entry, staff or chat to set. */
  goals?: boolean;
  /** A weekly competition (SOTW, BOTW, EHB): the roster as it stands, so no sign-ups, teams or prizes here. */
  weekly?: boolean;
  /** Everyone plays alone, so there is no Teams section; characters per person is under Sign-ups. */
  solo?: boolean;
  /** Whether there is a "how tiles open" to set, any Extra scoring, and tier bonuses in it (lib/eventAxes). Not said = yes. */
  opens?: boolean;
  extraScoring?: boolean;
  tierBonus?: boolean;
  /** The board is a game mode (lib/gameModes): its rules get a section of their own, after Event. */
  mode?: SettingsGameMode | null;
}

export interface TabInfo {
  key: SettingsTab;
  /** Path under /settings ('' for the first tab). */
  slug: string;
  label: string;
  /** One line on what is in it, shown under the tab strip and on the settings map. */
  blurb: string;
}

const BLURB: Record<SettingsTab, (kind: SettingsKind) => string> = {
  event: () => 'The name and look, the format and board size, and when it starts and ends.',
  mode: (k) =>
    k.mode === 'battleship'
      ? 'The fleets, who calls the shots, what hits and sinks are worth, and power-ups.'
      : k.mode === 'territory'
        ? 'The regions and the challenge that decides each, home regions, and points per hour held.'
        : k.mode === 'snakes'
          ? 'The road, its shortcuts and skulls, who rolls, and how the finish works.'
          : 'The rounds, how many teams go out in each, and where knocked-out players go.',
  board: () => 'When players see the board and the standings, which game-mode worlds count, and extra scoring.',
  access: (k) => (k.creator ? 'Who can see this event and who can join it, by their channel or role.' : 'Who can see and enter this event, and any clans you co-host it with.'),
  signups: (k) =>
    k.solo
      ? 'The form and its dates, who gets in and with how many characters, the entry fee, and the prizes.'
      : 'When sign-ups open and close, the form, who gets in, the entry fee, and what each place wins.',
  joining: () => 'How teams are made, and how many characters each person brings.',
  rules: () => 'The rules your players follow, and posting them to Discord.',
  chat: () => 'The board’s chat in the plugin, who reads team chats, pausing it, and the drops feed in game chat.',
  staff: () => 'The people who help run this event: board editors, settings editors and treasurers.',
  stream: (k) => (k.creator ? 'The stream overlay, channel panels, and the moderators for the stream.' : 'The stream overlay and channel panels.'),
  more: () => 'Copy this event, save it as a template, share the board, pick the lucky tile, or delete it.',
};

const SLUG: Record<SettingsTab, string> = { event: '', mode: 'mode', board: 'board', rules: 'rules', access: 'access', signups: 'signups', joining: 'joining', chat: 'chat', staff: 'staff', stream: 'stream', more: 'more' };

/**
 * BOARD & RULES. How the board plays (its game mode, how tiles open, standings, worlds), its rulebook
 * and who runs it left Settings for a drawer on the Board's Edit and Manage modes
 * (app/admin/events/[eventId]/BoardRules). These are the sections that moved. A goals board keeps
 * them here, and a creator space keeps its board staff on Stream.
 */
export const BOARD_RULES_TABS: readonly SettingsTab[] = ['mode', 'board', 'rules', 'staff'];

/** Is this section in the Board & rules drawer for this host, rather than in Settings? */
export function inBoardRules(kind: Pick<SettingsKind, 'goals'>, tab: SettingsTab): boolean {
  return !kind.goals && BOARD_RULES_TABS.includes(tab);
}

/** The drawer, opened (on the Board's Edit mode), at one setting if given: `/admin/events/7/tiles?rules=1#reveal`. */
export function boardRulesHref(eventId: number, anchor?: string): string {
  // How tiles open is on the Board itself where it has a Schedule or Rotation view, and in the drawer
  // where it has neither: whichever holds it opens for the anchor (TilesClient, BoardRulesDrawer).
  if (anchor === 'opening') return `/admin/events/${eventId}/tiles#opening`;
  return `/admin/events/${eventId}/tiles?rules=1${anchor ? `#${anchor}` : ''}`;
}

/** One part of the Board & rules drawer: its anchor there and its heading. */
export interface BoardRulesPartInfo {
  key: 'mode' | 'race' | 'board' | 'rules' | 'staff';
  anchor: string;
  label: string;
}

/**
 * The drawer's parts, in its order, for this board. The drawer draws them (BoardRules) and Settings
 * lists them under its own sections, so Settings is the one place that names every setting.
 */
export function boardRulesParts(kind: SettingsKind, board: { race: boolean; practice: boolean }): BoardRulesPartInfo[] {
  if (kind.goals) return [];
  return [
    ...(kind.mode ? [{ key: 'mode' as const, anchor: 'tab-mode', label: MODE_LABEL[kind.mode] }] : []),
    ...(board.race ? [{ key: 'race' as const, anchor: 'race-rules', label: 'Race rules' }] : []),
    { key: 'board', anchor: 'tab-board', label: 'How it plays' },
    { key: 'rules', anchor: 'tab-rules', label: 'Rules' },
    ...(board.practice ? [] : [{ key: 'staff' as const, anchor: 'tab-staff', label: 'People' }]),
  ];
}

/**
 * The sections Settings shows. `withBoardRules` keeps the ones that moved to the Board & rules drawer
 * (for the drawer's own headings and the settings map).
 */
export function tabsFor(kind: SettingsKind, opts: { withBoardRules?: boolean } = {}): TabInfo[] {
  const all = allTabsFor(kind);
  return opts.withBoardRules ? all : all.filter((t) => !inBoardRules(kind, t.key));
}

/** Sections with nothing in them for somebody who may change settings but is no admin (lib/eventSettingsAccess). */
const ADMIN_TABS: readonly SettingsTab[] = ['access', 'staff', 'stream', 'more'];
/** …and the settings that stay an admin's inside the sections they do see. */
const ADMIN_SETTINGS: ReadonlySet<string> = new Set(['fee', 'prizes', 'gear-prices']);

/**
 * Settings as somebody with "Can change event settings" sees it. All of it is on the one page: the
 * Board & rules drawer is on the Board, which this job may not open.
 */
export function holderTabsFor(kind: SettingsKind): TabInfo[] {
  return tabsFor(kind, { withBoardRules: true })
    .filter((t) => !ADMIN_TABS.includes(t.key))
    .map((t) =>
      t.key === 'signups'
        ? { ...t, label: 'Sign-ups', blurb: kind.solo ? 'The form and its dates, and who gets in and with how many characters.' : 'When sign-ups open and close, the form, and who gets in.' }
        : t.key === 'event'
          ? { ...t, blurb: 'The name and look, and when it starts and ends.' }
          : t,
    );
}

function allTabsFor(kind: SettingsKind): TabInfo[] {
  const t = (key: SettingsTab, label: string): TabInfo => ({ key, slug: SLUG[key], label, blurb: BLURB[key](kind) });
  if (kind.goals) return [t('event', 'Board'), t('board', 'Play'), t('rules', 'Rules'), t('stream', 'Stream')];
  // A game mode is what the board IS, so its rules come straight after what the event is.
  const mode = kind.mode ? [t('mode', MODE_LABEL[kind.mode])] : [];
  const joining = kind.weekly ? [] : [t('signups', 'Sign-ups and prizes'), ...(kind.solo ? [] : [t('joining', 'Teams')])];
  if (kind.creator) {
    return [t('event', 'Event'), ...mode, t('board', 'Board & play'), t('access', 'Viewers'), ...joining, t('rules', 'Rules'), t('chat', 'Chat'), t('stream', 'Stream'), t('more', 'More')];
  }
  return [
    t('event', 'Event'),
    ...mode,
    t('board', 'Board & play'),
    t('access', 'Entry & co-hosts'),
    ...joining,
    t('rules', 'Rules'),
    t('chat', 'Chat'),
    t('staff', 'Staff'),
    ...(kind.streams ? [t('stream', 'Stream')] : []),
    t('more', 'More'),
  ];
}

/**
 * Where a tab's section is, for an event: `/admin/events/7/settings#tab-board`. Settings is one page
 * now; the tabs are its sections, and the first one is the top of the page.
 */
export function tabHref(eventId: number, tab: SettingsTab, kind?: Pick<SettingsKind, 'goals'>): string {
  if (inBoardRules(kind ?? {}, tab)) return boardRulesHref(eventId, `tab-${tab}`);
  return `/admin/events/${eventId}/settings${SLUG[tab] ? `#tab-${tab}` : ''}`;
}

/**
 * Anchors that live in the Board & rules drawer now: the moved sections, and every setting in them.
 * The Settings page forwards an old link to one of these (MovedSettingRedirect); settingHref goes
 * straight there.
 */
export const BOARD_RULES_ANCHORS: ReadonlySet<string> = new Set([
  'tab-mode', 'tab-board', 'tab-rules', 'tab-staff',
  'race-rules', 'month-end', 'game-mode', 'reveal', 'opening', 'extra-scoring', 'tier-bonus', 'standings', 'worlds', 'gear-prices',
  'rulebook', 'start-proof', 'staff', 'board-owner', 'territory-regions',
]);

/** One setting, by its anchor: `/admin/events/7/settings#look`, or in the Board & rules drawer. */
export function settingHref(eventId: number, anchor: string, kind?: Partial<Pick<SettingsKind, 'goals' | 'creator'>>): string {
  // A space's board staff are its stream's mods, on Stream (staffTab).
  const stays = kind?.goals || (anchor === 'staff' && kind?.creator);
  if (!stays && BOARD_RULES_ANCHORS.has(anchor)) return boardRulesHref(eventId, anchor);
  return `/admin/events/${eventId}/settings#${anchor}`;
}

/** A space keeps its board staff on Stream (they are the stream's mods); a clan on Staff. */
export function staffTab(kind: SettingsKind): SettingsTab {
  return kind.creator ? 'stream' : 'staff';
}

/** Teams, or Sign-ups on a solo board, which has no Teams section. */
function teamsTab(kind: SettingsKind): SettingsTab {
  return kind.solo ? 'signups' : 'joining';
}

// ── Search ───────────────────────────────────────────────────────────────────────────────────────

export interface SettingsEntry {
  /** The anchor on its tab (an element id), or the page for an entry elsewhere. */
  id: string;
  label: string;
  /** Other words people type for it. */
  keywords: string[];
  /** The settings tab it sits on, or a sibling page of the event (`elsewhere`). */
  tab: SettingsTab | ((kind: SettingsKind) => SettingsTab);
  /** For entries outside Settings: the event page path after /admin/events/<id>/. */
  elsewhere?: string;
  /** Only for this kind of host. */
  only?: (kind: SettingsKind) => boolean;
  /** A clan-wide setting this event's page defers to: a bare admin path with #anchor. */
  clanPath?: string;
}

export const SETTINGS_INDEX: SettingsEntry[] = [
  { id: 'look', label: 'Name, icon and banner', keywords: ['name', 'rename', 'icon', 'banner', 'image', 'logo', 'picture', 'look'], tab: 'event' },
  { id: 'format', label: 'Format', keywords: ['type', 'shape', 'board size', 'mode', 'bingo', 'race', 'ladder', 'points', 'grid'], tab: 'event' },
  { id: 'schedule', label: 'Dates and schedule', keywords: ['dates', 'start', 'end', 'time', 'timezone', 'open-ended', 'when'], tab: 'event' },
  {
    id: 'game-mode',
    label: 'Game mode rules',
    keywords: ['game mode', 'battleship', 'fleet', 'ships', 'shots', 'sonar', 'territory', 'regions', 'map', 'homes', 'elimination', 'rounds', 'cuts', 'knocked out', 'shortcuts', 'skulls', 'snakes', 'road', 'roll'],
    tab: 'mode',
    only: (k) => !!k.mode,
  },
  { id: 'reveal', label: 'Reveal tiles', keywords: ['hide tiles', 'reveal', 'visible', 'early', 'hidden board', 'show board'], tab: 'board' },
  { id: 'opening', label: 'How tiles open', keywords: ['progressive', 'rotating', 'draw', 'staggered', 'one at a time', 'reveal rules', 'timer'], tab: 'board', only: (k) => k.opens !== false },
  { id: 'extra-scoring', label: 'Extra scoring', keywords: ['first finisher', 'first to finish', 'bonus points', 'lock', 'lockout', 'decay', 'grow', 'points over time'], tab: 'board', only: (k) => k.extraScoring !== false },
  { id: 'tier-bonus', label: 'Tier bonuses', keywords: ['tier', 'bonus', 'difficulty', 'elite', 'grandmaster', 'clear a tier', 'points'], tab: 'board', only: (k) => k.tierBonus !== false },
  { id: 'standings', label: 'Hide standings', keywords: ['leaderboard', 'scores', 'hidden standings', 'curtain', 'ranking'], tab: 'board' },
  { id: 'worlds', label: 'Game-mode worlds', keywords: ['leagues', 'deadman', 'game mode', 'hardcore', 'fresh start', 'worlds'], tab: 'board' },
  { id: 'gear-prices', label: 'Gear prices', keywords: ['gear', 'budget', 'price', 'untradeable', 'infernal cape', 'cheapest gear', 'gear value', 'gp'], tab: 'board', only: (k) => !k.weekly && !k.goals },
  { id: 'join-steps', label: 'How players join', keywords: ['join', 'joining', 'steps', 'journey', 'how to join', 'sign-ups', 'signups'], tab: 'signups' },
  { id: 'who-gets-added', label: 'Sign-up form and who gets added', keywords: ['sign-up', 'signup', 'sign up', 'form', 'auto enrol', 'auto enroll', 'keep adding', 'plugin members', 'add them all', 'turn on sign-ups'], tab: 'signups' },
  {
    id: 'signup-dates',
    label: 'Sign-up dates',
    keywords: ['sign-up dates', 'signup dates', 'sign up dates', 'dates', 'opens', 'closes', 'open', 'close', 'deadline', 'sign-up deadline', 'captains deadline', 'when'],
    tab: 'signups',
  },
  { id: 'signup-form', label: 'Sign-up questions', keywords: ['questions', 'form', 'ask', 'sign-up form', 'signup form', 'custom questions', 'fields'], tab: 'signups' },
  { id: 'straight-in', label: 'Staff OK each sign-up', keywords: ['approve', 'approval', 'straight in', 'auto approve', 'pending', 'let in', 'accept', 'sign-ups'], tab: 'signups' },
  { id: 'fee', label: 'Entry fee', keywords: ['fee', 'entry fee', 'gp', 'guest fee', 'pay', 'buy-in', 'buy in', 'payment deadline', 'added prize pool'], tab: 'signups' },
  { id: 'placement', label: 'How teams are made', keywords: ['teams', 'draft', 'captains', 'auto-balance', 'balance', 'placement', 'solo', 'pick team', 'smallest team'], tab: teamsTab },
  {
    id: 'prizes',
    label: 'Prizes',
    keywords: ['prizes', 'prize', 'prize pool', 'pool', 'split', 'places', 'first place', 'winnings', 'rewards', 'coffer', 'gp'],
    tab: 'signups',
  },
  { id: 'accounts', label: 'Characters per person', keywords: ['alts', 'accounts', 'characters', 'multiple accounts', 'per person'], tab: teamsTab },
  { id: 'shared-accounts', label: 'Check for shared accounts', keywords: ['shared account', 'account sharing', 'boosting', 'cheating', 'ip', 'same network', 'alts'], tab: (k) => (k.weekly ? 'rules' : 'signups'), only: (k) => !k.goals },
  { id: 'rulebook', label: 'Rules and Discord announcement', keywords: ['rules', 'rulebook', 'house rules', 'post rules', 'discord rules', 'announcement'], tab: 'rules' },
  { id: 'access', label: 'Who can see and enter', keywords: ['visibility', 'who can see', 'invite', 'invited', 'advertise', 'public', 'private', 'entry', 'listed'], tab: 'access' },
  {
    id: 'gate',
    label: 'Who can join (viewers)',
    keywords: ['twitch', 'kick', 'youtube', 'followers', 'subscribers', 'subs', 'members', 'viewers', 'gate', 'discord role', 'boosters'],
    tab: 'access',
    only: (k) => k.streams,
  },
  {
    id: 'cohosts',
    label: 'Co-hosts and the pot',
    keywords: ['co-host', 'cohost', 'clans', 'invite clan', 'cash', 'pot', 'settlement', 'clan vs clan'],
    tab: 'access',
    only: (k) => !k.creator,
  },
  { id: 'event-chat', label: 'Event chat', keywords: ['chat', 'board chat', 'plugin chat', 'feed tab', 'turn on chat', 'chatbox tag', 'chat tag', 'talk'], tab: 'chat' },
  { id: 'team-chats', label: 'Staff can read every team’s chat', keywords: ['team chat', 'team chats', 'private', 'privacy', 'staff read', 'chat'], tab: 'chat' },
  { id: 'chat-feed', label: 'In-game drops feed', keywords: ['feed', 'chat feed', 'drops feed', 'runelite chat', 'game chat', 'drops', 'completions', 'chat'], tab: 'chat' },
  { id: 'chat-moderation', label: 'Chat moderation and pausing', keywords: ['moderate', 'moderation', 'mute', 'ban', 'timeout', 'delete messages', 'slow mode', 'chat', 'pause', 'pause chat', 'read-only', 'lock chat', 'freeze', 'raid', 'spam'], tab: 'chat' },
  { id: 'staff', label: 'Board staff', keywords: ['board editor', 'treasurer', 'helpers', 'mods', 'moderators', 'staff', 'editor'], tab: staffTab },
  {
    id: 'overlay',
    label: 'Stream overlay and channel panels',
    keywords: ['obs', 'overlay', 'stream', 'panels', 'celebrate', 'theme', 'browser source', 'kick panels', 'twitch panels'],
    tab: 'stream',
    only: (k) => k.streams,
  },
  { id: 'clone', label: 'Run it again', keywords: ['copy', 'run again', 'duplicate', 'clone'], tab: 'more' },
  { id: 'lucky-tile', label: 'Pick the lucky tile', keywords: ['lottery', 'jackpot', 'recap', 'award', 'lucky'], tab: 'more' },
  { id: 'template', label: 'Save as a template', keywords: ['preset', 'template', 'reuse'], tab: 'more' },
  { id: 'library', label: 'Board library', keywords: ['share', 'library', 'suggest', 'starter board', 'publish'], tab: 'more' },
  { id: 'delete', label: 'Delete event', keywords: ['remove', 'danger', 'delete', 'erase'], tab: 'more' },
  // Elsewhere in the event: what people look for in Settings but lives on its own tab.
  { id: 'discord', label: 'Discord channels and pings', keywords: ['discord', 'channels', 'webhook', 'pings', 'roles', 'announcements', 'posts'], tab: 'event', elsewhere: 'discord' },
  { id: 'signups', label: 'Sign-up answers and fee proof', keywords: ['answers', 'applications', 'fee proof', 'paid', 'who signed up'], tab: 'event', elsewhere: 'signups' },
  { id: 'players', label: 'Players & teams', keywords: ['players', 'teams', 'waiting', 'let in', 'pool', 'captains', 'move player'], tab: 'event', elsewhere: 'players' },
  { id: 'payouts', label: 'Pay the winners', keywords: ['payouts', 'pay out', 'paid', 'winners', 'announce payouts', 'prizes'], tab: 'event', elsewhere: 'payouts' },
  { id: 'tiles', label: 'Tiles and points', keywords: ['tiles', 'tasks', 'points', 'board', 'goals', 'tile kinds'], tab: 'event', elsewhere: 'tiles' },
  { id: 'survey', label: 'Survey after the event', keywords: ['survey', 'feedback', 'questions', 'poll', 'after the event'], tab: 'event', elsewhere: 'survey' },
  { id: 'stats', label: 'Standings, gains and baselines', keywords: ['stats', 'standings', 'gains', 'baselines', 'starting stats'], tab: 'event', elsewhere: 'stats' },
  { id: 'proofs', label: 'Proofs and submissions', keywords: ['proofs', 'submissions', 'screenshots', 'evidence', 'flagged'], tab: 'event', elsewhere: 'proofs' },
  // Clan-wide settings that every event inherits — the other half of "where is that setting?".
  { id: 'clan-house-rules', label: 'Clan house rules (all events)', keywords: ['house rules', 'rules text', 'rules link', 'clan rules'], tab: 'rules', clanPath: '/admin/rules#house-rules' },
  { id: 'clan-fees', label: 'Fee sign-off (all events)', keywords: ['fee', 'fees', 'confirmations', 'settle', 'sign off', 'entry fee'], tab: 'event', clanPath: '/admin/rules#fees' },
  { id: 'clan-tiers', label: 'Difficulty tiers and balance rates', keywords: ['tiers', 'difficulty', 'balance', 'effort', 'rates', 'bands'], tab: 'event', clanPath: '/admin/rules#scoring' },
  { id: 'clan-feed', label: 'Lately feed and luck floors', keywords: ['lately', 'feed', 'luck', 'deaths', 'min drop value', 'combat tasks'], tab: 'event', clanPath: '/admin/rules#feeds' },
  { id: 'clan-event-posts', label: 'Default event posts in Discord', keywords: ['default posts', 'event posts', 'pings', 'player role', 'cleanup'], tab: 'event', clanPath: '/admin/integrations#discord-event-posts', only: (k) => !k.creator },
];

export interface SearchHit {
  id: string;
  label: string;
  /** Where it opens: a settings tab with #id, or the sibling page. */
  href: string;
  /** "Board & play", or "Discord tab" for an entry elsewhere. */
  where: string;
  elsewhere: boolean;
}

const ELSEWHERE_LABEL: Record<string, string> = { discord: 'Discord tab', players: 'Players & teams', signups: 'Sign-up answers', teams: 'Teams', payouts: 'Prizes page', tiles: 'Tiles', survey: 'Overview', stats: 'Overview', proofs: 'Overview' };

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Entries matching what was typed, best first: a label that starts with it, then one containing it,
 * then a keyword. Every word typed must appear somewhere in the entry. Settings before elsewhere.
 */
export function searchSettings(query: string, eventId: number, kind: SettingsKind, limit = 8, holder = false): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const words = q.split(' ');
  // `holder`: may change settings, is no admin (holderTabsFor). Only what they can open is found.
  const tabs = holder ? holderTabsFor(kind) : tabsFor(kind);
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const e of SETTINGS_INDEX) {
    if (e.only && !e.only(kind)) continue;
    if (holder && (e.elsewhere || e.clanPath || ADMIN_SETTINGS.has(e.id))) continue;
    const label = norm(e.label);
    const keys = e.keywords.map(norm);
    const hay = `${label} ${keys.join(' ')}`;
    if (!words.every((w) => hay.includes(w))) continue;
    let score = 0;
    if (label.startsWith(q)) score = 300;
    else if (label.includes(q)) score = 200;
    else if (keys.some((k) => k.startsWith(q))) score = 150;
    else score = 100;
    const tab = typeof e.tab === 'function' ? e.tab(kind) : e.tab;
    // In the Board & rules drawer: found here, opened there.
    if (!holder && !e.elsewhere && !e.clanPath && inBoardRules(kind, tab)) {
      scored.push({ hit: { id: e.id, label: e.label, href: boardRulesHref(eventId, e.id), where: 'Board & rules', elsewhere: true }, score });
      continue;
    }
    // A tab this host does not have (a clan without Streaming and the overlay) is not a result.
    if (!e.elsewhere && !e.clanPath && !tabs.some((t) => t.key === tab)) continue;
    if (e.clanPath) {
      scored.push({ hit: { id: e.id, label: e.label, href: e.clanPath, where: 'Clan settings', elsewhere: true }, score: score - 60 });
      continue;
    }
    const href = e.elsewhere ? `/admin/events/${eventId}/${e.elsewhere}` : holder ? `/admin/events/${eventId}/settings#${e.id}` : settingHref(eventId, e.id, kind);
    const where = e.elsewhere ? (ELSEWHERE_LABEL[e.elsewhere] ?? e.elsewhere) : (tabs.find((t) => t.key === tab)?.label ?? '');
    scored.push({ hit: { id: e.id, label: e.label, href, where, elsewhere: !!e.elsewhere }, score: score - (e.elsewhere ? 50 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.hit);
}
