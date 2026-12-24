'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Checkbox from '@/components/Checkbox';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { extraScoring } from '@/lib/eventAxes';
import { parseEventRules } from '@/lib/eventRules';
import type { Event } from '@/lib/types';
import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';

/**
 * What being first to a tile is worth, and points that change while a tile is open: the board-wide
 * scoring almost no event uses, in the Extra scoring fold (settings/SettingsClient). It was the lower
 * half of RevealRulesPanel, so it moved about with how the tiles open. Each part shows only where it
 * does something, or where it is already set (lib/eventAxes). Saves only its own keys.
 */
export default function ExtraScoringPanel({ event }: { event: Event }) {
  const router = useRouter();
  const stored = parseEventRules(event.rules);
  const shows = extraScoring(event);
  const [firstBonus, setFirstBonus] = useState(stored.firstBonus);
  const [decayEnabled, setDecayEnabled] = useState(stored.decay != null);
  const [decayMode, setDecayMode] = useState<'decay' | 'grow'>(
    stored.decay && stored.decay.targetPct > 100 ? 'grow' : 'decay',
  );
  const [decayTargetPct, setDecayTargetPct] = useState(stored.decay?.targetPct ?? 50);
  const [decayHours, setDecayHours] = useState(stored.decay?.hours ?? 24);
  const [lockout, setLockout] = useState(stored.lockout);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const now = JSON.stringify([firstBonus, decayEnabled ? [decayTargetPct, decayHours] : null, lockout]);
  const dirty = now !== JSON.stringify([stored.firstBonus, stored.decay ? [stored.decay.targetPct, stored.decay.hours] : null, stored.lockout]);

  async function save(): Promise<boolean> {
    setSaving(true);
    setMsg(null);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Only the parts on screen: the API merges them over the stored rules.
        body: JSON.stringify({
          rules: {
            ...(shows.firstBonus ? { firstBonus } : {}),
            ...(shows.decay ? { decay: decayEnabled ? { targetPct: decayTargetPct, hours: decayHours } : null } : {}),
            ...(shows.lockout ? { lockout } : {}),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the extra scoring.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the extra scoring.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const inBar = useSaveBar('extra-scoring', 'Extra scoring', dirty, () => save(), () => {
    setFirstBonus(stored.firstBonus);
    setDecayEnabled(stored.decay != null);
    setDecayMode(stored.decay && stored.decay.targetPct > 100 ? 'grow' : 'decay');
    setDecayTargetPct(stored.decay?.targetPct ?? 50);
    setDecayHours(stored.decay?.hours ?? 24);
    setLockout(stored.lockout);
  });
  if (!shows.firstBonus && !shows.decay && !shows.lockout) return null;

  return (
    <SettingsCard title="First to finish" description="What being first to a tile is worth on the whole board, and points that change while a tile is open.">
      <div className="space-y-4">
        {shows.firstBonus && <div>
          <label className="block text-xs text-text-muted mb-1">First-finisher bonus points</label>
          <div className="flex items-center gap-2 flex-wrap">
            <NumberInput
              value={firstBonus}
              onChange={setFirstBonus}
              min={0}
              max={100000}
              fallback={0}
              className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
            />
            <span className="text-xs text-text-muted">
              {firstBonus > 0 ? `+${firstBonus} for finishing a task first.` : '0 = no bonus.'}
            </span>
          </div>
        </div>}

        {shows.decay && <div>
          <Checkbox checked={decayEnabled} onChange={setDecayEnabled} label="Points change the longer a task has been open" className="text-sm" />
          {decayEnabled && (
            <div className="grid sm:grid-cols-3 gap-3 mt-3">
              <div>
                <label className="block text-xs text-text-muted mb-1">Direction</label>
                <Select
                  value={decayMode}
                  onChange={(v) => {
                    const m = v as 'decay' | 'grow';
                    setDecayMode(m);
                    setDecayTargetPct(m === 'grow' ? Math.max(101, decayTargetPct) : Math.min(99, decayTargetPct));
                  }}
                  ariaLabel="Direction"
                  options={[
                    { value: 'decay', label: 'Decay — worth less over time' },
                    { value: 'grow', label: 'Grow — worth more over time' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs text-text-muted mb-1">
                  {decayMode === 'grow' ? 'Cap (% of points)' : 'Floor (% of points)'}
                </label>
                <NumberInput
                  value={decayTargetPct}
                  onChange={setDecayTargetPct}
                  min={decayMode === 'grow' ? 101 : 0}
                  max={decayMode === 'grow' ? 1000 : 100}
                  fallback={decayMode === 'grow' ? 150 : 50}
                  className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
                />
              </div>
              <div>
                <label className="block text-xs text-text-muted mb-1">Over (hours)</label>
                <NumberInput
                  value={decayHours}
                  onChange={setDecayHours}
                  min={1}
                  max={720}
                  fallback={24}
                  className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
                />
              </div>
              <p className="sm:col-span-3 text-[11px] text-text-muted leading-relaxed">
                A task is worth full points when it opens and {decayTargetPct}% after {decayHours}h, then holds
                {decayMode === 'decay' && decayTargetPct === 0 ? ' at nothing' : ''}. Already-earned points never
                change — the value is frozen when someone completes it.
              </p>
            </div>
          )}
        </div>}

        {shows.lockout && (
          <Checkbox checked={lockout} onChange={setLockout} label="First finisher locks the task for everyone else" className="text-sm" />
        )}
        {(!inBar || msg) && (
          <div className="flex flex-wrap items-center gap-3">
            {!inBar && (
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || !dirty}
                className="rounded-lg border border-gold/30 bg-gold/10 px-4 py-2 text-sm font-medium text-gold transition-colors hover:bg-gold/20 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            )}
            {msg && <span className={`text-xs ${msg.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{msg.text}</span>}
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
