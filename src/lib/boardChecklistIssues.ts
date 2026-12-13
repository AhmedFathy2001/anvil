import { findBoardProblems, type MisconfigTile } from '@/lib/boardMisconfig';
import { isPlaceholderTile } from '@/lib/placeholderTile';

/** One row of the pre-start checklist about the tiles (EventChecklist ChecklistIssue). */
export interface BoardChecklistIssue {
  key: string;
  tone: 'problem' | 'check';
  title: string;
  detail: string;
  href: string;
  action: string;
}

type IssueTile = MisconfigTile & { label: string; tileType?: string | null; trackedStat?: string | null; autoTrackDisabled?: number | boolean | null };

/**
 * Before the start, what is wrong with the tiles is part of the checklist: problems were only shown
 * once the event was live (LiveFixPanel), by which point a player had already wasted an evening on a
 * tile that could never complete. One row at most: the broken tiles, else the ones nothing counts.
 *
 * Written tiles nothing counts by itself are a Standard tile with no stat (what typing a label and
 * stopping gives you), or one with auto-crediting switched off. Fine for screenshot tasks, but a board
 * of "Zenyte shard" tiles that never track is the commonest first-bingo mistake.
 */
export function boardChecklistIssues(tiles: IssueTile[], eventId: number, pointsMode: boolean): BoardChecklistIssue[] {
  if (tiles.length === 0) return [];
  const base = `/admin/events/${eventId}/tiles`;
  const broken = findBoardProblems(tiles, { pointsMode }).filter((p) => p.severity === 'broken');
  if (broken.length > 0) {
    return [
      {
        key: 'broken',
        tone: 'problem',
        title: `${broken.length} tile${broken.length === 1 ? '' : 's'} can’t complete as set up`,
        detail: `“${broken[0].label}”: ${broken[0].problem.toLowerCase()}. ${broken[0].fix}`,
        href: broken.length === 1 ? `${base}?tile=${broken[0].tileId}` : `${base}?view=list`,
        action: broken.length === 1 ? 'Fix it' : 'Fix tiles',
      },
    ];
  }
  const hand = tiles.filter(
    (t) => !isPlaceholderTile(t) && (!!t.autoTrackDisabled || ((t.tileType ?? 'standard') === 'standard' && !t.trackedStat)),
  ).length;
  if (hand > 0) {
    return [
      {
        key: 'hand',
        tone: 'check',
        title: `${hand} tile${hand === 1 ? ' is' : 's are'} ticked by hand`,
        detail: 'Nothing counts them by itself, so a captain marks them done. Fine for screenshot tasks; otherwise open the tile and pick the task.',
        href: `${base}?view=list`,
        action: 'Find them',
      },
    ];
  }
  return [];
}
