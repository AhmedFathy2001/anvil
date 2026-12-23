'use client';

import { useMemo } from 'react';

import LiveDropBoard from '@/components/LiveDropBoard';
import RevealSchedule from '@/components/board/RevealSchedule';
import { tileFullPoints } from '@/lib/boardScoring';
import { eventAxes, taskNoun } from '@/lib/eventAxes';
import type { EventRules } from '@/lib/eventRules';
import { deriveTileIcon } from '@/lib/tileIcons';

type ClockTile = Parameters<typeof LiveDropBoard>[0]['tiles'][number] &
  Parameters<typeof deriveTileIcon>[0] &
  Parameters<typeof tileFullPoints>[0] & { id: number; label: string; revealAt?: string | null; revealedAt?: string | null; closedAt?: string | null };

/** Which clock a board runs on: a showdown's timetable, live drops (lucky draw, bounty, ladder), or none. */
export function clockKind(event: Parameters<typeof eventAxes>[0], rules: EventRules): 'schedule' | 'drops' | null {
  if (rules.revealPolicy === 'scheduled') return 'schedule';
  return eventAxes({ ...event, rules }).live ? 'drops' : null;
}

/**
 * The board of an event whose tiles open on a clock, the same one for members and for staff on Manage:
 * a showdown reads as its schedule, a lucky draw, bounty or ladder as what is open now.
 */
export default function ClockBoard({
  kind,
  event,
  rules,
  tiles,
  completions,
  hiddenSchedule = [],
  hiddenCount,
  nextRevealAt,
  pointsMode,
  finished,
  staff = false,
  onTileClick,
}: {
  kind: 'schedule' | 'drops';
  event: Parameters<typeof eventAxes>[0];
  rules: EventRules;
  tiles: ClockTile[];
  completions: readonly { tileId: number }[];
  /** Tiles this viewer may not see yet: when they open and what they are worth, nothing else. */
  hiddenSchedule?: { points: number | null; revealAt?: string | null }[];
  hiddenCount: number;
  nextRevealAt?: string | null;
  pointsMode: boolean;
  finished?: boolean;
  /** Manage: nobody's own ticks, just how many teams have each tile. */
  staff?: boolean;
  onTileClick: (tileId: number) => void;
}) {
  const claims = useMemo(() => {
    const n = new Map<number, number>();
    for (const c of completions) n.set(c.tileId, (n.get(c.tileId) ?? 0) + 1);
    return n;
  }, [completions]);
  const drops = useMemo(() => tiles.map((t) => ({ ...t, icon: deriveTileIcon(t) })), [tiles]);
  if (kind === 'drops') {
    return (
      <LiveDropBoard
        tiles={drops}
        rules={rules}
        nextRevealAt={nextRevealAt}
        hiddenCount={hiddenCount}
        pointsMode={pointsMode}
        completedTileIds={staff ? new Set() : new Set(claims.keys())}
        claimsByTile={staff ? Object.fromEntries(claims) : undefined}
        onTileClick={onTileClick}
        noun={taskNoun(eventAxes({ ...event, rules }))}
        finished={finished}
        hideClosed={staff}
      />
    );
  }
  return (
    <RevealSchedule
      tiles={[
        ...tiles.map((t) => ({
          id: t.id,
          label: t.label,
          // A "Score each piece" set is worth its pieces plus its set bonus (lib/boardScoring).
          points: tileFullPoints(t) as number | null,
          icon: deriveTileIcon(t),
          revealAt: t.revealAt ?? null,
          revealedAt: t.revealedAt ?? null,
          closedAt: t.closedAt ?? null,
          claims: claims.get(t.id) ?? 0,
          claimed: claims.has(t.id),
        })),
        ...hiddenSchedule.map((h, i) => ({
          id: -1 - i, // a placeholder, not a real tile, and never clickable
          label: '',
          points: h.points,
          icon: null,
          revealAt: h.revealAt ?? null,
          revealedAt: null,
          closedAt: null,
          claims: 0,
          claimed: false,
        })),
      ]}
      pointsMode={pointsMode}
      staff={staff}
      onTileClick={onTileClick}
    />
  );
}
