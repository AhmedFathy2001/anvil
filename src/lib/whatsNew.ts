// "What's new", in players' words: a short, hand-written list for /whats-new.
//
// NOT the release notes. Those (releases/*.md, /changelog) list every fix for every release; this is
// the handful of things a player or a clan's staff would actually notice, grouped, with links to
// where they can try them. Each entry says who it is for, so the page can put the ones that matter to
// the viewer first and fill the links with THEIR clan ("Set The AFK Spot's name colour").
//
// Pure: no database. The page resolves the viewer (app/whats-new/page.tsx) and hands a `Viewer` to
// the functions below, which is what tests/whats-new.test.ts exercises.
//
// WRITING ONE: newest first. A title of a few words, one or two plain sentences, no version numbers,
// no internal names. Links go to real pages only. A link that needs one of the viewer's clans puts
// `{clan}` in its href (the clan's slug) and may put `{clanName}` in its label; it is shown once per
// matching clan, and dropped for a viewer with none. A plugin change that is not in the RuneLite hub
// build yet gets `pluginUpdate: 'next'`, which the page shows as "Coming in the next plugin update".

import type { SupporterTierId } from './supporterTiers.ts';
import { clanBasePath } from '@/lib/clanScopedPaths';

/** A condition on one of the viewer's clans. Every field given must hold for the same clan. */
export interface ClanReq {
  /** 'staff' = moderator or above (owner, admin, treasurer, moderator); 'admin' = owner or admin; 'owner'. */
  role?: 'staff' | 'admin' | 'owner';
  /** Minimum boost level. */
  boost?: 1 | 2 | 3;
  /** An in-game clan, or a creator space. Either, when left out. */
  kind?: 'clan' | 'creator';
}

/**
 * Who an entry is for. An entry with several audiences is for anyone matching ANY of them; a clan
 * condition (`{ clan: … }`) combines its fields for one clan, e.g. "an admin of a boosted clan".
 */
export type Audience =
  | 'everyone'
  /** Any Supporter tier. */
  | 'supporter'
  /** Champion or Patron. */
  | 'champion+'
  | 'patron'
  /** Moderator or above in any clan. */
  | 'clanStaff'
  /** Owner or admin of any clan. */
  | 'clanAdmin'
  /** A member or staff of a clan at boost level 1 or more. */
  | 'boostedClan'
  /** The same, level 2 or more. */
  | 'boostedClan2'
  /** Owns a creator space. */
  | 'creatorOwner'
  /** Has played with the Anvil plugin. */
  | 'pluginUser'
  | { clan: ClanReq };

export interface WhatsNewLink {
  label: string;
  /** A site path. `{clan}` is replaced by the slug of each matching clan (see `clan`). */
  href: string;
  /** Which of the viewer's clans fill `{clan}`. Any clan of theirs when left out. */
  clan?: ClanReq;
  /** The page needs a signed-in account: a signed-out viewer is sent through sign-in. */
  account?: boolean;
  /** The page only exists on the main Anvil site, not on a self-hosted or custom-domain instance. */
  apexOnly?: boolean;
}

export interface WhatsNewEntry {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  /** One or two plain sentences. */
  body: string;
  /** Everyone, when left out. */
  audience?: Audience[];
  links?: WhatsNewLink[];
  /** Set while a plugin change waits for the RuneLite hub. */
  pluginUpdate?: 'next';
}

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: '2026-12-04-fight-rules',
    date: '2026-12-04',
    title: 'Fight rules on tiles',
    body: 'Tiles can ban food, potions, special attacks, spells or a specific item, or cap your gear’s value. Break a rule mid-fight and the plugin tells you straight away, so you can reset instead of finishing a run that won’t count.',
    links: [{ label: 'How tiles work', href: '/guide/tiles' }],
  },
  {
    id: '2026-12-04-toa-invocations',
    date: '2026-12-04',
    title: 'ToA invocation tiles',
    body: 'A Tombs of Amascut tile can ask for specific invocations. Open your party’s Invocations tab before you enter and the plugin checks them for you; it reminds you in chat if you forget.',
    audience: ['pluginUser'],
  },
  {
    id: '2026-12-04-waves-delves',
    date: '2026-12-04',
    title: 'Wave and delve tiles',
    body: 'Doom of Mokhaiotl delves, Fortis Colosseum, Inferno and Fight Caves can be tiles, judged at the depth the tile asks for. Food or a death after that depth doesn’t spoil it.',
  },
  {
    id: '2026-12-04-tile-editor',
    date: '2026-12-04',
    title: 'A new tile editor',
    body: 'One layout for every tile in a large window, with contests like Most and First to finish, and a classic side panel for quick edits.',
    audience: ['clanStaff'],
    links: [{ label: 'Your events', href: '/c/{clan}/admin/events', clan: { role: 'staff' } }],
  },
  {
    id: '2026-12-04-streaks-gathering',
    date: '2026-12-04',
    title: 'Fairer streaks and gathering tiles',
    body: 'Kills in a row now end if you leave the boss, not only if you die, and boss drops or raid chest loot no longer count as gathered items.',
    audience: ['pluginUser'],
  },
  {
    id: '2026-11-18-easier-joining',
    date: '2026-11-18',
    title: 'Joining takes one page',
    body: 'Name your character on the sign-up or apply page and prove it with the plugin, an XP check, or a staff vouch. Invite links seat you and sign you up with one Join button.',
  },
  {
    id: '2026-11-18-your-data',
    date: '2026-11-18',
    title: 'Download your data or delete your account',
    body: 'Settings has a Your data section: download everything Anvil holds about you, or delete your account.',
    links: [{ label: 'Your data', href: '/settings/account', account: true }],
  },
  {
    id: '2026-11-18-phone-pass',
    date: '2026-11-18',
    title: 'Better on a phone',
    body: 'A scrollable menu, larger tap targets, readable tile names, and the board first on event pages. Admin lists turn into cards on small screens.',
  },
  {
    id: '2026-11-18-board-touches',
    date: '2026-11-18',
    title: 'Small things on the board',
    body: 'Hover a tile to see the count and who on your team is going for it. A toast shows when a team completes a line, and one "You’re in" list on the events page shows everything you are playing with where you stand.',
    links: [{ label: 'Events', href: '/c/{clan}/events' }],
  },
  {
    id: '2026-11-18-guides-on-page',
    date: '2026-11-18',
    title: 'Guides that walk you through it',
    body: 'A run-an-event guide sits on every event admin page, with a new-owner guide on the dashboard and setup wizard and a moderator guide. They show the next step and link straight to it.',
    audience: ['clanStaff'],
  },
  {
    id: '2026-11-18-admission-paths',
    date: '2026-11-18',
    title: 'See how each person got in',
    body: 'Roster and team rows show whether a character was proven by the plugin, an XP check or a staff vouch, with an "Awaiting vouch" filter. A vouch from staff completes what was held for that person.',
    audience: ['clanStaff'],
    links: [{ label: 'Members', href: '/c/{clan}/members' }],
  },
  {
    id: '2026-11-18-anvil-chat-fixes',
    date: '2026-11-18',
    title: 'Anvil chat fixes',
    body: 'The Anvil icon stays on the line it belongs to, relayed clan lines keep the sender’s rank icon, and the chat and clan lists no longer flicker. Restart RuneLite to get the update.',
    audience: ['pluginUser'],
  },
  {
    id: '2026-11-18-item-hunt',
    date: '2026-11-18',
    title: 'Item hunt: a new kind of competition',
    body: 'The clan races for a drop: a pet, a unique, anything you pick. The first one wins, or whoever gets the most by the end. Drops count on their own through the plugin, or with a screenshot your staff approve.',
    links: [{ label: 'Competitions', href: '/c/{clan}/events' }],
  },
  {
    id: '2026-11-18-efficient-hours',
    date: '2026-11-18',
    title: 'Hours at an efficient pace',
    body: 'Hours for every boss and skill are now counted at an efficient pace, so nobody is credited more time than they played. Your hours will read lower than before, on your profile, the Members page and efficiency competitions.',
    links: [{ label: 'Members', href: '/c/{clan}/members' }],
  },
  {
    id: '2026-11-18-pet-drop-reading',
    date: '2026-11-18',
    title: 'What you were on when it dropped',
    body: 'A pet or drop in a single-skill or single-boss competition now shows the XP or kill count it landed on, in the feed and the recap.',
  },
  {
    id: '2026-11-18-competition-recap-feed',
    date: '2026-11-18',
    title: 'A feed and a recap for every competition',
    body: 'Each competition has a Feed tab kept to its own bosses or skill: drops, deaths and changes at the top. When it ends, a Recap shows your week, who died where and who got lucky.',
    links: [{ label: 'Competitions', href: '/c/{clan}/events' }],
  },
  {
    id: '2026-11-18-event-page-your-team',
    date: '2026-11-18',
    title: 'Redesigned event pages',
    body: 'Event, competition and clan event pages have a new layout. Each opens on your own team and the tiles closest to done, with the board and standings side by side, a short Latest strip, and the full feed beside the chat on Feed & chat.',
    links: [{ label: 'Events', href: '/c/{clan}/events' }],
  },
  {
    id: '2026-11-18-competition-signups',
    date: '2026-11-18',
    title: 'Sign yourself up for a competition',
    body: 'When your clan lets people sign up, you can enter your own character from the competition’s page any time until it ends. Some competitions have an entry fee, paid in game.',
    links: [{ label: 'Competitions', href: '/c/{clan}/events' }],
  },
  {
    id: '2026-11-18-competition-options',
    date: '2026-11-18',
    title: 'More ways to run a competition',
    body: 'Take sign-ups and entry fees, count up to ten bosses or skills in one weekly, or run an item hunt for a drop. Fees can go into the prizes, and Discord gets a daily update and halfway standings.',
    audience: ['clanStaff'],
  },
  {
    id: '2026-11-18-race-lifelines',
    date: '2026-11-18',
    title: 'Easier options and lifelines in a tile race',
    body: 'Give a race tile an easier option. It can open for everyone as time passes, or for one team when it spends a lifeline. The road editor also saves drafts now.',
    audience: ['clanStaff'],
  },
  {
    id: '2026-11-18-quick-add-voice',
    date: '2026-11-18',
    title: 'Speak your tile list',
    body: 'Quick add can listen while you read out your tiles, and a tile can be named on its own line: "25 rumours called Rumour mill".',
    audience: ['clanStaff'],
  },
  {
    id: '2026-11-18-drop-posts',
    date: '2026-11-18',
    title: 'Drop posts with the numbers',
    body: 'Notable drop posts in Discord now say where the drop came from, the kill count and the drop rate when they are known.',
  },
  {
    id: '2026-11-18-members-luck-hours',
    date: '2026-11-18',
    title: 'Luck this week, and fairer hours',
    body: 'The Members page shows luck for this week or all time, and hours are counted more accurately for Slayer, minigame bosses and Sailing.',
    links: [{ label: 'Members', href: '/c/{clan}/members' }],
  },
  {
    id: '2026-11-11-feed-chat-page',
    date: '2026-11-11',
    title: 'Follow an event from your phone',
    body: 'Every event has a Feed & chat page on the website that updates live, so you can follow the board and talk to your team away from the game. The event page now has tabs for Board, Stats, Feed & chat, Rules and Moderate.',
  },
  {
    id: '2026-11-11-race-hidden-tiles',
    date: '2026-11-11',
    title: 'Hide what’s ahead in a tile race',
    body: 'A tile race can hide tiles past each team’s next step, from players or from event staff too. Discord posts that would name a hidden tile only go to a team’s own channel.',
    audience: ['clanStaff'],
  },
  {
    id: '2026-11-11-streaks-heat',
    date: '2026-11-11',
    title: 'Weekly streaks and clan heat',
    body: 'Play in a week and your streak grows; your clan gets a heat rating from everyone’s streaks. See them on Members, Hall of Records and event rosters.',
    links: [{ label: 'Members', href: '/c/{clan}/members' }],
  },
  {
    id: '2026-11-11-supporter-tenure-gifts',
    date: '2026-11-11',
    title: 'Tenure badges and Supporter gifts',
    body: 'Your Supporter star grows the longer you stay, and clans that keep paying get a tenure badge too. You can now gift Supporter to a friend, and gifts stack.',
    links: [{ label: 'Gift Supporter', href: '/supporter/gift', apexOnly: true }],
  },
  {
    id: '2026-11-11-same-name-clogs',
    date: '2026-11-11',
    title: 'Every collection log slot, even same-named ones',
    body: 'Slots that share a name, like each Decorative armour piece, are now listed separately with their own icon, on your profile and on tiles.',
  },
  {
    id: '2026-11-09-side-panel',
    date: '2026-11-09',
    title: 'A new side panel',
    body: 'Every tab in the RuneLite side panel has been rebuilt: where you stand at a glance, what to do next, your profile with a banner and display case, a searchable collection log, and every live board you’re on tracked at once.',
    audience: ['pluginUser'],
    links: [{ label: 'The side panel, tab by tab', href: '/guide/side-panel' }],
  },
  {
    id: '2026-11-09-team-competitions',
    date: '2026-11-09',
    title: 'Team and clan vs clan competitions',
    body: 'Run a competition as balanced teams, or race any number of other clans. Each clan accepts the invite, picks all or selected members, and players can opt out.',
    audience: ['clanStaff'],
    links: [{ label: 'How team competitions work', href: '/guide/team-competitions' }],
  },
  {
    id: '2026-11-09-announcements',
    date: '2026-11-09',
    title: 'Announcements your clan sets for everyone',
    body: 'Slayer, clues, speedruns, kill count milestones, BA gambles and your own custom messages can now post too, each with its own wording and screenshot switch. Members follow the clan’s defaults unless they pick their own.',
    audience: ['clanAdmin'],
    links: [{ label: 'Clan Discord settings', href: '/c/{clan}/admin/integrations', clan: { role: 'admin' } }],
  },
  {
    id: '2026-11-09-my-announcements',
    date: '2026-11-09',
    title: 'Choose what you announce',
    body: 'Drops now post from 1m or 1 in 1,000 by default, following your clan. Turn on new kinds like slayer or kill count milestones, change the wording, and give each of your own webhooks its own filters.',
    audience: ['pluginUser'],
    links: [{ label: 'Your announcement settings', href: '/settings/posts#discord-posts', account: true }],
  },
  {
    id: '2026-11-09-chat-channels',
    date: '2026-11-09',
    title: 'Event chat channels',
    body: 'Event chat now has My team, All teams and Announcements, with unread counts. Only the host and mods post announcements.',
    audience: ['pluginUser', 'clanStaff'],
  },
  {
    id: '2026-11-09-races',
    date: '2026-11-09',
    title: 'Branching tile races',
    body: 'Tile races can split into several roads and meet again, with one start and one finish. The race track shows each road and where you are.',
    audience: ['clanStaff'],
    links: [{ label: 'Event formats', href: '/guide/formats' }],
  },
  {
    id: '2026-11-09-records',
    date: '2026-11-09',
    title: 'Records, efficient hours and drop luck',
    body: 'See your best day, week, month and year for every skill and boss, your efficient hours, and whether you went dry or got spooned on a drop.',
    links: [{ label: 'Odds, luck and records', href: '/guide/luck-and-records' }],
  },
  {
    id: '2026-11-07-name-looks',
    date: '2026-11-07',
    title: 'Name colours for dark and light pages',
    body: 'Supporters can pick one name look for dark backgrounds and another for light ones. Leave it alone and Anvil adjusts your colours so your name stays readable everywhere.',
    audience: ['supporter'],
    links: [
      { label: 'Set your name look', href: '/settings/profile#name-colours', account: true },
      { label: 'About Supporter', href: '/supporter', apexOnly: true },
    ],
  },
  {
    id: '2026-11-07-clan-name-colour',
    date: '2026-11-07',
    title: 'Your clan’s own name colour',
    body: 'Boosted clans can choose their own clan-name colour or gradient, with separate looks for dark and light backgrounds. Owners and admins set it on the clan’s Boosts page.',
    audience: [{ clan: { role: 'admin', boost: 1, kind: 'clan' } }, 'boostedClan'],
    links: [
      { label: 'Set {clanName}’s name colour', href: '/c/{clan}/admin/clan/boosts', clan: { role: 'admin', boost: 1, kind: 'clan' } },
      { label: 'How clan boosts work', href: '/settings/profile#boosts', account: true },
    ],
  },
  {
    id: '2026-11-07-character-banners',
    date: '2026-11-07',
    title: 'A banner for each character',
    body: 'Your banner and avatar now show on every character you play, on the site and in the plugin. You can also give each character its own, or keep your default.',
    audience: ['champion+'],
    links: [{ label: 'Profile look', href: '/settings/profile#look', account: true }],
  },
  {
    id: '2026-11-07-animated-banners',
    date: '2026-11-07',
    title: 'Animated banners play in the plugin',
    body: 'Animated clan and profile banners now play in the plugin’s side panel, cropped at the spot you picked on the site.',
    audience: ['champion+', 'boostedClan2'],
    links: [{ label: 'Profile look', href: '/settings/profile#look', account: true }],
  },
  {
    id: '2026-11-07-live-reactions',
    date: '2026-11-07',
    title: 'Live reactions on the Feed',
    body: 'GZ, Sad and Sit reactions on the plugin’s Feed tab update live for everyone watching, including your other open clients.',
    audience: ['pluginUser'],
    links: [{ label: 'Plugin guide', href: '/guide/plugin' }],
  },
  {
    id: '2026-11-07-plugin-panel-fixes',
    date: '2026-11-07',
    title: 'A tidier plugin side panel',
    body: 'Clan icons and player details are no longer cut off, and Supporter names show their full colours. Buttons you can’t use right now look greyed out.',
    audience: ['pluginUser'],
  },
  {
    id: '2026-11-07-boosts-per-clan',
    date: '2026-11-07',
    title: 'One boost per clan',
    body: 'Your boosts are listed once per clan, and Anvil picks which of your characters each one rides on. Your profile shows them the same way.',
    audience: ['champion+'],
    links: [{ label: 'Your boosts', href: '/settings/profile#boosts', account: true }],
  },
  {
    id: '2026-11-07-display-case-dates',
    date: '2026-11-07',
    title: 'Drop dates in your display case',
    body: 'A display-case item you got before Anvil was tracking now shows the date and kill count of its first recorded drop, when Anvil has one.',
    audience: ['supporter'],
    links: [{ label: 'Your display case', href: '/settings/profile#display-case', account: true }],
  },
  {
    id: '2026-11-07-creator-plans',
    date: '2026-11-07',
    title: 'Plans: monthly or yearly',
    body: 'Creators can start or upgrade a plan straight from the pricing page. A Monthly / Yearly switch shows yearly prices, two months free, as they become available.',
    audience: ['creatorOwner', 'clanAdmin'],
    links: [
      { label: 'Pricing', href: '/pricing', apexOnly: true },
      { label: 'Yearly prices', href: '/pricing?billing=yearly', apexOnly: true },
    ],
  },
  {
    id: '2026-11-07-coffer',
    date: '2026-11-07',
    title: 'Coffer: donors credited, no double entries',
    body: 'Staff can name who gave the gp when adding to the coffer with /coffer add in Discord. A deposit or withdrawal seen in clan chat is confirmed by the next member to open the coffer, instead of showing twice.',
    audience: [{ clan: { role: 'staff', kind: 'clan' } }],
    links: [{ label: 'Coffer guide', href: '/guide/coffer' }],
  },
  {
    id: '2026-11-07-event-posts',
    date: '2026-11-07',
    title: 'Clan event posts stay single',
    body: 'Changing where a clan event is posted now moves its announcement instead of leaving a second copy behind.',
    audience: [{ clan: { role: 'staff', kind: 'clan' } }],
    links: [{ label: '{clanName} clan events', href: '/c/{clan}/admin/clan-events', clan: { role: 'staff', kind: 'clan' } }],
  },
  {
    id: '2026-11-07-people-guides',
    date: '2026-11-07',
    title: 'Guides for your roster and staff roles',
    body: 'Two new guides cover who can join your clan, how guests work, and what each staff role can and can’t do.',
    audience: ['clanStaff'],
    links: [
      { label: 'Your people', href: '/guide/people' },
      { label: 'Staff roles', href: '/guide/staff-roles' },
      { label: '{clanName} people', href: '/c/{clan}/admin/people', clan: { role: 'staff' } },
    ],
  },
  {
    id: '2026-11-07-guides-tabs',
    date: '2026-11-07',
    title: 'Guides in two tabs',
    body: 'The guides page is split into Using Anvil, for the site and plugin, and In-game guides, for playing the game itself.',
    links: [
      { label: 'Using Anvil', href: '/guide' },
      { label: 'In-game guides', href: '/guide?tab=ingame' },
    ],
  },
  {
    id: '2026-11-07-footer',
    date: '2026-11-07',
    title: 'A cleaner footer',
    body: 'The links at the bottom of each page are grouped into Product, Support and Legal, and this page is one of them.',
  },
];

// =============================================================================
// The viewer, and matching
// =============================================================================

export interface ViewerClan {
  slug: string;
  name: string;
  /** 'clan' | 'creator' (lib/creatorSpaces). */
  kind: string;
  /** Their staff role here ('owner', 'admin', 'treasurer', 'moderator', 'editor'), or null. */
  role: string | null;
  boostLevel: number;
}

export interface Viewer {
  signedIn: boolean;
  tier: SupporterTierId | null;
  clans: ViewerClan[];
  pluginUser: boolean;
  /** On the main Anvil site (apex), where the marketing pages exist. */
  onApex: boolean;
}

export const SIGNED_OUT: Viewer = { signedIn: false, tier: null, clans: [], pluginUser: false, onApex: true };

const STAFF_ROLES = new Set(['owner', 'admin', 'treasurer', 'moderator']);
const ADMIN_ROLES = new Set(['owner', 'admin']);
const TIER_RANK: Record<SupporterTierId, number> = { supporter: 1, champion: 2, patron: 3 };

export function clanMeets(clan: ViewerClan, req: ClanReq | undefined): boolean {
  if (!req) return true;
  if (req.kind && (clan.kind === 'creator' ? 'creator' : 'clan') !== req.kind) return false;
  if (req.boost && clan.boostLevel < req.boost) return false;
  const role = clan.role ?? '';
  if (req.role === 'owner' && role !== 'owner') return false;
  if (req.role === 'admin' && !ADMIN_ROLES.has(role)) return false;
  if (req.role === 'staff' && !STAFF_ROLES.has(role)) return false;
  return true;
}

/** Does this one audience describe the viewer? 'everyone' is true for all, signed in or not. */
export function audienceMatches(a: Audience, v: Viewer): boolean {
  const rank = v.tier ? TIER_RANK[v.tier] : 0;
  const anyClan = (req: ClanReq) => v.clans.some((c) => clanMeets(c, req));
  if (typeof a === 'object') return anyClan(a.clan);
  switch (a) {
    case 'everyone':
      return true;
    case 'supporter':
      return rank >= 1;
    case 'champion+':
      return rank >= 2;
    case 'patron':
      return rank >= 3;
    case 'clanStaff':
      return anyClan({ role: 'staff' });
    case 'clanAdmin':
      return anyClan({ role: 'admin' });
    case 'boostedClan':
      return anyClan({ boost: 1 });
    case 'boostedClan2':
      return anyClan({ boost: 2 });
    case 'creatorOwner':
      return anyClan({ role: 'owner', kind: 'creator' });
    case 'pluginUser':
      return v.pluginUser;
  }
}

/**
 * Is this entry FOR this viewer in particular — a targeted audience that matches? Entries for
 * everyone are not personal, so they never land in "For you"; they are in "Everything new".
 */
export function isForViewer(entry: WhatsNewEntry, v: Viewer): boolean {
  if (!v.signedIn) return false;
  return (entry.audience ?? []).some((a) => a !== 'everyone' && audienceMatches(a, v));
}

// =============================================================================
// Links
// =============================================================================

export interface ResolvedLink {
  label: string;
  href: string;
  /** Signed-out viewer, account page: `href` already goes through sign-in. */
  signIn: boolean;
}

/** How many of a person's clans one clan link may expand into, so a card never becomes a list. */
export const MAX_CLAN_LINKS = 3;

/**
 * An entry's links for this viewer. A `{clan}` link becomes one link per matching clan (up to
 * MAX_CLAN_LINKS) and disappears when none match; an apex-only page disappears off the apex; an
 * account page goes through sign-in for a signed-out viewer. The entry itself is never dropped.
 */
export function resolveLinks(entry: WhatsNewEntry, v: Viewer): ResolvedLink[] {
  const out: ResolvedLink[] = [];
  for (const link of entry.links ?? []) {
    if (link.apexOnly && !v.onApex) continue;
    if (needsClan(link)) {
      for (const c of v.clans.filter((c) => clanMeets(c, link.clan)).slice(0, MAX_CLAN_LINKS)) {
        out.push({ label: fill(link.label, c), href: fill(link.href, c), signIn: false });
      }
      continue;
    }
    // A label naming a clan without a clan to name is left out rather than shown with a hole in it.
    if (link.label.includes('{')) continue;
    const signIn = !!link.account && !v.signedIn;
    out.push({ label: link.label, href: signIn ? signInHref(link.href) : link.href, signIn });
  }
  return out;
}

/** Does the entry have a link this viewer could get by signing in, i.e. one naming a clan? */
export function hasClanLinks(entry: WhatsNewEntry): boolean {
  return (entry.links ?? []).some(needsClan);
}

export function signInHref(href: string): string {
  return `/login?return=${encodeURIComponent(href)}`;
}

function needsClan(link: WhatsNewLink): boolean {
  return link.href.includes('{clan}') || link.label.includes('{clanName}');
}

function fill(s: string, c: ViewerClan): string {
  // {clanName} first: replacing {clan} first would eat the start of it.
  // The templates say `/c/{clan}`; a creator space lives at /s/, so the prefix is filled with the slug.
  return s
    .replaceAll('/c/{clan}', clanBasePath({ slug: encodeURIComponent(c.slug), kind: c.kind }))
    .replaceAll('{clanName}', c.name)
    .replaceAll('{clan}', encodeURIComponent(c.slug));
}

/** "7 Nov 2026" */
export function entryDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// =============================================================================
// Tabs: one per scope, an entry may sit in several
// =============================================================================

export type WhatsNewTab = 'you' | 'everyone' | 'players' | 'staff' | 'supporters' | 'creators';

/** Query parameter that carries the tab (`/whats-new?tab=staff`). */
export const WHATS_NEW_TAB_PARAM = 'tab';

/** Left to right. 'you' is only offered to a signed-in viewer with entries aimed at them. */
export const WHATS_NEW_TABS: { id: WhatsNewTab; label: string }[] = [
  { id: 'you', label: 'For you' },
  { id: 'everyone', label: 'Everyone' },
  { id: 'players', label: 'Players' },
  { id: 'staff', label: 'Clan staff' },
  { id: 'supporters', label: 'Supporters' },
  { id: 'creators', label: 'Creators' },
];

/** The scope tabs (not 'you') an audience puts an entry in. */
function audienceTabs(a: Audience): WhatsNewTab[] {
  if (typeof a === 'object') return a.clan.kind === 'creator' ? ['creators', 'staff'] : ['staff'];
  switch (a) {
    case 'everyone':
      return ['everyone'];
    case 'pluginUser':
      return ['players'];
    case 'clanStaff':
    case 'clanAdmin':
      return ['staff'];
    case 'supporter':
    case 'champion+':
    case 'patron':
    case 'boostedClan':
    case 'boostedClan2':
      return ['supporters'];
    case 'creatorOwner':
      return ['creators'];
  }
}

/** Scope tabs for one entry, in tab order. No audience means everyone. */
export function entryTabs(entry: WhatsNewEntry): WhatsNewTab[] {
  const aud = entry.audience?.length ? entry.audience : (['everyone'] as Audience[]);
  const set = new Set(aud.flatMap(audienceTabs));
  return WHATS_NEW_TABS.map((t) => t.id).filter((id) => set.has(id));
}

export interface TabBucket {
  id: WhatsNewTab;
  label: string;
  entries: WhatsNewEntry[];
}

/** Non-empty tabs for this viewer, with their entries (input order kept: newest first). */
export function bucketEntries(entries: WhatsNewEntry[], v: Viewer): TabBucket[] {
  return WHATS_NEW_TABS.map((t) => ({
    ...t,
    entries: entries.filter((e) => (t.id === 'you' ? isForViewer(e, v) : entryTabs(e).includes(t.id))),
  })).filter((b) => b.entries.length > 0);
}

/** The tab to open: the asked-for one if it is shown, else 'For you' when there is one, else the first. */
export function pickTab(buckets: TabBucket[], asked: string | null | undefined): WhatsNewTab {
  if (asked && buckets.some((b) => b.id === asked)) return asked as WhatsNewTab;
  return (buckets.find((b) => b.id === 'you') ?? buckets.find((b) => b.id === 'everyone') ?? buckets[0])?.id ?? 'everyone';
}

/** Entries grouped under their date, in order. */
export function groupByDate(entries: WhatsNewEntry[]): { date: string; entries: WhatsNewEntry[] }[] {
  const out: { date: string; entries: WhatsNewEntry[] }[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.date === e.date) last.entries.push(e);
    else out.push({ date: e.date, entries: [e] });
  }
  return out;
}

// =============================================================================
// Discoverability and the short list
// =============================================================================

/** localStorage key holding the newest entry date the viewer had seen, for the page's "New" badges. */
export const WHATS_NEW_SEEN_KEY = 'anvil.whatsNew.seen';

/** Fired on window by the page after it records a visit, so the bell clears without a reload. */
export const WHATS_NEW_SEEN_EVENT = 'anvil:whatsNewSeen';

// ---- The header bell (lib/notices) ----------------------------------------------------------------
//
// Nothing is written per person per entry. Each account keeps one marker, the id of the newest entry
// it has seen (users.whats_new_seen); the bell lists what was added above it, one notice per date.
// That is why new entries go at the TOP of WHATS_NEW.

/** Entries added since `seenId` (WHATS_NEW is newest first). An id no longer listed falls back to its date prefix. */
export function entriesSince(entries: WhatsNewEntry[], seenId: string): WhatsNewEntry[] {
  const i = entries.findIndex((e) => e.id === seenId);
  if (i >= 0) return entries.slice(0, i);
  const d = /^\d{4}-\d{2}-\d{2}/.exec(seenId)?.[0];
  return d ? entries.filter((e) => e.date > d) : [];
}

/** Worth a notice to this viewer: for everyone, or one of its audiences is them. */
export function isRelevantTo(entry: WhatsNewEntry, v: Viewer): boolean {
  const aud = entry.audience?.length ? entry.audience : (['everyone'] as Audience[]);
  return aud.some((a) => audienceMatches(a, v));
}

/** Does deciding relevance need the viewer at all (any entry aimed at someone in particular)? */
export function needsViewer(entries: WhatsNewEntry[]): boolean {
  return entries.some((e) => (e.audience ?? []).some((a) => a !== 'everyone'));
}

export interface BellGroup {
  date: string;
  title: string;
  body: string;
  ids: string[];
}

/**
 * One bell notice per date: entries land in batches (a release), and a batch of seven separate rows
 * would push every other notice out of the bell's short list. One entry reads as itself.
 */
export function bellGroups(entries: WhatsNewEntry[]): BellGroup[] {
  return groupByDate(entries).map(({ date, entries: es }) => {
    const ids = es.map((e) => e.id);
    if (es.length === 1) return { date, title: `What\u2019s new: ${es[0].title}`, body: es[0].body, ids };
    const shown = es.slice(0, 3).map((e) => e.title);
    const more = es.length - shown.length;
    const body = more > 0 ? `${shown.join(', ')} and ${more} more.` : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}.`;
    return { date, title: `What\u2019s new: ${es.length} changes`, body, ids };
  });
}

/** Entries dated after `seen`, for the banner. With nothing stored, none. */
export function unseenEntries(entries: WhatsNewEntry[], seen: string | null): WhatsNewEntry[] {
  return seen ? entries.filter((e) => e.date > seen) : [];
}

/** Short role labels for the audiences of an entry that put it in front of this viewer. */
export function roleChips(entry: WhatsNewEntry, v: Viewer): string[] {
  const aud = entry.audience?.length ? entry.audience : (['everyone'] as Audience[]);
  const out: string[] = [];
  for (const a of aud) {
    if (a === 'everyone' || !audienceMatches(a, v)) continue;
    let label: string;
    if (typeof a === 'object') {
      const r = a.clan.role;
      label = a.clan.kind === 'creator' ? 'Creator' : r === 'admin' || r === 'owner' ? 'Clan admin' : r === 'staff' ? 'Clan staff' : 'Clan';
      if (a.clan.boost) label = 'Boosted clan';
    } else {
      label = {
        supporter: 'Supporter',
        'champion+': 'Champion',
        patron: 'Patron',
        clanStaff: 'Clan staff',
        clanAdmin: 'Clan admin',
        boostedClan: 'Boosted clan',
        boostedClan2: 'Boosted clan',
        creatorOwner: 'Creator',
        pluginUser: 'Plugin',
      }[a];
    }
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

export interface ForYouCard {
  entry: WhatsNewEntry;
  chips: string[];
}

/** "For you": one card per entry however many of the viewer's roles it targets, chips saying why. */
export function forYouCards(entries: WhatsNewEntry[], v: Viewer): ForYouCard[] {
  const seen = new Set<string>();
  const out: ForYouCard[] = [];
  for (const e of entries) {
    if (seen.has(e.id) || !isForViewer(e, v)) continue;
    seen.add(e.id);
    out.push({ entry: e, chips: roleChips(e, v) });
  }
  return out;
}

/** How many entries a tab shows before "Show older". */
export const RECENT_LIMIT = 5;

/** The newest `limit` items and the rest (input is newest first). */
export function splitRecent<T>(items: T[], limit = RECENT_LIMIT): { recent: T[]; older: T[] } {
  return { recent: items.slice(0, limit), older: items.slice(limit) };
}

/** "November 2026" groups, newest first, for the older entries. */
export function groupByMonth<T extends { date: string }>(items: T[]): { month: string; label: string; items: T[] }[] {
  const out: { month: string; label: string; items: T[] }[] = [];
  for (const it of items) {
    const month = it.date.slice(0, 7);
    const last = out[out.length - 1];
    if (last && last.month === month) last.items.push(it);
    else {
      const d = new Date(`${month}-01T00:00:00Z`);
      const label = Number.isNaN(d.getTime()) ? month : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      out.push({ month, label, items: [it] });
    }
  }
  return out;
}
