'use client';

// A kill, timed or raid tile's competitive measure (lib/competeRules) and gear rules (lib/gearRules).
// Both are judged on the site from the fight the plugin reports, so a rule change needs no plugin release.

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { COMPETE_LABEL, COMPETE_MEASURES, type CompeteMeasure, competeError } from '@/lib/competeRules';
import { ROOMS, roomsError, type GearRules } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';

const HOW: Record<CompeteMeasure, string> = {
  most: 'The team with the most at the end wins the tile. Anyone can overtake the leader until then.',
  fastest: 'The fastest clear at the end wins the tile. Beat the leader’s time to take it.',
  cheapest: 'The clear in the cheapest gear (GE value, untradeables free) wins the tile.',
  score: 'The best score wins: the clear time plus what you weigh (gear, healing, deaths…).',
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
      {tileType !== 'raid' && (
        <div className="space-y-1">
          <label className="block text-xs text-text-muted">Team size at the boss</label>
          <div className="flex items-center gap-2">
            <Select
              ariaLabel="Team size rule"
              value={gear.team?.op ?? ''}
              onChange={(v) => set({ team: v ? { op: v as 'eq' | 'gte' | 'lte', n: gear.team?.n ?? 1 } : null })}
              options={[{ value: '', label: 'Any size' }, { value: 'eq', label: 'Exactly' }, { value: 'gte', label: 'At least' }, { value: 'lte', label: 'At most' }]}
              disabled={disabled}
            />
            {gear.team && (
              <Input
                type="number"
                min="1"
                max="100"
                value={String(gear.team.n)}
                onChange={(e) => set({ team: { op: gear.team!.op, n: Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)) } })}
                disabled={disabled}
                className="w-20 px-3 py-1.5 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              />
            )}
          </div>
          {gear.team && <p className="text-xs text-text-muted">Best effort: counted from the players seen attacking the same boss, you included. A late joiner can be missed or someone who only tagged it counted, so close calls are worth a look.</p>}
        </div>
      )}
      {tileType === 'raid' && <RoomRules gear={gear} onGear={onGear} disabled={disabled} />}
    </div>
  );
}

function RoomRules({ gear, onGear, disabled }: { gear: GearRules; onGear: (g: GearRules) => void; disabled?: boolean }) {
  const state = (k: string) => (gear.rooms?.need?.includes(k) ? 'need' : gear.rooms?.avoid?.includes(k) ? 'avoid' : '');
  const setRoom = (k: string, v: string) => {
    const need = (gear.rooms?.need ?? []).filter((x) => x !== k);
    const avoid = (gear.rooms?.avoid ?? []).filter((x) => x !== k);
    if (v === 'need') need.push(k);
    if (v === 'avoid') avoid.push(k);
    onGear({ ...gear, rooms: need.length || avoid.length ? { need, avoid } : null });
  };
  const err = roomsError(gear.rooms);
  const group = (raid: 'cox' | 'tfa', title: string, note: string) => (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground/85">{title}</p>
      <p className="text-xs text-text-muted">{note}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {ROOMS.filter((r) => r.raid === raid).map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-2 text-xs">
            <span>{r.label}</span>
            <Select
              ariaLabel={`${r.label} rule`}
              value={state(r.key)}
              onChange={(v) => setRoom(r.key, v)}
              options={[{ value: '', label: 'Either' }, { value: 'need', label: 'Must have' }, { value: 'avoid', label: 'Must avoid' }]}
              disabled={disabled}
            />
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      {group('cox', 'Chambers of Xeric rooms', 'For normal CoX: a small layout has only 5 or 6 rooms. Challenge Mode and full layouts have every room, so a rule here only matters for normal runs. Read from RuneLite’s own Chambers of Xeric scouting (it must be on) and from the bosses hit.')}
      {group('tfa', 'Fractured Archive bosses', 'One boss of each pair is fought: Ezekiel or Bork, Moia or Dreadnoth, the Dagon’hai or Xarth. Read from the bosses you hit, so in a big team someone who never hit a room’s boss won’t show it.')}
      <Checkbox
        checked={!!gear.unsure}
        onChange={(on: boolean) => onGear({ ...gear, unsure: on || undefined })}
        disabled={disabled}
        label="Count a run whose CoX layout couldn’t be fully scouted"
        description="Off: a run with an unscouted room the rule depends on is refused and says why."
        className="text-xs"
      />
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}
