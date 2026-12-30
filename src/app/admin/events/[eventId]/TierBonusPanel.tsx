'use client';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Switch from '@/components/Switch';
import Input from '@/components/Input';
import ClanLink from '@/components/ClanLink';
import { parseEventRules, TIER_BONUS_MAX_POINTS } from '@/lib/eventRules';
import { tierColor, type TierBand } from '@/lib/tileFilter';
import { clanFetch } from '@/lib/clanFetch';
import type { Event } from '@/lib/types';

/**
 * Tier bonuses (rules.tierBonus, lib/boardScoring): points boards only. A bonus per difficulty tier,
 * paid once a team has finished every board tile in that tier. The tiers are the clan's own bands
 * (admin Rules, Difficulty & balance), so their names are the clan's. Blank = no bonus for that tier. Paid as bonus
 * points, like a mission: board progress never reads past 100%.
 *
 * Saves only its own rules key; the API merges it over the rest and logs the change.
 */
export default function TierBonusPanel({ event, tierBands, clanRules = true }: { event: Event; tierBands: TierBand[]; /** May open the clan's Rules page. */ clanRules?: boolean }) {
  const router = useRouter();
  const rules = parseEventRules(event.rules);
  const storedOn = !rules.tierBonusOff;
  const stored = rules.tierBonus ?? rules.tierBonusOff ?? {};
  const [on, setOn] = useState(storedOn);
  const placedOtherwise = !!rules.elimination || !!rules.snakes;
  const bands = [...tierBands].sort((a, b) => a.min - b.min);
  const fromStored = () => Object.fromEntries(bands.map((b) => [b.key, stored[b.key] ? String(stored[b.key]) : '']));
  const [values, setValues] = useState<Record<string, string>>(fromStored);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  /** The rule as typed: positive whole points per band, blank and 0 dropped. */
  const typed = (): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const b of bands) {
      const n = parseInt(values[b.key] ?? '', 10);
      if (Number.isFinite(n) && n > 0) out[b.key] = Math.min(TIER_BONUS_MAX_POINTS, n);
    }
    return out;
  };
  const storedForBands = Object.fromEntries(bands.filter((b) => stored[b.key]).map((b) => [b.key, stored[b.key]]));
  const dirty = on !== storedOn || JSON.stringify(typed()) !== JSON.stringify(storedForBands);
  const inBar = useSaveBar('tier-bonus', 'Tier bonuses', dirty, () => save(), () => { setValues(fromStored()); setOn(storedOn); });

  async function save(): Promise<boolean> {
    setSaving(true);
    setMsg(null);
    try {
      const next = typed();
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // null clears the key: no tier bonuses is the default and stores nothing. Off keeps the numbers.
        body: JSON.stringify({ rules: { tierBonus: on && Object.keys(next).length ? next : null, tierBonusOff: !on && Object.keys(next).length ? next : null } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the tier bonuses.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved. Scores update straight away.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the tier bonuses.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsCard
      title="Tier bonuses"
      description={
        <>
          {placedOtherwise && 'On this kind of event these change the points shown, not who wins. '}
          Extra points for a team that finishes every tile in a tier. Paid once per tier, on top of the
          board, like a mission. Leave a tier blank for no bonus. The tiers are your clan&apos;s bands,
          set in{' '}
          {clanRules ? (
            <ClanLink href="/admin/rules#scoring" className="text-gold hover:underline">
              Rules, Difficulty &amp; balance
            </ClanLink>
          ) : (
            'Rules, Difficulty & balance'
          )}
          .
        </>
      }
    >
      <div className="mb-3">
        <Switch checked={on} onChange={(v) => { setOn(v); setMsg(null); }}>Pay a bonus for a full tier</Switch>
        {!on && <p className="mt-1 text-xs text-text-muted">Off: nothing is paid. Your numbers are kept for when you turn it back on.</p>}
      </div>
      {on && <div className="space-y-2">
        {bands.map((b, i) => (
          <div key={b.key} className="flex flex-wrap items-center gap-3">
            <span className="flex w-40 min-w-0 items-center gap-2 text-sm text-foreground">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: tierColor(i, bands.length) }} />
              <span className="truncate">{b.label}</span>
            </span>
            <Input
              type="number"
              min="0"
              max={String(TIER_BONUS_MAX_POINTS)}
              value={values[b.key] ?? ''}
              placeholder="No bonus"
              onChange={(e) => {
                setValues((v) => ({ ...v, [b.key]: e.target.value }));
                setMsg(null);
              }}
              className="w-28"
              aria-label={`${b.label} tier bonus`}
            />
            <span className="text-xs text-text-muted">
              {parseInt(values[b.key] ?? '', 10) > 0 ? `+${parseInt(values[b.key], 10)} when every ${b.label} tile is done.` : ''}
            </span>
          </div>
        ))}
      </div>}
      <p className="mt-3 text-[11px] text-text-muted">
        A tile with no tier of its own takes one from its points. A set that scores each piece counts once. Missions never count toward a tier, and a tier with no tiles never pays.
      </p>

      {(!inBar || msg) && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {!inBar && (
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="text-sm font-medium px-4 py-2 rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors disabled:opacity-50"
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
