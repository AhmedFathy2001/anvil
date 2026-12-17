// "What are you running?" — every kind of event, in the words an admin would use.
//
// Each format has its card copy here (how it plays, what it suits) and the EventForm choice it
// opens with. The engine's own blurbs (lib/eventModes) describe mechanics for people who already
// know them; these are written for someone running their first event.
//
// Pure: the picker page and tests read it.

import type { FeatureKey } from '@/lib/features';
import type { EventMode } from '@/lib/eventModes';

export type FormatKey = EventMode | 'sotw' | 'botw' | 'efficiency' | 'hunt' | 'rush' | 'solo';

export interface FormatCard {
  key: FormatKey;
  group: 'Team bingo' | 'Game modes' | 'Surprise tasks' | 'Solo & ongoing';
  name: string;
  how: string;
  goodFor: string;
  sprite: 'fireCape' | 'zenyte' | 'graceful' | 'dagger' | 'casket' | 'emblem' | 'stats' | 'bandos' | 'clue';
  /** Hidden when the clan has this switched off on Admin → Features. */
  feature?: FeatureKey;
  tag?: string;
  /**
   * What EventForm opens on. `placement: 'solo'` is a board format played with every player on
   * their own (lib/teamPlacement) — the same board, no teams to build.
   */
  choice: { mode?: EventMode; weekly?: 'skill' | 'boss' | 'efficiency' | 'hunt'; placement?: 'solo'; rush?: true };
}

export const FORMAT_GROUP_BLURB: Record<FormatCard['group'], string> = {
  'Team bingo': 'Teams race through a board you write. Every task is visible from the start.',
  'Game modes': 'A board with a game on top. Pick one and a date: the rest is set up for you.',
  'Surprise tasks': 'You write a pool of tasks and Anvil opens them during the event, so nobody can prepare ahead.',
  'Solo & ongoing': 'No teams to build. Everyone who plays is on one leaderboard.',
};

export const FORMAT_CARDS: readonly FormatCard[] = [
  { key: 'classic', group: 'Team bingo', name: 'Classic bingo', how: 'A square grid of tasks. Every tile counts the same, and the team with the most tiles wins.', goodFor: 'your first event, 1–3 weeks', sprite: 'fireCape', tag: 'Start here', choice: { mode: 'classic' } },
  { key: 'leagues', group: 'Team bingo', name: 'Point Hunt', how: 'A list of tasks worth different points. Harder tasks pay more, and the highest score wins.', goodFor: 'mixed skill levels, longer events', sprite: 'zenyte', choice: { mode: 'leagues' } },
  { key: 'race', group: 'Team bingo', name: 'Tile race', how: 'Tasks in order. Finish one to unlock the next — routes can branch, split and merge, and finishing a tile picks your way. First team to a finish tile wins, then whoever is furthest along.', goodFor: 'a short, tense race', sprite: 'graceful', choice: { mode: 'race' } },
  { key: 'challenge', group: 'Team bingo', name: 'Challenge', how: 'A few hard challenges, like the fastest ToA 500 or the cheapest-gear Inferno. The best result holds each one until someone beats it, and each challenge pays its top places when it ends.', goodFor: 'a speedrun or budget weekend, hours to days', sprite: 'fireCape', choice: { mode: 'challenge' } },
  { key: 'battleship', group: 'Game modes', name: 'Battleship', how: 'A bingo board with every team\'s fleet hidden under it. Your team picks squares to fire at, and finishing a called tile shoots at every rival. Hits and sinks add points; the last fleet afloat ends it.', goodFor: '2 to 4 teams, a few days to a week', sprite: 'zenyte', tag: 'New', choice: { mode: 'battleship' } },
  { key: 'territory', group: 'Game modes', name: 'Territory war', how: 'Gielinor split into 11 regions, each decided by one challenge. Beat the best result to take a region next to yours; every region you hold earns points each hour.', goodFor: 'clan v clan, 3 to 7 days', sprite: 'emblem', tag: 'New', choice: { mode: 'territory' } },
  { key: 'elimination', group: 'Game modes', name: 'Elimination', how: 'Short rounds of a few tiles. The bottom teams go out at the end of every round, and their players join the teams still in, so nobody stops playing.', goodFor: 'a weekend with 4 or more teams', sprite: 'dagger', tag: 'New', choice: { mode: 'elimination' } },
  { key: 'snakes', group: 'Game modes', name: 'Shortcuts and skulls', how: 'Your tiles laid out as a road. Finish the tile you stand on and the die rolls you on. Roll onto a fairy ring or a glider and you jump ahead; roll onto a PKer, Jad or Zuk and you are knocked back. First team over the line wins.', goodFor: '2 or more teams, a few days to a week', sprite: 'graceful', tag: 'New', choice: { mode: 'snakes' } },
  { key: 'showdown', group: 'Surprise tasks', name: 'Showdown', how: 'Tasks open at times you choose, like a new one every evening.', goodFor: 'weekend events with set times', sprite: 'dagger', feature: 'poolFormats', choice: { mode: 'showdown' } },
  { key: 'luckydraw', group: 'Surprise tasks', name: 'Lucky draw', how: 'A random task opens every so often, like a bingo caller.', goodFor: 'keeping people logged in', sprite: 'casket', feature: 'poolFormats', choice: { mode: 'luckydraw' } },
  { key: 'bounty', group: 'Surprise tasks', name: 'Bounty hunt', how: 'One task at a time. The first team to finish it takes the points, then the next appears.', goodFor: 'fast, competitive clans', sprite: 'emblem', feature: 'poolFormats', choice: { mode: 'bounty' } },
  { key: 'solo', group: 'Solo & ongoing', name: 'Solo (everyone for themselves)', how: 'A bingo board where every player is on their own. Nobody builds teams: each sign-up gets a spot named after their character, and the standings rank players.', goodFor: 'big public events and streams', sprite: 'fireCape', choice: { mode: 'classic', placement: 'solo' } },
  { key: 'ladder', group: 'Solo & ongoing', name: 'Ladder', how: 'A points list ranked as a personal leaderboard. Tasks can rotate through the month.', goodFor: 'a monthly clan ladder', sprite: 'clue', feature: 'poolFormats', choice: { mode: 'ladder' } },
  { key: 'sotw', group: 'Solo & ongoing', name: 'Skill of the Week', how: 'Everyone on the roster is entered. Most XP in one skill wins.', goodFor: 'always having something on', sprite: 'stats', feature: 'weekly', choice: { weekly: 'skill' } },
  { key: 'botw', group: 'Solo & ongoing', name: 'Boss of the Week', how: 'Everyone on the roster is entered. Most kills on one boss wins.', goodFor: 'always having something on', sprite: 'bandos', feature: 'weekly', choice: { weekly: 'boss' } },
  { key: 'efficiency', group: 'Solo & ongoing', name: 'Efficiency race', how: 'Everyone on the roster is entered. Most efficient hours gained wins (hours played for skilling, hours bossed for bossing — how long the gains would take a fast player).', goodFor: 'fair races between mains and alts', sprite: 'dagger', feature: 'weekly', choice: { weekly: 'efficiency' } },
  { key: 'hunt', group: 'Solo & ongoing', name: 'Item hunt', how: 'Everyone on the roster is entered. Pick an item or a pet: first to get it wins, or most by the end. The standings show each drop and the kills everyone has put in.', goodFor: 'pet hunts and drop races', sprite: 'casket', feature: 'weekly', choice: { weekly: 'hunt' } },
  // Kept as an item hunt underneath (lib/itemHunt rule 'rush': its drops, proofs and prizes), offered as its own thing.
  { key: 'rush', group: 'Solo & ongoing', name: 'Boss Rush', how: 'Pick bosses, or every raid. Each kill scores, the drops you give points to add more, deaths take points off, and clanmates who kill together earn Clan Synergy.', goodFor: 'raid weeks and clan bossing pushes', sprite: 'bandos', feature: 'weekly', tag: 'New', choice: { weekly: 'hunt', rush: true } },
];

export function findFormat(key: string | null | undefined): FormatCard | null {
  return FORMAT_CARDS.find((f) => f.key === key) ?? null;
}

/** The picker's search: every typed word must appear in the card's name, words, group or key. */
export function formatMatches(card: { key: string; name: string; how: string; goodFor: string; group: string }, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${card.name} ${card.how} ${card.goodFor} ${card.group} ${card.key}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}
