'use client';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { Segmented, SettingRow } from './settings/controls';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { parseEventRules } from '@/lib/eventRules';
import { DEFAULT_TERRITORY, type TerritoryRules } from '@/lib/gameModes/rules';
import { regionTiles } from '@/lib/gameModes/territory';
import { REGIONS } from '@/lib/gameModes/territoryMap';
import { clanFetch } from '@/lib/clanFetch';
import type { Event } from '@/lib/types';

/**
 * Territory war (rules.territory, lib/gameModes/territory): how regions change hands and how homes
 * are given out up front; who can attack, the points and the region-to-tile mapping under More. The
 * defaults play well untouched. Saves only its own rules key; the API merges it over the rest.
 */
export default function TerritorySettingsPanel({ event, tiles }: { event: Event; tiles: { id: number; label: string; position: number; icon?: string | null }[] }) {
  const router = useRouter();
  const stored: TerritoryRules = parseEventRules(event.rules).territory ?? DEFAULT_TERRITORY;
  const storedMap = useMemo(() => regionTiles(stored, tiles), [stored, tiles]);
  const fromStored = () => ({
    flip: stored.flip,
    homes: stored.homes,
    attack: stored.attack,
    pointsPerHour: stored.pointsPerHour,
    areaBonus: stored.areaBonus,
    regions: Object.fromEntries(Object.entries(storedMap).map(([k, v]) => [k, v == null ? '' : String(v)])) as Record<string, string>,
  });
  const [form, setForm] = useState(fromStored);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const typed = (): TerritoryRules => ({
    flip: form.flip,
    homes: form.homes,
    attack: form.attack,
    pointsPerHour: Math.max(1, Math.min(1000, Math.round(form.pointsPerHour) || 1)),
    areaBonus: Math.max(0, Math.min(1000, Math.round(form.areaBonus) || 0)),
    regions: Object.fromEntries(Object.entries(form.regions).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])),
  });
  const base = fromStored();
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const inBar = useSaveBar('territory', 'Territory war', dirty, () => save(), () => setForm(fromStored()));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setMsg(null);
  };

  const dupes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const v of Object.values(form.regions)) if (v) seen.set(v, (seen.get(v) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([v]) => v));
  }, [form.regions]);

  async function save(): Promise<boolean> {
    if (dupes.size) {
      setMsg({ type: 'error', text: 'Each tile can decide only one region.' });
      return false;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { territory: typed() } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the territory settings.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the territory settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const tileOptions = [...tiles].sort((a, b) => a.position - b.position).map((t) => ({ value: String(t.id), label: t.label || `Tile ${t.position + 1}` }));

  return (
    <SettingsCard
      title="Territory war"
      description="Every region is decided by one tile: the best result among the teams allowed to attack it holds it. Each region held earns points every hour."
      flush
    >
      <SettingRow title="Regions change hands" hint="Points are counted to the minute either way." stack>
        <Segmented
          label="Regions change hands"
          value={form.flip}
          onChange={(v) => set('flip', v)}
          options={[
            { value: 'instant', label: 'The moment they’re beaten', hint: 'Checked every minute: beat the best result and the region is yours.' },
            { value: 'hourly', label: 'On the hour', hint: 'Regions only change hands at the top of each hour, so a late push can still steal it.' },
          ]}
        />
      </SettingRow>
      <SettingRow title="Home regions" hint="Every team starts the war holding its home." stack>
        <Segmented
          label="Home regions"
          value={form.homes}
          onChange={(v) => set('homes', v)}
          options={[
            { value: 'random', label: 'Dealt at random', hint: 'Dealt as soon as there are teams, spread as far apart as the map allows.' },
            { value: 'captains', label: 'Captains pick', hint: 'Teammates back a home, the captain picks. Anyone without one at the start gets their most-backed home, or a random one.' },
            { value: 'host', label: 'Host assigns', hint: 'Staff assign homes on the board. Anyone left without one is dealt one at the start.' },
          ]}
        />
      </SettingRow>

      <details className="group border-t border-card-border/70">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-5 py-3 text-[14px] font-medium hover:text-gold">
          More
          <span className="text-xs text-text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
        </summary>
        <SettingRow title="Who can attack" stack>
          <Segmented
            label="Who can attack"
            value={form.attack}
            onChange={(v) => set('attack', v)}
            options={[
              { value: 'adjacent', label: 'Next to what you hold', hint: 'A team takes regions bordering ones it holds. A team holding nothing can strike anywhere.' },
              { value: 'any', label: 'Anywhere', hint: 'Any team can take any region.' },
            ]}
          />
        </SettingRow>
        <SettingRow title="Points an hour per region">
          <NumberInput value={form.pointsPerHour} onChange={(n) => set('pointsPerHour', n)} min={1} max={1000} fallback={1} className="w-24" aria-label="Points an hour per region" />
        </SettingRow>
        <SettingRow title="Area bonus an hour" hint="For holding every region of an area, like Zeah or the heartlands. 0 turns it off.">
          <NumberInput value={form.areaBonus} onChange={(n) => set('areaBonus', n)} min={0} max={1000} fallback={0} className="w-24" aria-label="Area bonus an hour" />
        </SettingRow>
        <SettingRow title="Which tile decides each region" hint="New boards map the tiles in order. Change one here to swap a region’s challenge." stack>
          {tiles.length === 0 ? (
            <p className="text-[12.5px] text-text-muted">Add tiles to the board first.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {REGIONS.map((r) => (
                <label key={r.key} className="flex items-center gap-3 text-[13px]">
                  <span className="w-24 shrink-0 font-medium">{r.name}</span>
                  <Select
                    value={form.regions[r.key] ?? ''}
                    onChange={(v) => set('regions', { ...form.regions, [r.key]: v })}
                    options={tileOptions}
                    placeholder="No tile"
                    ariaLabel={`${r.name} tile`}
                    className="min-w-0 flex-1"
                  />
                  {form.regions[r.key] && dupes.has(form.regions[r.key]) && <span className="text-xs text-red-400">Used twice</span>}
                </label>
              ))}
            </div>
          )}
        </SettingRow>
      </details>

      {(!inBar || msg) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-card-border/70 px-5 py-4">
          {!inBar && (
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="min-h-11 rounded-lg border border-gold/30 bg-gold/10 px-4 text-sm font-medium text-gold transition-colors hover:bg-gold/20 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          )}
          {msg && <span className={`text-xs ${msg.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{msg.text}</span>}
        </div>
      )}
    </SettingsCard>
  );
}
