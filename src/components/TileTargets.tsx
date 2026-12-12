'use client';

import { useEffect, useState } from 'react';
import type { ItemRequirement } from '@/lib/types';
import { parseJsonArray } from '@/lib/tileKinds';
import { AGILITY_COURSES, SEPULCHRE_TARGETS, lapUnitNoun } from '@/lib/constants';
import { clanFetch } from '@/lib/clanFetch';
import { howItCounts } from '@/lib/collectionSets';
import { howItsWon } from '@/lib/tileWinWords';
import { clogTileLooseSpec, clogTileRule } from '@/lib/clogTileWords';
import { parseTrialRankTile, trialRankLevel } from '@/lib/barracudaTrials';

// Structural tile shape — the board clients each carry their own narrowed Tile interface.
export interface TileTargetsLike {
  id: number;
  tileType?: string | null;
  requiredAmount?: number | null;
  trackedItemIds?: string | number[] | null;
  itemRequirements?: string | null;
  sourceNpcs?: string | string[] | null;
  targetNpcs?: string | string[] | null;
  timedActivity?: string | null;
  timeThresholdSeconds?: number | null;
  partySize?: number | null;
  minRaidLevel?: number | null;
  partyTeamOnly?: number | boolean | null;
  coopCredit?: string | null;
  coopMinMembers?: number | null;
  groupMode?: string | null;
  setsRequired?: number | null;
  countMode?: string | null;
  trackingMode?: string | null;
  /** How it's won (lib/tileWinWords): a contest measure, first to finish, or neither (pass or fail). */
  compete?: string | null;
  firstOnly?: number | boolean | null;
  mission?: number | boolean | null;
}

// Member-facing, read-only summary of WHAT a tile tracks — the items/NPCs/raid/caps an admin
// configured. Members never search or edit here; this just renders what's stored on the tile
// row (drop/gain tiles store bare item IDs, resolved to names via /api/items/names).

function secondsToClock(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <span className="text-text-muted shrink-0">{label}:</span>
      <span className="text-foreground min-w-0">{children}</span>
    </div>
  );
}

function NameChips({ names }: { names: string[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {names.map((n) => (
        <span key={n} className="px-1.5 py-0.5 rounded bg-brown-dark border border-card-border/60 text-foreground/90">
          {n}
        </span>
      ))}
    </span>
  );
}

interface Props {
  tile: TileTargetsLike;
  // Suppress the item list when the caller already renders per-item progress (team boards),
  // so items aren't listed twice. Source/party/raid rows still show.
  hideItems?: boolean;
}

export default function TileTargets({ tile, hideItems }: Props) {
  const trackedIds = parseJsonArray<number>(tile.trackedItemIds);
  // A Most tile on one item names it in its win line, so that one name is fetched even with the list hidden.
  const needsNames = (!hideItems || (tile.compete === 'most' && trackedIds.length === 1)) && trackedIds.length > 0 && (tile.tileType === 'drop' || tile.tileType === 'gain') && !tile.itemRequirements;
  const [itemNames, setItemNames] = useState<string[] | null>(null);

  useEffect(() => {
    if (!needsNames) return;
    let cancelled = false;
    clanFetch(`/api/items/names?ids=${trackedIds.join(',')}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { id: number; name: string }[]) => {
        if (!cancelled) setItemNames(rows.map((r) => r.name));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tile.id]);

  const rows: React.ReactNode[] = [];
  const sourceNpcs = parseJsonArray<string>(tile.sourceNpcs);
  const targetNpcs = parseJsonArray<string>(tile.targetNpcs);
  const requirements: ItemRequirement[] = tile.itemRequirements
    ? (() => {
        try {
          const v = JSON.parse(tile.itemRequirements);
          return Array.isArray(v) ? v : [];
        } catch {
          return [];
        }
      })()
    : [];

  const kind = tile.tileType;

  // The rule in plain words, first — always, even when the items themselves are listed elsewhere.
  // Same sentence the RuneLite sidebar shows (lib/collectionSets howItCounts).
  if (kind === 'drop') {
    const rule = howItCounts({
      tileType: kind,
      requiredAmount: tile.requiredAmount,
      poolSize: trackedIds.length,
      countMode: tile.countMode,
      itemRequirements: requirements,
      groupMode: tile.groupMode,
      setsRequired: tile.setsRequired,
    });
    if (rule) {
      rows.push(
        <p key="rule" className="text-xs font-medium text-gold/90 rounded-md bg-gold/10 border border-gold/20 px-2 py-1.5">
          {rule}
        </p>,
      );
    }
  }

  // How it's won (Most, Fastest, First to finish…), right under the rule: a Most tile isn't "get it
  // once", so the rule alone would mislead.
  const oneItem = requirements.length === 1 ? requirements[0].name : trackedIds.length === 1 ? itemNames?.[0] ?? null : null;
  const win = howItsWon({ tileType: kind, compete: tile.compete, firstOnly: tile.firstOnly, mission: tile.mission }, oneItem);
  if (win) {
    rows.push(
      <p key="win" className="text-xs font-medium text-gold/90 rounded-md bg-gold/10 border border-gold/20 px-2 py-1.5">
        {win}
      </p>,
    );
  }

  if ((kind === 'drop' || kind === 'gain') && !hideItems) {
    if (requirements.length > 0) {
      // Collection: named per-item requirements, possibly grouped into "any one set" alternatives.
      const ungrouped = requirements.filter((r) => !r.group?.trim());
      const groups = new Map<string, ItemRequirement[]>();
      for (const r of requirements) {
        const g = r.group?.trim();
        if (!g) continue;
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push(r);
      }
      const fmt = (list: ItemRequirement[]) =>
        list.map((r) => (r.requiredAmount > 1 ? `${r.name} ×${r.requiredAmount}` : r.name));
      if (ungrouped.length > 0) {
        rows.push(<Row key="items" label={groups.size > 0 ? 'Always required' : 'Items'}><NameChips names={fmt(ungrouped)} /></Row>);
      }
      for (const [g, list] of groups) {
        const need = Math.max(0, ...list.map((r) => r.groupRequire ?? 0));
        const label = need > 0 && need < list.length ? `Set — ${g} (any ${need} of ${list.length})` : `Set — ${g}`;
        rows.push(<Row key={`set-${g}`} label={label}><NameChips names={fmt(list)} /></Row>);
      }
    } else if (trackedIds.length > 0) {
      rows.push(
        <Row key="items" label={kind === 'gain' ? 'Counts gains of' : tile.countMode === 'distinct' ? 'Different items from' : 'Any of'}>
          {itemNames ? <NameChips names={itemNames} /> : <span className="text-text-muted">Loading…</span>}
        </Row>,
      );
    }
  }

  if (kind === 'drop' || kind === 'value' || kind === 'valuetotal') {
    if (sourceNpcs.length > 0) rows.push(<Row key="src" label="Only from"><NameChips names={sourceNpcs} /></Row>);
  }
  if (kind === 'drop' && tile.timeThresholdSeconds) {
    rows.push(<Row key="party" label="Party size">exactly {tile.timeThresholdSeconds}</Row>);
  }

  if (kind === 'kill' && targetNpcs.length > 0) {
    rows.push(<Row key="npcs" label="Counts kills of"><NameChips names={targetNpcs} /></Row>);
  }
  if (kind === 'lap' && targetNpcs.length > 0) {
    const noun = lapUnitNoun(targetNpcs);
    rows.push(
      <Row key="courses" label={noun === 'lap' ? 'Counts laps on' : `Counts ${noun}s`}>
        <NameChips
          names={targetNpcs.map(
            (c) => AGILITY_COURSES.find((a) => a.name === c)?.label
              ?? SEPULCHRE_TARGETS.find((t) => t.name === c)?.label
              ?? c,
          )}
        />
      </Row>,
    );
  }
  if (kind === 'pvp' && targetNpcs.length > 0) {
    // Selectors: 'any' = any player, 'team:other' = any rival team member, 'rsn:<name>' = named bounty.
    // A bare name is a bounty too (pluginFacts/rules pvpKeys).
    const bounties = targetNpcs.filter((s) => s !== 'any' && s !== 'team:other').map((s) => (s.startsWith('rsn:') ? s.slice(4) : s));
    const anyone = targetNpcs.includes('any');
    rows.push(
      <Row key="pvp" label="Counts kills of">
        {anyone ? 'any player' : bounties.length > 0 ? <NameChips names={bounties} /> : 'any rival team member'}
      </Row>,
    );
  }
  if (kind === 'diary' && targetNpcs.length > 0) {
    rows.push(<Row key="diaries" label="Diaries"><NameChips names={targetNpcs} /></Row>);
  }
  if (kind === 'ca' && targetNpcs.length > 0) {
    rows.push(<Row key="tasks" label="Tasks"><NameChips names={targetNpcs} /></Row>);
  }
  if (kind === 'clog') {
    // Collection-log tiles (lib/clogTileWords): the pages, and the rule a player is measured by.
    const spec = clogTileLooseSpec(tile);
    rows.push(
      <Row key="clog-pages" label={spec.mode === 'complete' ? 'Log pages to finish' : 'Counts slots from'}>
        {spec.pages.length > 0 ? <NameChips names={spec.pages} /> : 'any collection log page'}
      </Row>,
    );
    rows.push(<Row key="clog-rule" label="Rule">{clogTileRule(spec, tile.trackingMode)}</Row>);
  }

  if (kind === 'timed' && tile.timedActivity && parseTrialRankTile(tile.timedActivity)) {
    // Barracuda Trials rank tile: gated on the exact rank, counted in runs — no time cap.
    const runs = tile.requiredAmount && tile.requiredAmount > 1 ? tile.requiredAmount : 1;
    const level = trialRankLevel(tile.timedActivity);
    rows.push(
      <Row key="timed" label="Trial">
        {tile.timedActivity}
        {` — ${runs} run${runs !== 1 ? 's' : ''} at this rank`}
        {level ? ` · Sailing ${level}` : ''}
      </Row>,
    );
  } else if (kind === 'timed' && tile.timedActivity) {
    rows.push(
      <Row key="timed" label="Activity">
        {tile.timedActivity}
        {tile.timeThresholdSeconds ? ` — clear in ≤ ${secondsToClock(tile.timeThresholdSeconds)}` : ''}
      </Row>,
    );
    if (tile.partySize) {
      rows.push(<Row key="tparty" label="Party size">exactly {tile.partySize}</Row>);
    }
    if (tile.minRaidLevel) {
      rows.push(<Row key="tlevel" label="Raid level">{tile.minRaidLevel}+ at the end of the raid</Row>);
    }
  }

  if (kind === 'deathless') {
    if (tile.timedActivity) rows.push(<Row key="raid" label="Raid">{tile.timedActivity} — zero party deaths</Row>);
    if (tile.timeThresholdSeconds) rows.push(<Row key="dparty" label="Party size">exactly {tile.timeThresholdSeconds}</Row>);
    if (tile.partyTeamOnly) rows.push(<Row key="dteam" label="Party">every player on your team</Row>);
    else if (tile.coopMinMembers) rows.push(<Row key="dmin" label="Teammates">at least {tile.coopMinMembers} in the raid</Row>);
    if (tile.minRaidLevel) rows.push(<Row key="dlevel" label="Raid level">{tile.minRaidLevel}+ at the end of the raid</Row>);
    if (tile.coopCredit === 'per-kill') rows.push(<Row key="dshared" label="Shared runs">count once for the team</Row>);
    if (tile.requiredAmount && tile.requiredAmount > 1) rows.push(<Row key="runs" label="Runs needed">{tile.requiredAmount}</Row>);
  }

  if (kind === 'lms') {
    if (tile.timeThresholdSeconds) rows.push(<Row key="lms" label="Placement">top {tile.timeThresholdSeconds}</Row>);
    if (tile.requiredAmount && tile.requiredAmount > 1) rows.push(<Row key="games" label="Games needed">{tile.requiredAmount}</Row>);
  }

  if ((kind === 'value' || kind === 'valuetotal') && tile.requiredAmount) {
    rows.push(
      <Row key="gp" label={kind === 'valuetotal' ? 'Total loot worth' : 'Single haul worth'}>
        ≥ {tile.requiredAmount.toLocaleString()} gp
      </Row>,
    );
  }

  if (rows.length === 0) return null;

  return (
    <div className="rounded-lg border border-card-border/60 bg-brown-dark/40 px-3 py-2 space-y-1.5">
      <p className="text-[10px] uppercase tracking-wider text-text-muted font-semibold">What counts</p>
      {rows}
    </div>
  );
}
