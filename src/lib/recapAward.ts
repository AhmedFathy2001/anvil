// The shape of one recap award (lib/eventRecap), kept apart so the game modes' pure award pickers
// (lib/gameModes/*) and the tests can build awards without importing the database.
//
// An award is marked by EITHER an emoji (the older catalogue) or an icon: a game-art image through
// our own asset cache (lib/assetUrls, `/img/wiki/...`). New awards use an icon, never a new emoji.
// Text surfaces (Discord, the digest) say an icon-only award with no mark at all.

import { wikiImageUrl } from '@/lib/assetUrls';

// One contender's line in an award (winner or runner-up).
export interface RecapEntry {
  name: string;
  teamName: string | null;
  teamColor: string | null;
  value: number;
  valueLabel: string; // pre-formatted, e.g. "1,204 kills" / "51,200,000 gp" / "1:23"
  detail?: string; // optional context, e.g. the tile a haul/clear came from
}

// A single superlative. Omitted entirely from a recap when nobody qualifies.
export interface RecapAward {
  key: string;
  /** The older awards' mark. New awards leave it out and set `icon`. */
  emoji?: string;
  /** A same-origin game-art image (`/img/wiki/...` or `/img/item/...`). Wins over `emoji` where both are set. */
  icon?: string;
  title: string;
  blurb: string;
  winner: RecapEntry;
  runnersUp: RecapEntry[];
}

/** The mark only, for copies of an award (a person's card, the end post). */
export interface AwardMark {
  emoji?: string;
  icon?: string;
}

export function awardMark(a: AwardMark): AwardMark {
  return a.icon ? { icon: a.icon } : a.emoji ? { emoji: a.emoji } : {};
}

/** "🏆 " before a title in plain text, or nothing for an icon-only award. */
export function awardTextPrefix(a: AwardMark): string {
  return a.emoji && !a.icon ? `${a.emoji} ` : '';
}

/** The game-mode awards' icons: skill icons off the wiki, through /img/wiki. */
export const MODE_AWARD_ICONS = {
  clutchSurvivor: wikiImageUrl('Hitpoints_icon.png'),
  biggestRound: wikiImageUrl('Strength_icon.png'),
  travelledFurthest: wikiImageUrl('Agility_icon.png'),
  sharpshooter: wikiImageUrl('Ranged_icon.png'),
  shipwright: wikiImageUrl('Construction_icon.png'),
  lastShipStanding: wikiImageUrl('Sailing_icon.png'),
  longestHold: wikiImageUrl('Defence_icon.png'),
  mostCaptures: wikiImageUrl('Attack_icon.png'),
  lastSteal: wikiImageUrl('Thieving_icon.png'),
} as const;

/** A team as an award's contender: the team's name stands as both the name and the team. */
export function teamEntry(team: { name: string; color: string | null } | undefined, value: number, valueLabel: string, detail?: string): RecapEntry {
  const name = team?.name ?? 'A team';
  return { name, teamName: name, teamColor: team?.color ?? null, value, valueLabel, ...(detail ? { detail } : {}) };
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}
