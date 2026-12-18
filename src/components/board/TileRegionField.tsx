'use client';

// The tile drawer's Region field (Point Hunt region unlocks, lib/regionUnlocks). Auto by default, read
// from the tile's boss or activity; picking a region sets it by hand, and "Use the auto region" goes
// back. Saves on its own the moment it changes, like the drawer's easier options.

import { useState } from 'react';

import Select from '@/components/Select';
import { regionArtDataUrl } from '@/components/board/RegionArt';
import { clanFetch } from '@/lib/clanFetch';
import { TILE_REGIONS, autoRegion, isTileRegion, regionAutoLine, tileRegionName, type RegionTagSource } from '@/lib/regionUnlocks';

export default function TileRegionField({ eventId, tile }: { eventId: number; tile: RegionTagSource & { id: number } }) {
  const [set, setSet] = useState<string | null>(isTileRegion(tile.region) ? tile.region : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const auto = autoRegion(tile).region;
  const value = set ?? auto;
  const byHand = set != null && set !== auto;

  async function save(next: string | null) {
    const before = set;
    setSet(next);
    setSaving(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/regions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'tag', tileId: tile.id, region: next }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSet(before);
        setError(data.error || 'Could not save the region.');
      }
    } catch {
      setSet(before);
      setError('Could not save the region.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-6 border-t border-card-border/60 pt-4" aria-label="Region">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-xs text-text-muted">Region</span>
        {!byHand && <span className="text-[11px] text-text-muted">Auto</span>}
      </div>
      <Select
        value={value}
        ariaLabel="Region"
        disabled={saving}
        // Picking the auto region again clears the hand-set tag, so the tile follows its boss from then on.
        onChange={(v) => void save(v === auto ? null : v)}
        options={TILE_REGIONS.map((r) => ({ value: r, label: r === auto ? `${tileRegionName(r)} (auto)` : tileRegionName(r), icon: regionArtDataUrl(r) }))}
      />
      <p className="mt-1.5 text-xs leading-relaxed text-text-muted">{regionAutoLine({ ...tile, region: set })}</p>
      {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
    </section>
  );
}
