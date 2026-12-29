/**
 * How a tile is won, in words members read: "Most wins: the team with the most Rune boots when the
 * event ends wins it." The editor's "How it's won" (Most, Fastest, First to finish…) said so only to
 * the admin; the tile detail, the board's hover card and the plugin's sidebar rule say it too.
 *
 * A pass-or-fail tile ("Just do it") and a mission (its own lockout) have nothing to add: null.
 *
 * Pure: no database.
 */
import { COMPETE_LABEL, isCompeteMeasure, type CompeteMeasure } from '@/lib/competeRules';

export interface WinTile {
  tileType?: string | null;
  compete?: string | null;
  firstOnly?: number | boolean | null;
  mission?: number | boolean | null;
}

/** What a "Most" tile counts, by tile type. */
function mostNoun(tileType: string | null | undefined): string {
  switch (tileType) {
    case 'drop':
    case 'gain':
      return 'drops';
    case 'kill':
      return 'kills';
    case 'raid':
    case 'timed':
      return 'clears';
    case 'stat':
      return 'gained';
    default:
      return 'done';
  }
}

function measureOf(t: WinTile): CompeteMeasure | null {
  return isCompeteMeasure(t.compete) ? t.compete : null;
}

/** The short label for a chip: "Most wins", "Fastest wins", "First to finish"; null for pass or fail. */
export function winChip(t: WinTile): string | null {
  const m = measureOf(t);
  if (m) return `${COMPETE_LABEL[m]} wins`;
  if (t.firstOnly && !t.mission) return 'First to finish';
  return null;
}

/**
 * The sentence. `what` names what a Most tile counts when the caller knows it (the one item, "Rune
 * boots"); otherwise it goes by the tile type ("drops", "kills", "clears").
 */
export function howItsWon(t: WinTile, what?: string | null): string | null {
  const m = measureOf(t);
  const end = 'when the event ends wins it.';
  switch (m) {
    case 'most': {
      const noun = what?.trim() || mostNoun(t.tileType);
      return noun === 'gained' ? `Most wins: the team that gained the most ${end}` : `Most wins: the team with the most ${noun} ${end}`;
    }
    case 'fastest':
      return `Fastest wins: the team with the fastest clear ${end}`;
    case 'cheapest':
      return `Cheapest gear wins: the team whose clear was done in the cheapest gear (its GE value; earned items are free unless the clan priced them) ${end}`;
    case 'teamgear':
      return `Cheapest team gear wins: everyone’s gear in the raid is added up, and the team whose clear came to the least ${end} Everyone in the raid has to be on your team in Anvil, with the plugin on, when it ends; the run counts once all of their reports are in.`;
    case 'score':
      return `Best score wins: the team with the lowest score (the clear time plus the costs the tile weighs) ${end}`;
    case 'supplies':
      return `Fewest supplies wins: the team whose fight used the fewest bites and potion sips ${end}`;
    case 'food':
      return `Least food wins: the team whose fight ate the least food ${end}`;
    case 'longest':
      return `Longest survived wins: the team with the longest fight at the boss ${end}`;
    default:
      if (t.firstOnly && !t.mission) return 'First to finish: only the first team to finish it scores it.';
      return null;
  }
}

/** A rule sentence with how it is won after it ("Get the item below. Most wins: …"). */
export function withHowItsWon(rule: string | null, t: WinTile, what?: string | null): string | null {
  const win = howItsWon(t, what);
  if (!win) return rule;
  return rule ? `${rule} ${win}` : win;
}
