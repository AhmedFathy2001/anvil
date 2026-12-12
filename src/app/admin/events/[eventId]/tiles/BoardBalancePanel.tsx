'use client';

import { useMemo, useState } from 'react';
import type { Tile } from '@/lib/types';
import type { TierBand } from '@/lib/tileFilter';
import { analyzeBoard, type BalanceLevel, type BalanceCheck } from '@/lib/boardBalance';
import SideDrawer from './SideDrawer';
import { HEADER_BTN, HEADER_BTN_WARN } from './headerButtons';
import EffortTable from './EffortTable';
import ClanLink from '@/components/ClanLink';

// "Board balance" — live structural read of the tile set (recomputes as tiles change).
// Phase 1: tier shape, category concentration, kind mix, luck exposure, hygiene checks.
// Phase 2 adds points-per-expected-hour with a fast/average/slow skill spread.

const LEVEL_STYLE: Record<BalanceLevel, { icon: string; cls: string }> = {
  warn: { icon: '⚠', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-200' },
  info: { icon: 'ℹ', cls: 'border-blue-500/30 bg-blue-500/10 text-blue-200' },
  ok: { icon: '✓', cls: 'border-accent-green/30 bg-accent-green/10 text-accent-green-light' },
};

function ShareBar({ label, share, color }: { label: string; share: number; color?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-28 shrink-0 truncate text-text-muted">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-brown-dark overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.max(2, Math.round(share * 100))}%`, backgroundColor: color ?? '#eab308' }}
        />
      </div>
      <span className="w-10 shrink-0 text-right font-medium text-foreground/80">{Math.round(share * 100)}%</span>
    </div>
  );
}

export default function BoardBalancePanel({
  eventId,
  tiles,
  tilesVersion,
  pointsMode,
  tierBands,
  onApplyAllPoints,
  locked = false,
}: {
  eventId: number;
  tiles: Tile[];
  /** Bumps whenever the tile set changes — triggers the effort refetch. */
  tilesVersion: number;
  pointsMode: boolean;
  tierBands?: TierBand[];
  onApplyAllPoints: (
    changes: Array<{ tileId: number; points: number }>,
    revision: string,
  ) => Promise<boolean>;
  /** A finished, locked board: the read stays, its "apply" buttons go inert. */
  locked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const structural = useMemo(() => analyzeBoard(tiles, { pointsMode, tierBands }), [tiles, pointsMode, tierBands]);
  const [effortChecks, setEffortChecks] = useState<BalanceCheck[]>([]);
  const report = useMemo(() => {
    // One unified checks list: structural + effort. The structural all-clear only survives
    // when the effort side is quiet too.
    const checks = [...structural.checks.filter((c) => c.id !== 'all-clear'), ...effortChecks];
    if (checks.length === 0 && structural.checks.some((c) => c.id === 'all-clear')) {
      checks.push(...structural.checks.filter((c) => c.id === 'all-clear'));
    }
    return { ...structural, checks };
  }, [structural, effortChecks]);
  if (report.tileCount === 0) return null;

  const warns = report.checks.filter((c) => c.level === 'warn').length;
  const rng = `${Math.round(report.luckShare * 100)}% of the board is drop luck`;

  // A chip in the page header, not a section under the board: the count is the part worth seeing at
  // a glance, the full read opens in a drawer. Its content stays mounted (SideDrawer) so the effort
  // checks keep the count honest while it is closed.
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={rng}
        className={warns > 0 ? HEADER_BTN_WARN : HEADER_BTN}
      >
        Board balance: {warns > 0 ? `${warns} warning${warns === 1 ? '' : 's'}` : 'fine'}
      </button>
      <SideDrawer open={open} onClose={() => setOpen(false)} title="Board balance" subtitle={`${warns > 0 ? `${warns} warning${warns === 1 ? '' : 's'}` : 'No warnings'}. ${rng}.`}>
      <fieldset disabled={locked} className="block min-w-0 border-0 p-0 m-0">
      <div className="space-y-4">
        {/* WHERE THE NUMBERS COME FROM. Every judgement below is measured against the clan's effort
            model, which lived four clicks away — Clan → Settings → Board — with nothing on this
            panel saying so. Somebody who disagrees with a verdict here is exactly the person who
            wants to go and change the rate behind it. */}
        <p className="text-[11px] text-text-muted">
          Measured against your clan&rsquo;s{' '}
          <ClanLink href="/admin/rules#scoring" className="text-gold hover:underline">
            effort rates
          </ClanLink>
          {' '}— kill times, XP rates and who can realistically do the content.
        </p>
        {/* Checks */}
        <div className="space-y-1.5">
          {report.checks.map((c) => (
            <div key={c.id} className={`text-xs px-3 py-2 rounded-lg border ${LEVEL_STYLE[c.level].cls}`}>
              <span className="font-semibold">{LEVEL_STYLE[c.level].icon} {c.title}</span>
              <span className="block mt-0.5 opacity-80">{c.detail}</span>
            </div>
          ))}
        </div>

        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">
          {/* Tier shape (points boards) */}
          {pointsMode && (
            <div>
              <p className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">
                Tiles per difficulty tier
              </p>
              <div className="space-y-1">
                {report.tierHistogram.map((h) => (
                  <ShareBar
                    key={h.key}
                    label={`${h.label} (${h.tiles})`}
                    share={report.tileCount ? h.tiles / report.tileCount : 0}
                    color={h.color}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Kind mix */}
          <div>
            <p className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">
              How {pointsMode ? 'points are' : 'the board is'} earned
            </p>
            <div className="space-y-1">
              {report.kindShares.map((k) => (
                <ShareBar key={k.label} label={k.label} share={k.share} />
              ))}
            </div>
          </div>

          {/* Category spread — top slices */}
          {report.categoryShares.length > 0 && (
            <div className="sm:col-span-2">
              <p className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mb-1.5">
                {pointsMode ? 'Points' : 'Tiles'} by category tag
              </p>
              <div className="space-y-1">
                {report.categoryShares.slice(0, 8).map((c) => (
                  <ShareBar key={c.label} label={c.label} share={c.share} />
                ))}
                {report.categoryShares.length > 8 && (
                  <p className="text-[10px] text-text-muted">+{report.categoryShares.length - 8} more tags</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Effort model — server-computed (drop-rate dataset), debounced refetch on edits */}
        <EffortTable
          eventId={eventId}
          pointsMode={pointsMode}
          tilesVersion={tilesVersion}
          onChecks={setEffortChecks}
          onApplyAllPoints={onApplyAllPoints}
        />

        <p className="text-[10px] text-text-muted leading-relaxed">
          Multi-tag tiles count toward each of their tags; optional tiles are excluded everywhere.
        </p>
      </div>
      </fieldset>
      </SideDrawer>
    </>
  );
}
