'use client';

import { cn, exactTitle, formatNumber } from '@/lib/utils';
import ClaimAvatars from '@/components/ClaimAvatars';
import type { ClaimMarker } from '@/lib/tileClaimsView';
import { useTileHover } from '@/components/TileHoverCard';
import { tileHoverView } from '@/lib/tileHover';
import type { ComboView } from '@/lib/comboProgress';
import { comboCellLine, comboPartLines, comboSegments } from '@/lib/comboPartView';
import ComboPartsBar from '@/components/board/ComboPartsBar';

interface TileCellProps {
  label: string;
  icon?: string | null;
  completedBy: { teamId: number; teamName: string; color: string }[];
  interactive?: boolean;
  onClick?: () => void;
  size: number;
  tileType?: string;
  /**
   * Count progress. A COMBO (lib/combo) brings its own short `text` ("1 of 2", "75%") and a hover `note`
   * naming each open part's progress ("1 of 2 done — 37/100 searches").
   */
  progress?: { current: number; required: number; text?: string; note?: string; combo?: ComboView };
  statProgress?: { current: number; goal: number; statType?: string };
  expanded?: boolean;
  /** Wide screen, small slot (the landing's board, about 85px a tile): a smaller picture, so a three-line name fits. */
  compact?: boolean;
  points?: number;
  /** Outside the active board filter — render faded + desaturated to recede. */
  dimmed?: boolean;
  /** Item can't be plugin-drop-tracked (shop/gamble reward) — show a manual-submit marker. */
  manualOnly?: boolean;
  /** Not revealed to members yet — only staff see it. Marked so a staff preview reads as a preview. */
  staffOnly?: boolean;
  /**
   * Union / spectator view (no single team selected): instead of painting the tile as one team's
   * completion, keep it neutral and show a team-colour dot per completing team. Prevents the
   * "everyone's tiles look completed" read on the public board.
   */
  markersOnly?: boolean;
  /** This tile sits on a line the viewed team has completed — outlined gold. */
  inLine?: boolean;
  /** The one tile that would finish a line for the viewed team — dashed, so it stands out to chase. */
  needed?: boolean;
  /** Teammates planning to go for it (team view only, lib/tileClaims). */
  claimedBy?: ClaimMarker[];
  /** Steady hover or keyboard focus on the tile: warm the dialog's data. */
  onIntent?: () => void;
  /** Uses a rule the released plugin can't count yet (lib/pluginFeatureGate): a small "Soon" chip. */
  comingSoon?: boolean;
  /** How it's won, short ("Most wins", "First to finish"; lib/tileWinWords): on the hover card. Null: pass or fail. */
  win?: string | null;
}

export default function TileCell({ label, icon, completedBy, interactive, onClick, size, tileType, progress, statProgress, expanded, compact, points, dimmed, manualOnly, staffOnly, markersOnly, inLine, needed, claimedBy, onIntent, comingSoon, win }: TileCellProps) {
  const anyCompleted = completedBy.length > 0;
  // In markers-only mode the tile never takes a team's "completed" fill — the dots carry that info.
  const isCompleted = anyCompleted && !markersOnly;
  const teamColor = isCompleted ? completedBy[0].color : undefined;
  // Drop, kill and lap tiles all show a count-based partial-progress indicator.
  const isDrop = tileType === 'drop' || tileType === 'kill' || tileType === 'lap' || tileType === 'pvp' || tileType === 'combo';
  // A combo is under way once any part has moved, not only once a whole part is done.
  const hasPartialProgress = isDrop && progress && (progress.current > 0 || !!progress.combo?.parts.some((p) => p.fraction > 0)) && !isCompleted;
  const hasStatProgress = statProgress && statProgress.current > 0 && !isCompleted;
  // A COMBO with its parts' progress: a segmented bar (one segment per part), and on roomy cells a
  // short "1 of 2 parts" line. Phones and 5x5 / 7x7 boards keep to the bar; the hover card lists the parts.
  // "0/1" says nothing the unmarked tile doesn't: a single drop shows a count only once it has moved.
  const dropCount = isDrop && progress && !isCompleted && (progress.required > 1 || !!hasPartialProgress || !!progress.text) ? progress : null;
  const hasCount = !!dropCount || !!(statProgress && statProgress.goal > 0);
  const combo = tileType === 'combo' && progress?.combo && progress.combo.parts.length > 0 && !isCompleted ? progress.combo : null;
  const comboLine = combo && (size <= 4 || (expanded && size <= 5)) ? comboCellLine(combo) : null;

  const hover = useTileHover(
    tileHoverView({
      label,
      doneBy: completedBy.map((c) => ({ name: c.teamName })),
      manualOnly,
      progress,
      stat: statProgress,
      claimedBy,
      points,
      // No one team picked: the count is the furthest team's, so the card says whose it is.
      overview: markersOnly,
      parts: combo ? comboPartLines(combo) : null,
      win,
    }),
    onIntent,
  );

  return (
    <>
    <button
      {...hover.bind}
      onClick={onClick}
      disabled={!interactive && !onClick}
      className={cn(
        'relative flex flex-col items-center justify-center text-center transition-all duration-200',
        'aspect-square overflow-hidden rounded-lg border-2',
        !isCompleted && !hasPartialProgress && !hasStatProgress && 'bg-tile-bg border-tile-border',
        hasPartialProgress && 'bg-yellow-900/10 border-yellow-600/40',
        hasStatProgress && !hasPartialProgress && 'bg-blue-900/10 border-blue-500/40',
        interactive && !isCompleted && 'cursor-pointer hover:border-gold/60 hover:bg-card-bg-hover hover:scale-[1.03] hover:shadow-lg hover:shadow-gold/5',
        interactive && isCompleted && 'cursor-pointer hover:scale-[1.03] hover:brightness-110',
        !interactive && onClick && 'cursor-pointer hover:border-gold/40 hover:scale-[1.02]',
        !interactive && !onClick && 'cursor-default',
        dimmed && 'opacity-30 grayscale',
        // Staff-preview marking: a dashed gold edge says "members don't see this yet" without
        // hiding it from the person who has to configure it.
        staffOnly && 'opacity-70 border-dashed !border-gold/50',
        // A completed line is the thing a classic board is played for — say so on the board itself.
        inLine && 'ring-2 ring-inset ring-gold-light shadow-[0_0_14px_rgba(212,175,55,0.28)]',
        needed && !isCompleted && 'border-dashed !border-gold-light',
        // Claimed by a teammate: tint and edge the whole cell so free tiles stand out at a glance.
        // Yours is gold, anyone else's sky — the same split as the plan panel and the list rows.
        claimedBy && claimedBy.length > 0 && !isCompleted &&
          (claimedBy.some((c) => c.mine) ? '!border-gold !bg-gold/10 ring-1 ring-inset ring-gold/60' : '!border-sky-400 !bg-sky-500/10 ring-1 ring-inset ring-sky-400/60'),
      )}
      style={
        isCompleted
          ? {
              backgroundColor: teamColor + '18',
              borderColor: teamColor,
              boxShadow: `0 0 12px ${teamColor}30, inset 0 0 20px ${teamColor}10`,
            }
          : undefined
      }
    >
      {/* Point value badge (points-scoring events) — top-left so it clears the checkmark */}
      {points !== undefined && (
        <div
          className={cn(
            'absolute top-1 left-1 rounded px-1 font-bold leading-none',
            'bg-purple-500/25 text-purple-200 border border-purple-400/30',
            // 12px on phones, like every other label there; the small sizes are for wide screens.
            size <= 5 ? 'text-[12px] sm:text-[10px] py-0.5' : 'text-[12px] sm:text-[8px] py-px',
          )}
          title={`${points} point${points !== 1 ? 's' : ''}`}
        >
          {points}
        </div>
      )}

      {/* Manual-only marker — plugin can't drop-track this item. Top-right when free (checkmark
          only shows once completed), so it never overlaps. */}
      {manualOnly && !isCompleted && (
        <div
          className="absolute top-1 right-1 leading-none text-[10px] sm:text-xs"
          title="Not auto-tracked by the plugin — submit manually"
        >
          ✋
        </div>
      )}

      {/* Coming soon: a corner chip, under the manual marker when both show, never over the label. */}
      {comingSoon && !isCompleted && (
        <span
          className={`absolute ${manualOnly ? 'top-5' : 'top-1'} right-1 rounded-full border border-sky-400/40 bg-sky-950/80 px-1 text-[8px] sm:text-[9px] font-semibold leading-tight text-sky-200`}
          title="Coming soon: this needs the next Anvil plugin update"
        >
          Soon
        </span>
      )}

      {/* Union/spectator view: a dot per completing team, kept clear of the point (top-left) and
          manual (top-right) corners. Replaces the single-team fill so the board reads per-team. */}
      {markersOnly && anyCompleted && (
        <div className="absolute top-1 left-1/2 -translate-x-1/2 flex -space-x-1">
          {completedBy.slice(0, 5).map((team) => (
            <span
              key={team.teamId}
              className="w-2.5 h-2.5 rounded-full border border-brown-dark"
              style={{ backgroundColor: team.color }}
              title={team.teamName}
            />
          ))}
          {completedBy.length > 5 && (
            <span className="text-[12px] sm:text-[8px] text-text-muted pl-1.5 leading-none self-center">+{completedBy.length - 5}</span>
          )}
        </div>
      )}

      {/* Who on the team is going for it, as coloured initials. Top-centre: the points (left) and
          manual/✓ (right) corners are taken, and the spectator dots that also sit here never show in
          a team's own view. */}
      {claimedBy && claimedBy.length > 0 && !isCompleted && (
        <ClaimAvatars claims={claimedBy} size="xs" max={2} className="absolute top-1 left-1/2 -translate-x-1/2" />
      )}

      {/* Completed checkmark */}
      {isCompleted && (
        <div
          className={cn('absolute rounded-full flex items-center justify-center font-bold w-4 h-4 text-[10px]', compact ? 'top-1 right-1 sm:top-0.5 sm:right-0.5' : 'top-1 right-1 sm:w-5 sm:h-5 sm:text-xs')}
          style={{ backgroundColor: teamColor, color: '#fff' }}
        >
          ✓
        </div>
      )}

      {/* Icon */}
      {icon && (
        <div className={cn(
          'flex-shrink-0',
          size <= 3 ? 'w-10 h-10 sm:w-16 sm:h-16' : size <= 5 ? (compact ? 'w-5 h-5 sm:w-6 sm:h-6 xl:w-7 xl:h-7' : 'w-5 h-5 sm:w-12 sm:h-12') : size <= 7 ? 'w-7 h-7 sm:w-10 sm:h-10' : 'w-6 h-6 sm:w-8 sm:h-8',
          // The count sits along the bottom of the cell; on a phone lift the picture clear of it.
          size >= 6 && !isCompleted && hasCount && 'max-sm:-translate-y-1.5',
        )}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={icon}
            alt=""
            className={cn(
              'w-full h-full object-contain drop-shadow-md',
              isCompleted ? 'opacity-100' : 'opacity-85',
            )}
            loading="lazy"
          />
        </div>
      )}

      {/* Label */}
      <span
        className={cn(
          // Phones: at most two lines, anywhere-wrapping; the full name is in the tile dialog on tap.
          // A word too long for the tile breaks with a hyphen ("Void-waker"), not bare mid-word.
          'leading-tight font-medium px-0.5 max-sm:[overflow-wrap:anywhere] max-sm:[hyphens:auto]',
          // The picture, a two-line name and a count don't fit one small cell: then one line of name.
          !combo && hasCount && !isCompleted && icon && size >= 4 ? 'max-sm:line-clamp-1' : 'max-sm:line-clamp-2',
          icon ? 'mt-0.5' : '',
          // Six or more across on a phone: the cell has room for the picture or a cut-off name, not both.
          // The name is still read out, and on the tile's own card one tap away.
          icon && size >= 6 ? 'max-sm:sr-only' : '',
          // Phones: the count under the name is 12px now; lift the name clear of it.
          !combo && !isCompleted && hasCount ? (size >= 6 ? 'mb-3.5 sm:line-clamp-2' : 'max-sm:mb-3.5') : '',
          // A combo: two lines at most, lifted clear of its bar (and its parts line where shown).
          combo && 'line-clamp-2 [overflow-wrap:anywhere]',
          combo && (comboLine ? 'mb-2 sm:mb-5' : 'mb-2'),
          expanded
            ? size <= 3
              ? 'text-sm sm:text-base'
              : size <= 5
                ? 'text-xs sm:text-sm'
                : 'text-[11px] sm:text-xs'
            : size <= 3
              ? 'text-[11px] sm:text-sm'
              : size <= 5
                ? (compact ? 'text-xs leading-tight sm:text-[11px] sm:leading-tight max-sm:line-clamp-3 sm:line-clamp-3 sm:px-0 sm:[overflow-wrap:break-word]' : 'text-xs sm:text-xs')
                : 'text-[11px] sm:text-[10px]',
          isCompleted ? 'text-foreground' : 'text-text-muted',
        )}
      >
        {label}
      </span>

      {/* Combo: each part's own progress as a segment, the parts done under the name where it fits. */}
      {combo && (
        <div className="absolute bottom-0 left-0 right-0">
          {comboLine && (
            <div className="max-sm:hidden mb-0.5 truncate px-1 text-[10px] leading-tight text-yellow-400 font-medium">{comboLine}</div>
          )}
          <ComboPartsBar
            segments={comboSegments(combo)}
            className="h-1.5 rounded-b-lg overflow-hidden"
            label={`${comboCellLine(combo)}: ${comboPartLines(combo).map((p) => `${p.label} ${p.text}`).join('; ')}`}
          />
        </div>
      )}

      {/* Drop tile progress indicator */}
      {!combo && dropCount && (
        <div className="absolute bottom-0 left-0 right-0">
          <div className="flex items-center justify-center mb-0.5">
            <span className="text-[12px] leading-none sm:text-[10px] sm:leading-normal text-yellow-400 font-medium" title={dropCount.note}>
              {dropCount.text ?? `${dropCount.current}/${dropCount.required}`}
            </span>
          </div>
          <div className="h-1 bg-brown-dark/60 rounded-b-lg overflow-hidden">
            <div
              className="h-full transition-all duration-500"
              style={{
                width: `${Math.min(100, (dropCount.current / dropCount.required) * 100)}%`,
                background: 'linear-gradient(90deg, #eab308cc, #eab308)',
              }}
            />
          </div>
        </div>
      )}

      {/* Stat/XP tile progress indicator */}
      {statProgress && statProgress.goal > 0 && !isCompleted && (
        <div className="absolute bottom-0 left-0 right-0">
          <div className="flex items-center justify-center mb-0.5">
            <span className="text-[12px] leading-none sm:text-[10px] sm:leading-normal text-blue-400 font-medium" title={exactTitle(statProgress.current, statProgress.goal)}>
              {formatNumber(statProgress.current)}/{formatNumber(statProgress.goal)}
            </span>
          </div>
          <div className="h-1 bg-brown-dark/60 rounded-b-lg overflow-hidden">
            <div
              className="h-full transition-all duration-500"
              style={{
                width: `${Math.min(100, (statProgress.current / statProgress.goal) * 100)}%`,
                background: 'linear-gradient(90deg, #3b82f6cc, #3b82f6)',
              }}
            />
          </div>
        </div>
      )}

    </button>
    {hover.card}
    </>
  );
}
