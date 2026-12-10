'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import SettingsCard from './settings/SettingsCard';
import { useSaveBar } from './settings/SaveBar';
import { Segmented, SettingRow, Switch } from './settings/controls';
import NumberInput from '@/components/NumberInput';
import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { parseEventRules } from '@/lib/eventRules';
import { BATTLESHIP_FLEET_MAX, BATTLESHIP_SHIP_MAX, BATTLESHIP_SHIP_MIN, DEFAULT_BATTLESHIP, type BattleshipRules } from '@/lib/gameModes/rules';
import { cellName, gridSide, shipName } from '@/lib/gameModes/battleship';
import type { Event } from '@/lib/types';

/**
 * Battleship (rules.battleship, lib/gameModes/battleship): how fleets go down and who picks targets
 * up front; calls, timing, points, repairs, the early end, the fleet and power-ups under More. The
 * defaults play well untouched. Anything that moves a fleet is locked once the event starts.
 *
 * Saves only its own rules key; the API merges it over the rest and logs the change.
 */
export default function BattleshipSettingsPanel({ event, tiles }: { event: Event; tiles: { id: number; label: string; position: number; icon?: string | null }[] }) {
  const router = useRouter();
  const stored = parseEventRules(event.rules).battleship ?? DEFAULT_BATTLESHIP;
  const [form, setForm] = useState<BattleshipRules>(stored);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const startMs = event.startDate ? Date.parse(event.startDate) : NaN;
  const started = event.startNotified === 1 || (Number.isFinite(startMs) && startMs <= Date.now());
  const squares = [...tiles].sort((a, b) => a.position - b.position || a.id - b.id);
  const n = gridSide(squares.length);
  const grid = squares.slice(0, n * n);

  const set = <K extends keyof BattleshipRules>(k: K, v: BattleshipRules[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setMsg(null);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(stored);
  const inBar = useSaveBar('battleship', 'Battleship', dirty, () => save(), () => setForm(stored));

  async function save(): Promise<boolean> {
    setSaving(true);
    setMsg(null);
    try {
      const fleet = [...form.fleet].sort((a, b) => b - a);
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { battleship: { ...form, fleet } } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'error', text: data.error || 'Could not save the battleship settings.' });
        return false;
      }
      setMsg({ type: 'success', text: 'Saved.' });
      router.refresh();
      return true;
    } catch {
      setMsg({ type: 'error', text: 'Could not save the battleship settings.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const fleetChanged = JSON.stringify([...form.fleet].sort((a, b) => b - a)) !== JSON.stringify(stored.fleet);
  const lockNote = started ? 'Locked: the event has started and every fleet is on the water.' : undefined;

  return (
    <SettingsCard
      title="How it plays"
      flush
      description={
        <>
          Every team hides a fleet under the board. Finishing a called square fires at every rival. The
          defaults play well as they are.
        </>
      }
    >
      <SettingRow title="Fleet placement" hint={lockNote} stack>
        <Segmented
          label="Fleet placement"
          value={form.placement}
          disabled={started}
          onChange={(v) => set('placement', v)}
          options={[
            { value: 'captain', label: 'Captain places, one tap for random', hint: 'Captains place their fleet before the start; teammates can drag to suggest a layout. A fleet not placed by the start goes down at random.' },
            { value: 'random', label: 'Random for everyone', hint: 'The site places every fleet as soon as the teams exist. Nobody has to do anything.' },
          ]}
        />
      </SettingRow>

      <SettingRow title="Who picks targets" stack>
        <Segmented
          label="Who picks targets"
          value={form.targeting}
          onChange={(v) => set('targeting', v)}
          options={[
            { value: 'team', label: 'Team suggests, captain calls', hint: 'Anyone suggests and backs a square, the captain (or team staff) calls it. An empty slot takes the most-backed suggestion after the wait.' },
            { value: 'captain', label: 'Captain only', hint: 'Only the captain or team staff call squares. No suggestions.' },
            { value: 'every', label: 'Every tile fires', hint: 'No calls at all: every tile a team finishes fires at every rival.' },
          ]}
        />
      </SettingRow>

      <details className="group border-t border-card-border/70">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-5 py-3 text-[14px] font-medium hover:text-gold">
          More
          <span className="text-xs text-text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
        </summary>

        {form.targeting !== 'every' && (
          <SettingRow title="Calls at once" hint="How many squares a team can have called and not yet fired.">
            <NumberInput value={form.callsAtOnce} min={1} max={10} onChange={(v) => set('callsAtOnce', v)} className="w-24" aria-label="Calls at once" />
          </SettingRow>
        )}
        {form.targeting === 'team' && (
          <SettingRow title="Auto-call wait" hint="Minutes an empty call slot waits before the most-backed suggestion fills it. 0 turns it off.">
            <NumberInput value={form.autoCallMinutes} min={0} max={1440} onChange={(v) => set('autoCallMinutes', v)} className="w-24" aria-label="Auto-call wait in minutes" />
          </SettingRow>
        )}
        <SettingRow title="Points for a hit" hint="Bonus points per hit on a rival ship, on top of tile points.">
          <NumberInput value={form.hitPoints} min={0} max={1000} onChange={(v) => set('hitPoints', v)} className="w-24" aria-label="Points for a hit" />
        </SettingRow>
        <SettingRow title="Points for a sink" hint="Extra points for the hit that sinks a ship.">
          <NumberInput value={form.sinkPoints} min={0} max={1000} onChange={(v) => set('sinkPoints', v)} className="w-24" aria-label="Points for a sink" />
        </SettingRow>
        <SettingRow title="Repairs" hint="Finishing a square under your own damaged ship patches it. Sunk ships stay sunk.">
          <Switch on={form.repairs} onChange={(v) => set('repairs', v)} label="Repairs" />
        </SettingRow>
        <SettingRow title="End when one fleet is left" hint="The event ends the moment only one team still has a ship afloat.">
          <Switch on={form.endWhenSunk} onChange={(v) => set('endWhenSunk', v)} label="End when one fleet is left" />
        </SettingRow>

        <SettingRow
          title="Fleet"
          hint={lockNote ?? `Ship lengths, ${BATTLESHIP_SHIP_MIN} to ${BATTLESHIP_SHIP_MAX} squares. Changing it clears fleets already placed, and each captain places again.`}
          stack
        >
          <div className="space-y-2">
            {form.fleet.map((len, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3">
                <span className="w-28 text-sm">{shipName(len)}</span>
                <NumberInput
                  value={len}
                  min={BATTLESHIP_SHIP_MIN}
                  max={BATTLESHIP_SHIP_MAX}
                  disabled={started}
                  onChange={(v) => set('fleet', form.fleet.map((l, j) => (j === i ? v : l)))}
                  className="w-20"
                  aria-label={`Ship ${i + 1} length`}
                />
                <span className="text-xs text-text-muted">squares</span>
                {form.fleet.length > 1 && !started && (
                  <button type="button" onClick={() => set('fleet', form.fleet.filter((_, j) => j !== i))} className="min-h-11 rounded-lg px-3 text-xs text-text-muted hover:text-red-400">
                    Remove
                  </button>
                )}
              </div>
            ))}
            {!started && form.fleet.length < BATTLESHIP_FLEET_MAX && (
              <button type="button" onClick={() => set('fleet', [...form.fleet, 2])} className="min-h-11 rounded-lg border border-card-border px-3 text-sm hover:border-gold/50">
                Add a ship
              </button>
            )}
            {fleetChanged && !started && <p className="text-xs text-gold">Saving clears every fleet already placed.</p>}
          </div>
        </SettingRow>

        <SettingRow title="Power-ups" hint="Sonar tells the team whether a rival ship is in the 3×3 around the square. Strike also fires at the four squares beside it." stack>
          {n === 0 ? (
            <p className="text-sm text-text-muted">Add tiles first: the board needs at least 4 tiles to make a square grid.</p>
          ) : (
            <ul className="max-h-96 space-y-1 overflow-y-auto pr-1">
              {grid.map((t, cell) => {
                const v = form.powerUps[String(t.id)] ?? 'none';
                return (
                  <li key={t.id} className="flex flex-wrap items-center gap-2 py-0.5">
                    <span className="w-8 text-xs font-bold text-gold">{cellName(cell, n)}</span>
                    <ThingIcon src={t.icon} alt="" size={22} />
                    <span className="min-w-0 flex-1 truncate text-sm">{t.label}</span>
                    <Segmented
                      label={`Power-up on ${t.label}`}
                      value={v}
                      showHint={false}
                      onChange={(next) => {
                        const p = { ...form.powerUps };
                        if (next === 'none') delete p[String(t.id)];
                        else p[String(t.id)] = next;
                        set('powerUps', p);
                      }}
                      options={[
                        { value: 'none', label: 'None' },
                        { value: 'sonar', label: 'Sonar' },
                        { value: 'strike', label: 'Strike' },
                      ]}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          {n > 0 && squares.length > n * n && (
            <p className="text-xs text-text-muted">{squares.length - n * n} tiles past the {n} by {n} grid still score, but are not squares.</p>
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
