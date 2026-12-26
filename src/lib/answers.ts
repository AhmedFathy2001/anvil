// What Anvil is, said plainly — the copy search engines and AI answers quote.
//
// WHY THIS EXISTS. The landing argues ("everything your clan does, already counted"); it never states.
// A search engine assembling an answer to "osrs clan bingo plugin" wants a sentence it can lift
// whole: what the thing is, who it's for, what it costs. Those sentences live here, ONCE, and every
// surface that needs them reads from this file — the FAQ on the apex home, the /features pages,
// their FAQPage/SoftwareApplication JSON-LD, and /llms.txt. Four copies written by hand would drift,
// and a structured-data answer that disagrees with the page is a guidelines violation.
//
// PURE — no `@/db`, no React — so the llms.txt route and tests can import it.
//
// EVERY CLAIM HERE MUST BE TRUE OF THE PRODUCT. Prices come from PLANS rather than being restated,
// counts from the same tables the landing derives its figures from. No competitor is named: what we
// can say honestly about someone else's tool is less than what a reader assumes we're saying.

import { PLANS, earlyBird } from '@/lib/plans';
import { autoTrialDays } from '@/lib/planTrialRules';
import { EVENT_MODES } from '@/lib/eventModes';
import { DISCORD_LOCALES } from '@/lib/discordI18n';

export interface Faq {
  q: string;
  a: string;
}

const price = (n: number | null) => (n == null ? '' : `$${n.toFixed(2)}`);

/** The one-sentence definition. Lead of llms.txt, the FAQ's first answer, every feature page's footer. */
export const ANVIL_DEFINITION =
  'Anvil is an events and competition platform for Old School RuneScape: a website plus a RuneLite plugin that runs bingos, tile races, battleship, territory wars, boss rushes, ladders, Skill of the Week, Boss of the Week and clan-vs-clan events for clans, streamers and their viewers, and tracks drops, kill counts, XP and personal bests automatically while players play.';

export const GENERAL_FAQ: Faq[] = [
  { q: 'What is Anvil?', a: ANVIL_DEFINITION },
  {
    q: 'Is there a RuneLite plugin for OSRS clan bingo?',
    a: 'Yes. The Anvil plugin is on the RuneLite Plugin Hub — search "Anvil". It credits bingo tiles automatically: item drops, boss kill counts, skill XP, NPC kills, timed clears, raids, agility laps, achievement diaries, combat achievements, PvP kills and more. Members install it once and it works for every clan and event they join.',
  },
  {
    q: 'Can a streamer run an OSRS event for viewers without a clan?',
    a: 'Yes. Make a creator space on Anvil, start a bingo or a race, and share the link: viewers join with Discord, no in-game clan needed. The plugin tracks them the same way it tracks a clan. A paid creator plan adds entry limited to your Twitch, Kick or YouTube followers or subs, !join in your Twitch or Kick chat, and more than one event at a time. The board can go on stream with the overlay.',
  },
  {
    q: 'Is Anvil free?',
    a: `Clans of up to ${PLANS.free.capLabel.replace(/^Up to /, '')} can run events on the free tier, with every event format included. Bigger rosters pay by size — from ${price(PLANS.bronze.priceUsd)} a month for ${PLANS.bronze.capLabel.replace(/^Up to /, '')} up to ${price(PLANS.gold.priceUsd)} a month for ${PLANS.gold.capLabel.replace(/^Up to /, '')}.${autoTrialDays() > 0 ? ` Every new clan starts with ${autoTrialDays()} days of ${PLANS.gold.name} from Anvil, with no card.` : ''}${earlyBird() ? ` ${[earlyBird()!.line, earlyBird()!.lock].filter(Boolean).join(' ')}` : ''} Players never pay; the plugin is free.`,
  },
  {
    q: 'What event formats does Anvil support?',
    a: `${EVENT_MODES.map((m) => m.label).join(', ')}, plus Skill of the Week and Boss of the Week. Any of them can be played clan against clan.`,
  },
  {
    q: 'Do members need screenshots to prove drops?',
    a: 'Not for anything the plugin can see. Drops, kills, XP, laps, clears and the rest are credited the moment they happen, to the right player, with a screenshot attached, stamped with the time our server received it. Tiles the plugin cannot verify — or members who do not run it — fall back to a screenshot submitted on the site and approved by a team captain.',
  },
  {
    q: 'How do I run Skill of the Week or Boss of the Week in my clan?',
    a: 'Start a clan on Anvil and schedule a weekly competition. Every member on the roster is enrolled automatically, standings update from the hiscores and the plugin, and the bot posts the start, the standings and the winner to Discord. There is no board to build.',
  },
  {
    q: 'Does Anvil work with Discord?',
    a: `Yes. Sign-in is Discord. The Anvil bot posts drops, deaths, standings and winners to the channels you choose, syncs roles and nicknames from the roster, builds private team channels for a draft, and answers slash commands like /bingo and /sotw in ${DISCORD_LOCALES.length} languages.`,
  },
  {
    q: 'Can two clans play the same bingo?',
    a: 'Yes. A host clan invites another clan, or posts an open challenge. Both rosters play one board; the visiting clan joins through one invite link per team, and its own moderator can approve its own members’ proof — nobody has to leave their clan or swap Discords.',
  },
  {
    q: 'How is this different from a spreadsheet and a screenshots channel?',
    a: 'A spreadsheet needs someone to read every screenshot, check it, and type it in — for the whole event. Anvil’s plugin reports what happened in the game directly, credits the right player and team, and keeps the board and standings current on one page, so the organiser can play instead of doing data entry.',
  },
  {
    q: 'What does Anvil see, and is it safe to sign in?',
    a: 'Sign-in is Discord only, and Anvil never sees your Discord password. The sign-in asks Discord for your username, avatar and email, and nothing else: not your messages, your servers or your friends. The plugin connects only to anvilosrs.com and sends nothing identifying until you sign in. No IP address is stored in Anvil’s database; our web server keeps an access log, which can include addresses, for about a week.',
  },
];

/**
 * The shorter list the front page shows (and the FAQPage markup there repeats exactly). The rest stay
 * on /features. Chosen by question so reordering GENERAL_FAQ cannot change it by accident.
 */
const LANDING_QUESTIONS = [
  'What is Anvil?',
  'Can a streamer run an OSRS event for viewers without a clan?',
  'Is Anvil free?',
  'Do members need screenshots to prove drops?',
  'Does Anvil work with Discord?',
  'What does Anvil see, and is it safe to sign in?',
];
export const LANDING_FAQ: Faq[] = LANDING_QUESTIONS.map((q) => GENERAL_FAQ.find((f) => f.q === q)).filter(
  (f): f is Faq => Boolean(f),
);

/**
 * What people type when they have never heard of Anvil: the plain meaning of the weekly competitions.
 * Skill of the Week and Boss of the Week are things clans run, not something the game has built in.
 */
export const WEEKLY_FAQ: Faq[] = [
  {
    q: 'What is Skill of the Week (SOTW) in OSRS?',
    a: 'Skill of the Week is a competition Old School RuneScape clans run among their own members: one skill is picked, and whoever gains the most XP in it over the week wins. It is run by clans, not by the game, so a clan needs a way to record everyone’s XP at the start and the end. Anvil does that automatically for every member on the roster.',
  },
  {
    q: 'What is Boss of the Week (BOTW) in OSRS?',
    a: 'Boss of the Week is the bossing version of the same idea: a clan picks one boss, and the member with the most kills there over the week wins. Like Skill of the Week it is run by clans, not by the game. Anvil counts each member’s kills from the hiscores and its RuneLite plugin and posts the winner to Discord.',
  },
];

/**
 * Asked on the clan directory (/clans). The first is about the game itself: "clan hall" is a place in
 * Old School RuneScape as well as the name of that page, and most people searching it want the place.
 */
export const CLANS_FAQ: Faq[] = [
  {
    q: 'How do I find an OSRS clan to join?',
    a: 'Browse Anvil’s clan directory: you can see which clans are recruiting and which are active this week. Open a clan to see its events and how to join. In the game itself, you join when a member of that clan with the right rank invites you.',
  },
  {
    q: 'Can you be in more than one clan in OSRS?',
    a: 'You can be a member of one clan at a time in Old School RuneScape. You can still visit another clan’s chat as a guest if that clan allows guests. On Anvil, a player can take part in another clan’s event as a guest without leaving their own clan.',
  },
  {
    q: 'Where is the Clan Hall in OSRS, and how do you get there?',
    a: 'The in-game Clan Hall is reached through the blue portal in the Clan Hub, the building in the south-east corner of the Grand Exchange. You need to be in a clan to use the portal, and guests can enter if the clan allows it. Anvil’s Clan Hall is a different thing: the directory of clans on this site.',
  },
];

/** The public board generator (/osrs-bingo-generator): its search copy, its text and its questions. */
export const BINGO_GENERATOR = {
  path: '/osrs-bingo-generator',
  title: 'OSRS Bingo Generator: Free, Balanced Bingo Boards — Anvil',
  h1: 'OSRS bingo board generator',
  summary:
    'Make a balanced Old School RuneScape bingo board in one click: boss kills, raids, Slayer, skilling, clues and drops, with every row and column about the same amount of work. Point Hunts, Tile races and Lucky draws too. Free, no account needed.',
  sections: [
    {
      heading: 'How it keeps a board fair',
      body: 'Every task has a time, worked out from kill times and drop rates, at the pace of a casual, regular or sweaty clan, banking and breaks included. The generator fills the board to the hours your team has, so each row and each column is about the same amount of play, and it avoids putting the same boss or skill on twice. Drops are averages: somebody will get theirs on the first kill.',
    },
    {
      heading: 'What can be on it',
      body: 'Boss kills, raids with nobody dying or inside a time, full armour sets, drops, XP in any skill, laps, clues, Wilderness bosses, combat tasks and one-off feats like a fire cape. Turn each kind up, down or off. How hard and how much are separate, so a Hard board can still be a light week. Search for anything that must be on it, such as 100 of each raid, and the rest is built around it.',
    },
    {
      heading: 'Change anything',
      body: 'Tap a tile to ask for less, more or an exact amount, lock it, leave that boss out, or swap it for something as hard that takes about as long. Then reroll the rest. Copy a link that opens the same board for everyone, or save it as a picture.',
    },
    {
      heading: 'Not only bingo',
      body: 'The same generator makes a Point Hunt, where harder tiles pay more points, a Tile race that runs from short tiles to long ones, and a Lucky draw, where a tile opens every few hours. Start any of them from a theme: Raid week, Boss hunters, Wilderness, Skillers or New players.',
    },
    {
      heading: 'What size to pick',
      body: 'A 5x5 board over one or two weeks suits most clans. Pick 3x3 or 4x4 for a weekend or a small group, and 6x6 or 7x7 for a month or many teams. The page shows how many hours the whole board takes and what that means per player each day.',
    },
  ],
} as const;

export const BINGO_GENERATOR_FAQ: Faq[] = [
  {
    q: 'What is an OSRS bingo?',
    a: 'A clan event in Old School RuneScape. Teams share a board of tasks, such as boss kills, drops and XP goals, and tick off squares as members finish them. The team with the most tiles wins, or the first to finish a line or the whole board. It is run by clans, not by the game.',
  },
  {
    q: 'Is the bingo generator free?',
    a: 'Yes. Making, changing, sharing and saving a board is free and needs no account.',
  },
  {
    q: 'How do you track an OSRS bingo?',
    a: 'By hand, players post screenshots and somebody checks them and updates the board. On Anvil, the RuneLite plugin sees drops and ticks the tile, and boss kills and XP are read from the hiscores.',
  },
  {
    q: 'Can I use the board outside Anvil?',
    a: 'Yes. Save the picture and post it anywhere. If you do run it on Anvil, the same board opens in a new event with every tile set up.',
  },
  {
    q: 'Can ironmen and mobile players join in?',
    a: 'Yes. Nothing the generator deals has to be bought or traded. Mobile players count too: boss kills and XP come from the hiscores, and drops can be sent as screenshots.',
  },
];

/** A page that answers one search, end to end. Rendered at /features/<slug>. */
export interface FeaturePage {
  slug: string;
  /** The <title> and the H1's job: say what this page answers, in the words people search with. */
  title: string;
  h1: string;
  /** Meta description and the lede — the paragraph a search engine is most likely to quote. */
  summary: string;
  sections: { heading: string; body: string }[];
  faq: Faq[];
  /** The guide that goes deeper, if there is one. */
  guide?: { href: string; label: string };
}

export const FEATURE_PAGES: FeaturePage[] = [
  {
    slug: 'osrs-clan-bingo',
    title: 'OSRS Clan Bingo, Tracked Automatically — Anvil',
    h1: 'OSRS clan bingo, without the screenshot channel',
    summary:
      'Run an Old School RuneScape clan bingo where drops, kill counts and XP fill the board themselves. Anvil holds the board, teams and standings; its RuneLite plugin credits each tile to the right player the moment it happens.',
    sections: [
      {
        heading: 'Build the board once',
        body: 'Pick a format — classic bingo with rows and columns, a Point Hunt board, a tile race, or a hidden-tile showdown — and fill it with tiles. A tile can ask for a drop, a set of items, a boss kill count, skill XP, NPC kills, a timed clear, a deathless raid, agility laps, diaries, combat achievements, PvP kills, Last Man Standing placings or loot value. Import a whole board from a spreadsheet if you already have one.',
      },
      {
        heading: 'The plugin fills it in',
        body: 'Members install the Anvil plugin from the RuneLite Plugin Hub and link their account once. During the event it reports drops, kills, XP and clears as they happen, credits the right player on the right team, and attaches a screenshot stamped with the time our server received it. No one has to post proof in a channel and no one has to check it by hand.',
      },
      {
        heading: 'Teams, drafts and Discord',
        body: 'Sign-ups take a form you design. Captains can draft teams live, or you can assign them. The Discord bot announces the start, posts big drops and standings, builds private team channels, and shows the live board with /bingo. When it ends, the standings are already settled.',
      },
    ],
    faq: [
      GENERAL_FAQ[1],
      GENERAL_FAQ[4],
      {
        q: 'Can I import a bingo board from a spreadsheet?',
        a: 'Yes. Anvil reads tiles from CSV or .xlsx, and exports the same format, so a board you already planned in Google Sheets or Excel can be brought in whole.',
      },
      GENERAL_FAQ[2],
    ],
    guide: { href: '/guide/board', label: 'Board guide' },
  },
  {
    slug: 'skill-and-boss-of-the-week',
    title: 'OSRS Skill of the Week (SOTW) & Boss of the Week (BOTW) Tracker — Anvil',
    h1: 'Skill of the Week and Boss of the Week, run for you',
    summary:
      'Anvil runs SOTW and BOTW competitions for Old School RuneScape clans: everyone on the roster is enrolled automatically, gains are tracked from the hiscores and the RuneLite plugin, and the winner is posted to Discord when the week ends.',
    sections: [
      {
        heading: 'Nothing to build',
        body: 'Choose a skill, a boss, or an efficiency measure and a start date. Every member on the roster is entered automatically — no sign-up thread, no list of names to keep in sync.',
      },
      {
        heading: 'Live standings',
        body: 'Gains are measured from each player’s starting point. Members running the plugin report as they play; everyone else is read from the hiscores. The leaderboard page and the /sotw and /botw Discord commands show the same live standings.',
      },
      {
        heading: 'Winners and prizes',
        body: 'When the week closes, the result is posted to Discord automatically. Prize places can be set per competition and paid from the clan coffer, with ties split fairly if you choose.',
      },
    ],
    faq: [
      ...WEEKLY_FAQ,
      GENERAL_FAQ[5],
      {
        q: 'Do members have to sign up for Skill of the Week?',
        a: 'No. Every member on the clan roster is enrolled automatically, and the roster itself stays in sync from the game through the plugin.',
      },
      GENERAL_FAQ[6],
    ],
  },
  {
    slug: 'clan-vs-clan',
    title: 'Clan vs Clan Events for OSRS — Bingo Between Clans — Anvil',
    h1: 'Clan vs clan, on one board',
    summary:
      'Anvil lets two Old School RuneScape clans play the same bingo, tile race or ladder. The host invites the other clan; each side plays from its own clan page, and the plugin credits both rosters on one shared board.',
    sections: [
      {
        heading: 'Invite a rival, or post a challenge',
        body: 'Invite a clan you already know, or post an open challenge for any clan to accept. Every clan already lives on the same platform, so there is no second site to set up and no shared spreadsheet.',
      },
      {
        heading: 'Each clan runs its own side',
        body: 'The visiting clan joins through one invite link per team — no collecting names by hand. A staff seat lets their own moderator run their team, approve their own members’ proof and handle fees, without an admin account on the host clan.',
      },
      {
        heading: 'One board, two rosters',
        body: 'Both sides are tracked by the same plugin under the same rules, so the result is not a matter of whose screenshots were counted. Players keep their own account and history; they get a seat for the event and nothing more.',
      },
    ],
    faq: [GENERAL_FAQ[7], GENERAL_FAQ[1]],
    guide: { href: '/guide/clan-vs-clan', label: 'Hosting a visiting clan' },
  },
  {
    slug: 'runelite-clan-events-plugin',
    title: 'RuneLite Plugin for OSRS Clan Events — Anvil',
    h1: 'The RuneLite plugin for clan events',
    summary:
      'Anvil is a RuneLite Plugin Hub plugin plus a website for running Old School RuneScape clan events. It auto-credits bingo tiles, tracks Skill and Boss of the Week, syncs the clan roster, and keeps collection logs and personal bests current.',
    sections: [
      {
        heading: 'Install once, every clan',
        body: 'Search "Anvil" in the RuneLite Plugin Hub and install it. Link your account once and the plugin works for every clan and event you are part of — guesting in another clan’s event needs nothing new.',
      },
      {
        heading: 'What it tracks',
        body: 'Item drops, boss kill counts, skill XP, NPC kills, timed clears and raids, agility laps, gathering, achievement diaries, combat achievements, PvP kills, Last Man Standing and loot value — each credited to the right event tile and player as it happens, with a screenshot stamped with the time our server received it.',
      },
      {
        heading: 'Between events',
        body: 'The plugin also syncs the collection log, personal bests, quests and diaries, so boards can ask for things you have not done yet, and it captures pets, uniques and deaths as clan highlights. For admins, it syncs the clan roster from the in-game clan list in one click.',
      },
    ],
    faq: [GENERAL_FAQ[1], GENERAL_FAQ[4], GENERAL_FAQ[0]],
    guide: { href: '/guide/plugin', label: 'Plugin setup guide' },
  },
  {
    slug: 'osrs-leaderboards',
    title: 'OSRS Leaderboards for Players and Clans — XP, EHP and EHB — Anvil',
    h1: 'OSRS leaderboards for players and clans',
    summary:
      'Anvil ranks Old School RuneScape players and clans by experience gained, efficient hours played and efficient hours bossed, over this week, the last 30 days or all time. Players can be filtered by account type, and nobody needs a clan to appear.',
    sections: [
      {
        heading: 'Three measures, side by side',
        body: 'Experience shows how much was done, efficient hours played (EHP) how long it would take at efficient rates, and efficient hours bossed (EHB) how much of it was bossing. A player or clan can lead one and be nowhere on another, so all three are shown.',
      },
      {
        heading: 'Players and clans',
        body: 'The player table can be narrowed to regular accounts, ironmen, hardcore ironmen, ultimate ironmen or group ironmen. The clan table ranks whole clans, and shows how much of each roster was actually active, so a small busy clan is not buried under a large quiet one.',
      },
      {
        heading: 'This week, 30 days, all time',
        body: 'Pick the window you care about. Gains come from the hiscores and from the Anvil RuneLite plugin, the same numbers that run a clan’s Skill of the Week and Boss of the Week.',
      },
    ],
    faq: [
      {
        q: 'Is there a leaderboard for OSRS clans?',
        a: 'Yes. Anvil’s leaderboard ranks Old School RuneScape clans against each other by experience gained, efficient hours played and efficient hours bossed, for this week, the last 30 days or all time.',
      },
      {
        q: 'Does Anvil have a Hardcore Worlds leaderboard?',
        a: 'Not a separate one. The Hardcore filter on Anvil’s leaderboard means hardcore ironman accounts. The ranking for the Hardcore Worlds game mode is the one on the official Old School RuneScape hiscores.',
      },
      {
        q: 'What are EHP and EHB in OSRS?',
        a: 'EHP is efficient hours played: the time your skilling XP would take at efficient training rates. EHB is efficient hours bossed: the same idea for boss kills. Both turn very different activities into one comparable number of hours.',
      },
    ],
    guide: { href: '/leaderboard', label: 'Open the leaderboard' },
  },
  {
    slug: 'find-an-osrs-clan',
    title: 'OSRS Clan Finder — Find an Active Clan to Join — Anvil',
    h1: 'Find an OSRS clan that is actually active',
    summary:
      'Anvil’s clan directory lists Old School RuneScape clans that run bingos and weekly competitions, and shows which are recruiting, which are active this week and which are open to a clan-vs-clan challenge.',
    sections: [
      {
        heading: 'See what a clan does before you join',
        body: 'Every clan on Anvil has a public page with its events, weekly competitions and recent highlights. You can tell whether a clan runs the kind of events you want before you ask to join.',
      },
      {
        heading: 'Recruiting and active',
        body: 'The directory marks clans that are recruiting and clans with something running this week, so you are not messaging a clan that went quiet months ago.',
      },
      {
        heading: 'For clan leaders',
        body: 'Only want recruits? List your clan with one short form and it is in the directory straight away, with nothing to install. To run events too, members install one RuneLite plugin, the roster stays in sync from the game, and your events show on your clan page for anyone looking for a clan like yours.',
      },
    ],
    faq: [...CLANS_FAQ],
    guide: { href: '/clans', label: 'Browse clans' },
  },
  {
    slug: 'osrs-clan-event-formats',
    title: 'OSRS Clan Event Ideas — Tile Race, Ladder, Bounty Hunt and More — Anvil',
    h1: 'OSRS clan event formats beyond bingo',
    summary: `Anvil runs ${EVENT_MODES.length} event formats for Old School RuneScape clans: ${EVENT_MODES.map((m) => m.label).join(', ')}. Each is tracked by the same RuneLite plugin, so drops, kills and XP count without anyone posting screenshots.`,
    sections: [
      {
        heading: 'Boards and races',
        body: 'Classic bingo is a square grid where teams complete tiles in any order. Point Hunt is a task list where each tile has its own point value. A tile race is an ordered track: teams reach tiles in sequence, and the team furthest along wins.',
      },
      {
        heading: 'Hidden and timed formats',
        body: 'In a Showdown, tiles stay hidden until their scheduled moment. A Lucky draw reveals hidden tiles at random on a fixed interval, like a bingo caller. A Bounty hunt opens one tile at a time: the first team to finish it takes the points and the next bounty is drawn.',
      },
      {
        heading: 'Ladders and weekly competitions',
        body: 'A Ladder ranks individuals on a list of tasks that can rotate and lose value over time, which suits a month-long event. Skill of the Week, Boss of the Week and Item hunts need no board at all: everyone on the roster is entered.',
      },
    ],
    faq: [
      {
        q: 'What is a tile race in OSRS?',
        a: 'A tile race is a clan event where teams move along an ordered track of tasks, such as drops, boss kills or XP goals. Each team must finish its current tile to reach the next, and the team furthest along the track at the end wins.',
      },
      GENERAL_FAQ[3],
      GENERAL_FAQ[4],
    ],
    guide: { href: '/guide/formats', label: 'Formats guide' },
  },
];

export function featurePage(slug: string): FeaturePage | undefined {
  return FEATURE_PAGES.find((p) => p.slug === slug);
}
