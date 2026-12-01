'use client';

// A kill, timed or raid tile's competitive measure (lib/competeRules) and gear rules (lib/gearRules).
// Both are judged on the site from the fight the plugin reports, so a rule change needs no plugin release.

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { COMPETE_LABEL, COMPETE_MEASURES, type CompeteMeasure, competeError } from '@/lib/competeRules';
import type { GearRules } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';

const HOW: Record<CompeteMeasure, string> = {
  most: 'The team with the most at the end wins the tile. Anyone can overtake the leader until then.',
  fastest: 'The fastest clear at the end wins the tile. Beat the leader’s time to take it.',
  cheapest: 'The clear in the cheapest gear (GE value, untradeables free) wins the tile.',
};

interface Props {
  /** The tile kind as the API names it: kill, timed or raid. */
  tileType: 'kill' | 'timed' | 'raid';
  compete: CompeteMeasure | null;
  onCompete: (m: CompeteMeasure | null) => void;
  gear: GearRules;
  onGear: (g: GearRules) => void;
  disabled?: boolean;
}

export default function CompeteFields({ tileType, compete, onCompete, gear, onGear, disabled }: Props) {
  const [capText, setCapText] = useState(gear.maxGp ? formatGp(gear.maxGp) : '');
  const options = [
    { value: '', label: 'No, first to finish it' },
    ...COMPETE_MEASURES.filter((m) => !competeError(tileType, m)).map((m) => ({ value: m, label: `${COMPETE_LABEL[m]} wins` })),
  ];
  const set = (patch: Partial<GearRules>) => onGear({ ...gear, ...patch });
  const capBad = capText.trim() !== '' && parseGpInput(capText) == null;
  return (
    <div className="space-y-3 rounded-lg border border-card-border bg-brown-dark/40 p-3">
      <div>
        <label className="block text-xs text-text-muted mb-1">Competitive</label>
        <Select
          ariaLabel="Competitive"
          value={compete ?? ''}
          onChange={(v) => onCompete(v ? (v as CompeteMeasure) : null)}
          options={options}
          disabled={disabled}
        />
        {compete && <p className="mt-1 text-xs text-text-muted">{HOW[compete]} On a points board the leader gets the points.</p>}
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-text-muted">Gear rules: each kill or clear only counts if the fight kept to them.</p>
        <Checkbox checked={!!gear.untradeable} onChange={(on: boolean) => set({ untradeable: on || undefined })} disabled={disabled} label="Untradeable gear only (food, potions, runes and ammo are fine)" className="text-xs" />
        <Checkbox checked={!!gear.noFood} onChange={(on: boolean) => set({ noFood: on || undefined })} disabled={disabled} label="No food" className="text-xs" />
        <Checkbox checked={!!gear.noPotions} onChange={(on: boolean) => set({ noPotions: on || undefined })} disabled={disabled} label="No potions" className="text-xs" />
        <Checkbox checked={!!gear.noRaidSupplies} onChange={(on: boolean) => set({ noRaidSupplies: on || undefined })} disabled={disabled} label="No raid supplies (ToA’s supply chest, CoX’s potions and fish)" className="text-xs" />
        <div className="flex items-center gap-2 pt-1">
          <label className="text-xs text-text-muted">Gear worth at most</label>
          <Input
            value={capText}
            onChange={(e) => {
              setCapText(e.target.value);
              const n = parseGpInput(e.target.value);
              set({ maxGp: n && n > 0 ? n : null });
            }}
            disabled={disabled}
            placeholder="any"
            className="w-28 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
          />
          {capBad && <span className="text-xs text-red-400">Like 5m or 500k</span>}
        </div>
        <p className="text-xs text-text-muted">The fight runs from your first hit to the kill (a raid or minigame: entry to the end). Eating and drinking are what count, not healing.</p>
      </div>
    </div>
  );
}
