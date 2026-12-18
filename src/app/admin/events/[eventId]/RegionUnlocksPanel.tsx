'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import NumberInput from '@/components/NumberInput';
import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { SettingRow, Switch } from './settings/controls';
import { clanFetch } from '@/lib/clanFetch';
import { parseEventRules } from '@/lib/eventRules';
import {
  DEFAULT_REGION_UNLOCKS, REGION_EVERY_MAX, REGION_EVERY_MIN, REGION_EVERY_STEP, REGION_MAX, REGION_THRESHOLD_MAX,
  type RegionStart, type RegionUnlockRules, regionPlanLine, unlockThresholds,
} from '@/lib/regionUnlocks';
import type { Event } from '@/lib/types';

/**
 * Point Hunt region unlocks (rules.regionUnlocks, lib/regionUnlocks), on Settings, Board & play. Off by
 * default. On: how many regions a team can hold, the points between unlocks (even steps, or each set
 * by hand), and where teams start. The captain always picks. Saves only its own rules key.
 */
export default function RegionUnlocksPanel({ event }: { event: Event }) {
  const router = useRouter();
  const stored = parseEventRules(event.rules).regionUnlocks ?? null;
  const [on, setOn] = useState(!!stored);
  const [rules, setRules] = useState<RegionUnlockRules>(stored ?? DEFAULT_REGION_UNLOCKS);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const started = !!event.startDate && Date.parse(event.startDate) <= Date.now();
  const current = on ? rules : null;
  const dirty = JSON.stringify(current) !== JSON.stringify(stored);
  const inBar = useSaveBar('regionUnlocks', 'Region unlocks', dirty, () => save(), () => {
    setOn(!!stored);
    setRules(stored ?? DEFAULT_REGION_UNLOCKS);
  });
  const set = (patch: Partial<RegionUnlockRules>) => {
    setRules((r) => ({ ...r, ...patch }));
    setMsg(null);
  };

  async function save(): Promise<boolean> {
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { regionUnlocks: current } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save region unlocks.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save region unlocks.' });
      return false;
    }
  }

  const thresholds = unlockThresholds(rules);
  const custom = rules.thresholds != null;
  const setMax = (max: number) => {
    const m = Math.min(REGION_MAX, Math.max(1, max));
    // Custom steps follow the count: cut to fit, or carry on from the last one.
    set({ max: m, thresholds: custom ? unlockThresholds({ ...rules, max: m }) : null });
  };
  const setEvery = (every: number) => set({ every: Math.min(REGION_EVERY_MAX, Math.max(REGION_EVERY_MIN, every)), thresholds: null });
  const setThreshold = (i: number, v: number) => {
    const next = [...thresholds];
    next[i] = v;
    // Keep them climbing: a later unlock always needs more than the one before.
    for (let k = i + 1; k < next.length; k++) if (next[k] <= next[k - 1]) next[k] = next[k - 1] + REGION_EVERY_STEP;
    for (let k = i - 1; k >= 0; k--) if (next[k] >= next[k + 1]) next[k] = Math.max(1, next[k + 1] - 1);
    set({ thresholds: next });
  };

  const startOptions: { value: RegionStart; title: string; line: string }[] = [
    { value: 'pick', title: 'Teams pick', line: 'Each captain picks a starting region before the start.' },
    { value: 'misthalin', title: 'Everyone starts in Misthalin', line: 'Same start for all teams. Picks begin at the first threshold.' },
  ];

  return (
    <SettingsCard
      id="region-unlocks"
      title="Region unlocks"
      description={<>Teams start small and open regions as they score.</>}
      flush
    >
      <SettingRow title="Region unlocks">
        <Switch on={on} onChange={(v) => { setOn(v); setMsg(null); }} label="Region unlocks" />
      </SettingRow>
      {!on ? (
        <p className="px-5 pb-4 text-[13px] text-text-muted">Off: every tile scores from the start, like a normal Point Hunt.</p>
      ) : (
        <>
          <SettingRow title="Regions per team" hint="Counts the starting region. Anywhere tiles always score and aren't a region.">
            <span className="flex items-center gap-2">
              <span className="text-[13px] text-text-muted">up to</span>
              <Stepper label="regions" value={String(rules.max)} onDown={() => setMax(rules.max - 1)} onUp={() => setMax(rules.max + 1)} downOff={rules.max <= 1} upOff={rules.max >= REGION_MAX} />
            </span>
          </SettingRow>
          <div className={`flex flex-col gap-3 border-t border-card-border/70 px-5 py-4 ${rules.max > 1 ? '' : 'opacity-50'}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[14px] font-medium">A new region every</span>
              <Stepper
                label="points between unlocks"
                value={custom ? 'Custom' : `${rules.every} pts`}
                wide
                // From Custom, either button goes back to even steps, one step from the last even value.
                onDown={() => setEvery(rules.every - REGION_EVERY_STEP)}
                onUp={() => setEvery(rules.every + REGION_EVERY_STEP)}
                downOff={rules.max <= 1 || rules.every <= REGION_EVERY_MIN}
                upOff={rules.max <= 1 || rules.every >= REGION_EVERY_MAX}
              />
            </div>
            <p className="rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-[13px] font-medium text-foreground">{regionPlanLine(rules)}</p>
            {custom && rules.max > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-lg border border-card-border px-2.5 py-2 text-[13px] text-text-muted">Start: 1 region</span>
                {thresholds.map((v, i) => (
                  <label key={i} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-card-border bg-brown-dark px-2.5">
                    <span className="text-xs text-text-muted">Region {i + 2}</span>
                    <NumberInput
                      value={v}
                      min={1}
                      max={REGION_THRESHOLD_MAX}
                      onChange={(n) => setThreshold(i, Math.round(n))}
                      aria-label={`Points for region ${i + 2}`}
                      className="!w-20 !border-0 !bg-transparent !px-1 font-semibold text-gold"
                    />
                    <span className="text-xs text-text-muted">pts</span>
                  </label>
                ))}
              </div>
            )}
            {rules.max > 1 && (
              <button
                type="button"
                onClick={() => set({ thresholds: custom ? null : thresholds })}
                className="min-h-11 self-start text-[13px] font-medium text-gold underline underline-offset-2 hover:text-gold/80"
              >
                {custom ? 'Use even steps' : 'Set each unlock yourself'}
              </button>
            )}
          </div>
          <SettingRow title="Who picks">
            <span className="text-[13px] text-text-muted">The team captain</span>
          </SettingRow>
          <SettingRow title="Starting region" hint={started ? 'The event has started: changing this now only affects teams that have not picked.' : undefined} stack>
            <div role="radiogroup" aria-label="Starting region" className="grid gap-2 sm:grid-cols-2">
              {startOptions.map((o) => {
                const sel = rules.start === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    onClick={() => set({ start: o.value })}
                    className={`flex min-h-11 items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors ${sel ? 'border-gold bg-card-bg-hover' : 'border-card-border bg-brown-dark hover:border-gold/50'}`}
                  >
                    <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${sel ? 'border-gold' : 'border-card-border'}`}>
                      {sel && <span className="h-1.5 w-1.5 rounded-full bg-gold" />}
                    </span>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[13px] font-semibold">{o.title}</span>
                      <span className="text-xs leading-snug text-text-muted">{o.line}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </SettingRow>
        </>
      )}
      {!inBar && dirty && (
        <div className="border-t border-card-border/70 px-5 py-3">
          <button type="button" onClick={() => void save()} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark hover:bg-gold/90">
            Save region unlocks
          </button>
        </div>
      )}
      {msg && <p className={`px-5 pb-4 text-[13px] ${msg.type === 'error' ? 'text-red-400' : 'text-green-400'}`}>{msg.text}</p>}
    </SettingsCard>
  );
}

function Stepper({ label, value, onDown, onUp, downOff, upOff, wide = false }: {
  label: string; value: string; onDown: () => void; onUp: () => void; downOff?: boolean; upOff?: boolean; wide?: boolean;
}) {
  return (
    <span className="flex items-center rounded-lg border border-card-border bg-brown-dark">
      <button type="button" onClick={onDown} disabled={downOff} aria-label={`Fewer ${label}`} className="h-11 w-11 text-lg font-bold text-foreground/80 hover:text-gold disabled:opacity-40">&#8722;</button>
      <span className={`text-center text-base font-extrabold text-gold ${wide ? 'min-w-[5.5rem]' : 'min-w-8'}`} aria-live="polite">{value}</span>
      <button type="button" onClick={onUp} disabled={upOff} aria-label={`More ${label}`} className="h-11 w-11 text-lg font-bold text-foreground/80 hover:text-gold disabled:opacity-40">+</button>
    </span>
  );
}
